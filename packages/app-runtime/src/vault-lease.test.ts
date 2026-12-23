/**
 * Client lease keeper (#4805): acquire from the local base, renew ahead of
 * the monotonic deadline, and degrade to read-only on loss or divergence.
 */

import {
  chmodSync,
  mkdtempSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  VaultLeaseClient,
  VaultLeaseError,
  VaultLeaseKeeper,
  type VaultLeaseState,
  type VaultRelayResponse,
} from './vault-lease.js';
import {
  readVaultSyncRecord,
  VAULT_SYNC_FILE,
  writeVaultSyncRecord,
} from './vault-sync-state.js';

let stateRoot: string;
let clock: number;
let wallClock: number;
let pending: Array<{ callback: () => void; at: number }>;
let calls: Array<{ path: string; body?: Record<string, unknown> }>;
let replies: Array<VaultRelayResponse | Error>;

const timers = {
  set(callback: () => void, delayMs: number) {
    const entry = { callback, at: clock + delayMs };
    pending.push(entry);
    return entry;
  },
  clear(handle: unknown) {
    pending = pending.filter((entry) => entry !== handle);
  },
};

const client = new VaultLeaseClient({
  async send(_method, path, body) {
    calls.push({ path, body });
    const reply = replies.shift();
    if (!reply) throw new Error(`unexpected call ${path}`);
    if (reply instanceof Error) throw reply;
    return reply;
  },
});

function granted(fencingToken: number, headSequence = 0): VaultRelayResponse {
  return { status: 200, body: { fencingToken, ttlMs: 30_000, headSequence } };
}

function keeper(states: VaultLeaseState[] = []) {
  return new VaultLeaseKeeper({
    client,
    stateRoot,
    accountId: 'acct-a',
    monotonicNow: () => clock,
    wallNow: () => wallClock,
    timers,
    onChange: (state) => states.push(state),
  });
}

async function runTimers(): Promise<void> {
  const due = pending.filter((entry) => entry.at <= clock);
  pending = pending.filter((entry) => entry.at > clock);
  for (const entry of due) entry.callback();
  await new Promise((resolve) => setImmediate(resolve));
}

beforeEach(() => {
  stateRoot = mkdtempSync(join(realpathSync(tmpdir()), 'smrt-vault-lease-'));
  clock = 1_000;
  wallClock = 1_700_000_000_000;
  pending = [];
  calls = [];
  replies = [];
});

afterEach(() => {
  rmSync(stateRoot, { recursive: true, force: true });
});

