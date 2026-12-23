/**
 * Deployment hardening (#4819): request limits, a cheap readiness probe,
 * connection bounds, loopback admin listener, explicit SQLite opt-in, a
 * keyed account handle, and no local secrets in the image build.
 */
import { readFile } from 'node:fs/promises';
import type { AddressInfo } from 'node:net';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { resolvePolicy } from '../config.js';
import { accountHandle, sha256Hex } from '../encoding.js';
import { migrateVaultRelayV1, VaultRelayStore } from '../metadata-store.js';
import {
  loadDatabaseConfig,
  loadServerConfig,
  openRelayDatabase,
  runMigrations,
  startVaultRelayServer,
} from '../server.js';
import {
  BASE,
  createHarness,
  DEFAULT_POLICY,
  HANDLE_SECRET,
  type Harness,
  newDevice,
  registerDevice,
  signed,
} from './helpers.js';

let h: Harness | undefined;

afterEach(async () => {
  await h?.close();
  h = undefined;
});

const limited = (limits: Record<string, number>) => ({
  ...DEFAULT_POLICY,
  limits: { ...DEFAULT_POLICY.limits, ...limits },
});

async function setup(limits: Record<string, number>, gate?: Promise<void>) {
  class GatedStore extends VaultRelayStore {
    override async listSnapshots(
      ...args: Parameters<VaultRelayStore['listSnapshots']>
    ) {
      await gate;
      return super.listSnapshots(...args);
    }
  }
  h = await createHarness({
    policy: limited(limits),
    createStore: (db) => new GatedStore(db),
  });
  const a = newDevice('acct-a', 'device-a');
  const b = newDevice('acct-b', 'device-b');
  await registerDevice(h, a);
  await registerDevice(h, b);
  const harness = h;
  const list = (device = a) =>
    harness.relay.handle(signed(harness, device, 'GET', '/v1/snapshots'));
  return { harness, a, b, list };
}

describe('request limits', () => {
  it('rate limits one authenticated account and refills', async () => {
    const { harness, a, b, list } = await setup({
      requestsPerMinutePerAccount: 2,
    });
    // A forged signature spends nothing.
    const forged = signed(
      harness,
      { ...a, privateKey: b.privateKey },
      'GET',
      '/v1/snapshots',
    );
    expect((await harness.relay.handle(forged)).status).toBe(401);
    expect((await list()).status).toBe(200);
    expect((await list()).status).toBe(200);
    const refused = await list();
    expect(refused.status).toBe(429);
    expect(refused.headers.get('retry-after')).toBe('60');
    expect(await refused.json()).toEqual({
      error: 'rate_limited',
      retryAfterSeconds: 60,
    });
    expect((await list(b)).status).toBe(200);
    harness.clock.now += 60_000;
    expect((await list()).status).toBe(200);
  });

  it('bounds concurrent requests per account and overall, never the probes', async () => {
    let open = () => {};
    const gate = new Promise<void>((resolve) => {
      open = resolve;
    });
    const { harness, b, list } = await setup(
      { maxConcurrentRequestsPerAccount: 1, maxConcurrentRequests: 2 },
      gate,
    );
    const first = list();
    await new Promise((resolve) => setTimeout(resolve, 50));
    const second = await list();
    expect(second.status).toBe(429);
    expect(await second.json()).toMatchObject({ error: 'too_many_requests' });
    const other = list(b);
    await new Promise((resolve) => setTimeout(resolve, 50));
    const third = await list(b);
    expect(third.status).toBe(503);
    expect(await third.json()).toMatchObject({ error: 'server_busy' });
    const health = await harness.relay.handle(new Request(`${BASE}/healthz`));
    expect(health.status).toBe(200);
    open();
    expect((await first).status).toBe(200);
    expect((await other).status).toBe(200);
    expect((await list()).status).toBe(200);
  });

  it('documents its defaults', () => {
    expect(resolvePolicy(DEFAULT_POLICY).limits).toMatchObject({
      maxConcurrentRequests: 64,
      maxConcurrentRequestsPerAccount: 8,
      requestsPerMinutePerAccount: 1200,
      readinessCacheMs: 5000,
    });
  });

  it('reuses one readiness result for the cache window', async () => {
    let checks = 0;
    h = await createHarness({
      wrapObjects: (store) => ({
        put: (key, data) => store.put(key, data),
        get: (key) => store.get(key),
        delete: (key) => store.delete(key),
        check: () => {
          checks += 1;
          return store.check();
        },
      }),
    });
    const harness = h;
    const probe = () => harness.relay.handle(new Request(`${BASE}/readyz`));
    await Promise.all([probe(), probe(), probe()]);
    await probe();
    expect(checks).toBe(1);
    harness.clock.now += 5000;
    expect((await probe()).status).toBe(200);
    expect(checks).toBe(2);
  });
});

