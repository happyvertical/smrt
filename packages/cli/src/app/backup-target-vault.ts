/**
 * Vault relay backup target (#4804): a client for the blind snapshot relay
 * (`packages/vault-relay`, protocol `smrt-vault-relay-v1`).
 *
 * - Every request is signed by a device signer supplied through the
 *   {@link VaultDeviceSigner} seam; the private key never enters this module.
 * - Upload is a chunked stream: begin (reserves quota), one `PUT` per chunk
 *   (each retried, which the relay treats idempotently), then commit, which is
 *   the only step that publishes. Any earlier failure aborts the upload, so no
 *   partial snapshot is ever listed.
 * - The cached device entitlement must grant `backup.vault` before anything is
 *   sent. That check is a courtesy; the relay enforces the same gate on every
 *   route from server-side grants.
 * - Publishing is fenced by the primary-writer lease (#4805). The target
 *   acquires the lease at this installation's recorded vault position
 *   (`vault-sync.json` in the private state root) through
 *   {@link VaultLeaseKeeper}, sends the holder's fencing token with `begin`,
 *   renews before commit, and records the published sequence only after the
 *   relay confirms the commit. A device that is behind the account, or whose
 *   lease was lost or taken, is refused with `must_restore_first` and
 *   publishes nothing: restore first (`smrt app restore-latest`).
 * - The relay is not trusted to be honest: every response is checked against
 *   what was asked (sequence, sizes, digests, ordering) and a download is
 *   verified chunk by chunk and as a whole, and its clear header must carry the
 *   requested sequence. A mismatch is a `protocol` or `integrity` failure,
 *   never data. The ciphertext's own authenticated context (account, device,
 *   sequence) is checked again when a snapshot is decrypted.
 */

import { createHash, randomBytes } from 'node:crypto';
import { rmSync } from 'node:fs';
import { open, rm } from 'node:fs/promises';
import { isAbsolute, join } from 'node:path';
import {
  activeVaultKeeper,
  markVaultWritesPending,
  pinVaultPosition,
  readPrivateFileBounded,
  VaultLeaseClient,
  VaultLeaseError,
  VaultLeaseKeeper,
  type VaultLeaseState,
  type VaultLeaseTimers,
  type VaultLineageEntry,
  type VaultRelayTransport,
  vaultSyncFor,
  writePrivateFileAtomicSync,
  writeVaultSyncRecord,
} from '@happyvertical/smrt-app-runtime';
import {
  type BackupObject,
  type BackupPutRequest,
  type BackupTarget,
  BackupTargetError,
  parseBufferedSnapshotHeader,
  rechunk,
  verifiedCiphertext,
} from './backup-targets.js';
import type {
  VaultAccountTrust,
  VaultRestoreProvider,
} from './restore-latest.js';
import {
  openSnapshotManifest,
  SNAPSHOT_HEADER_BYTES,
  type SnapshotByteSource,
  type SnapshotKeyProvider,
} from './snapshot-framing.js';
import { snapshotHead } from './vault-head.js';

/** Feature key the relay gates every route on. */
export const VAULT_FEATURE_KEY = 'backup.vault';
/**
 * The relay's refusal of a write once `backup.vault` lapsed (with HTTP 402).
 * Any 402 is read as this, so a new write-refusal code still says so.
 */
export const VAULT_LAPSED_ERROR_CODE = 'entitlement_lapsed';
/**
 * The upload this installation began and has not finished. A process killed
 * mid-upload leaves it pending at the head, where the relay refuses every
 * lease (this device's too) until it expires, so the next run removes it.
 */
export const VAULT_PENDING_UPLOAD_FILE = 'vault-upload.json';
/** Uploads this process is sending right now; never removed as abandoned. */
const uploadsInFlight = new Set<string>();
/** Longest single wait a relay `Retry-After` is honoured for. */
const MAX_RETRY_AFTER_SECONDS = 60;
/** Signature protocol tag the relay verifies. */
export const VAULT_SIGNATURE_PROTOCOL = 'smrt-vault-relay-v1';
/** Default plaintext-independent upload chunk size (below the relay default cap). */
export const DEFAULT_VAULT_CHUNK_BYTES = 4 * 1024 * 1024;

const JSON_LIMIT_BYTES = 256 * 1024;
const LIST_LIMIT_BYTES = 4 * 1024 * 1024;
const MAX_LISTED = 10_000;
/** Chunk bounds: the relay's own ceiling, and the smallest useful chunk. */
const MIN_CHUNK_BYTES = 1024;
const MAX_CHUNK_BYTES = 64 * 1024 * 1024;
const MAX_CHUNK_COUNT = 999_999;
const SHA256_HEX = /^[0-9a-f]{64}$/;
const IDENTIFIER = /^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/;
const UPLOAD_ID =
  /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const OBJECT_ID = /^[1-9][0-9]{0,15}$/;
const EMPTY_SHA256 = createHash('sha256').digest('hex');

const UPGRADE_MESSAGE =
  'Vault backups need the Vault plan (feature backup.vault), which this installation does not have. Upgrade to enable them, or back up to a local file or your own Google Drive.';

const LAPSED_MESSAGE =
  'The vault subscription has lapsed, so new backups are refused; nothing was published. Renew the subscription to back up again. Your existing snapshots can still be listed and restored until the retention period after the lapse ends (smrt app restore-latest).';
const RETENTION_EXPIRED_MESSAGE =
  'The vault subscription lapsed and its retention period has ended, so the relay no longer serves this account. Renew the subscription and contact your administrator to ask whether the snapshots still exist.';

const RESTORE_MESSAGE =
  'This device is behind the vault account, or no longer holds its writer lease; nothing was published. Restore the latest snapshot (smrt app restore-latest) before backing up to the vault.';
const LEASE_HELD_MESSAGE =
  'Another device is writing to this vault account, or is publishing a snapshot; try again shortly.';
const SUPERSEDED_MESSAGE =
  'The relay reports that this vault account was replaced by a new one, so nothing was published or restored. If you did not start a vault restart, check the account with your administrator; nothing on this device was changed.';
