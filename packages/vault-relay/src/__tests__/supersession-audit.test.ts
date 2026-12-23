/** Supersession under concurrency and its durable audit trail (#4840). */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { VaultRelayStore } from '../metadata-store.js';
import {
  adminRequest,
  createHarness,
  type Harness,
  newDevice,
  registerDevice,
} from './helpers.js';

let h: Harness;

beforeEach(async () => {
  h = await createHarness();
  for (const account of ['acct-a', 'acct-b', 'acct-c']) {
    await registerDevice(h, newDevice(account, `device-${account}`));
  }
});

afterEach(async () => {
  await h.close();
});

const settled = async (calls: Array<Promise<string>>) =>
  (await Promise.allSettled(calls)).map((result) =>
    result.status === 'fulfilled'
      ? result.value
      : (result.reason as { code: string }).code,
  );

const supersededBy = async (account: string) =>
  (await h.relay.operatorView(account)).supersededBy;

describe('concurrent supersede calls', () => {
  it('cannot both succeed when they would form a loop', async () => {
    const results = await settled([
      h.relay.supersedeAccount('acct-a', 'acct-b'),
      h.relay.supersedeAccount('acct-b', 'acct-a'),
    ]);
    expect(results.filter((r) => r === 'superseded')).toHaveLength(1);
    const links = [
      await supersededBy('acct-a'),
      await supersededBy('acct-b'),
    ].filter(Boolean);
    expect(links).toHaveLength(1);
  });

  it('cannot both succeed when they would form a chain', async () => {
    const results = await settled([
      h.relay.supersedeAccount('acct-a', 'acct-b'),
      h.relay.supersedeAccount('acct-b', 'acct-c'),
    ]);
    expect(results.filter((r) => r === 'superseded')).toHaveLength(1);
  });
});

describe('supersession audit', () => {
  it('keeps set, cleared and re-set records with the original superseded_at', async () => {
    const admin = (method: string, body?: unknown) => {
      const request = adminRequest(
        method,
        '/admin/v1/accounts/acct-a/superseded-by',
        body,
      );
      request.headers.set('x-vault-operator', 'alice');
      return h.relay.handleAdmin(request);
    };
    const first = h.clock.now;
    expect((await admin('PUT', { supersededBy: 'acct-b' })).status).toBe(201);
    // A repeat changes nothing and records nothing.
    expect((await admin('PUT', { supersededBy: 'acct-b' })).status).toBe(200);
    h.clock.now += 1000;
    expect((await admin('DELETE')).status).toBe(204);
    h.clock.now += 1000;
    expect((await admin('PUT', { supersededBy: 'acct-c' })).status).toBe(201);

    const account = await h.relay.accountHandle('acct-a');
    const toB = await h.relay.accountHandle('acct-b');
    const toC = await h.relay.accountHandle('acct-c');
    const records = (await new VaultRelayStore(h.db).listAudit(10)).reverse();
    expect(records.map((r) => [r.action, r.at, r.accountHandle])).toEqual([
      ['supersession_set', first, account],
      ['supersession_cleared', first + 1000, account],
      ['supersession_set', first + 2000, account],
    ]);
    expect(records.map((r) => JSON.parse(r.detail as string))).toEqual([
      { supersededAt: first, supersededBy: toB },
      { supersededAt: first, supersededBy: toB },
      { supersededAt: first + 2000, supersededBy: toC },
    ]);
    for (const record of records) {
      expect(record.operator).toMatch(/^alice\/token:[0-9a-f]{12}$/);
    }
    expect(JSON.stringify(records)).not.toContain('acct-');
  });
});
