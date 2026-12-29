import {
  createHash,
  generateKeyPairSync,
  type KeyObject,
  randomBytes,
  sign,
  verify,
} from 'node:crypto';
import { mkdtemp, readdir, readFile, rm, stat } from 'node:fs/promises';
import {
  createServer,
  type IncomingMessage,
  type ServerResponse,
} from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
// The relay's own verifier: signatures must be right, not only consistent.
import {
  importDevicePublicKey,
  parseSignatureHeaders,
  verifySignature,
} from '../../vault-relay/src/auth.js';
import {
  FEATURE_GRANT_SOURCE_SLOT_KEY,
  signDeviceEntitlementSnapshot,
} from './device-entitlements.js';
import { createFileVaultKeyStore } from './file-vault-key-store.js';
import { withOperationLock } from './operation-lock.js';
import {
  createServiceAccountClient,
  MAX_SERVICE_RECORDS_BYTES,
  type ServiceAccountClient,
  type ServiceAccountClientOptions,
  type ServiceAccountDesktopKey,
  type ServiceAccountRecords,
  serviceAccountOrigin,
} from './service-account.js';
import {
  authorityPublicKey,
  parseHead,
  serializeHead,
  signHead,
} from './vault-account-head.js';
import {
  createVaultKeyLifecycle,
  type VaultKeyLifecycle,
  type VaultKeyStore,
} from './vault-key-lifecycle.js';

const ACCOUNT = 'acc0a1b2-0000-4000-8000-000000000001';
const KEY_ID = 'test-key-1';
const LABEL = 'smrt-service-account-desktop-claim-v1';
const VAULT = 'backup.vault';
const REMOTE = 'remote.access';
const DAY = 86_400_000;
const RECOVERY = 'synthetic recovery credential';

const issuer = generateKeyPairSync('ed25519');
const b64 = (bytes: Uint8Array) => Buffer.from(bytes).toString('base64url');
const hex = (bytes: Uint8Array | string) =>
  createHash('sha256').update(bytes).digest('hex');

type Answer = { status: number; body?: unknown; raw?: string };

interface Seen {
  method: string;
  path: string;
  body: string;
}