export const STALE_SEQUENCE_MESSAGE =
  'The vault already holds a newer snapshot than this one; restore it before backing up from this device.';
const LEASE_LOST_MESSAGE =
  'This device no longer holds the vault writer lease; nothing was published. Restore the latest snapshot (smrt app restore-latest) before backing up to the vault.';

/** The stable failure for a lease the keeper could not hold. */
function leaseBackupError(
  state: VaultLeaseState,
  failure: VaultLeaseError | undefined,
): BackupTargetError {
  switch (failure?.code ?? state) {
    case 'must_restore_first':
    case 'must-restore':
      return new BackupTargetError('must_restore_first', RESTORE_MESSAGE);
    case 'lease_held':
    case 'publish_in_progress':
    case 'held-elsewhere':
      return new BackupTargetError('lease_held', LEASE_HELD_MESSAGE);
    case 'lease_lost':
    case 'vault_lease_lost':
    case 'lost':
    case 'stopped':
      return new BackupTargetError('lease_lost', LEASE_LOST_MESSAGE);
    case 'account_superseded':
    case 'superseded':
      return new BackupTargetError('account_superseded', SUPERSEDED_MESSAGE);
    default:
      return new BackupTargetError(
        'unavailable',
        'The vault relay could not grant the writer lease.',
      );
  }
}

/**
 * Device identity and signing, held by the vault key lifecycle (#4785) or the
 * embedding host. `sign` returns the raw 64-byte Ed25519 signature of the
 * message; the key itself stays with its custodian.
 */
export interface VaultDeviceSigner {
  readonly accountId: string;
  readonly deviceId: string;
  sign(message: Uint8Array): Promise<Uint8Array>;
}

/** The slice of the device entitlement cache this target reads. */
export interface VaultEntitlementSource {
  status(): Promise<{ featureKeys: readonly string[] }>;
}

/** Options for {@link VaultRelayBackupTarget}. */
export interface VaultRelayBackupTargetOptions {
  name: string;
  /** Relay origin: `https://…`, or `http://` on a loopback host only. */
  url: string;
  signer: () => Promise<VaultDeviceSigner | undefined>;
  /**
   * Private state root that holds this installation's vault position
   * (`vault-sync.json`). Every publish needs the writer lease, and the lease
   * is acquired at, and advances, that position.
   */
  stateRoot: string;
  entitlements?: VaultEntitlementSource;
  /**
   * Revoked devices and the key-generation floor of the adopted account head,
   * for `restoreProvider()` (`snapshotAccountTrustFromLifecycle`). Without it
   * restore-latest fails closed.
   */
  accountTrust?: () => Promise<VaultAccountTrust>;
  fetch?: typeof fetch;
  /** Monotonic clock for lease deadlines. Default `performance.now()`. */
  leaseMonotonicNow?: () => number;
  /** Timer seam for lease renewal. Default unref'd `setTimeout`. */
  leaseTimers?: VaultLeaseTimers;
  /** Upload chunk size. Default 4 MiB. */
  chunkBytes?: number;
  /** Attempts per retryable request. Default 3. */
  attempts?: number;
  /** Base backoff between attempts. Default 500 ms. */
  retryDelayMs?: number;
  /** Per-request timeout. Default 120 s. */
  requestTimeoutMs?: number;
  now?: () => number;
  sleep?: (milliseconds: number) => Promise<void>;
}

/** Validate and normalize a relay URL to its origin. */
export function normalizeRelayUrl(value: unknown): string {
  let url: URL;
  try {
    url = new URL(String(value));
  } catch {
    throw new BackupTargetError('invalid_config', 'The relay URL is invalid.');
  }
  const loopback =
    url.hostname === 'localhost' ||
    url.hostname === '127.0.0.1' ||
    url.hostname === '[::1]';
  if (
    (url.protocol !== 'https:' && !(url.protocol === 'http:' && loopback)) ||
    url.username ||
    url.password ||
    url.search ||
    url.hash ||
    (url.pathname !== '/' && url.pathname !== '')
  ) {
    throw new BackupTargetError(
      'invalid_config',
      'The relay URL must be an https origin (http only for localhost) with no path, query or credentials.',
    );
  }
  return url.origin;
}

interface SnapshotView {
  sequence: number;
  byteSize: number;
  chunkSize: number;
  chunkCount: number;
  sha256: string;
  committedAt: Date;
}

function processAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === 'EPERM';
  }
}

function protocolError(): BackupTargetError {
  return new BackupTargetError(
    'protocol',
    'The vault relay sent a response that does not match the request; it was ignored.',
  );
}

function positiveSafeInteger(value: unknown): number {
  if (!Number.isSafeInteger(value) || (value as number) < 1) {
    throw protocolError();
  }
  return value as number;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function parseSnapshotView(value: unknown): SnapshotView {
  if (!isRecord(value)) throw protocolError();
  const sequence = positiveSafeInteger(value.sequence);
  const byteSize = positiveSafeInteger(value.byteSize);
  const chunkSize = positiveSafeInteger(value.chunkSize);
  const chunkCount = positiveSafeInteger(value.chunkCount);
  // A hostile record must not make the client buffer or request without
  // bound, and every real snapshot holds at least its clear header.
  if (
    byteSize <= SNAPSHOT_HEADER_BYTES ||
    chunkSize < MIN_CHUNK_BYTES ||
    chunkSize > MAX_CHUNK_BYTES ||
    chunkCount > MAX_CHUNK_COUNT ||
    chunkCount !== Math.ceil(byteSize / chunkSize) ||
    typeof value.sha256 !== 'string' ||
    !SHA256_HEX.test(value.sha256) ||
    typeof value.committedAt !== 'string'
  ) {
    throw protocolError();
  }
  const committedAt = new Date(value.committedAt);
  if (Number.isNaN(committedAt.getTime())) throw protocolError();
  return {
    sequence,
    byteSize,
    chunkSize,
    chunkCount,
    sha256: value.sha256,
    committedAt,
  };
}

function expectedChunkBytes(view: SnapshotView, index: number): number {
  return index < view.chunkCount - 1
    ? view.chunkSize
    : view.byteSize - view.chunkSize * (view.chunkCount - 1);
}

async function readBounded(
  response: Response,
  limit: number,
): Promise<Uint8Array> {
  const declared = response.headers.get('content-length');
  if (declared !== null && Number(declared) > limit) throw protocolError();
  if (!response.body) return new Uint8Array();
  const reader = response.body.getReader();
  const parts: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.length;
    if (total > limit) {
      await reader.cancel().catch(() => undefined);
      throw protocolError();
    }
    parts.push(value);
  }
  return Buffer.concat(parts, total);
}