describe('VaultLeaseKeeper', () => {
  it('loses the lease when the wall clock passes the TTL while the monotonic clock is frozen (#4826)', async () => {
    replies.push(granted(7));
    const lease = keeper();
    expect(await lease.start()).toBe('held');
    // OS sleep: monotonic time stands still, wall time moves on.
    wallClock += 30_000;
    expect(lease.state).toBe('lost');
    expect(lease.fencingToken).toBeNull();
    expect(() => lease.assertWritable()).toThrow();
  });

  it('does not extend the lease when the wall clock moves backwards (#4826)', async () => {
    replies.push(granted(7));
    const lease = keeper();
    await lease.start();
    wallClock -= 3_600_000;
    expect(lease.state).toBe('held');
    clock += 30_000;
    expect(lease.state).toBe('lost');
  });

  it('acquires from the local base and marks local writes pending', async () => {
    writeVaultSyncRecord(stateRoot, {
      accountId: 'acct-a',
      baseSequence: 4,
      lineage: [{ sequence: 4, digest: 'a'.repeat(64) }],
      highestSeenSequence: 4,
      localWritesPending: false,
    });
    replies.push(granted(7, 4));
    const lease = keeper();
    expect(await lease.start()).toBe('held');
    expect(calls[0]).toEqual({
      path: '/v1/lease/acquire',
      body: { baseSequence: 4 },
    });
    expect(lease.fencingToken).toBe(7);
    expect(() => lease.assertWritable()).not.toThrow();
    expect(readVaultSyncRecord(stateRoot)?.localWritesPending).toBe(true);
  });

  it('stops, without retrying, when the relay says the account was replaced (#4817)', async () => {
    replies.push({ status: 409, body: { error: 'account_superseded' } });
    const states: VaultLeaseState[] = [];
    const lease = keeper(states);
    expect(await lease.start()).toBe('superseded');
    expect(states).toEqual(['superseded']);
    expect(() => lease.assertWritable()).toThrow();
    // Nothing is scheduled: a replaced account is not retried.
    expect(pending).toEqual([]);
    expect(calls).toHaveLength(1);
  });

  it('does not raise the downgrade floor to a granted head that is a hole', async () => {
    writeVaultSyncRecord(stateRoot, {
      accountId: 'acct-a',
      baseSequence: 4,
      lineage: [{ sequence: 4, digest: 'a'.repeat(64) }],
      highestSeenSequence: 4,
      localWritesPending: false,
    });
    // The relay head moved to 9 for an upload that never committed; this
    // device (at the latest committed sequence 4) is allowed to acquire past
    // it. A hostile relay can also just claim a huge head.
    replies.push(granted(7, 9));
    expect(await keeper().start()).toBe('held');
    expect(readVaultSyncRecord(stateRoot)).toMatchObject({
      baseSequence: 4,
      highestSeenSequence: 4,
      localWritesPending: true,
    });
    replies.push(granted(8, 2 ** 40));
    await keeper().start();
    expect(readVaultSyncRecord(stateRoot)?.highestSeenSequence).toBe(4);
  });

  it('renews ahead of expiry and stays writable', async () => {
    replies.push(granted(1), granted(1));
    const lease = keeper();
    await lease.start();
    clock += 10_000;
    await runTimers();
    expect(calls.map((call) => call.path)).toEqual([
      '/v1/lease/acquire',
      '/v1/lease/renew',
    ]);
    clock += 20_000;
    expect(lease.writable()).toBe(true);
  });

  it('degrades to read-only at the monotonic deadline without a renewal', async () => {
    const states: VaultLeaseState[] = [];
    replies.push(granted(1));
    const lease = keeper(states);
    await lease.start();
    clock += 25_000; // 30 s lease minus the 5 s safety margin.
    expect(lease.writable()).toBe(false);
    expect(states).toEqual(['held', 'lost']);
    expect(lease.fencingToken).toBeNull();
    let error: unknown;
    try {
      lease.assertWritable();
    } catch (caught) {
      error = caught;
    }
    expect(error).toBeInstanceOf(VaultLeaseError);
    expect((error as VaultLeaseError).code).toBe('vault_lease_lost');
  });

  it('keeps the lease through a transient relay failure, then loses it at the deadline', async () => {
    replies.push(granted(1), new VaultLeaseError('relay_error'));
    const lease = keeper();
    await lease.start();
    clock += 10_000;
    await runTimers();
    expect(lease.state).toBe('held');
    clock += 16_000;
    expect(lease.state).toBe('lost');
  });

  it('goes read-only when the relay reports the lease lost', async () => {
    replies.push(granted(1), {
      status: 409,
      body: { error: 'lease_lost' },
    });
    const lease = keeper();
    await lease.start();
    expect(await lease.renew()).toBe('lost');
  });

  it('reports must-restore when the account moved on', async () => {
    replies.push({
      status: 409,
      body: { error: 'must_restore_first', headSequence: 9, latestSequence: 9 },
    });
    const states: VaultLeaseState[] = [];
    const lease = keeper(states);
    expect(await lease.start()).toBe('must-restore');
    expect(lease.writable()).toBe(false);
    expect(states).toEqual(['must-restore']);
    expect(readVaultSyncRecord(stateRoot)).toBeNull();
  });

  it('reports another holder distinctly', async () => {
    replies.push({
      status: 409,
      body: { error: 'lease_held', holder: 'device-b', expiresAt: 'x' },
    });
    expect(await keeper().start()).toBe('held-elsewhere');
  });

  it('treats a malformed grant as unavailable', async () => {
    replies.push({ status: 200, body: { fencingToken: 'one' } });
    expect(await keeper().start()).toBe('unavailable');
  });

  it('records a publish and clears pending writes', async () => {
    replies.push(granted(1));
    const lease = keeper();
    await lease.start();
    lease.recordPublished(1, 'b'.repeat(64));
    expect(readVaultSyncRecord(stateRoot)).toMatchObject({
      baseSequence: 1,
      highestSeenSequence: 1,
      localWritesPending: false,
    });
    expect(() => lease.recordPublished(1, 'b'.repeat(64))).toThrow('advance');
  });

  it('releases the granted lease when the position cannot be recorded', async () => {
    replies.push(granted(5), { status: 204, body: null });
    chmodSync(stateRoot, 0o500);
    try {
      await expect(keeper().start()).rejects.toThrow();
    } finally {
      chmodSync(stateRoot, 0o700);
    }
    expect(calls.at(-1)).toEqual({
      path: '/v1/lease/release',
      body: { fencingToken: 5 },
    });
  });

  it('releases on stop', async () => {
    replies.push(granted(3), { status: 204, body: null });
    const lease = keeper();
    await lease.start();
    await lease.stop();
    expect(calls.at(-1)).toEqual({
      path: '/v1/lease/release',
      body: { fencingToken: 3 },
    });
    expect(lease.state).toBe('stopped');
  });

  it('ignores a renewal that answers after stop (no revival, no new timer)', async () => {
    let answerRenewal: (reply: VaultRelayResponse) => void = () => undefined;
    const slow = new VaultLeaseClient({
      async send(_method, path, body) {
        calls.push({ path, body });
        if (path === '/v1/lease/renew') {
          return new Promise<VaultRelayResponse>((resolve) => {
            answerRenewal = resolve;
          });
        }
        const reply = replies.shift();
        if (!reply) throw new Error(`unexpected call ${path}`);
        if (reply instanceof Error) throw reply;
        return reply;
      },
    });
    replies.push(granted(5), { status: 204, body: null });
    const lease = new VaultLeaseKeeper({
      client: slow,
      stateRoot,
      accountId: 'acct-a',
      monotonicNow: () => clock,
      timers,
    });
    await lease.start();
    const renewing = lease.renew();
    await lease.stop();
    pending = [];
    answerRenewal(granted(5));
    await renewing;
    expect(lease.state).toBe('stopped');
    expect(lease.writable()).toBe(false);
    expect(pending).toEqual([]);
  });

  /** A keeper whose acquisition is answered by the test. */
  function slowKeeper(states: VaultLeaseState[] = []) {
    let answer: (reply: VaultRelayResponse) => void = () => undefined;
    const lease = new VaultLeaseKeeper({
      client: new VaultLeaseClient({
        async send(_method, path, body) {
          calls.push({ path, body });
          return path === '/v1/lease/acquire'
            ? new Promise<VaultRelayResponse>((resolve) => {
                answer = resolve;
              })
            : { status: 204, body: null };
        },
      }),
      stateRoot,
      accountId: 'acct-a',
      monotonicNow: () => clock,
      wallNow: () => wallClock,
      timers,
      onChange: (state) => states.push(state),
    });
    return { lease, answer: (reply: VaultRelayResponse) => answer(reply) };
  }

  it('releases a lease granted after stop and records nothing (#4810)', async () => {
    const { lease, answer } = slowKeeper();
    const starting = lease.start();
    const stopped = lease.stop();
    answer(granted(5));
    expect(await starting).toBe('stopped');
    await stopped;
    expect(readVaultSyncRecord(stateRoot)).toBeNull();
    expect(calls.at(-1)).toEqual({
      path: '/v1/lease/release',
      body: { fencingToken: 5 },
    });
    expect(lease.state).toBe('stopped');
    expect(pending).toEqual([]);
    // Stopping is final: no new request and no late publish.
    expect(await lease.start()).toBe('stopped');
    expect(calls).toHaveLength(2);
    expect(() => lease.recordPublished(1, 'b'.repeat(64))).toThrow(
      VaultLeaseError,
    );
    expect(readVaultSyncRecord(stateRoot)).toBeNull();
  });

  it('stays stopped when the relay refuses after stop (#4810)', async () => {
    const states: VaultLeaseState[] = [];
    const { lease, answer } = slowKeeper(states);
    const starting = lease.start();
    const stopped = lease.stop();
    answer({ status: 409, body: { error: 'lease_held' } });
    expect(await starting).toBe('stopped');
    await stopped;
    expect(states).toEqual(['stopped']);
  });
});