/** The service contract, in process. */
class Service {
  origin = '';
  readonly seen: Seen[] = [];
  readonly codes = new Map<string, string | null>([
    ['CODE-ONE', null],
    ['CODE-TWO', null],
  ]);
  readonly devices = new Map<string, string>();
  readonly desktops = new Map<string, string>();
  features: string[] = [VAULT, REMOTE];
  records: { value: string; revision: number } | null = null;
  signer: KeyObject = issuer.privateKey;
  /** Replaces the answer; the real one was already carried out. */
  answer?: (seen: Seen, real: Answer) => Answer | 'drop' | 'hang' | undefined;
  /** Runs between a client's requests. */
  before?: (seen: Seen) => void;
  readonly #nonces = new Set<string>();
  readonly #server = createServer((request, response) => {
    void this.#serve(request, response);
  });

  async start(): Promise<void> {
    await new Promise<void>((done) =>
      this.#server.listen(0, '127.0.0.1', done),
    );
    this.origin = `http://127.0.0.1:${(this.#server.address() as AddressInfo).port}`;
  }

  async stop(): Promise<void> {
    this.#server.closeAllConnections();
    await new Promise((done) => this.#server.close(done));
  }

  count = (method: string, path: string) =>
    this.seen.filter((one) => one.method === method && one.path === path)
      .length;

  async #serve(request: IncomingMessage, response: ServerResponse) {
    const parts: Buffer[] = [];
    for await (const part of request) parts.push(part as Buffer);
    const bytes = Buffer.concat(parts);
    const seen = {
      method: request.method ?? '',
      path: request.url ?? '',
      body: bytes.toString('utf8'),
    };
    this.seen.push(seen);
    this.before?.(seen);
    const real = this.#route(seen, request, bytes);
    const answer = this.answer?.(seen, real) ?? real;
    if (answer === 'hang') return;
    if (answer === 'drop') {
      request.socket.destroy();
      return;
    }
    response.writeHead(answer.status, {
      'content-type': 'application/json',
      ...(answer.status === 302 ? { location: `${this.origin}/healthz` } : {}),
    });
    response.end(
      answer.raw ??
        (answer.body === undefined ? undefined : JSON.stringify(answer.body)),
    );
  }

  #device(seen: Seen, request: IncomingMessage, bytes: Buffer) {
    const parsed = parseSignatureHeaders(
      seen.method,
      seen.path,
      new Headers(request.headers as Record<string, string>),
    );
    if (!parsed) return null;
    const { accountId, deviceId, nonce, timestamp, contentSha256 } =
      parsed.fields;
    const key = importDevicePublicKey(
      this.devices.get(`${accountId}/${deviceId}`) ?? '',
    );
    if (
      !key ||
      !verifySignature(parsed, key) ||
      Math.abs(Date.now() - timestamp) > 300_000 ||
      this.#nonces.has(nonce) ||
      contentSha256 !== hex(bytes)
    )
      return null;
    this.#nonces.add(nonce);
    return { accountId, deviceId };
  }

  #route(seen: Seen, request: IncomingMessage, bytes: Buffer): Answer {
    if (seen.method === 'POST' && seen.path === '/account/v1/enrol') {
      const { code, deviceId, publicKey } = JSON.parse(seen.body);
      const use = `${deviceId}/${publicKey}`;
      const used = this.codes.get(code);
      if (used === undefined || (used !== null && used !== use))
        return { status: 403, body: { error: 'enrolment_refused' } };
      const known = this.devices.get(`${ACCOUNT}/${deviceId}`);
      if (known && known !== publicKey)
        return { status: 409, body: { error: 'device_conflict' } };
      this.codes.set(code, use);
      this.devices.set(`${ACCOUNT}/${deviceId}`, publicKey);
      return {
        status: 201,
        body: {
          accountId: ACCOUNT,
          deviceId,
          vaultUrl: this.origin,
          entitlementKeyId: KEY_ID,
        },
      };
    }
    const device = this.#device(seen, request, bytes);
    if (!device) return { status: 401, body: { error: 'unauthorized' } };
    if (seen.path === '/account/v1/entitlements') {
      const issuedAt = Date.now();
      return {
        status: 200,
        body: signDeviceEntitlementSnapshot(
          {
            ...device,
            featureKeys: this.features,
            issuedAt,
            expiresAt: issuedAt + 7 * DAY,
            keyId: KEY_ID,
          },
          this.signer,
        ),
      };
    }
    if (seen.path === '/account/v1/records') {
      if (seen.method === 'GET')
        return this.records
          ? {
              status: 200,
              body: {
                records: JSON.parse(this.records.value),
                revision: this.records.revision,
              },
            }
          : { status: 404, body: { error: 'no_records' } };
      if (bytes.length > MAX_SERVICE_RECORDS_BYTES)
        return { status: 413, body: { error: 'body_too_large' } };
      const { records, baseRevision } = JSON.parse(seen.body);
      const value = JSON.stringify(records);
      const revision = this.records?.revision ?? 0;
      if (this.records?.value !== value) {
        if (baseRevision !== revision)
          return { status: 409, body: { error: 'records_conflict', revision } };
        this.records = { value, revision: revision + 1 };
      }
      return { status: 200, body: { revision: this.records?.revision } };
    }
    const desktopId = seen.path.split('/').at(-1) as string;
    const owner = this.desktops.get(desktopId);
    if (seen.method === 'DELETE') {
      if (owner !== device.accountId) return { status: 404 };
      this.desktops.delete(desktopId);
      return { status: 204 };
    }
    const { publicKey, signature } = JSON.parse(seen.body);
    const key = importDevicePublicKey(publicKey);
    if (
      !key ||
      createHash('sha256')
        .update(key.export({ format: 'der', type: 'spki' }))
        .digest('base64url') !== desktopId ||
      !verify(
        null,
        Buffer.from(
          `${LABEL}\n${this.origin}\n${device.accountId}\n${desktopId}`,
        ),
        key,
        Buffer.from(signature, 'base64url'),
      )
    )
      return { status: 403, body: { error: 'desktop_proof_invalid' } };
    if (!this.features.includes(REMOTE))
      return {
        status: 403,
        body: { error: 'feature_upgrade_required', featureKey: REMOTE },
      };
    if (owner && owner !== device.accountId)
      return { status: 409, body: { error: 'desktop_unavailable' } };
    this.desktops.set(desktopId, device.accountId);
    return { status: owner ? 200 : 201, body: { desktopId } };
  }
}

let service: Service;
let root: string;
const clients: ServiceAccountClient[] = [];

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'service-account-'));
  service = new Service();
  await service.start();
});

afterEach(async () => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  for (const client of clients.splice(0)) client.stop();
  await service.stop();
  await rm(root, { recursive: true, force: true });
});

/** One computer: its files outlive the client, as they do a restart. */
function computer(name = 'one') {
  const keyStore = createFileVaultKeyStore(join(root, `${name}-keys`));
  const stateDirectory = join(root, `${name}-state`);
  return {
    keyStore,
    stateDirectory,
    client(extra: Partial<ServiceAccountClientOptions> = {}) {
      const client = createServiceAccountClient({
        origin: service.origin,
        trustedKeys: {
          [KEY_ID]: issuer.publicKey
            .export({ format: 'pem', type: 'spki' })
            .toString(),
        },
        keyStore,
        stateDirectory,
        ...extra,
      });
      clients.push(client);
      return client;
    },
  };
}

function memoryStore(): VaultKeyStore {
  const items = new Map<string, Uint8Array>();
  return {
    get: async (name) => items.get(name)?.slice() ?? null,
    set: async (name, value) => void items.set(name, value.slice()),
    delete: async (name) => void items.delete(name),
  };
}

/** What the app shell publishes: the head and the two sealed records. */
async function recordsOf(
  lifecycle: VaultKeyLifecycle,
): Promise<ServiceAccountRecords> {
  const { head, authorityRecord } = await lifecycle.accountHead();
  const held = await lifecycle.status();
  if (!authorityRecord || !held) throw new Error('incomplete account');
  return {
    head,
    authorityRecord: b64(authorityRecord),
    recoveryRecord: b64(
      await lifecycle.recoveryRecord({
        generation: held.currentGeneration,
        keyId: held.currentKeyId,
      }),
    ),
  };
}

