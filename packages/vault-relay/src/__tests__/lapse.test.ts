/**
 * Lapsed `backup.vault` entitlement (#4819): writes are refused with a
 * distinct code, reads stay open for the retention window measured from the
 * first observed lapse, and an audited operator sweep deletes the account's
 * snapshots after it.
 */
import { readdir } from 'node:fs/promises';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { type LapseRecord, VaultRelayStore } from '../metadata-store.js';
import type { VaultRelayEntitlements } from '../relay.js';
import {
  adminRequest,
  createHarness,
  DEFAULT_POLICY,
  type Harness,
  newDevice,
  registerDevice,
  signed,
  stubEntitlements,
  type TestDevice,
  uploadSnapshot,
} from './helpers.js';

const DAY = 24 * 60 * 60 * 1000;
const WINDOW_DAYS = 30;
const UUID = '00000000-0000-4000-8000-000000000000';

let h: Harness;
let enabled: Set<string>;
let disabledByOperator: Set<string>;
/** Runs on every entitlement lookup of the sweep or a request. */
let onAsk: ((account: string) => void) | undefined;
/** Runs right before the store removes a lapsed account's snapshots. */
let beforeRemoval: ((lapse: LapseRecord) => Promise<void>) | undefined;
/** Object deletes for which this returns true are refused by the store. */
let refuseDelete: ((key: string) => boolean) | undefined;

class RacingStore extends VaultRelayStore {
  override async removeLapsedSnapshots(
    ...args: Parameters<VaultRelayStore['removeLapsedSnapshots']>
  ) {
    await beforeRemoval?.(args[0] as LapseRecord);
    return super.removeLapsedSnapshots(...args);
  }
}
const devices: Record<string, TestDevice> = {};

function entitlements(): VaultRelayEntitlements {
  const base = stubEntitlements(enabled);
  return {
    ...base,
    resolver: {
      findGrantingPlan: base.resolver.findGrantingPlan,
      async explain(key, context) {
        onAsk?.(context?.tenantId ?? '');
        if (context?.tenantId && disabledByOperator.has(context.tenantId)) {
          return { enabled: false, decidedBy: 'tenant_override' };
        }
        return base.resolver.explain(key, context);
      },
    },
  };
}

async function setup(accounts: string[], policyDays?: number): Promise<void> {
  enabled = new Set(accounts);
  disabledByOperator = new Set();
  onAsk = undefined;
  beforeRemoval = undefined;
  refuseDelete = undefined;
  h = await createHarness({
    entitlements: entitlements(),
    createStore: (db) => new RacingStore(db),
    wrapObjects: (store) => ({
      put: (key, data) => store.put(key, data),
      get: (key) => store.get(key),
      check: () => store.check(),
      async delete(key) {
        if (refuseDelete?.(key)) throw new Error('refused');
        await store.delete(key);
      },
    }),
    policy: {
      ...DEFAULT_POLICY,
      retention: {
        ...DEFAULT_POLICY.retention,
        lapseRetentionDays: policyDays ?? WINDOW_DAYS,
      },
    },
  });
  for (const account of accounts) {
    devices[account] = newDevice(account, 'device-1');
    await registerDevice(h, devices[account]);
  }
}

async function upload(account: string, sequence: number): Promise<void> {
  const response = await uploadSnapshot(
    h,
    devices[account],
    sequence,
    new Uint8Array(8).fill(sequence),
  );
  expect(response.status).toBe(201);
}

async function call(
  account: string,
  method: string,
  path: string,
  body?: string,
) {
  const response = await h.relay.handle(
    signed(h, devices[account], method, path, body ? { body } : {}),
  );
  const text = await response.text();
  const json = response.headers.get('content-type')?.includes('json');
  return {
    status: response.status,
    body: json && text ? (JSON.parse(text) as Record<string, unknown>) : {},
  };
}

function lapse(account: string): void {
  enabled.delete(account);
}

async function listObjects(): Promise<number> {
  const entries = await readdir(h.storeRoot, { recursive: true });
  return entries.filter((entry) => /\.[0-9a-f]{32}$/.test(entry)).length;
}

afterEach(async () => {
  await h.close();
});

