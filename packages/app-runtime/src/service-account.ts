/**
 * Client of a hosted service account for a local install: enrolment with a
 * one-time code, the device signer and account records a vault backup needs,
 * the signed entitlement, and registration of a desktop for remote access.
 *
 * The product names the service origin and the entitlement keys it trusts.
 * Until a person enters a code nothing here opens a connection. Afterwards no
 * failure disconnects: only {@link ServiceAccountClient.disconnect} does.
 *
 * README "Service account client" has the wiring and the limits.
 */
import {
  createHash,
  type KeyObject,
  randomBytes,
  randomUUID,
  sign as signBytes,
  verify,
} from 'node:crypto';
import { rm } from 'node:fs/promises';
import { isAbsolute, join } from 'node:path';
import {
  DeviceEntitlementCache,
  type DeviceEntitlementGrantSource,
  type DeviceEntitlementTrustedKeys,
  registerDeviceEntitlementGrantSource,
  verifyDeviceEntitlementSnapshot,
} from './device-entitlements.js';
import { errorCode } from './error-code.js';
import type { VaultKeyStore } from './file-vault-key-store.js';
import { withOperationLock } from './operation-lock.js';
import {
  createServiceTransport,
  desktopClaim,
  desktopKey,
  ed25519PrivateKey,
  errorCodeOf,
  isSuccess,
  jsonBody,
  rawPublicKey,
  refusalOf,
  SERVICE_ID,
  ServiceAccountError,
  type ServiceAccountErrorCode,
  type ServiceRequest,
  type ServiceResponse,
  serviceAccountOrigin,
} from './service-account-protocol.js';
import {
  containsState,
  parseHead,
  serializeHead,
  sha256,
  type VaultAccountHead,
  type VaultHead,
} from './vault-account-head.js';

export {
  ServiceAccountError,
  type ServiceAccountErrorCode,
  serviceAccountOrigin,
} from './service-account-protocol.js';

/** Largest `PUT /account/v1/records` body the service accepts. */
export const MAX_SERVICE_RECORDS_BYTES = 256 * 1024;

const RECORDS_PATH = '/account/v1/records';
const SMALL_RESPONSE_BYTES = 16 * 1024;
const SNAPSHOT_RESPONSE_BYTES = 32 * 1024;
const DEFAULT_TIMEOUT_MS = 15_000;
/** Longest a disconnect waits for the service to release its desktops. */
const RELEASE_TIMEOUT_MS = 5_000;
const MAX_TIMEOUT_MS = 5 * 60 * 1000;
const DEFAULT_REFRESH_MS = 6 * 60 * 60 * 1000;
const DEFAULT_RETRY_MS = 5 * 60 * 1000;
const MAX_INTERVAL_MS = 24 * 60 * 60 * 1000;
const SEED_BYTES = 32;
const DESKTOP_ID = /^[A-Za-z0-9_-]{43}$/;
const CODE = /^[\x21-\x7e](?:[\x20-\x7e]{0,254}[\x21-\x7e])?$/;

/**
 * The account's published key records, bytes as base64url. None is secret in
 * the clear: two are sealed under the recovery code, the head is signed.
 */
export interface ServiceAccountRecords {
  head: VaultAccountHead;
  authorityRecord: string;
  recoveryRecord: string;
}

/** Signs as this device; the key stays in its store. */
export interface ServiceAccountSigner {
  readonly accountId: string;
  readonly deviceId: string;
  /** The raw 64-byte Ed25519 signature. Fails once disconnected. */
  sign(message: Uint8Array): Promise<Uint8Array>;
}

/** A desktop's relay key, held by its owner. */
export interface ServiceAccountDesktopKey {
  /** SHA-256 of the public key's SPKI DER, base64url. */
  readonly desktopId: string;
  /** Raw 32-byte Ed25519 public key, base64url. */
  readonly publicKey: string;
  sign(message: Uint8Array): Uint8Array | Promise<Uint8Array>;
}

export type ServiceAccountState =
  | 'not_connected'
  | 'connected'
  /** The service answered, and the plan lacks the feature asked about. */
  | 'not_included'
  /** Connected, but with no valid answer about the plan to go by. */
  | 'unreachable';

export interface ServiceAccountDisconnect {
  /**
   * What became of a desktop this device had registered. `unconfirmed`: the
   * service may still hold it for the old account, which keeps another account
   * from registering it until the service's operator releases it.
   */
  desktop: 'none' | 'released' | 'unconfirmed';
}