async function newAccount(deviceId: string, accountId = ACCOUNT) {
  const lifecycle = createVaultKeyLifecycle({ store: memoryStore() });
  await lifecycle.initializeAccount({
    accountId,
    deviceId,
    recoverySecret: RECOVERY,
  });
  return lifecycle;
}

async function joinAccount(deviceId: string, records: ServiceAccountRecords) {
  const lifecycle = createVaultKeyLifecycle({ store: memoryStore() });
  await lifecycle.enrollFromRecovery({
    accountId: ACCOUNT,
    deviceId,
    head: records.head,
    authorityRecord: Buffer.from(records.authorityRecord, 'base64url'),
    recoveryRecord: Buffer.from(records.recoveryRecord, 'base64url'),
    recoverySecret: RECOVERY,
  });
  return lifecycle;
}

function relayKey(): ServiceAccountDesktopKey {
  const { privateKey, publicKey } = generateKeyPairSync('ed25519');
  const der = publicKey.export({ format: 'der', type: 'spki' });
  return {
    desktopId: createHash('sha256').update(der).digest('base64url'),
    publicKey: b64(der.subarray(-32)),
    sign: (message) => sign(null, message, privateKey),
  };
}

const grantsNow = (tenant = 'tenant') =>
  (
    globalThis as unknown as Record<
      symbol,
      { getGrants(id: string): Promise<{ featureKeys: string[] } | null> }
    >
  )[Symbol.for(FEATURE_GRANT_SOURCE_SLOT_KEY)]?.getGrants(tenant);

describe('nobody is enrolled', () => {
  it('makes no network call and sets no timer, whatever is called', async () => {
    const fetchSpy = vi.fn(fetch);
    const client = computer().client({ fetch: fetchSpy });
    const globalFetch = vi.spyOn(globalThis, 'fetch');
    const timers = vi.spyOn(globalThis, 'setTimeout');
    client.start();
    expect(await client.refresh()).toBe(false);
    expect(await client.status(VAULT)).toEqual({
      state: 'not_connected',
      enrolmentPending: false,
      featureKeys: [],
      validUntil: null,
      problem: null,
      vaultUrl: null,
    });
    expect(await client.signer()).toBeUndefined();
    expect(await client.entitlements.status()).toMatchObject({
      featureKeys: [],
    });
    expect(await grantsNow()).toBeNull();
    const refused = { code: 'not_connected' };
    await expect(client.readRecords(ACCOUNT)).rejects.toMatchObject(refused);
    await expect(
      client.publishRecords(ACCOUNT, {} as ServiceAccountRecords),
    ).rejects.toMatchObject(refused);
    await expect(client.registerDesktop(relayKey())).rejects.toMatchObject(
      refused,
    );
    await expect(
      client.releaseDesktop(relayKey().desktopId),
    ).rejects.toMatchObject(refused);
    await expect(client.resumeEnrolment()).rejects.toMatchObject(refused);
    await client.disconnect();
    await expect(client.enrol('  ')).rejects.toMatchObject({
      code: 'invalid_code',
    });
    client.stop();
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(globalFetch).not.toHaveBeenCalled();
    expect(timers).not.toHaveBeenCalled();
    expect(service.seen).toEqual([]);
  });
});

describe('configuration', () => {
  it('takes an https origin, or http on loopback, as vault.url does', () => {
    // The vectors of smrt-desktop's product-config.test.ts.
    const accepted = [
      'https://vault.example',
      'https://vault.example/',
      'https://vault.example:8443',
      'HTTPS://Vault.Example:443',
      'https://vault.example/?',
      'https://vault.example/#',
      'https://:@vault.example',
      'https://vault.example/a/..',
      'https://vault.exa\tmple',
      'https://bücher.example',
      'http://localhost:8787',
      'http://127.0.0.1',
      'http://127.1',
      'http://[::1]:9000',
    ];
    const refused = [
      'http://vault.example',
      'http://app.localhost',
      'https://u@vault.example',
      'https://u:p@vault.example',
      'https://vault.example/a',
      'https://vault.example//',
      'https://vault.example/?q=1',
      'https://vault.example/#part',
      'wss://vault.example/',
      'file:///vault',
      'vault.example',
      '',
      undefined,
    ];
    for (const url of accepted)
      expect(serviceAccountOrigin(url), url).toBe(new URL(url).origin);
    for (const url of refused)
      expect(serviceAccountOrigin(url), String(url)).toBeUndefined();
  });

  it('refuses what it cannot work with before anything runs', () => {
    const one = computer();
    const unusable: Partial<ServiceAccountClientOptions>[] = [
      { origin: 'http://service.example' },
      { trustedKeys: {} },
      { trustedKeys: { [KEY_ID]: 'not a key' } },
      {
        trustedKeys: {
          [KEY_ID]: issuer.privateKey
            .export({ format: 'pem', type: 'pkcs8' })
            .toString(),
        },
      },
      { stateDirectory: 'relative' },
      { requestTimeoutMs: 0 },
      { refreshIntervalMs: Number.NaN },
      { gracePeriodMs: -1 },
    ];
    for (const extra of unusable)
      expect(() => one.client(extra), Object.keys(extra)[0]).toThrow(
        expect.objectContaining({ code: 'invalid_config' }),
      );
  });
});