describe('writes refused while lapsed', () => {
  beforeEach(async () => {
    await setup(['acct-a']);
    await upload('acct-a', 1);
    await upload('acct-a', 2);
  });

  it('refuses begin, chunk upload, commit and device delete with entitlement_lapsed', async () => {
    // A pending upload begun while entitled.
    const token = (await (
      await h.relay.handle(
        signed(h, devices['acct-a'], 'POST', '/v1/lease/acquire', {
          body: JSON.stringify({ baseSequence: 2 }),
        }),
      )
    ).json()) as { fencingToken: number };
    const begin = await call(
      'acct-a',
      'POST',
      '/v1/uploads',
      JSON.stringify({
        fencingToken: token.fencingToken,
        sequence: 3,
        byteSize: 8,
        chunkSize: 4096,
        sha256: '0'.repeat(64),
      }),
    );
    expect(begin.status).toBe(201);
    const uploadId = begin.body.uploadId as string;

    lapse('acct-a');
    const refused = [
      await call(
        'acct-a',
        'POST',
        '/v1/uploads',
        JSON.stringify({
          fencingToken: token.fencingToken,
          sequence: 4,
          byteSize: 8,
          chunkSize: 4096,
          sha256: '0'.repeat(64),
        }),
      ),
      await call('acct-a', 'PUT', `/v1/uploads/${uploadId}/chunks/0`, 'x'),
      await call('acct-a', 'POST', `/v1/uploads/${uploadId}/commit`),
      await call('acct-a', 'DELETE', '/v1/snapshots/1'),
    ];
    for (const response of refused) {
      expect(response.status).toBe(402);
      expect(response.body).toMatchObject({ error: 'entitlement_lapsed' });
      expect(typeof response.body.restoreAvailableUntil).toBe('string');
    }
    // Distinct from a missing entitlement and from authentication.
    expect(refused[0].body.code).toBeUndefined();

    // Aborting the pending upload is allowed.
    expect(
      (await call('acct-a', 'DELETE', `/v1/uploads/${uploadId}`)).status,
    ).toBe(204);
  });

  it('keeps list, latest, download, lease and abort open inside the window', async () => {
    lapse('acct-a');
    expect((await call('acct-a', 'GET', '/v1/snapshots')).status).toBe(200);
    const latest = await call('acct-a', 'GET', '/v1/snapshots/latest');
    expect(latest.body).toMatchObject({ sequence: 2 });
    expect((await call('acct-a', 'GET', '/v1/snapshots/1')).status).toBe(200);
    expect(
      (await call('acct-a', 'GET', '/v1/snapshots/1/chunks/0')).status,
    ).toBe(200);
    expect((await call('acct-a', 'GET', '/v1/lease')).status).toBe(200);
    // Restore-latest holds the lease while it downloads.
    const acquire = await call(
      'acct-a',
      'POST',
      '/v1/lease/acquire',
      JSON.stringify({ baseSequence: 2 }),
    );
    expect(acquire.status).toBe(200);
    expect((await call('acct-a', 'DELETE', `/v1/uploads/${UUID}`)).status).toBe(
      404,
    );
    // Still open late in the window.
    h.clock.now += (WINDOW_DAYS - 1) * DAY;
    expect((await call('acct-a', 'GET', '/v1/snapshots/latest')).status).toBe(
      200,
    );
  });

  it('refuses reads with retention_expired once the window has passed', async () => {
    lapse('acct-a');
    expect((await call('acct-a', 'GET', '/v1/snapshots')).status).toBe(200);
    h.clock.now += WINDOW_DAYS * DAY;
    for (const [method, path] of [
      ['GET', '/v1/snapshots'],
      ['GET', '/v1/snapshots/latest'],
      ['GET', '/v1/snapshots/1'],
      ['GET', '/v1/snapshots/1/chunks/0'],
      ['GET', '/v1/lease'],
      ['DELETE', `/v1/uploads/${UUID}`],
    ] as const) {
      const response = await call('acct-a', method, path);
      expect(response.status).toBe(410);
      expect(response.body).toMatchObject({ error: 'retention_expired' });
    }
    // Writes keep the lapsed answer.
    expect((await call('acct-a', 'POST', '/v1/uploads', '{}')).status).toBe(
      402,
    );
  });

  it('records the lapse once and resets it on reactivation', async () => {
    const store = h.relay.operatorView.bind(h.relay);
    expect((await store('acct-a')).lapsedAt).toBeNull();
    const first = h.clock.now;
    lapse('acct-a');
    await call('acct-a', 'GET', '/v1/snapshots');
    const view = await store('acct-a');
    expect(view.lapsedAt).toBe(new Date(first).toISOString());
    expect(view.lapseRetentionEndsAt).toBe(
      new Date(first + WINDOW_DAYS * DAY).toISOString(),
    );
    // Later requests do not slide the window.
    h.clock.now += 5 * DAY;
    await call('acct-a', 'GET', '/v1/snapshots');
    expect((await store('acct-a')).lapsedAt).toBe(
      new Date(first).toISOString(),
    );

    enabled.add('acct-a');
    expect((await call('acct-a', 'GET', '/v1/snapshots')).status).toBe(200);
    expect((await store('acct-a')).lapsedAt).toBeNull();
    await upload('acct-a', 3);

    // A new lapse starts a new window.
    const second = h.clock.now;
    lapse('acct-a');
    await call('acct-a', 'GET', '/v1/snapshots');
    expect((await store('acct-a')).lapsedAt).toBe(
      new Date(second).toISOString(),
    );
  });
});