/** Holds no secret and no account or device id. */
export interface ServiceAccountStatus {
  state: ServiceAccountState;
  /** An enrolment was cut off; `resumeEnrolment()` finishes it. */
  enrolmentPending: boolean;
  /** What the last valid answer grants. */
  featureKeys: readonly string[];
  /** When that answer stops counting (epoch ms), or null without one. */
  validUntil: number | null;
  /**
   * Why the latest refresh in this process failed, or null. It can be set
   * while `state` is `connected`: the last valid answer still counts.
   */
  problem: ServiceAccountErrorCode | 'entitlement_rejected' | null;
  /** The backup relay's origin, as the service named it at enrolment. */
  vaultUrl: string | null;
}

export interface ServiceAccountClientOptions {
  /** Service origin from product configuration; the rule of `vault.url`. */
  origin: string;
  /** Entitlement keys the product trusts, by key id. Never from the service. */
  trustedKeys: DeviceEntitlementTrustedKeys;
  /**
   * Custody of the device key: the runtime's own store (the OS keychain on the
   * desktop, else owner-only files). It must be outside every backup.
   */
  keyStore: VaultKeyStore;
  /** Private directory for the cached entitlement, outside the data root. */
  stateDirectory: string;
  /** Limits grants to this tenant. Default: every tenant on this device. */
  tenantId?: string;
  /** How long an expired entitlement still counts. Default 0. */
  gracePeriodMs?: number;
  /** Time limit of one request. Default 15 seconds. */
  requestTimeoutMs?: number;
  /** Time between background refreshes. Default 6 hours. */
  refreshIntervalMs?: number;
  /** Time until the next try after a failed one. Default 5 minutes. */
  retryIntervalMs?: number;
  fetch?: typeof fetch;
  now?: () => number;
}

/**
 * `signer`, `readRecords`, `publishRecords` and `entitlements` are what the
 * app shell's `VaultBackupHost` asks for: a client can be installed as one.
 */
export interface ServiceAccountClient {
  /** Connect this device. A code that was cut off is sent again unchanged. */
  enrol(code: string): Promise<ServiceAccountStatus>;
  /** Finish an enrolment that was cut off, with the same three values. */
  resumeEnrolment(): Promise<ServiceAccountStatus>;
  /**
   * Release this device's registered desktop, then forget the account here.
   * The release is one bounded try: no answer to it stops the disconnect.
   */
  disconnect(): Promise<ServiceAccountDisconnect>;
  /** Without a feature key, any granted feature counts. Sends nothing. */
  status(featureKey?: string): Promise<ServiceAccountStatus>;
  /** This device's signer, or undefined while it is not connected. */
  signer(): Promise<ServiceAccountSigner | undefined>;
  /** Undefined only when the service says that there are none. */
  readRecords(accountId: string): Promise<ServiceAccountRecords | undefined>;
  /**
   * Publish the records. They replace others only if they contain everything
   * the others say; else `records_conflict`, and nothing changed.
   */
  publishRecords(
    accountId: string,
    records: ServiceAccountRecords,
  ): Promise<void>;
  readonly entitlements: {
    status(): Promise<{ featureKeys: readonly string[] }>;
  };
  /** Ask for a new entitlement. False: not connected, or `problem` says why. */
  refresh(): Promise<boolean>;
  /** Let this account use the desktop through the relay. Idempotent. */
  registerDesktop(key: ServiceAccountDesktopKey): Promise<void>;
  /** False when the account did not hold it. */
  releaseDesktop(desktopId: string): Promise<boolean>;
  /** Become the feature grant source and keep the entitlement fresh. */
  start(): void;
  /** Undo `start()`. The device stays connected. */
  stop(): void;
}

interface PendingRecord {
  v: 1;
  state: 'pending';
  deviceId: string;
  seed: string;
  code: string;
}

interface EnrolledRecord {
  v: 1;
  state: 'enrolled';
  deviceId: string;
  seed: string;
  accountId: string;
  vaultUrl: string;
  /** Desktop ids this device registered, or began to. */
  desktops: string[];
}

type StoredRecord = PendingRecord | EnrolledRecord;

interface VerifiedRecords {
  head: VaultHead;
  records: ServiceAccountRecords;
}