describe('enrolment', () => {
  it('connects, keeps the key private and signs as the relay expects', async () => {
    const one = computer();
    const client = one.client();
    expect(await client.enrol(' CODE-ONE ')).toMatchObject({
      state: 'connected',
      enrolmentPending: false,
      featureKeys: [VAULT, REMOTE],
      problem: null,
      vaultUrl: service.origin,
    });
    const signer = await client.signer();
    expect(signer?.accountId).toBe(ACCOUNT);
    const key = importDevicePublicKey(
      service.devices.get(`${ACCOUNT}/${signer?.deviceId}`) ?? '',
    ) as KeyObject;
    const message = Buffer.from('message');
    const signature = (await signer?.sign(message)) as Uint8Array;
    expect(signature).toHaveLength(64);
    expect(verify(null, message, key, signature)).toBe(true);

    const [name] = await readdir(join(root, 'one-keys'));
    const path = join(root, 'one-keys', name as string);
    if (process.platform !== 'win32')
      expect((await stat(path)).mode & 0o777).toBe(0o600);
    // The code is of no more use, and the key never leaves the store.
    const stored = await readFile(path, 'utf8');
    expect(stored).not.toContain('CODE-ONE');
    const { seed } = JSON.parse(stored);
    expect(JSON.stringify(service.seen)).not.toContain(seed);
    expect(JSON.stringify(await client.status())).not.toMatch(
      new RegExp(`${ACCOUNT}|${signer?.deviceId}|${seed}`),
    );
    await expect(client.enrol('CODE-TWO')).rejects.toMatchObject({
      code: 'already_connected',
    });
  });

  it('saves the key first and repeats a cut-off enrolment unchanged', async () => {
    const one = computer();
    let savedBeforeSending = false;
    const first = one.client({
      fetch: async (...args) => {
        const [name] = await readdir(join(root, 'one-keys'));
        const saved = JSON.parse(
          await readFile(join(root, 'one-keys', name as string), 'utf8'),
        );
        const sent = JSON.parse(String(args[1]?.body));
        savedBeforeSending =
          saved.code === sent.code && saved.deviceId === sent.deviceId;
        return fetch(...args);
      },
    });
    // The service did it, and the answer was lost.
    service.answer = () => 'drop';
    await expect(first.enrol('CODE-ONE')).rejects.toMatchObject({
      code: 'unavailable',
    });
    expect(savedBeforeSending).toBe(true);
    expect(await first.status()).toMatchObject({
      state: 'not_connected',
      enrolmentPending: true,
    });

    service.answer = undefined;
    const restarted = one.client();
    // Typed again another way, it is still the code that was sent.
    expect(await restarted.enrol('code one')).toMatchObject({
      state: 'connected',
    });
    const sent = service.seen.filter((one) => one.path.endsWith('/enrol'));
    expect(sent).toHaveLength(2);
    expect(sent[1]?.body).toBe(sent[0]?.body);
    expect(service.devices.size).toBe(1);
  });

  it('resumes without the code, and starts over with another one', async () => {
    const one = computer();
    service.answer = () => ({ status: 503, body: { error: 'internal_error' } });
    const client = one.client();
    await expect(client.enrol('CODE-ONE')).rejects.toMatchObject({
      code: 'unavailable',
    });
    service.answer = undefined;
    await client.resumeEnrolment();
    await client.resumeEnrolment();
    expect(service.count('POST', '/account/v1/enrol')).toBe(2);

    const two = computer('two');
    service.answer = () => 'drop';
    await two
      .client()
      .enrol('CODE-WRONG')
      .catch(() => undefined);
    service.answer = undefined;
    expect(await two.client().enrol('CODE-TWO')).toMatchObject({
      state: 'connected',
    });
  });

  it('forgets a refused code, but only on the word of the service', async () => {
    const client = computer().client();
    service.answer = () => ({ status: 403, raw: '<html>portal</html>' });
    await expect(client.enrol('CODE-ONE')).rejects.toMatchObject({
      code: 'protocol',
    });
    expect((await client.status()).enrolmentPending).toBe(true);
    service.answer = undefined;
    await expect(client.enrol('CODE-NONE')).rejects.toMatchObject({
      code: 'code_refused',
    });
    expect((await client.status()).enrolmentPending).toBe(false);
  });

  it('takes a new device id when the service cannot use the first', async () => {
    let refused = 0;
    service.answer = (seen) => {
      if (!seen.path.endsWith('/enrol') || refused > 0) return undefined;
      refused += 1;
      service.codes.set('CODE-ONE', null);
      return { status: 409, body: { error: 'device_conflict' } };
    };
    expect(await computer().client().enrol('CODE-ONE')).toMatchObject({
      state: 'connected',
    });
    const ids = service.seen
      .filter((one) => one.path.endsWith('/enrol'))
      .map((one) => JSON.parse(one.body).deviceId);
    expect(new Set(ids).size).toBe(2);
  });

  it('refuses an answer for another device or with an unsafe relay', async () => {
    for (const wrong of [
      { deviceId: 'other' },
      { accountId: 'a b' },
      { vaultUrl: 'http://vault.example' },
    ]) {
      service.answer = (_seen, real) => ({
        status: 201,
        body: { ...(real.body as object), ...wrong },
      });
      const client = computer().client();
      await expect(client.enrol('CODE-ONE')).rejects.toMatchObject({
        code: 'protocol',
      });
      expect(await client.signer()).toBeUndefined();
    }
  });

  it('sends nothing when the key cannot be kept', async () => {
    const forgetful = computer().client({
      keyStore: { ...memoryStore(), set: async () => undefined },
    });
    await expect(forgetful.enrol('CODE-ONE')).rejects.toMatchObject({
      code: 'key_store_unavailable',
    });
    const damaged = memoryStore();
    const client = computer('two').client({
      keyStore: { ...damaged, get: async () => new Uint8Array([1, 2]) },
    });
    // Damage is not "nobody is enrolled": that would replace the key.
    await expect(client.enrol('CODE-ONE')).rejects.toMatchObject({
      code: 'key_store_unavailable',
    });
    expect(service.seen).toEqual([]);
  });

  it('is one at a time across processes', async () => {
    const one = computer();
    const client = one.client();
    await client.disconnect();
    const [lock] = await readdir(one.stateDirectory);
    await withOperationLock(
      join(one.stateDirectory, lock as string),
      'test',
      () =>
        expect(client.enrol('CODE-ONE')).rejects.toMatchObject({
          code: 'busy',
        }),
    );
    expect(service.seen).toEqual([]);
  });
});