async function readJson(
  response: Response,
  limit = JSON_LIMIT_BYTES,
): Promise<unknown> {
  const bytes = await readBounded(response, limit);
  try {
    return JSON.parse(Buffer.from(bytes).toString('utf8'));
  } catch {
    throw protocolError();
  }
}

/** Stores snapshots on the blind vault relay. */
export class VaultRelayBackupTarget implements BackupTarget {
  readonly kind = 'vault' as const;
  readonly name: string;
  readonly #origin: string;
  readonly #signer: () => Promise<VaultDeviceSigner | undefined>;
  readonly #entitlements?: VaultEntitlementSource;
  readonly #fetch: typeof fetch;
  readonly #chunkBytes: number;
  readonly #attempts: number;
  readonly #retryDelayMs: number;
  readonly #timeoutMs: number;
  readonly #now: () => number;
  readonly #sleep: (milliseconds: number) => Promise<void>;
  readonly #stateRoot: string;
  readonly #leaseMonotonicNow?: () => number;
  readonly #leaseTimers?: VaultLeaseTimers;
  readonly #accountTrust?: () => Promise<VaultAccountTrust>;
  #keeper: VaultLeaseKeeper | undefined;
  /** The keeper belongs to the running app: never stop it here. */
  #borrowed = false;

  constructor(options: VaultRelayBackupTargetOptions) {
    this.name = options.name;
    this.#stateRoot = options.stateRoot;
    this.#leaseMonotonicNow = options.leaseMonotonicNow;
    this.#leaseTimers = options.leaseTimers;
    this.#accountTrust = options.accountTrust;
    this.#origin = normalizeRelayUrl(options.url);
    this.#signer = options.signer;
    this.#entitlements = options.entitlements;
    this.#fetch = options.fetch ?? globalThis.fetch.bind(globalThis);
    this.#chunkBytes = options.chunkBytes ?? DEFAULT_VAULT_CHUNK_BYTES;
    this.#attempts = options.attempts ?? 3;
    this.#retryDelayMs = options.retryDelayMs ?? 500;
    this.#timeoutMs = options.requestTimeoutMs ?? 120_000;
    this.#now = options.now ?? Date.now;
    this.#sleep =
      options.sleep ??
      ((milliseconds) =>
        new Promise((resolve) => setTimeout(resolve, milliseconds)));
    if (
      !Number.isSafeInteger(this.#chunkBytes) ||
      this.#chunkBytes < MIN_CHUNK_BYTES ||
      this.#chunkBytes > MAX_CHUNK_BYTES ||
      this.#attempts < 1 ||
      typeof this.#stateRoot !== 'string' ||
      !isAbsolute(this.#stateRoot)
    ) {
      throw new BackupTargetError(
        'invalid_config',
        'The vault chunk size, attempt count or state root is invalid.',
      );
    }
  }

  // Authorization ------------------------------------------------------------

  async #requireEntitlement(): Promise<void> {
    let granted = false;
    try {
      const status = await this.#entitlements?.status();
      granted = status?.featureKeys.includes(VAULT_FEATURE_KEY) === true;
    } catch {
      granted = false;
    }
    if (!granted) {
      throw new BackupTargetError('entitlement_required', UPGRADE_MESSAGE);
    }
  }

  async #deviceSigner(): Promise<VaultDeviceSigner> {
    let signer: VaultDeviceSigner | undefined;
    try {
      signer = await this.#signer();
    } catch {
      signer = undefined;
    }
    if (
      !signer ||
      !IDENTIFIER.test(signer.accountId) ||
      !IDENTIFIER.test(signer.deviceId)
    ) {
      throw new BackupTargetError(
        'credentials_unavailable',
        'No vault device identity is available on this installation.',
      );
    }
    return signer;
  }

  async preflight(): Promise<void> {
    await this.#requireEntitlement();
    await this.#deviceSigner();
    // Fail before a snapshot is sealed: a device that is behind the account
    // or shut out by another writer learns it here, not after the upload.
    await this.#holdLease();
  }

  /** Release the writer lease taken by {@link preflight}, if any. */
  async close(): Promise<void> {
    const keeper = this.#keeper;
    this.#keeper = undefined;
    const borrowed = this.#borrowed;
    this.#borrowed = false;
    if (!borrowed) await keeper?.stop().catch(() => undefined);
  }

  // Writer lease -------------------------------------------------------------