function fail(code: ServiceAccountErrorCode): never {
  throw new ServiceAccountError(code);
}

const digest = (text: string) =>
  createHash('sha256').update(text).digest('hex').slice(0, 16);

/**
 * People add or drop these when they type a code again. A miss would send a
 * code that is already bound to the first key, and lose it.
 */
const looseCode = (code: string) => code.replace(/[\s-]/g, '').toUpperCase();

function parseStored(bytes: Uint8Array): StoredRecord {
  try {
    const value = JSON.parse(Buffer.from(bytes).toString('utf8')) as Record<
      string,
      unknown
    >;
    const { deviceId, seed, accountId, vaultUrl, desktops, code } = value;
    if (
      value.v === 1 &&
      typeof deviceId === 'string' &&
      SERVICE_ID.test(deviceId) &&
      typeof seed === 'string' &&
      Buffer.from(seed, 'base64url').length === SEED_BYTES
    ) {
      if (value.state === 'pending' && typeof code === 'string')
        return { v: 1, state: 'pending', deviceId, seed, code };
      if (
        value.state === 'enrolled' &&
        typeof accountId === 'string' &&
        SERVICE_ID.test(accountId) &&
        typeof vaultUrl === 'string' &&
        Array.isArray(desktops) &&
        desktops.every((id) => typeof id === 'string' && DESKTOP_ID.test(id))
      )
        return {
          v: 1,
          state: 'enrolled',
          deviceId,
          seed,
          accountId,
          vaultUrl,
          desktops,
        };
    }
  } catch {
    // Reported below.
  }
  // Never read as "not connected": enrolling would then replace the key.
  return fail('key_store_unavailable');
}

const freshDevice = (code: string): PendingRecord => ({
  v: 1,
  state: 'pending',
  deviceId: randomUUID(),
  seed: randomBytes(SEED_BYTES).toString('base64url'),
  code,
});

const privateKeyOf = (record: StoredRecord): KeyObject => {
  const seed = Buffer.from(record.seed, 'base64url');
  try {
    return ed25519PrivateKey(seed);
  } finally {
    seed.fill(0);
  }
};

/**
 * Check what can be checked without the recovery code: the head's signature,
 * its account, and that both sealed records are the ones it signs. Whether the
 * account is the person's own is for the holder of the code to verify.
 */
function verifyRecords(value: unknown, accountId: string): VerifiedRecords {
  try {
    const { head, authorityRecord, recoveryRecord } =
      value as ServiceAccountRecords;
    const parsed = parseHead(head);
    const digestOf = (text: string) => {
      const bytes = Buffer.from(text, 'base64url');
      if (bytes.toString('base64url') !== text)
        throw new Error('not base64url');
      return Buffer.from(sha256(bytes)).toString('base64url');
    };
    const current = parsed.generations.find(
      ({ generation, keyId }) =>
        generation === parsed.current.generation &&
        keyId === parsed.current.keyId,
    );
    if (
      parsed.accountId === accountId &&
      digestOf(authorityRecord) === parsed.authorityRecordDigest &&
      digestOf(recoveryRecord) === current?.recoveryDigest
    )
      return {
        head: parsed,
        records: {
          head: serializeHead(parsed),
          authorityRecord,
          recoveryRecord,
        },
      };
  } catch {
    // Reported below.
  }
  return fail('records_invalid');
}

const sameRecords = (left: VerifiedRecords, right: VerifiedRecords) =>
  JSON.stringify(left.records) === JSON.stringify(right.records);

/** `next` comes later under the same authority and drops nothing of `held`. */
const supersedes = (next: VaultHead, held: VaultHead) =>
  next.authorityPublicKey === held.authorityPublicKey &&
  next.sequence > held.sequence &&
  containsState(next, held);

/** `definite`: the service itself said that it did not register the desktop. */
function desktopRefusal(response: ServiceResponse): {
  error: ServiceAccountError;
  definite: boolean;
} {
  const refused = (code: ServiceAccountErrorCode) => ({
    error: new ServiceAccountError(code),
    definite: true,
  });
  switch (errorCodeOf(response)) {
    case 'desktop_proof_invalid':
      return refused('desktop_refused');
    case 'desktop_unavailable':
      return refused('desktop_unavailable');
    case 'too_many_desktops':
      return refused('too_many_desktops');
    case 'feature_upgrade_required':
      return refused('not_included');
    default:
      return { error: refusalOf(response), definite: false };
  }
}