describe('transport', () => {
  it('follows no redirect, and bounds the size and the time', async () => {
    const client = computer().client({ requestTimeoutMs: 300 });
    await client.enrol('CODE-ONE');
    service.answer = () => ({ status: 302, body: {} });
    await expect(client.readRecords(ACCOUNT)).rejects.toMatchObject({
      code: 'unavailable',
    });
    expect(service.seen.some((one) => one.path === '/healthz')).toBe(false);
    service.answer = () => ({ status: 200, raw: 'x'.repeat(400_000) });
    await expect(client.readRecords(ACCOUNT)).rejects.toMatchObject({
      code: 'protocol',
    });
    service.answer = () => 'hang';
    await expect(client.readRecords(ACCOUNT)).rejects.toMatchObject({
      code: 'unavailable',
    });
  });

  it('says nothing about the account, the code or the address in an error', async () => {
    const client = computer().client();
    service.answer = () => 'drop';
    const error = await client.enrol('CODE-ONE').catch((e: unknown) => e);
    expect(error).toBeInstanceOf(Error);
    expect((error as Error).cause).toBeUndefined();
    expect((error as Error).message).not.toMatch(/CODE|127\.0|http/);
  });
});

describe('account records', () => {
  it('lets a second device read what the first published, and add itself', async () => {
    const first = computer('one').client();
    await first.enrol('CODE-ONE');
    expect(await first.readRecords(ACCOUNT)).toBeUndefined();
    const deviceOne = (await first.signer())?.deviceId as string;
    const published = await recordsOf(await newAccount(deviceOne));
    await first.publishRecords(ACCOUNT, published);
    await first.publishRecords(ACCOUNT, published);
    expect(service.records?.revision).toBe(1);

    const second = computer('two').client();
    await second.enrol('CODE-TWO');
    const read = await second.readRecords(ACCOUNT);
    expect(read).toEqual(published);
    const deviceTwo = (await second.signer())?.deviceId as string;
    const joined = await joinAccount(deviceTwo, read as ServiceAccountRecords);
    await second.publishRecords(ACCOUNT, await recordsOf(joined));
    expect(service.records?.revision).toBe(2);
    expect(
      (await first.readRecords(ACCOUNT))?.head.devices.map((d) => d.deviceId),
    ).toEqual([deviceOne, deviceTwo].sort());

    // The first device is behind now. Having read does not change that.
    await expect(
      first.publishRecords(ACCOUNT, published),
    ).rejects.toMatchObject({ code: 'records_conflict' });
    expect(service.records?.revision).toBe(2);
  });

  it('never replaces an account made on another computer', async () => {
    const client = computer().client();
    await client.enrol('CODE-ONE');
    await client.publishRecords(
      ACCOUNT,
      await recordsOf(await newAccount('elsewhere')),
    );
    await expect(
      client.publishRecords(ACCOUNT, await recordsOf(await newAccount('here'))),
    ).rejects.toMatchObject({ code: 'records_conflict' });
    expect(service.count('PUT', '/account/v1/records')).toBe(1);
  });

  it('refuses a later state that would drop a device', async () => {
    const client = computer().client();
    await client.enrol('CODE-ONE');
    const base = await recordsOf(await newAccount('one'));
    await client.publishRecords(ACCOUNT, base);
    await client.publishRecords(
      ACCOUNT,
      await recordsOf(await joinAccount('two', base)),
    );
    // Another branch of the same account, further along, without "two".
    const branch = await recordsOf(await joinAccount('three', base));
    const ahead = await recordsOf(await joinAccount('four', branch));
    await expect(client.publishRecords(ACCOUNT, ahead)).rejects.toMatchObject({
      code: 'records_conflict',
    });
    expect(service.records?.revision).toBe(2);
  });

  it('refuses the same state, further along, under another authority', async () => {
    const client = computer().client();
    await client.enrol('CODE-ONE');
    const mine = await recordsOf(await newAccount('here'));
    await client.publishRecords(ACCOUNT, mine);
    const stored = service.records;
    // Valid, later and dropping nothing: only the authority differs.
    const seed = randomBytes(32);
    const head = parseHead(mine.head);
    const taken = {
      ...mine,
      head: serializeHead(
        signHead(
          {
            ...head,
            sequence: head.sequence + 1n,
            authorityPublicKey: b64(authorityPublicKey(seed)),
          },
          seed,
        ),
      ),
    };
    await expect(client.publishRecords(ACCOUNT, taken)).rejects.toMatchObject({
      code: 'records_conflict',
    });
    expect(service.count('PUT', '/account/v1/records')).toBe(1);
    expect(service.records).toEqual(stored);
  });

  it('fails when someone publishes between the read and the write', async () => {
    const client = computer().client();
    await client.enrol('CODE-ONE');
    const mine = await recordsOf(await newAccount('here'));
    const theirs = await recordsOf(await newAccount('elsewhere'));
    const race = (records: ServiceAccountRecords) => {
      service.records = null;
      service.before = (seen) => {
        if (seen.method === 'PUT')
          service.records = { value: JSON.stringify(records), revision: 1 };
      };
    };
    race(theirs);
    await expect(client.publishRecords(ACCOUNT, mine)).rejects.toMatchObject({
      code: 'records_conflict',
    });
    expect(service.records?.value).toBe(JSON.stringify(theirs));
    race(mine);
    await client.publishRecords(ACCOUNT, mine);
  });

  it('retries a publish whose answer was lost', async () => {
    const client = computer().client();
    await client.enrol('CODE-ONE');
    const records = await recordsOf(await newAccount('here'));
    service.answer = (seen) => (seen.method === 'PUT' ? 'drop' : undefined);
    await expect(client.publishRecords(ACCOUNT, records)).rejects.toMatchObject(
      { code: 'unavailable' },
    );
    service.answer = undefined;
    await client.publishRecords(ACCOUNT, records);
    expect(service.records?.revision).toBe(1);
  });

  it('takes only no_records for a new account', async () => {
    const client = computer().client();
    await client.enrol('CODE-ONE');
    for (const [answer, code] of [
      [{ status: 404, body: { error: 'not_found' } }, 'protocol'],
      [{ status: 404, raw: '' }, 'protocol'],
      [{ status: 401, body: { error: 'unauthorized' } }, 'unauthorized'],
      [{ status: 429, body: {} }, 'rate_limited'],
      [{ status: 500, body: {} }, 'unavailable'],
      [{ status: 200, raw: 'null' }, 'protocol'],
      [{ status: 200, body: { records: {}, revision: 1 } }, 'records_invalid'],
    ] as const) {
      service.answer = () => answer;
      await expect(client.readRecords(ACCOUNT)).rejects.toMatchObject({ code });
    }
    // None of that signed anybody out.
    service.answer = undefined;
    expect(await client.status(VAULT)).toMatchObject({ state: 'connected' });
  });

  it('refuses records that do not hold together, coming and going', async () => {
    const client = computer().client();
    await client.enrol('CODE-ONE');
    const good = await recordsOf(await newAccount('here'));
    const other = await recordsOf(await newAccount('here', 'other-account'));
    for (const bad of [
      { ...good, head: { ...good.head, sequence: '9' } },
      { ...good, authorityRecord: b64(randomBytes(64)) },
      { ...good, recoveryRecord: other.recoveryRecord },
      other,
    ]) {
      await expect(client.publishRecords(ACCOUNT, bad)).rejects.toMatchObject({
        code: 'records_invalid',
      });
      service.records = { value: JSON.stringify(bad), revision: 1 };
      await expect(client.readRecords(ACCOUNT)).rejects.toMatchObject({
        code: 'records_invalid',
      });
    }
    expect(service.count('PUT', '/account/v1/records')).toBe(0);
    await expect(client.readRecords('other-account')).rejects.toMatchObject({
      code: 'wrong_account',
    });
  });
});