  /** The relay's lease routes over this target's signed requests. */
  #leaseTransport(
    onFailure: (failure: BackupTargetError) => void,
  ): VaultRelayTransport {
    return {
      send: async (method, path, body) => {
        try {
          const response = await this.#request(
            method,
            path,
            body ? Buffer.from(JSON.stringify(body), 'utf8') : undefined,
          );
          if (
            response.status === 401 ||
            response.status === 402 ||
            response.status === 403 ||
            response.status === 410
          ) {
            throw await this.#failure(response);
          }
          let parsed: unknown;
          if (response.status !== 204) {
            try {
              parsed = await readJson(response);
            } catch {
              parsed = undefined;
            }
          }
          return { status: response.status, body: parsed };
        } catch (error) {
          if (error instanceof BackupTargetError) {
            onFailure(error);
            throw error;
          }
          // A network failure is not a lease decision: the keeper keeps a
          // held lease through a failed renewal until its local deadline.
          throw new VaultLeaseError('relay_error');
        }
      },
    };
  }

  /**
   * Hold the writer lease at this installation's vault position, reusing the
   * one a previous call took while it is still writable.
   */
  async #holdLease(): Promise<VaultLeaseKeeper> {
    const existing = this.#keeper;
    if (existing) {
      if (existing.writable() && (await existing.renew()) === 'held') {
        return existing;
      }
      await this.close();
    }
    const signer = await this.#deviceSigner();
    await this.#abortAbandonedUpload(signer.accountId);
    // A running app in this process already holds the lease; a second grant
    // would fence it (and its retry would fence this upload).
    const running = activeVaultKeeper(this.#stateRoot, signer.accountId);
    if (running) {
      const held = running.writable()
        ? await running.renew()
        : await running.start();
      if (held !== 'held') throw leaseBackupError(held, undefined);
      this.#keeper = running;
      this.#borrowed = true;
      return running;
    }
    let transportFailure: BackupTargetError | undefined;
    let leaseFailure: VaultLeaseError | undefined;
    const keeper = new VaultLeaseKeeper({
      client: new VaultLeaseClient(
        this.#leaseTransport((failure) => {
          transportFailure = failure;
        }),
      ),
      stateRoot: this.#stateRoot,
      accountId: signer.accountId,
      monotonicNow: this.#leaseMonotonicNow,
      timers: this.#leaseTimers,
      onChange: (_state, error) => {
        leaseFailure = error;
      },
    });
    let state: VaultLeaseState;
    try {
      state = await keeper.start();
    } catch {
      throw new BackupTargetError(
        'unavailable',
        'The vault position of this installation could not be recorded.',
      );
    }
    if (state !== 'held') {
      await keeper.stop().catch(() => undefined);
      throw transportFailure ?? leaseBackupError(state, leaseFailure);
    }
    this.#keeper = keeper;
    return keeper;
  }

  async #abortAbandonedUpload(accountId: string): Promise<void> {
    let record: { accountId?: unknown; uploadId?: unknown; pid?: unknown };
    try {
      const bytes = await readPrivateFileBounded(
        join(this.#stateRoot, VAULT_PENDING_UPLOAD_FILE),
        1024,
      );
      if (!bytes) return;
      record = JSON.parse(Buffer.from(bytes).toString('utf8'));
    } catch {
      return;
    }
    const { uploadId, pid } = record;
    if (
      record.accountId !== accountId ||
      typeof uploadId !== 'string' ||
      !UPLOAD_ID.test(uploadId) ||
      uploadsInFlight.has(uploadId) ||
      // Another live process of this installation may still be sending it.
      (typeof pid === 'number' && pid !== process.pid && processAlive(pid))
    ) {
      return;
    }
    await this.#abort(uploadId);
  }

  #recordPendingUpload(accountId: string, uploadId: string): void {
    try {
      writePrivateFileAtomicSync(
        join(this.#stateRoot, VAULT_PENDING_UPLOAD_FILE),
        `${JSON.stringify({ accountId, uploadId, pid: process.pid })}\n`,
      );
    } catch {
      // Without the record an abandoned upload waits out its expiry.
    }
  }

  #forgetPendingUpload(): void {
    rmSync(join(this.#stateRoot, VAULT_PENDING_UPLOAD_FILE), { force: true });
  }

  // Transport ----------------------------------------------------------------

  /**
   * The relay refuses `429`, and `503 server_busy`, before doing anything and
   * says when to come back, so every route (writes included) waits and sends
   * again, a bounded number of times. A longer wait than the cap is left to
   * the next scheduled run.
   */
  async #request(
    method: string,
    path: string,
    body?: Uint8Array,
  ): Promise<Response> {
    for (let attempt = 1; ; attempt += 1) {
      const response = await this.#send(method, path, body);
      if (!VaultRelayBackupTarget.#throttled(response)) return response;
      const seconds = Number(response.headers.get('retry-after'));
      if (
        attempt >= this.#attempts ||
        !Number.isFinite(seconds) ||
        seconds < 0 ||
        seconds > MAX_RETRY_AFTER_SECONDS
      ) {
        return response;
      }
      await this.#sleep(seconds * 1000);
    }
  }

  static #throttled(response: Response): boolean {
    return (
      (response.status === 429 || response.status === 503) &&
      response.headers.has('retry-after')
    );
  }

  /** One signed request. */
  async #send(
    method: string,
    path: string,
    body?: Uint8Array,
  ): Promise<Response> {
    const signer = await this.#deviceSigner();
    const bytes = body ?? new Uint8Array();
    const contentSha256 = body
      ? createHash('sha256').update(body).digest('hex')
      : EMPTY_SHA256;
    const timestamp = this.#now();
    const nonce = randomBytes(18).toString('base64url');
    const canonical = Buffer.from(
      [
        VAULT_SIGNATURE_PROTOCOL,
        method.toUpperCase(),
        path,
        signer.accountId,
        signer.deviceId,
        String(timestamp),
        nonce,
        contentSha256,
      ].join('\n'),
      'utf8',
    );
    let signature: Uint8Array;
    try {
      signature = await signer.sign(canonical);
    } catch {
      throw new BackupTargetError(
        'credentials_unavailable',
        'The vault device key could not sign the request.',
      );
    }
    if (signature.length !== 64) {
      throw new BackupTargetError(
        'credentials_unavailable',
        'The vault device key returned an invalid signature.',
      );
    }
    const headers: Record<string, string> = {
      'x-vault-account': signer.accountId,
      'x-vault-device': signer.deviceId,
      'x-vault-timestamp': String(timestamp),
      'x-vault-nonce': nonce,
      'x-vault-content-sha256': contentSha256,
      'x-vault-signature': Buffer.from(signature).toString('base64url'),
    };
    if (body) {
      headers['content-length'] = String(bytes.length);
      headers['content-type'] =
        method === 'POST' ? 'application/json' : 'application/octet-stream';
    }
    return this.#fetch(`${this.#origin}${path}`, {
      method,
      headers,
      ...(body ? { body: Buffer.from(bytes) } : {}),
      redirect: 'error',
      signal: AbortSignal.timeout(this.#timeoutMs),
    });
  }

  /** Map a non-success response to a stable, fixed-text failure. */
  async #failure(response: Response): Promise<BackupTargetError> {
    let detail: Record<string, unknown> = {};
    try {
      const parsed = await readJson(response);
      if (isRecord(parsed)) detail = parsed;
    } catch {
      detail = {};
    }
    // Feature denials carry a stable `code` and put prose in `error`; the
    // relay's own errors carry the stable code in `error`.
    const code =
      typeof detail.code === 'string'
        ? detail.code
        : typeof detail.error === 'string'
          ? detail.error
          : '';
    if (response.status === 401) {
      return new BackupTargetError(
        'unauthorized',
        'The vault relay did not accept this device (unknown or revoked device, or the clock is off).',
      );
    }
    if (response.status === 403) {
      return code === 'feature_upgrade_required' || code === 'feature_disabled'
        ? new BackupTargetError('entitlement_required', UPGRADE_MESSAGE)
        : new BackupTargetError(
            'unauthorized',
            'The vault relay refused this device.',
          );
    }
    // A lapsed subscription refuses writes only (402); restore keeps working
    // until the retention window ends, then reads answer 410.
    if (response.status === 402 || code === VAULT_LAPSED_ERROR_CODE) {
      return new BackupTargetError('subscription_lapsed', LAPSED_MESSAGE);
    }
    if (response.status === 410 && code === 'retention_expired') {
      return new BackupTargetError(
        'retention_expired',
        RETENTION_EXPIRED_MESSAGE,
      );
    }
    if (response.status === 413 && code === 'quota_exceeded') {
      return new BackupTargetError(
        'quota_or_access',
        'The vault is full for this account; remove old snapshots or upgrade the plan.',
      );
    }
    if (response.status === 409 && code === 'stale_sequence') {
      return new BackupTargetError('stale_sequence', STALE_SEQUENCE_MESSAGE);
    }
    if (response.status === 409 && code === 'must_restore_first') {
      return new BackupTargetError('must_restore_first', RESTORE_MESSAGE);
    }
    if (
      response.status === 409 &&
      (code === 'lease_held' || code === 'publish_in_progress')
    ) {
      return new BackupTargetError('lease_held', LEASE_HELD_MESSAGE);
    }
    if (response.status === 409 && code === 'account_superseded') {
      return new BackupTargetError('account_superseded', SUPERSEDED_MESSAGE);
    }
    if (response.status === 409 && code === 'lease_lost') {
      return new BackupTargetError('lease_lost', LEASE_LOST_MESSAGE);
    }
    if (response.status === 409 && code === 'sequence_exists') {
      return new BackupTargetError(
        'already_exists',
        'A snapshot with this sequence is already uploading or stored.',
      );
    }
    if (response.status === 409 && code === 'last_snapshot') {
      return new BackupTargetError(
        'last_snapshot',
        'The vault refuses to delete the only snapshot of this account; keep it until a newer one is stored.',
      );
    }
    if (response.status === 409 && code === 'head_snapshot') {
      return new BackupTargetError(
        'head_snapshot',
        'The vault refuses to delete the newest snapshot (the writer lease head); only older snapshots can be removed.',
      );
    }
    // Superseded by a newer begin, or expired: the next run starts afresh.
    if (response.status === 404 && code === 'no_upload') {
      return new BackupTargetError(
        'unavailable',
        'The vault relay no longer holds this upload; run the backup again.',
      );
    }
    if (response.status === 404) {
      return new BackupTargetError('not_found', 'Unknown snapshot.');
    }
    return new BackupTargetError(
      'unavailable',
      'The vault relay could not complete the request.',
    );
  }

  static #retryable(status: number): boolean {
    return status === 408 || status === 429 || status >= 500;
  }

  /**
   * Send a request, re-signing for every attempt, and return the response when
   * its status is in `accept`. Used only for requests that are idempotent.
   */
  async #exchange(
    method: string,
    path: string,
    accept: readonly number[],
    body?: Uint8Array,
    retry = true,
    progress?: { attempts: number },
  ): Promise<Response> {
    let last: BackupTargetError | undefined;
    const attempts = retry ? this.#attempts : 1;
    for (let attempt = 1; attempt <= attempts; attempt += 1) {
      if (progress) progress.attempts = attempt;
      let response: Response | undefined;
      try {
        response = await this.#request(method, path, body);
      } catch (error) {
        if (error instanceof BackupTargetError) throw error;
        last = new BackupTargetError(
          'unavailable',
          'The vault relay could not be reached.',
        );
      }
      if (response) {
        if (accept.includes(response.status)) return response;
        const failure = await this.#failure(response);
        if (
          VaultRelayBackupTarget.#throttled(response) ||
          failure.code !== 'unavailable' ||
          !VaultRelayBackupTarget.#retryable(response.status)
        ) {
          throw failure;
        }
        last = failure;
      }
      if (attempt < attempts) {
        await this.#sleep(this.#retryDelayMs * 2 ** (attempt - 1));
      }
    }
    throw (
      last ??
      new BackupTargetError(
        'unavailable',
        'The vault relay could not be reached.',
      )
    );
  }

  // Upload -------------------------------------------------------------------

  async #begin(
    request: BackupPutRequest,
    chunkSize: number,
    allowShrink: boolean,
    fencingToken: number,
  ): Promise<{ uploadId: string; chunkSize: number; chunkCount: number }> {
    const body = Buffer.from(
      JSON.stringify({
        sequence: Number(request.sequence),
        fencingToken,
        byteSize: request.byteSize,
        chunkSize,
        sha256: request.sha256,
      }),
      'utf8',
    );
    const response = await this.#requestBegin(body);
    if (response.status !== 201) {
      if (response.status === 413 && allowShrink) {
        const detail = await readJson(response.clone()).catch(() => null);
        const limit = isRecord(detail) ? detail.maxChunkBytes : undefined;
        if (
          detail &&
          isRecord(detail) &&
          detail.error === 'chunk_too_large' &&
          Number.isSafeInteger(limit) &&
          (limit as number) >= MIN_CHUNK_BYTES &&
          (limit as number) < chunkSize
        ) {
          return this.#begin(request, limit as number, false, fencingToken);
        }
      }
      throw await this.#failure(response);
    }
    const view = await readJson(response);
    if (
      !isRecord(view) ||
      typeof view.uploadId !== 'string' ||
      !UPLOAD_ID.test(view.uploadId) ||
      view.sequence !== Number(request.sequence) ||
      view.byteSize !== request.byteSize ||
      view.chunkSize !== chunkSize ||
      view.chunkCount !== Math.ceil(request.byteSize / chunkSize) ||
      (view.chunkCount as number) > MAX_CHUNK_COUNT
    ) {
      throw protocolError();
    }
    return {
      uploadId: view.uploadId,
      chunkSize,
      chunkCount: view.chunkCount as number,
    };
  }

  /**
   * Ask to begin, repeating the identical request when the answer was lost:
   * the relay resumes the same upload, so a dropped response never leaves a
   * pending head that blocks the account until it expires (#4826).
   */
  async #requestBegin(body: Uint8Array): Promise<Response> {
    for (let attempt = 1; ; attempt += 1) {
      let response: Response | undefined;
      try {
        response = await this.#request('POST', '/v1/uploads', body);
      } catch (error) {
        if (error instanceof BackupTargetError) throw error;
      }
      if (
        response &&
        (VaultRelayBackupTarget.#throttled(response) ||
          !VaultRelayBackupTarget.#retryable(response.status))
      ) {
        return response;
      }
      if (attempt >= this.#attempts) {
        if (response) return response;
        throw new BackupTargetError(
          'unavailable',
          'The vault relay could not be reached.',
        );
      }
      await this.#sleep(this.#retryDelayMs * 2 ** (attempt - 1));
    }
  }

  async accountId(): Promise<string> {
    return (await this.#deviceSigner()).accountId;
  }

  /**
   * This installation's own position is the predecessor, not whatever the
   * relay lists: the held lease proves nothing was published after it, and
   * the relay could otherwise choose which history is continued.
   */
  async lineage(
    keys?: Pick<SnapshotKeyProvider, 'openingKey'>,
  ): Promise<readonly VaultLineageEntry[]> {
    await this.#holdLease();
    const accountId = await this.accountId();
    const sync = vaultSyncFor(this.#stateRoot, accountId);
    if (sync.baseSequence === 0 || sync.lineage.length > 0) return sync.lineage;
    return this.#pinPosition(accountId, sync.baseSequence, keys);
  }

  /**
   * An installation upgraded from a release without the history knows the
   * sequence it is based on, not the digest. Read that snapshot's manifest
   * back once, authenticate it for this account and sequence, and record its
   * digest, so the next snapshot links to it.
   */
  async #pinPosition(
    accountId: string,
    sequence: number,
    keys: Pick<SnapshotKeyProvider, 'openingKey'> | undefined,
  ): Promise<readonly VaultLineageEntry[]> {
    if (!keys) {
      throw new BackupTargetError(
        'invalid_snapshot',
        'The snapshot keys are needed once to link the first backup after an upgrade to the previous snapshot; nothing was published.',
      );
    }
    try {
      const { chain } = await openSnapshotManifest(
        await this.#openSnapshot(sequence),
        {
          context: { accountId, sequence: BigInt(sequence) },
          keys,
          expectedKind: 'data-root',
        },
      );
      // Read again: the running app may have marked writes meanwhile.
      const pinned = pinVaultPosition(
        vaultSyncFor(this.#stateRoot, accountId),
        snapshotHead(sequence, chain),
      );
      return writeVaultSyncRecord(this.#stateRoot, pinned).lineage;
    } catch (error) {
      // An unreachable relay is retried by the next run.
      if (error instanceof BackupTargetError && error.code !== 'not_found') {
        throw error;
      }
      throw new BackupTargetError(
        'integrity',
        `The snapshot this installation is based on (sequence ${sequence}) could not be read back from the vault and verified, so a new one cannot be linked to it; nothing was published.`,
      );
    }
  }

  async put(request: BackupPutRequest): Promise<BackupObject> {
    await this.#requireEntitlement();
    const { chain } = request;
    if (!chain?.lineage) {
      throw new BackupTargetError(
        'invalid_snapshot',
        'The snapshot was not sealed as part of the vault history, so other devices could not verify it; nothing was published.',
      );
    }
    if (
      request.sequence < 1n ||
      request.sequence > BigInt(Number.MAX_SAFE_INTEGER)
    ) {
      throw new BackupTargetError(
        'invalid_snapshot',
        'The snapshot sequence is outside the range the vault supports.',
      );
    }
    // A lease taken here is released here; one taken by `preflight` stays
    // until `close`, so the caller can seal and publish under a single lease.
    const owned = this.#keeper === undefined;
    try {
      const keeper = await this.#holdLease();
      const sync = vaultSyncFor(this.#stateRoot, await this.accountId());
      const [previous] = sync.lineage;
      if (request.sequence <= BigInt(sync.baseSequence)) {
        throw new BackupTargetError('stale_sequence', STALE_SEQUENCE_MESSAGE);
      }
      if (
        // A position without its digest yet must go through `lineage` first.
        (sync.baseSequence > 0 && !previous) ||
        chain.lineage[0]?.sequence !== previous?.sequence ||
        chain.lineage[0]?.digest !== previous?.digest
      ) {
        throw new BackupTargetError(
          'invalid_snapshot',
          "The snapshot does not follow this installation's vault position; nothing was published. Run the backup again.",
        );
      }
      const committed = await this.#upload(request, keeper);
      try {
        keeper.recordPublished(committed.sequence, chain.manifestDigest);
        // The app kept writing while this uploaded.
        if (this.#borrowed) markVaultWritesPending(this.#stateRoot);
      } catch {
        // Published, but this installation's position is stale: the next
        // acquire is refused until the position is restored, which is safe.
        throw new BackupTargetError(
          'position_unrecorded',
          'The snapshot was published, but this installation could not record its vault position; run "smrt app restore-latest --discard-local" before the next vault backup (the current data root is kept).',
        );
      }
      return {
        id: String(committed.sequence),
        sequence: BigInt(committed.sequence),
        byteSize: committed.byteSize,
        createdAt: committed.committedAt,
        sha256: committed.sha256,
      };
    } finally {
      if (owned) await this.close();
    }
  }

  /** Begin, chunk and commit under the held lease; aborts on any failure. */
  async #upload(
    request: BackupPutRequest,
    keeper: VaultLeaseKeeper,
  ): Promise<SnapshotView> {
    const token = keeper.fencingToken;
    if (token === null) throw leaseBackupError('lost', undefined);
    const upload = await this.#begin(request, this.#chunkBytes, true, token);
    const { accountId } = await this.#deviceSigner();
    this.#recordPendingUpload(accountId, upload.uploadId);
    uploadsInFlight.add(upload.uploadId);
    try {
      let index = 0;
      for await (const piece of rechunk(
        verifiedCiphertext(request),
        upload.chunkSize,
      )) {
        if (index >= upload.chunkCount) throw protocolError();
        const digest = createHash('sha256').update(piece).digest('hex');
        const response = await this.#exchange(
          'PUT',
          `/v1/uploads/${upload.uploadId}/chunks/${index}`,
          [200],
          piece,
        );
        const echo = await readJson(response);
        if (
          !isRecord(echo) ||
          echo.index !== index ||
          echo.byteSize !== piece.length ||
          echo.sha256 !== digest
        ) {
          throw protocolError();
        }
        index += 1;
      }
      if (index !== upload.chunkCount) {
        throw new BackupTargetError(
          'integrity',
          'The snapshot ended before every declared chunk was sent.',
        );
      }
      // A long upload may outlive the lease: renew, and publish only while it
      // is demonstrably still held. The relay re-checks at commit.
      if ((await keeper.renew()) !== 'held') {
        throw leaseBackupError(keeper.state, undefined);
      }
      const committed = await this.#commit(request, upload.uploadId);
      this.#forgetPendingUpload();
      return committed;
    } catch (error) {
      await this.#abort(upload.uploadId);
      throw error instanceof BackupTargetError
        ? error
        : new BackupTargetError(
            'unavailable',
            'The vault relay could not complete the upload.',
          );
    } finally {
      uploadsInFlight.delete(upload.uploadId);
    }
  }

  async #commit(
    request: BackupPutRequest,
    uploadId: string,
  ): Promise<SnapshotView> {
    const check = (view: SnapshotView): SnapshotView => {
      if (
        view.sequence !== Number(request.sequence) ||
        view.byteSize !== request.byteSize ||
        view.sha256 !== request.sha256
      ) {
        throw protocolError();
      }
      return view;
    };
    let response: Response | undefined;
    try {
      response = await this.#request('POST', `/v1/uploads/${uploadId}/commit`);
    } catch (error) {
      if (error instanceof BackupTargetError) throw error;
      response = undefined;
    }
    if (response?.status === 201) {
      return check(parseSnapshotView(await readJson(response)));
    }
    if (response && response.status < 500 && response.status !== 408) {
      throw await this.#failure(response);
    }
    // The commit may have succeeded with its answer lost: ask before giving up.
    try {
      const status = await this.#exchange(
        'GET',
        `/v1/snapshots/${Number(request.sequence)}`,
        [200],
      );
      return check(parseSnapshotView(await readJson(status)));
    } catch {
      throw new BackupTargetError(
        'unavailable',
        'The vault relay did not confirm that the snapshot was published.',
      );
    }
  }

  async #abort(uploadId: string): Promise<void> {
    try {
      await this.#exchange('DELETE', `/v1/uploads/${uploadId}`, [204, 404]);
      this.#forgetPendingUpload();
    } catch {
      // Best effort: the record stays, and the next run tries again.
    }
  }

  // Listing and download -----------------------------------------------------

  async list(): Promise<BackupObject[]> {
    const response = await this.#exchange('GET', '/v1/snapshots', [200]);
    const body = await readJson(response, LIST_LIMIT_BYTES);
    if (!isRecord(body) || !Array.isArray(body.snapshots)) {
      throw protocolError();
    }
    if (body.snapshots.length > MAX_LISTED) throw protocolError();
    const objects: BackupObject[] = [];
    let previous = Number.POSITIVE_INFINITY;
    for (const entry of body.snapshots) {
      const view = parseSnapshotView(entry);
      if (view.sequence >= previous) throw protocolError();
      previous = view.sequence;
      objects.push({
        id: String(view.sequence),
        sequence: BigInt(view.sequence),
        byteSize: view.byteSize,
        createdAt: view.committedAt,
        sha256: view.sha256,
      });
    }
    return objects;
  }

  /** The relay's record of one snapshot. */
  async #snapshotView(sequence: number): Promise<SnapshotView> {
    const view = parseSnapshotView(
      await readJson(
        await this.#exchange('GET', `/v1/snapshots/${sequence}`, [200]),
      ),
    );
    if (view.sequence !== sequence) throw protocolError();
    return view;
  }

  /** One transport chunk, checked against the record and its digest. */
  async #snapshotChunk(view: SnapshotView, index: number): Promise<Uint8Array> {
    const expected = expectedChunkBytes(view, index);
    const response = await this.#exchange(
      'GET',
      `/v1/snapshots/${view.sequence}/chunks/${index}`,
      [200],
    );
    const bytes = await readBounded(response, expected);
    if (
      bytes.length !== expected ||
      response.headers.get('x-vault-chunk-sha256') !==
        createHash('sha256').update(bytes).digest('hex')
    ) {
      throw new BackupTargetError(
        'integrity',
        'The vault relay returned a chunk that does not match its record.',
      );
    }
    return bytes;
  }

  /**
   * Read parts of a stored snapshot without downloading it all: its header
   * and manifest need the first and last transport chunks only.
   */
  async #openSnapshot(sequence: number): Promise<SnapshotByteSource> {
    const view = await this.#snapshotView(sequence);
    let held: { index: number; bytes: Uint8Array } | undefined;
    return {
      size: view.byteSize,
      read: async (length, position) => {
        if (position < 0 || length < 0 || position + length > view.byteSize) {
          throw protocolError();
        }
        const parts: Uint8Array[] = [];
        let offset = position;
        while (offset < position + length) {
          const index = Math.floor(offset / view.chunkSize);
          if (held?.index !== index) {
            held = { index, bytes: await this.#snapshotChunk(view, index) };
          }
          const from = offset - index * view.chunkSize;
          const part = held.bytes.subarray(
            from,
            from + position + length - offset,
          );
          parts.push(part);
          offset += part.length;
        }
        return Buffer.concat(parts, length);
      },
    };
  }

  async *get(id: string): AsyncGenerator<Uint8Array> {
    if (typeof id !== 'string' || !OBJECT_ID.test(id)) {
      throw new BackupTargetError('not_found', 'Unknown snapshot.');
    }
    const sequence = Number(id);
    if (!Number.isSafeInteger(sequence)) {
      throw new BackupTargetError('not_found', 'Unknown snapshot.');
    }
    const meta = await this.#snapshotView(sequence);
    const whole = createHash('sha256');
    let head = Buffer.alloc(0);
    let headChecked = false;
    for (let index = 0; index < meta.chunkCount; index += 1) {
      const bytes = await this.#snapshotChunk(meta, index);
      whole.update(bytes);
      if (!headChecked) {
        head = Buffer.concat([head, bytes]);
        let parsedHeader: ReturnType<typeof parseBufferedSnapshotHeader>;
        try {
          parsedHeader = parseBufferedSnapshotHeader(head);
        } catch {
          throw new BackupTargetError(
            'integrity',
            'The vault relay returned data that is not an encrypted snapshot.',
          );
        }
        if (parsedHeader) {
          headChecked = true;
          const sequenceInHeader = parsedHeader.header.sequence;
          if (sequenceInHeader !== BigInt(sequence)) {
            throw new BackupTargetError(
              'integrity',
              'The vault relay returned a different snapshot than requested.',
            );
          }
        }
      }
      yield bytes;
    }
    if (!headChecked || whole.digest('hex') !== meta.sha256) {
      throw new BackupTargetError(
        'integrity',
        'The downloaded snapshot does not match its recorded digest.',
      );
    }
  }

  async delete(id: string): Promise<void> {
    if (typeof id !== 'string' || !OBJECT_ID.test(id)) {
      throw new BackupTargetError('not_found', 'Unknown snapshot.');
    }
    // A retry after a lost 204 meets 404: the snapshot is gone, which is the
    // goal. A 404 on the first attempt means it never existed.
    const progress = { attempts: 0 };
    const response = await this.#exchange(
      'DELETE',
      `/v1/snapshots/${Number(id)}`,
      [204, 404],
      undefined,
      true,
      progress,
    );
    if (response.status === 404 && progress.attempts === 1) {
      throw new BackupTargetError('not_found', 'Unknown snapshot.');
    }
  }

  // Restore ------------------------------------------------------------------

  /**
   * The collaborators `smrt app restore-latest` needs (#4805): the account
   * this device signs as, the relay's lease routes, and the latest snapshot's
   * download, all over this target's signed, response-checked transport.
   * Values the relay reports are untrusted; the snapshot's authenticated
   * envelope decides what is restored.
   */
  async restoreProvider(): Promise<VaultRestoreProvider> {
    const signer = await this.#deviceSigner();
    return {
      accountId: signer.accountId,
      lease: new VaultLeaseClient(this.#leaseTransport(() => undefined)),
      accountTrust: async () => {
        if (!this.#accountTrust) {
          throw new BackupTargetError(
            'unavailable',
            'No account trust source is configured for restore.',
          );
        }
        return this.#accountTrust();
      },
      ...(this.#leaseTimers ? { leaseTimers: this.#leaseTimers } : {}),
      ...(this.#leaseMonotonicNow
        ? { leaseMonotonicNow: this.#leaseMonotonicNow }
        : {}),
      snapshots: {
        latest: async () => {
          const response = await this.#exchange(
            'GET',
            '/v1/snapshots/latest',
            [200, 404],
          );
          const view = await readJson(response);
          const highWaterSequence = isRecord(view)
            ? view.highWaterSequence
            : undefined;
          // A relay that leaves the mark out would hide a missing snapshot.
          if (
            !Number.isSafeInteger(highWaterSequence) ||
            (highWaterSequence as number) < 0
          ) {
            throw protocolError();
          }
          const mark = highWaterSequence as number;
          if (response.status === 404) {
            if (!isRecord(view) || view.error !== 'no_snapshot') {
              throw protocolError();
            }
            return { snapshot: null, highWaterSequence: mark };
          }
          const parsed = parseSnapshotView(view);
          const deviceId = isRecord(view) ? view.deviceId : undefined;
          if (typeof deviceId !== 'string' || !IDENTIFIER.test(deviceId)) {
            throw protocolError();
          }
          return {
            snapshot: { sequence: parsed.sequence, deviceId },
            highWaterSequence: mark,
          };
        },
        open: (sequence) => this.#openSnapshot(sequence),
        download: async (sequence, destination, downloadOptions) => {
          const file = await open(destination, 'wx', 0o600);
          try {
            for await (const piece of this.get(String(sequence))) {
              // The restore lost its lease: stop pulling a snapshot nobody
              // will install.
              downloadOptions?.signal?.throwIfAborted();
              await file.write(piece);
            }
            await file.sync();
          } catch (error) {
            await file.close().catch(() => undefined);
            await rm(destination, { force: true });
            throw error;
          }
          await file.close();
        },
      },
    };
  }
}
