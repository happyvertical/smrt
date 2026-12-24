/**
 * Keeping an account able to back up (#4819): a retried or abandoned begin, a
 * snapshot larger than half the byte quota, and the high-water mark that shows
 * a client `latest` has rolled back.
 */
import { randomBytes } from 'node:crypto';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { sha256Hex } from '../encoding.js';
import {
  adminRequest,
  createHarness,
  DEFAULT_POLICY,
  type Harness,
  leaseToken,
  newDevice,
  registerDevice,
  signed,
  type TestDevice,
  uploadSnapshot,
} from './helpers.js';

let h: Harness;
let a1: TestDevice;
let a2: TestDevice;

beforeEach(async () => {
  h = await createHarness();
  a1 = newDevice('acct-a', 'device-a1');
  a2 = newDevice('acct-a', 'device-a2');
  await registerDevice(h, a1);
  await registerDevice(h, a2);
});

afterEach(async () => {
  await h.close();
});

async function begin(
  device: TestDevice,
  fencingToken: number,
  sequence: number,
  blob: Uint8Array,
) {
  const response = await h.relay.handle(
    signed(h, device, 'POST', '/v1/uploads', {
      body: JSON.stringify({
        fencingToken,
        sequence,
        byteSize: blob.length,
        chunkSize: 4096,
        sha256: sha256Hex(blob),
      }),
    }),
  );
  return {
    status: response.status,
    body: (await response.json()) as {
      uploadId: string;
      expiresAt: string;
      error?: string;
    },
  };
}

async function finish(device: TestDevice, uploadId: string, blob: Uint8Array) {
  const put = await h.relay.handle(
    signed(h, device, 'PUT', `/v1/uploads/${uploadId}/chunks/0`, {
      body: blob,
    }),
  );
  if (put.status !== 200) return put.status;
  return (
    await h.relay.handle(
      signed(h, device, 'POST', `/v1/uploads/${uploadId}/commit`),
    )
  ).status;
}

const view = () => h.relay.operatorView('acct-a');

describe('retried begin', () => {
  it('returns the same upload, under the current fencing token', async () => {
    const blob = randomBytes(100);
    const first = await begin(a1, await leaseToken(h, a1), 1, blob);
    expect(first.status).toBe(201);
    h.clock.now += 1000;
    // The answer was lost; the device re-acquired, so the token moved on.
    const retry = await begin(a1, await leaseToken(h, a1), 1, blob);
    expect(retry.status).toBe(201);
    expect(retry.body).toEqual(first.body);
    expect((await view()).usage).toMatchObject({
      usedBytes: 100,
      usedSnapshots: 1,
    });
    expect(await finish(a1, retry.body.uploadId, blob)).toBe(201);
  });

  it('gives two identical concurrent begins one upload', async () => {
    const blob = randomBytes(700_000);
    const token = await leaseToken(h, a1);
    const [one, two] = await Promise.all([
      begin(a1, token, 1, blob),
      begin(a1, token, 1, blob),
    ]);
    expect([one.status, two.status]).toEqual([201, 201]);
    expect(one.body.uploadId).toBe(two.body.uploadId);
    expect((await view()).usage?.usedSnapshots).toBe(1);
  });

  it('supersedes the device’s earlier upload when the content changed', async () => {
    const token = await leaseToken(h, a1);
    const first = await begin(a1, token, 1, randomBytes(100));
    const resealed = randomBytes(100);
    const second = await begin(a1, token, 1, resealed);
    expect(second.status).toBe(201);
    expect(second.body.uploadId).not.toBe(first.body.uploadId);
    expect((await view()).snapshots).toHaveLength(1);
    expect(await finish(a1, second.body.uploadId, resealed)).toBe(201);
  });

  it('takes another device’s dead upload out only when the quota needs it', async () => {
    const stale = await begin(
      a1,
      await leaseToken(h, a1),
      1,
      randomBytes(600_000),
    );
    expect(stale.status).toBe(201);
    h.clock.now += 31_000;
    const small = await begin(a2, await leaseToken(h, a2), 2, randomBytes(100));
    expect(small.status).toBe(201);
    expect((await view()).snapshots).toHaveLength(2);
    const large = await begin(
      a2,
      await leaseToken(h, a2),
      3,
      randomBytes(600_000),
    );
    expect(large.status).toBe(201);
    expect((await view()).snapshots.map((s) => s.sequence)).toEqual([3]);
  });
});

describe('a snapshot larger than half the byte quota', () => {
  async function keeping(keepLast: number) {
    await h.close();
    h = await createHarness({
      policy: { ...DEFAULT_POLICY, retention: { keepLast, keepWithinMs: 0 } },
    });
    await registerDevice(h, a1);
  }
  const big = () => randomBytes(600_000);
  const upload = async (sequence: number) => {
    h.clock.now += 1000;
    return (await uploadSnapshot(h, a1, sequence, big(), 4096)).status;
  };
  const sequences = async () => (await view()).snapshots.map((s) => s.sequence);

  it('can be backed up again and again, pruning only after publishing', async () => {
    await keeping(1);
    expect(await upload(1)).toBe(201);
    h.clock.now += 1000;
    const pending = await begin(a1, await leaseToken(h, a1), 2, big());
    expect(pending.status).toBe(201);
    // The old copy stays until the new one is published.
    expect(await sequences()).toEqual([2, 1]);
    await h.relay.handle(
      signed(h, a1, 'DELETE', `/v1/uploads/${pending.body.uploadId}`),
    );
    expect(await sequences()).toEqual([1]);
    expect(await upload(3)).toBe(201);
    expect(await sequences()).toEqual([3]);
    expect((await view()).usage?.usedBytes).toBe(600_000);
  }, 30_000);

  it('is refused, and removes nothing, when retention protects the old one', async () => {
    await keeping(2);
    expect(await upload(1)).toBe(201);
    expect(await upload(2)).toBe(413);
    expect(await sequences()).toEqual([1]);
  }, 30_000);
});

describe('highWaterSequence', () => {
  it('shows that latest rolled back after snapshots were removed', async () => {
    const get = async (path: string) => {
      const response = await h.relay.handle(signed(h, a1, 'GET', path));
      return { status: response.status, body: await response.json() };
    };
    expect(await get('/v1/snapshots/latest')).toEqual({
      status: 404,
      body: { error: 'no_snapshot', highWaterSequence: 0 },
    });
    await uploadSnapshot(h, a1, 1, randomBytes(10));
    await uploadSnapshot(h, a1, 2, randomBytes(10));
    expect((await get('/v1/snapshots/latest')).body).toMatchObject({
      sequence: 2,
      highWaterSequence: 2,
    });
    // An operator removes the newest without lowering the mark: the reset is
    // the only API that removes it, so drop the row directly.
    await h.db.query('DELETE FROM vault_relay_snapshots WHERE sequence = 2');
    expect((await get('/v1/snapshots/latest')).body).toMatchObject({
      sequence: 1,
      highWaterSequence: 2,
    });
    expect((await get('/v1/snapshots')).body).toMatchObject({
      highWaterSequence: 2,
    });
    // An operator reset lowers it on purpose.
    await h.relay.handleAdmin(
      adminRequest('POST', '/admin/v1/accounts/acct-a/high-water', {
        highWaterSequence: 1,
      }),
    );
    expect((await get('/v1/snapshots/latest')).body).toMatchObject({
      highWaterSequence: 1,
    });
  });
});