describe('entitlement', () => {
  it('is the grant source while started, for one tenant if asked', async () => {
    const client = computer().client({ tenantId: 'mine' });
    client.start();
    expect(await grantsNow('mine')).toBeNull();
    await client.enrol('CODE-ONE');
    expect((await grantsNow('mine'))?.featureKeys).toEqual([VAULT, REMOTE]);
    expect(await grantsNow('other')).toBeNull();
    client.stop();
    expect(grantsNow('mine')).toBeUndefined();
  });

  it('tells a missing feature from an unreachable service', async () => {
    const one = computer();
    service.features = [REMOTE];
    const client = one.client();
    expect(await client.enrol('CODE-ONE')).toMatchObject({
      state: 'connected',
    });
    expect(await client.status(VAULT)).toMatchObject({ state: 'not_included' });
    service.features = [];
    expect(await client.refresh()).toBe(true);
    expect(await client.status()).toMatchObject({ state: 'not_included' });

    service.answer = (seen) =>
      seen.path.endsWith('/entitlements') ? 'drop' : undefined;
    expect(await computer('two').client().enrol('CODE-TWO')).toMatchObject({
      state: 'unreachable',
      problem: 'unavailable',
      validUntil: null,
    });
  });

  it('keeps the last valid answer through every failure and a restart', async () => {
    const one = computer();
    await one.client().enrol('CODE-ONE');
    const client = one.client();
    const kept = { state: 'connected', featureKeys: [VAULT, REMOTE] };
    for (const [answer, problem] of [
      ['drop', 'unavailable'],
      [{ status: 401, body: { error: 'unauthorized' } }, 'unauthorized'],
      [{ status: 503, body: {} }, 'unavailable'],
      [{ status: 200, raw: 'nonsense' }, 'entitlement_rejected'],
    ] as const) {
      service.answer = () => answer;
      expect(await client.refresh()).toBe(false);
      expect(await client.status(VAULT)).toMatchObject({ ...kept, problem });
    }
    service.answer = undefined;
    service.signer = generateKeyPairSync('ed25519').privateKey;
    service.features = [];
    expect(await client.refresh()).toBe(false);
    expect(await client.status(VAULT)).toMatchObject({
      ...kept,
      problem: 'entitlement_rejected',
    });
    service.signer = issuer.privateKey;
    service.features = [VAULT];
    expect(await client.refresh()).toBe(true);
    expect(await client.status(VAULT)).toMatchObject({ problem: null });
  });

  it('stops counting when it expires, and stays connected', async () => {
    const one = computer();
    await one.client().enrol('CODE-ONE');
    const later = one.client({ now: () => Date.now() + 8 * DAY });
    expect(await later.status(VAULT)).toMatchObject({
      state: 'unreachable',
      featureKeys: [],
    });
    expect(await later.signer()).toBeDefined();
  });

  it('refreshes in the background, sooner after a failure', async () => {
    const client = computer().client({
      refreshIntervalMs: 40,
      retryIntervalMs: 10,
    });
    client.start();
    await client.enrol('CODE-ONE');
    const asked = () => service.count('GET', '/account/v1/entitlements');
    service.answer = () => 'drop';
    await vi.waitFor(() => expect(asked()).toBeGreaterThan(3));
    service.answer = undefined;
    await vi.waitFor(async () =>
      expect((await client.status()).problem).toBeNull(),
    );
    client.stop();
    await client.refresh();
    const before = asked();
    await new Promise((done) => setTimeout(done, 120));
    expect(asked()).toBe(before);
  });
});