describe('vault sync record', () => {
  const digest = (character: string) => character.repeat(64);
  const at4 = {
    accountId: 'acct-a',
    baseSequence: 4,
    highestSeenSequence: 6,
    localWritesPending: true,
    lineage: [
      { sequence: 4, digest: digest('b') },
      { sequence: 3, digest: digest('a') },
    ],
    relayHighWater: 8,
    acceptedHighWater: 7,
  };

  it('never moves back to a position read before another writer advanced it (#4810)', () => {
    const current = writeVaultSyncRecord(stateRoot, at4);
    const stale = {
      accountId: 'acct-a',
      baseSequence: 3,
      highestSeenSequence: 3,
      localWritesPending: false,
      lineage: [{ sequence: 3, digest: digest('a') }],
    };
    expect(writeVaultSyncRecord(stateRoot, stale)).toEqual(current);
    expect(readVaultSyncRecord(stateRoot)).toEqual(current);
    // A stale position without its digest does not mark this one as legacy.
    writeVaultSyncRecord(stateRoot, {
      ...stale,
      lineage: [],
      legacyPosition: true,
    });
    expect(readVaultSyncRecord(stateRoot)).toEqual(current);
  });

  it.each([
    ['a shorter history', { lineage: at4.lineage.slice(0, 1) }],
    ['no digest', { lineage: [], legacyPosition: true as const }],
    ['another digest', { lineage: [{ sequence: 4, digest: digest('c') }] }],
  ])('keeps the known history at the same sequence over %s', (_name, view) => {
    writeVaultSyncRecord(stateRoot, at4);
    writeVaultSyncRecord(stateRoot, {
      ...at4,
      ...view,
      highestSeenSequence: 4,
      localWritesPending: false,
    });
    // A backup or a restore at this very position settles the pending mark.
    expect(readVaultSyncRecord(stateRoot)).toEqual({
      schemaVersion: 2,
      ...at4,
      localWritesPending: false,
    });
  });

  it('moves forward, and starts anew for another account', () => {
    writeVaultSyncRecord(stateRoot, at4);
    // A restore over a long gap brings a history that lacks this position.
    const restored = {
      accountId: 'acct-a',
      baseSequence: 9,
      highestSeenSequence: 9,
      localWritesPending: false,
      lineage: [{ sequence: 9, digest: digest('d') }],
    };
    expect(writeVaultSyncRecord(stateRoot, restored)).toMatchObject(restored);
    const fresh = {
      accountId: 'acct-b',
      baseSequence: 0,
      highestSeenSequence: 0,
      localWritesPending: true,
      lineage: [],
    };
    expect(writeVaultSyncRecord(stateRoot, fresh)).toEqual({
      schemaVersion: 2,
      ...fresh,
      relayHighWater: 0,
      acceptedHighWater: 0,
    });
  });

  it('does not overwrite a damaged record, whose position would be lost', () => {
    const path = join(stateRoot, VAULT_SYNC_FILE);
    writeFileSync(path, '{}', { mode: 0o600 });
    expect(() => writeVaultSyncRecord(stateRoot, at4)).toThrow(
      'cannot be verified',
    );
    rmSync(path);
    expect(writeVaultSyncRecord(stateRoot, at4).baseSequence).toBe(4);
  });

  it('refuses a record of another account', async () => {
    writeVaultSyncRecord(stateRoot, {
      accountId: 'acct-b',
      baseSequence: 0,
      lineage: [],
      highestSeenSequence: 0,
      localWritesPending: false,
    });
    await expect(keeper().start()).rejects.toThrow('different vault account');
  });

  it('refuses a damaged or non-private record', () => {
    writeFileSync(join(stateRoot, VAULT_SYNC_FILE), '{"schemaVersion":1}', {
      mode: 0o600,
    });
    expect(() => readVaultSyncRecord(stateRoot)).toThrow('cannot be verified');
    rmSync(join(stateRoot, VAULT_SYNC_FILE));
    writeFileSync(
      join(stateRoot, VAULT_SYNC_FILE),
      JSON.stringify({
        schemaVersion: 2,
        lineage: [],
        relayHighWater: 0,
        acceptedHighWater: 0,
        accountId: 'acct-a',
        baseSequence: 0,
        highestSeenSequence: 0,
        localWritesPending: false,
      }),
      { mode: 0o644 },
    );
    expect(() => readVaultSyncRecord(stateRoot)).toThrow('cannot be verified');
  });
});