const env = (root: string) => ({
  VAULT_RELAY_DATABASE_URL: join(root, 'relay.db'),
  VAULT_RELAY_ENTITLEMENTS_DATABASE_URL: join(root, 'relay.db'),
  VAULT_RELAY_ALLOW_SQLITE: 'true',
  VAULT_RELAY_STORAGE: 'filesystem',
  VAULT_RELAY_STORAGE_PATH: join(root, 'objects'),
  VAULT_RELAY_QUOTA_MAX_BYTES: '1000',
  VAULT_RELAY_QUOTA_MAX_SNAPSHOTS: '3',
  VAULT_RELAY_RETENTION_KEEP_LAST: '1',
  VAULT_RELAY_RETENTION_KEEP_WITHIN_DAYS: '0',
  VAULT_RELAY_ADMIN_TOKEN: 'x'.repeat(40),
  VAULT_RELAY_HANDLE_SECRET: HANDLE_SECRET,
  VAULT_RELAY_PORT: '0',
  VAULT_RELAY_ADMIN_PORT: '0',
});

describe('deployment', () => {
  it('binds the admin listener to loopback and bounds connections', async () => {
    h = await createHarness();
    const config = loadServerConfig(env(h.storeRoot));
    expect(config).toMatchObject({
      adminHost: '127.0.0.1',
      maxConnections: 256,
      databaseMaxConnections: 10,
    });
    await runMigrations(config);
    const running = await startVaultRelayServer(config);
    try {
      const bound = running.adminServer?.address() as AddressInfo | undefined;
      expect(bound?.address).toBe('127.0.0.1');
      expect(running.server.maxConnections).toBe(256);
      expect(running.adminServer?.maxConnections).toBe(256);
    } finally {
      await running.close();
    }
    expect(
      loadServerConfig({ ...env('/x'), VAULT_RELAY_ADMIN_HOST: '0.0.0.0' })
        .adminHost,
    ).toBe('0.0.0.0');
  });

  it('refuses a non-postgres database URL without the SQLite opt-in', async () => {
    const url = 'postgress://user:hunter2@db/relay';
    await expect(openRelayDatabase(url)).rejects.toThrow(
      'VAULT_RELAY_ALLOW_SQLITE',
    );
    await expect(openRelayDatabase(url)).rejects.not.toThrow('hunter2');
    await expect(runMigrations({ databaseUrl: url })).rejects.toThrow(
      'VAULT_RELAY_ALLOW_SQLITE',
    );
    expect(
      loadDatabaseConfig({ VAULT_RELAY_DATABASE_URL: url }).allowSqlite,
    ).toBe(false);
  });

  it('derives the same account handle from the same secret', async () => {
    h = await createHarness();
    const handle = await h.relay.accountHandle('acct-a');
    expect(handle).toMatch(/^[0-9a-f]{64}$/);
    expect(handle).toBe(accountHandle('acct-a', HANDLE_SECRET));
    expect(handle).not.toBe(sha256Hex('smrt-vault-relay:account:acct-a'));
    expect(await h.db.tableExists('vault_relay_settings')).toBe(false);
    // Separate databases: only the secret is shared.
    const replica = await createHarness({
      handleSecret: ` ${HANDLE_SECRET}\n`,
    });
    const other = await createHarness({
      handleSecret: `other-${HANDLE_SECRET}`,
    });
    try {
      expect(await replica.relay.accountHandle('acct-a')).toBe(handle);
      expect(await other.relay.accountHandle('acct-a')).not.toBe(handle);
    } finally {
      await replica.close();
      await other.close();
    }
  });

  it('keeps local secrets out of the image build context', async () => {
    const ignored = await readFile(
      new URL('../../Dockerfile.dockerignore', import.meta.url),
      'utf8',
    );
    for (const pattern of ['**/.env', '**/.env.*', '**/.envrc']) {
      expect(ignored.split('\n')).toContain(pattern);
    }
  });
});