describe('denials that are not a lapse', () => {
  beforeEach(async () => {
    await setup(['acct-a', 'acct-fresh']);
  });

  it('keeps the upgrade answer for an account with no snapshots', async () => {
    lapse('acct-fresh');
    const response = await call('acct-fresh', 'GET', '/v1/snapshots');
    expect(response.status).toBe(403);
    expect(response.body).toMatchObject({ code: 'feature_upgrade_required' });
    expect((await h.relay.operatorView('acct-fresh')).lapsedAt).toBeNull();
  });

  it('keeps the disabled answer when an operator override turned it off', async () => {
    await upload('acct-a', 1);
    disabledByOperator.add('acct-a');
    const response = await call('acct-a', 'GET', '/v1/snapshots');
    expect(response.status).toBe(403);
    expect(response.body).toMatchObject({ code: 'feature_disabled' });
    expect((await h.relay.operatorView('acct-a')).lapsedAt).toBeNull();
  });
});

describe('lapse retention configuration', () => {
  it('defaults to 90 days and validates the setting', async () => {
    await setup(['acct-a']);
    expect(h.relay.policy.retention.lapseRetentionDays).toBe(WINDOW_DAYS);
    await h.close();
    h = await createHarness({ policy: DEFAULT_POLICY });
    expect(h.relay.policy.retention.lapseRetentionDays).toBe(90);
    expect(h.relay.policy.retention.lapseRetentionMs).toBe(90 * DAY);
    for (const days of [0, -1, 1.5, 3651, Number.NaN]) {
      await expect(
        createHarness({
          policy: {
            ...DEFAULT_POLICY,
            retention: {
              ...DEFAULT_POLICY.retention,
              lapseRetentionDays: days,
            },
          },
        }),
      ).rejects.toThrow('lapseRetentionDays');
    }
  });
});