describe('desktop registration', () => {
  it('registers with proof of the key and releases', async () => {
    const client = computer().client();
    await client.enrol('CODE-ONE');
    const key = relayKey();
    await client.registerDesktop(key);
    await client.registerDesktop(key);
    expect(service.desktops.get(key.desktopId)).toBe(ACCOUNT);
    expect(await client.releaseDesktop(key.desktopId)).toBe(true);
    expect(await client.releaseDesktop(key.desktopId)).toBe(false);
  });

  it('explains a refusal, and does not send a proof that cannot pass', async () => {
    const one = computer();
    const client = one.client();
    await client.enrol('CODE-ONE');
    const key = relayKey();
    const sent = service.seen.length;
    for (const bad of [
      { ...key, desktopId: relayKey().desktopId },
      { ...key, publicKey: 'short' },
      { ...key, sign: relayKey().sign },
    ])
      await expect(client.registerDesktop(bad)).rejects.toMatchObject({
        code: 'desktop_key_invalid',
      });
    await expect(client.releaseDesktop('../records')).rejects.toMatchObject({
      code: 'desktop_key_invalid',
    });
    expect(service.seen).toHaveLength(sent);

    service.answer = () => ({
      status: 403,
      body: { error: 'desktop_proof_invalid' },
    });
    await expect(client.registerDesktop(key)).rejects.toMatchObject({
      code: 'desktop_refused',
    });
    service.answer = undefined;
    service.desktops.set(key.desktopId, 'someone-else');
    await expect(client.registerDesktop(key)).rejects.toMatchObject({
      code: 'desktop_unavailable',
    });
    service.features = [VAULT];
    await expect(client.registerDesktop(key)).rejects.toMatchObject({
      code: 'not_included',
    });
  });
});