function interval(
  value: number | undefined,
  fallback: number,
  max = MAX_INTERVAL_MS,
): number {
  const chosen = value ?? fallback;
  if (!Number.isSafeInteger(chosen) || chosen < 1 || chosen > max)
    fail('invalid_config');
  return chosen;
}

/** Throws `invalid_config` for configuration it cannot work with. */
export function createServiceAccountClient(
  options: ServiceAccountClientOptions,
): ServiceAccountClient {
  const origin = serviceAccountOrigin(options.origin) ?? fail('invalid_config');
  const { keyStore, stateDirectory, tenantId } = options;
  const now = options.now ?? Date.now;
  const timeoutMs = interval(
    options.requestTimeoutMs,
    DEFAULT_TIMEOUT_MS,
    MAX_TIMEOUT_MS,
  );
  const refreshMs = interval(options.refreshIntervalMs, DEFAULT_REFRESH_MS);
  const retryMs = interval(options.retryIntervalMs, DEFAULT_RETRY_MS);
  const trustedKeys = new Map(
    options.trustedKeys instanceof Map
      ? options.trustedKeys
      : Object.entries(options.trustedKeys ?? {}),
  );
  const { gracePeriodMs } = options;
  if (typeof stateDirectory !== 'string' || !isAbsolute(stateDirectory))
    fail('invalid_config');
  try {
    // The cache is built once an account is known; bad keys must fail here.
    verifyDeviceEntitlementSnapshot('', {
      trustedKeys,
      gracePeriodMs,
      accountId: 'configuration',
      deviceId: 'check',
    });
  } catch {
    fail('invalid_config');
  }

  const request = createServiceTransport({
    origin,
    fetch: options.fetch,
    timeoutMs,
    now,
  });
  // One account per service: another origin never sees or replaces this one.
  const item = `service-account.${digest(origin)}`;

  // ---------- the stored device

  async function load(): Promise<StoredRecord | null> {
    let bytes: Uint8Array | null;
    try {
      bytes = await keyStore.get(item);
    } catch {
      return fail('key_store_unavailable');
    }
    return bytes === null ? null : parseStored(bytes);
  }

  async function loadEnrolled(): Promise<EnrolledRecord | null> {
    const record = await load();
    return record?.state === 'enrolled' ? record : null;
  }

  const connected = async () => (await loadEnrolled()) ?? fail('not_connected');

  async function save(record: StoredRecord): Promise<void> {
    const text = JSON.stringify(record);
    try {
      await keyStore.set(item, new Uint8Array(Buffer.from(text)));
    } catch {
      fail('key_store_unavailable');
    }
    // The service binds a code to this key, so it must really be kept.
    if (JSON.stringify(await load()) !== text) fail('key_store_unavailable');
  }

  async function forget(): Promise<void> {
    try {
      await keyStore.delete(item);
    } catch {
      fail('key_store_unavailable');
    }
  }

  let disconnects = 0;
  let changes: Promise<unknown> = Promise.resolve();
  /** One change of the stored device at a time, across processes too. */
  function exclusive<T>(change: () => Promise<T>): Promise<T> {
    const run = changes.then(async () => {
      let entered = false;
      try {
        return await withOperationLock(
          join(stateDirectory, `${item}.lock`),
          'service-account',
          () => {
            entered = true;
            return change();
          },
        );
      } catch (error) {
        if (entered) throw error;
        // Only a file system error has a code; a held lock has none.
        return fail(errorCode(error) ? 'state_unavailable' : 'busy');
      }
    });
    changes = run.catch(() => undefined);
    return run;
  }

  // ---------- requests as this device

  /** Reads the key again each time: nothing is signed after a disconnect. */
  async function send(
    record: EnrolledRecord,
    method: ServiceRequest['method'],
    path: string,
    maxResponseBytes: number,
    extra: { body?: string; signal?: AbortSignal } = {},
  ): Promise<ServiceResponse> {
    const { accountId, deviceId } = record;
    return request({
      method,
      path,
      maxResponseBytes,
      ...extra,
      device: { accountId, deviceId, privateKey: await keyOf(record) },
    });
  }

  async function keyOf({ deviceId }: EnrolledRecord): Promise<KeyObject> {
    const before = disconnects;
    const current = await connected();
    // A read that began before a disconnect may still return the old key.
    if (current.deviceId !== deviceId || disconnects !== before)
      fail('not_connected');
    return privateKeyOf(current);
  }

  // ---------- enrolment

  async function sendEnrolment(
    record: PendingRecord,
    replaced = false,
  ): Promise<void> {
    const response = await request({
      method: 'POST',
      path: '/account/v1/enrol',
      maxResponseBytes: SMALL_RESPONSE_BYTES,
      body: JSON.stringify({
        code: record.code,
        deviceId: record.deviceId,
        publicKey: rawPublicKey(privateKeyOf(record)),
      }),
    });
    if (!isSuccess(response)) {
      // Only the service's own words end an enrolment; a proxy's page does not.
      switch (errorCodeOf(response)) {
        case 'enrolment_refused':
        case 'invalid_enrolment':
          await forget();
          return fail('code_refused');
        case 'device_conflict': {
          // This id cannot be used any more; the code was not spent on it.
          const next = freshDevice(record.code);
          await save(next);
          return replaced ? fail('device_conflict') : sendEnrolment(next, true);
        }
        default:
          throw refusalOf(response);
      }
    }
    const { accountId, deviceId, vaultUrl } = jsonBody(response);
    const vault = serviceAccountOrigin(vaultUrl);
    if (
      typeof accountId !== 'string' ||
      !SERVICE_ID.test(accountId) ||
      deviceId !== record.deviceId ||
      vault === undefined
    )
      return fail('protocol');
    await save({
      v: 1,
      state: 'enrolled',
      deviceId: record.deviceId,
      seed: record.seed,
      accountId,
      vaultUrl: vault,
      desktops: [],
    });
  }

  async function enrolled(change: () => Promise<void>) {
    await exclusive(change);
    problem = null;
    // One that began before there was an account knows nothing of it.
    await refreshing;
    await refresh();
    return status();
  }

  // ---------- the entitlement

  let problem: ServiceAccountStatus['problem'] = null;
  let refreshing: Promise<boolean> | undefined;
  let refreshAbort: AbortController | undefined;
  let held: { path: string; cache: DeviceEntitlementCache } | null = null;

  const cachePath = ({ accountId, deviceId }: EnrolledRecord) =>
    join(
      stateDirectory,
      `service-account-${digest([origin, accountId, deviceId].join('\n'))}.json`,
    );

  /** One cache per account: two would contend for its lock. */
  function cacheOf(record: EnrolledRecord): DeviceEntitlementCache {
    const path = cachePath(record);
    if (held?.path !== path) {
      const { accountId, deviceId } = record;
      held = {
        path,
        cache: new DeviceEntitlementCache({
          filePath: path,
          trustedKeys,
          accountId,
          deviceId,
          gracePeriodMs,
          now,
          // The request's own limit ends first and says why.
          refreshTimeoutMs: timeoutMs + 1000,
          transport: async ({ signal }) => {
            try {
              const response = await send(
                record,
                'GET',
                '/account/v1/entitlements',
                SNAPSHOT_RESPONSE_BYTES,
                {
                  signal: refreshAbort
                    ? AbortSignal.any([signal, refreshAbort.signal])
                    : signal,
                },
              );
              if (!isSuccess(response)) throw refusalOf(response);
              return response.text;
            } catch (error) {
              problem =
                error instanceof ServiceAccountError
                  ? error.code
                  : 'unavailable';
              throw error;
            }
          },
        }),
      };
    }
    return held.cache;
  }

  async function refreshOnce(): Promise<boolean> {
    let next: number | undefined = retryMs;
    try {
      const record = await loadEnrolled();
      if (!record) {
        next = undefined;
        return false;
      }
      const { accepted, reason } = await cacheOf(record).refresh();
      if (accepted) {
        problem = null;
        next = refreshMs;
      } else if (reason === 'storage_failed') {
        problem = 'state_unavailable';
      } else if (reason !== 'transport_failed') {
        problem = 'entitlement_rejected';
      }
      return accepted;
    } catch (error) {
      problem =
        error instanceof ServiceAccountError ? error.code : 'unavailable';
      return false;
    } finally {
      schedule(next);
    }
  }

  function refresh(): Promise<boolean> {
    if (!refreshing) {
      refreshAbort = new AbortController();
      refreshing = refreshOnce().finally(() => {
        refreshing = undefined;
      });
    }
    return refreshing;
  }

  let unregister: (() => void) | undefined;
  let timer: NodeJS.Timeout | undefined;

  /** The next refresh; none while stopped or while nobody is enrolled. */
  function schedule(delay: number | undefined): void {
    clearTimeout(timer);
    timer = undefined;
    if (!unregister || delay === undefined) return;
    timer = setTimeout(() => void refresh(), delay);
    timer.unref();
  }

  const grants: DeviceEntitlementGrantSource = {
    async getGrants(tenant) {
      try {
        const record = await loadEnrolled();
        return record
          ? await cacheOf(record).grantSource({ tenantId }).getGrants(tenant)
          : null;
      } catch {
        return null;
      }
    },
  };

  async function status(featureKey?: string): Promise<ServiceAccountStatus> {
    const record = await load();
    if (record?.state !== 'enrolled')
      return {
        state: 'not_connected',
        enrolmentPending: record !== null,
        featureKeys: [],
        validUntil: null,
        problem: null,
        vaultUrl: null,
      };
    const answer = await cacheOf(record).status();
    const { featureKeys } = answer;
    const included = featureKey
      ? featureKeys.includes(featureKey)
      : featureKeys.length > 0;
    const counts = answer.tier === 'entitled';
    return {
      state: !counts ? 'unreachable' : included ? 'connected' : 'not_included',
      enrolmentPending: false,
      featureKeys,
      validUntil: counts ? (answer.graceEndsAt ?? null) : null,
      problem,
      vaultUrl: record.vaultUrl,
    };
  }

  // ---------- desktops

  /** Whether the account held it. Throws unless the service itself said so. */
  async function release(
    record: EnrolledRecord,
    desktopId: string,
    signal?: AbortSignal,
  ): Promise<boolean> {
    const response = await send(
      record,
      'DELETE',
      `/account/v1/desktops/${desktopId}`,
      SMALL_RESPONSE_BYTES,
      { signal },
    );
    if (response.status === 204) return true;
    // The service sends no body here; a proxy's error page has one.
    if (response.status === 404 && response.text === '') return false;
    throw refusalOf(response);
  }

  async function releaseAll(
    record: StoredRecord | null,
  ): Promise<ServiceAccountDisconnect['desktop']> {
    if (record?.state !== 'enrolled' || record.desktops.length === 0)
      return 'none';
    const signal = AbortSignal.timeout(RELEASE_TIMEOUT_MS);
    const results = await Promise.allSettled(
      record.desktops.map((id) => release(record, id, signal)),
    );
    return results.every(({ status }) => status === 'fulfilled')
      ? 'released'
      : 'unconfirmed';
  }

  const withoutDesktop = (record: EnrolledRecord, desktopId: string) => ({
    ...record,
    desktops: record.desktops.filter((id) => id !== desktopId),
  });

  // ---------- the account records

  async function accountDevice(accountId: string): Promise<EnrolledRecord> {
    const record = await connected();
    return record.accountId === accountId ? record : fail('wrong_account');
  }

  async function fetchRecords(
    record: EnrolledRecord,
  ): Promise<{ verified: VerifiedRecords; revision: number } | undefined> {
    const response = await send(
      record,
      'GET',
      RECORDS_PATH,
      MAX_SERVICE_RECORDS_BYTES + SMALL_RESPONSE_BYTES,
    );
    if (!isSuccess(response)) {
      // Any other 404 is not this service saying that the account is new.
      if (response.status === 404 && errorCodeOf(response) === 'no_records')
        return undefined;
      throw refusalOf(response);
    }
    const { records, revision } = jsonBody(response);
    if (!Number.isSafeInteger(revision) || (revision as number) < 1)
      return fail('protocol');
    return {
      verified: verifyRecords(records, record.accountId),
      revision: revision as number,
    };
  }

  // ---------- what a product uses

  return {
    enrol: (code) =>
      enrolled(async () => {
        const typed = typeof code === 'string' ? code.trim() : '';
        if (!CODE.test(typed)) fail('invalid_code');
        let record = await load();
        if (record?.state === 'enrolled') return fail('already_connected');
        if (!record || looseCode(record.code) !== looseCode(typed)) {
          record = freshDevice(typed);
          await save(record);
        }
        return sendEnrolment(record);
      }),

    resumeEnrolment: () =>
      enrolled(async () => {
        const record = (await load()) ?? fail('not_connected');
        if (record.state === 'pending') await sendEnrolment(record);
      }),

    disconnect: () =>
      exclusive(async () => {
        const record = await load().catch(() => undefined);
        // While this device can still sign. An unreadable key cannot.
        const desktop =
          record === undefined ? 'unconfirmed' : await releaseAll(record);
        await forget();
        disconnects += 1;
        schedule(undefined);
        refreshAbort?.abort();
        await refreshing;
        problem = null;
        held = null;
        if (record?.state !== 'enrolled') return { desktop };
        // The key is gone, so these are only clutter: never a failure.
        const path = cachePath(record);
        for (const name of [path, `${path}.watermark`, `${path}.lock`])
          await rm(name, { recursive: true, force: true }).catch(
            () => undefined,
          );
        return { desktop };
      }),

    status,

    async signer() {
      const record = await loadEnrolled();
      if (!record) return undefined;
      const { accountId, deviceId } = record;
      return {
        accountId,
        deviceId,
        sign: async (message) =>
          new Uint8Array(signBytes(null, message, await keyOf(record))),
      };
    },

    async readRecords(accountId) {
      const found = await fetchRecords(await accountDevice(accountId));
      return found?.verified.records;
    },

    async publishRecords(accountId, records) {
      const record = await accountDevice(accountId);
      const next = verifyRecords(records, accountId);
      const current = await fetchRecords(record);
      if (current) {
        if (sameRecords(current.verified, next)) return;
        if (!supersedes(next.head, current.verified.head))
          fail('records_conflict');
      }
      const body = JSON.stringify({
        records: next.records,
        baseRevision: current?.revision ?? 0,
      });
      if (Buffer.byteLength(body) > MAX_SERVICE_RECORDS_BYTES)
        fail('records_too_large');
      const response = await send(
        record,
        'PUT',
        RECORDS_PATH,
        SMALL_RESPONSE_BYTES,
        { body },
      );
      if (isSuccess(response)) return;
      if (response.status === 413) fail('records_too_large');
      if (response.status !== 409) throw refusalOf(response);
      // Someone published in between. Fine only if it was this very state.
      const winner = await fetchRecords(record);
      if (!winner || !sameRecords(winner.verified, next))
        fail('records_conflict');
    },

    entitlements: { status: () => status() },

    refresh,

    async registerDesktop(key) {
      const record = await connected();
      const { desktopId, publicKey } = key;
      const known = desktopKey(publicKey);
      if (known?.desktopId !== desktopId) fail('desktop_key_invalid');
      const claim = desktopClaim(origin, record.accountId, desktopId);
      let signature: Uint8Array;
      try {
        signature = await key.sign(claim);
        if (!verify(null, claim, (known as { key: KeyObject }).key, signature))
          throw new Error('another key');
      } catch {
        return fail('desktop_key_invalid');
      }
      await exclusive(async () => {
        const current = await connected();
        if (current.deviceId !== record.deviceId) fail('not_connected');
        const added = !current.desktops.includes(desktopId);
        // Saved first: the service may register it and the answer be lost.
        if (added)
          await save({
            ...current,
            desktops: [...current.desktops, desktopId],
          });
        const response = await send(
          current,
          'PUT',
          `/account/v1/desktops/${desktopId}`,
          SMALL_RESPONSE_BYTES,
          {
            body: JSON.stringify({
              publicKey,
              signature: Buffer.from(signature).toString('base64url'),
            }),
          },
        );
        if (isSuccess(response)) return;
        const refusal = desktopRefusal(response);
        if (added && refusal.definite)
          await save(withoutDesktop(current, desktopId));
        throw refusal.error;
      });
    },

    async releaseDesktop(desktopId) {
      if (!DESKTOP_ID.test(desktopId)) fail('desktop_key_invalid');
      return exclusive(async () => {
        const record = await connected();
        const released = await release(record, desktopId);
        if (record.desktops.includes(desktopId))
          await save(withoutDesktop(record, desktopId));
        return released;
      });
    },

    start() {
      if (unregister) return;
      unregister = registerDeviceEntitlementGrantSource(grants);
      void refresh();
    },

    stop() {
      unregister?.();
      unregister = undefined;
      schedule(undefined);
    },
  };
}