describe('lapse sweep', () => {
  const accounts = ['acct-old', 'acct-old2', 'acct-in', 'acct-ok', 'acct-back'];

  beforeEach(async () => {
    await setup(accounts);
    for (const account of accounts) {
      await upload(account, 1);
      await upload(account, 2);
    }
    // Two accounts lapse and are seen by the relay; one lapses and returns.
    for (const account of ['acct-old', 'acct-old2', 'acct-back']) {
      lapse(account);
      await call(account, 'GET', '/v1/snapshots');
    }
    h.clock.now += (WINDOW_DAYS + 1) * DAY;
    lapse('acct-in');
    await call('acct-in', 'GET', '/v1/snapshots');
    enabled.add('acct-back');
  });

  async function sweep(options: Record<string, unknown> = {}) {
    return h.relay.sweepLapsedAccounts({ operator: 'ops@test', ...options });
  }

  it('dry run reports the due accounts and changes nothing', async () => {
    const before = await listObjects();
    const result = await sweep({ dryRun: true });
    expect(result.dryRun).toBe(true);
    expect(result.swept.map((entry) => entry.account).sort()).toEqual(
      [
        await h.relay.accountHandle('acct-old'),
        await h.relay.accountHandle('acct-old2'),
      ].sort(),
    );
    expect(result.swept[0]).toMatchObject({ snapshots: 2, bytes: 16 });
    expect(await listObjects()).toBe(before);
    expect(await h.relay.operatorView('acct-old')).toMatchObject({
      snapshots: [{}, {}],
    });
    expect(await new VaultRelayStore(h.db).listAudit(10)).toEqual([]);
  });

  it('deletes only lapsed accounts past the window, with an audit trail', async () => {
    const result = await sweep();
    expect(result.swept).toHaveLength(2);
    const skipped = Object.fromEntries(
      result.skipped.map((entry) => [entry.account, entry.reason]),
    );
    expect(skipped[await h.relay.accountHandle('acct-back')]).toBe('entitled');

    for (const account of ['acct-old', 'acct-old2']) {
      const view = await h.relay.operatorView(account);
      expect(view.snapshots).toEqual([]);
      expect(view.usage).toMatchObject({ usedBytes: 0, usedSnapshots: 0 });
    }
    // Entitled, in-window and returned accounts keep every snapshot.
    for (const account of ['acct-ok', 'acct-in', 'acct-back']) {
      expect((await h.relay.operatorView(account)).snapshots).toHaveLength(2);
    }
    expect(await listObjects()).toBe(6);

    const audit = await new VaultRelayStore(h.db).listAudit(20);
    expect(audit).toHaveLength(4);
    const completed = audit.filter(
      (entry) => entry.action === 'lapse_sweep_completed',
    );
    expect(completed).toHaveLength(2);
    for (const entry of completed) {
      expect(entry.operator).toBe('ops@test');
      expect(entry.snapshots).toBe(2);
      expect(entry.bytes).toBe(16);
      expect(entry.at).toBe(h.clock.now);
      expect(entry.accountHandle).toMatch(/^[0-9a-f]+$/);
      expect(JSON.stringify(entry)).not.toContain('acct-old');
    }
    expect(
      audit.filter((entry) => entry.action === 'lapse_sweep_started'),
    ).toHaveLength(2);

    // Reads of a swept account stay refused; the returned account is intact.
    expect((await call('acct-old', 'GET', '/v1/snapshots')).status).toBe(410);
    expect((await call('acct-back', 'GET', '/v1/snapshots')).status).toBe(200);
  });

  describe('a renewal between the check and the delete', () => {
    async function expectKept(reason: string) {
      const handle = await h.relay.accountHandle('acct-old');
      const before = await listObjects();
      enabled.add('acct-old2'); // Only acct-old is still due.
      const result = await sweep();
      expect(result.swept).toEqual([]);
      expect(result.failed).toEqual([]);
      expect(result.skipped).toContainEqual({ account: handle, reason });
      expect(await listObjects()).toBe(before);
      const view = await h.relay.operatorView('acct-old');
      expect(view.snapshots).toHaveLength(2);
      expect(view.usage).toMatchObject({ usedBytes: 16, usedSnapshots: 2 });
      const audit = await new VaultRelayStore(h.db).listAudit(10);
      expect(audit.map((entry) => entry.action).sort()).toEqual([
        'lapse_sweep_cancelled',
        'lapse_sweep_started',
      ]);
      enabled.add('acct-old');
      expect(
        (await call('acct-old', 'GET', '/v1/snapshots/2/chunks/0')).status,
      ).toBe(200);
    }

    it('keeps everything when the entitlement answers granted the second time', async () => {
      let asked = 0;
      onAsk = (account) => {
        if (account !== 'acct-old') return;
        asked += 1;
        if (asked === 2) enabled.add('acct-old');
      };
      await expectKept('entitled');
      expect((await h.relay.operatorView('acct-old')).lapsedAt).toBeNull();
    });

    it('keeps everything when the lapse is cleared meanwhile', async () => {
      beforeRemoval = async ({ accountId }) => {
        await new VaultRelayStore(h.db).clearLapse(accountId);
      };
      await expectKept('lapse_cleared');
    });

    it('keeps everything when a request clears the lapse inside the transaction', async () => {
      // SQLite has one connection: a request can run between two statements.
      const transaction = h.db.transaction?.bind(h.db);
      h.db.transaction = ((work: (tx: typeof h.db) => Promise<unknown>) =>
        transaction?.((tx) =>
          work(
            new Proxy(tx, {
              get(target, name) {
                if (name !== 'query') return Reflect.get(target, name);
                return async (sql: string, ...values: unknown[]) => {
                  const result = await target.query(sql, ...values);
                  if (sql.startsWith('UPDATE vault_relay_lapses'))
                    await new VaultRelayStore(target).clearLapse('acct-old');
                  return result;
                };
              },
            }),
          ),
        )) as typeof h.db.transaction;
      await expectKept('lapse_cleared');
    });

    it('keeps everything when the lapse is a newer one', async () => {
      beforeRemoval = async ({ accountId }) => {
        const store = new VaultRelayStore(h.db);
        await store.clearLapse(accountId);
        await store.recordLapse(accountId, h.clock.now);
      };
      await expectKept('lapse_cleared');
    });
  });

  describe('an object the store refuses to delete', () => {
    const swept = async (account: string) =>
      (await new VaultRelayStore(h.db).getLapse(account))?.sweptAt;

    it('leaves the account un-swept and reported until a later sweep deletes it', async () => {
      const handle = await h.relay.accountHandle('acct-old');
      let left = 1;
      refuseDelete = (key) => key.includes(handle) && left-- > 0;
      const first = await sweep();
      expect(first.failed).toEqual([{ account: handle, objects: 1 }]);
      expect(first.swept.map((entry) => entry.account)).toEqual([
        await h.relay.accountHandle('acct-old2'),
      ]);
      expect(await swept('acct-old')).toBeNull();
      expect(await listObjects()).toBe(7);
      expect((await call('acct-old', 'GET', '/v1/snapshots')).status).toBe(410);

      const dry = await sweep({ dryRun: true });
      expect(dry.failed).toEqual([{ account: handle, objects: 1 }]);
      expect(await listObjects()).toBe(7);

      const second = await sweep();
      expect(second.failed).toEqual([]);
      expect(second.swept).toMatchObject([{ account: handle, snapshots: 0 }]);
      expect(await swept('acct-old')).toBe(h.clock.now);
      expect(await listObjects()).toBe(6);
      const fences = await h.db.query(
        'SELECT upload_id FROM vault_relay_upload_fences',
      );
      expect(fences.rows).toEqual([]);
      const chunks = await h.db.query(
        'SELECT upload_id FROM vault_relay_chunks',
      );
      expect(chunks.rows).toHaveLength(6);
      const actions = (await new VaultRelayStore(h.db).listAudit(20))
        .filter((entry) => entry.accountHandle === handle)
        .map((entry) => entry.action);
      expect(actions.sort()).toEqual([
        'lapse_sweep_completed',
        'lapse_sweep_incomplete',
        'lapse_sweep_started',
      ]);
      expect((await sweep()).swept).toEqual([]);
    });

    it('does not hold up the other accounts', async () => {
      const handle = await h.relay.accountHandle('acct-old');
      refuseDelete = (key) => key.includes(handle);
      await sweep({ limit: 1 });
      await sweep({ limit: 1 });
      await sweep({ limit: 1 });
      expect(await swept('acct-old')).toBeNull();
      expect(await swept('acct-old2')).toBe(h.clock.now);
    });

    it('is still deleted when the account is renewed, and nothing newer is', async () => {
      const handle = await h.relay.accountHandle('acct-old');
      refuseDelete = (key) => key.includes(handle);
      await sweep();
      refuseDelete = undefined;
      enabled.add('acct-old');
      expect((await call('acct-old', 'GET', '/v1/snapshots')).status).toBe(200);
      await upload('acct-old', 3);
      const run = await sweep();
      expect(run.failed).toEqual([]);
      expect(run.swept).toEqual([]);
      expect(await listObjects()).toBe(7);
      expect(
        (await call('acct-old', 'GET', '/v1/snapshots/3/chunks/0')).status,
      ).toBe(200);
    });
  });

  it('clears a lapse whose renewal no device reported, so a later one gets a full window', async () => {
    // acct-in lapsed inside the window; it renews, but no device calls.
    enabled.add('acct-in');
    const dry = await sweep({ dryRun: true, limit: 100 });
    expect(dry.cleared).toBe(1);
    expect((await h.relay.operatorView('acct-in')).lapsedAt).not.toBeNull();
    const run = await sweep({ limit: 100 });
    expect(run.cleared).toBe(1);
    expect((await h.relay.operatorView('acct-in')).lapsedAt).toBeNull();

    h.clock.now += (WINDOW_DAYS + 1) * DAY;
    lapse('acct-in');
    const later = await sweep({ limit: 100 });
    expect(later.swept).toEqual([]);
    expect((await h.relay.operatorView('acct-in')).snapshots).toHaveLength(2);
    expect((await h.relay.operatorView('acct-in')).lapsedAt).toBe(
      new Date(h.clock.now).toISOString(),
    );
  });

  it('is idempotent and never re-audits a swept account', async () => {
    await sweep();
    const second = await sweep();
    expect(second.swept).toEqual([]);
    expect(await new VaultRelayStore(h.db).listAudit(20)).toHaveLength(4);
  });

  it('is bounded per run and resumes where the last run stopped', async () => {
    const swept: string[] = [];
    let runs = 0;
    for (;;) {
      const run = await sweep({ limit: 1 });
      expect(run.swept.length).toBeLessThanOrEqual(1);
      swept.push(...run.swept.map((entry) => entry.account));
      runs += 1;
      if (!run.more) break;
      expect(runs).toBeLessThan(10);
    }
    expect(runs).toBeGreaterThan(1);
    expect(swept.sort()).toEqual(
      [
        await h.relay.accountHandle('acct-old'),
        await h.relay.accountHandle('acct-old2'),
      ].sort(),
    );
  });

  it('starts the window for a lapse the relay never observed', async () => {
    // acct-ok lapses, but none of its devices call again.
    lapse('acct-ok');
    const run = await sweep({ limit: 100 });
    expect(run.discovered).toBeGreaterThanOrEqual(1);
    expect((await h.relay.operatorView('acct-ok')).lapsedAt).toBe(
      new Date(h.clock.now).toISOString(),
    );
    // Discovery does not delete: the window starts now.
    expect((await h.relay.operatorView('acct-ok')).snapshots).toHaveLength(2);
    h.clock.now += (WINDOW_DAYS + 1) * DAY;
    const later = await sweep();
    expect(later.swept.map((entry) => entry.account)).toContain(
      await h.relay.accountHandle('acct-ok'),
    );
  });

  it('a dry run records no lapse', async () => {
    lapse('acct-ok');
    const run = await sweep({ dryRun: true, limit: 100 });
    expect(run.discovered).toBeGreaterThanOrEqual(1);
    expect((await h.relay.operatorView('acct-ok')).lapsedAt).toBeNull();
  });

  it('rejects invalid options', async () => {
    await expect(sweep({ limit: 0 })).rejects.toMatchObject({
      code: 'invalid_request',
    });
    await expect(sweep({ limit: 101 })).rejects.toMatchObject({
      code: 'invalid_request',
    });
    await expect(sweep({ cursor: 'a b' })).rejects.toMatchObject({
      code: 'invalid_request',
    });
    await expect(
      h.relay.sweepLapsedAccounts({ operator: '' }),
    ).rejects.toMatchObject({ code: 'invalid_request' });
  });

  it('is an admin route that records the operator from the token context', async () => {
    const unauthorized = await h.relay.handleAdmin(
      adminRequest('POST', '/admin/v1/lapse-sweep', {}, 'wrong-token'),
    );
    expect(unauthorized.status).toBe(401);

    const bad = await h.relay.handleAdmin(
      adminRequest('POST', '/admin/v1/lapse-sweep', { limit: 'x' }),
    );
    expect(bad.status).toBe(400);

    const dry = await h.relay.handleAdmin(
      adminRequest('POST', '/admin/v1/lapse-sweep', { dryRun: true }),
    );
    expect(dry.status).toBe(200);
    expect(((await dry.json()) as { swept: unknown[] }).swept).toHaveLength(2);

    const request = adminRequest('POST', '/admin/v1/lapse-sweep', {});
    request.headers.set('x-vault-operator', 'will');
    const real = await h.relay.handleAdmin(request);
    expect(real.status).toBe(200);
    const body = (await real.json()) as { operator: string; swept: unknown[] };
    expect(body.swept).toHaveLength(2);
    expect(body.operator).toMatch(/^will\/token:[0-9a-f]{12}$/);
    expect(body.operator).not.toContain('test-admin-token');
  });
});