describe('disconnect', () => {
  it('forgets this account only, sends nothing, and ends its signers', async () => {
    const one = computer();
    await one.keyStore.set('backup-vault-x.authority', new Uint8Array([1]));
    const client = one.client();
    client.start();
    await client.enrol('CODE-ONE');
    const signer = await client.signer();
    const sent = service.seen.length;
    // Never registered a desktop: nothing to release, so nothing is sent.
    expect(await client.disconnect()).toEqual({ desktop: 'none' });
    expect(service.seen).toHaveLength(sent);
    expect(await client.status()).toMatchObject({ state: 'not_connected' });
    expect(await client.signer()).toBeUndefined();
    expect(await grantsNow()).toBeNull();
    await expect(signer?.sign(new Uint8Array(1))).rejects.toMatchObject({
      code: 'not_connected',
    });
    expect(await readdir(join(root, 'one-keys'))).toEqual([
      'backup-vault-x.authority',
    ]);
    expect(
      (await readdir(one.stateDirectory)).filter((n) => n.includes('.json')),
    ).toEqual([]);
    expect(await client.enrol('CODE-TWO')).toMatchObject({
      state: 'connected',
    });
  });

  it('releases its desktop, so another account can register it', async () => {
    const one = computer();
    const client = one.client();
    await client.enrol('CODE-ONE');
    const key = relayKey();
    await client.registerDesktop(key);
    // After a restart too.
    expect(await one.client().disconnect()).toEqual({ desktop: 'released' });
    expect(service.desktops.size).toBe(0);
    expect(await client.signer()).toBeUndefined();

    // One given up earlier is not asked for again.
    await client.enrol('CODE-TWO');
    await client.registerDesktop(key);
    await client.releaseDesktop(key.desktopId);
    expect(await client.disconnect()).toEqual({ desktop: 'none' });
  });

  it('disconnects without a confirmed release, and says so', async () => {
    const page = { status: 404, raw: '<html>portal</html>' };
    const answers = [
      'drop',
      { status: 503, body: {} },
      { status: 401, body: { error: 'unauthorized' } },
      page,
      { status: 200, raw: '<html>portal</html>' },
    ] as const;
    for (const [index, answer] of answers.entries()) {
      service.codes.set(`CODE-N${index}`, null);
      const client = computer().client();
      await client.enrol(`CODE-N${index}`);
      await client.registerDesktop(relayKey());
      service.answer = () => answer;
      expect(await client.disconnect()).toEqual({ desktop: 'unconfirmed' });
      service.answer = undefined;
      expect(await client.status()).toMatchObject({ state: 'not_connected' });
    }
  });

  it('gives a silent service a few seconds, then disconnects', async () => {
    const client = computer().client();
    await client.enrol('CODE-ONE');
    await client.registerDesktop(relayKey());
    service.answer = () => 'hang';
    const before = Date.now();
    expect(await client.disconnect()).toEqual({ desktop: 'unconfirmed' });
    expect(Date.now() - before).toBeLessThan(10_000);
    expect(await client.signer()).toBeUndefined();
  });

  it('releases one whose registration lost its answer, not a refused one', async () => {
    const client = computer().client();
    await client.enrol('CODE-ONE');
    const key = relayKey();
    service.answer = (seen) => (seen.method === 'PUT' ? 'drop' : undefined);
    await expect(client.registerDesktop(key)).rejects.toMatchObject({
      code: 'unavailable',
    });
    service.answer = undefined;
    expect(await client.disconnect()).toEqual({ desktop: 'released' });
    expect(service.desktops.size).toBe(0);

    await client.enrol('CODE-TWO');
    service.desktops.set(key.desktopId, 'someone-else');
    await expect(client.registerDesktop(key)).rejects.toMatchObject({
      code: 'desktop_unavailable',
    });
    expect(await client.disconnect()).toEqual({ desktop: 'none' });
    expect(service.desktops.get(key.desktopId)).toBe('someone-else');
  });

  it('signs nothing more for what was already under way', async () => {
    const client = computer().client();
    await client.enrol('CODE-ONE');
    const key = relayKey();
    await expect(
      client.registerDesktop({
        ...key,
        sign: async (message) => {
          await client.disconnect();
          return key.sign(message);
        },
      }),
    ).rejects.toMatchObject({ code: 'not_connected' });
    expect(service.desktops.size).toBe(0);
  });

  it('does not sign with a key that was read before it', async () => {
    const one = computer();
    let hold: (() => Promise<void>) | undefined;
    const client = one.client({
      keyStore: {
        ...one.keyStore,
        async get(name) {
          const value = await one.keyStore.get(name);
          const wait = hold;
          hold = undefined;
          await wait?.();
          return value;
        },
      },
    });
    await client.enrol('CODE-ONE');
    const signer = await client.signer();
    hold = () => client.disconnect();
    await expect(signer?.sign(new Uint8Array(1))).rejects.toMatchObject({
      code: 'not_connected',
    });
  });

  it('does not wait for a refresh that hangs', async () => {
    const client = computer().client();
    await client.enrol('CODE-ONE');
    service.answer = () => 'hang';
    const refreshing = client.refresh();
    await vi.waitFor(() =>
      expect(service.count('GET', '/account/v1/entitlements')).toBe(2),
    );
    const before = Date.now();
    await client.disconnect();
    expect(Date.now() - before).toBeLessThan(5_000);
    expect(await refreshing).toBe(false);
  });

  it('keeps a separate account for each service', async () => {
    const one = computer();
    await one.client().enrol('CODE-ONE');
    const other = one.client({ origin: 'https://service.example' });
    expect(await other.status()).toMatchObject({ state: 'not_connected' });
    await other.disconnect();
    expect(await one.client().signer()).toBeDefined();
  });
});
