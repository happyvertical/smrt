import 'fake-indexeddb/auto';
import { IDBFactory } from 'fake-indexeddb';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { wipeDurableStore } from '../durable-store.js';
import { listDurableNamespaces } from '../durable-store-sweep.js';
import { openSnapshotStore } from './snapshot-store.js';
import {
  createViewSnapshots,
  viewSnapshotNamespace,
  wipeViewSnapshots,
} from './view-snapshots.js';

const scope = {
  app: 'shop',
  server: 'api',
  tenant: 'tenant',
  principal: 'account',
  authorization: 'grant',
  contract: 'v1',
};
const key = JSON.stringify(['products.list', 'v1', {}]);
const age = 60_000;
const owners: ReturnType<typeof createViewSnapshots>[] = [];

function owner(onWipe?: () => void) {
  const snapshots = createViewSnapshots(scope, onWipe);
  owners.push(snapshots);
  return snapshots;
}

beforeEach(() => {
  vi.stubGlobal('indexedDB', new IDBFactory());
  vi.spyOn(Date, 'now').mockReturnValue(100_000);
});

afterEach(async () => {
  await Promise.all(owners.splice(0).map((store) => store.dispose()));
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it('persists a detached snapshot across disposal and isolates all scope dimensions', async () => {
  const first = owner();
  const value = { products: ['p1'] };
  const save = first.save(key, value, age);
  value.products.push('p2');
  await first.dispose();
  await save;
  const restored = owner();
  expect(await restored.load(key, age)).toEqual({
    value: { products: ['p1'] },
    savedAt: 100_000,
    expiresAt: 160_000,
  });
  expect(await restored.load(key.replace('v1', 'v2'), age)).toBeUndefined();
  for (const field of Object.keys(scope)) {
    const other = createViewSnapshots({ ...scope, [field]: 'other' });
    owners.push(other);
    expect(await other.load(key, age)).toBeUndefined();
  }
  expect(viewSnapshotNamespace({ ...scope, mode: 'hosted' })).toBe(
    viewSnapshotNamespace(scope),
  );
  expect(() => createViewSnapshots({ ...scope, mode: 'local' })).toThrow();
  expect(() => createViewSnapshots({ ...scope, learner: 'learner' })).toThrow();
});

it('rejects clock rollback, expired bodies, invalid lifetimes and longer requested retention', async () => {
  const store = owner();
  await store.save(key, 'body', age);
  vi.mocked(Date.now).mockReturnValue(99_999);
  expect(await store.load(key, age)).toBeUndefined();
  vi.mocked(Date.now).mockReturnValue(101_000);
  expect(await store.load(key, 1000)).toBeUndefined();
  expect(await store.load(key, age * 2)).toMatchObject({ expiresAt: 160_000 });
  vi.mocked(Date.now).mockReturnValue(160_000);
  expect(await store.load(key, age * 2)).toBeUndefined();
  for (const invalid of [0, -1, 1.5, Infinity, 86_400_001]) {
    await store.save(key, 'invalid', invalid);
    expect(await store.load(key, invalid)).toBeUndefined();
  }
});

it('atomically evicts oldest entries across owners, including key and UTF-8 overhead', async () => {
  const first = owner();
  const second = owner();
  const keys = Array.from({ length: 65 }, (_, index) =>
    JSON.stringify(['items', 'v1', index]),
  );
  await Promise.all(
    keys
      .slice(0, 64)
      .map((key, index) => (index % 2 ? first : second).save(key, index, age)),
  );
  expect(
    (
      await Promise.all(keys.slice(0, 64).map((key) => first.load(key, age)))
    ).filter(Boolean),
  ).toHaveLength(64);
  await first.save(keys[64], 64, age);
  expect(
    (await Promise.all(keys.map((key) => second.load(key, age)))).filter(
      Boolean,
    ),
  ).toHaveLength(64);
  await first.clear();
  const body = 'é'.repeat(131_070);
  for (const key of keys.slice(0, 8)) await first.save(key, body, age);
  expect(await second.load(keys[0], age)).toBeUndefined();
  expect(await second.load(keys[1], age)).toMatchObject({ value: body });
});

it('rejects malformed schema, invalid JSON and excessive records, then repairs on a live save', async () => {
  const store = owner();
  const raw = await openSnapshotStore(viewSnapshotNamespace(scope));
  const good = { key, savedAt: 100_000, expiresAt: 160_000, value: 'body' };
  try {
    for (const rows of [
      [{ ...good, version: 2 }],
      [{ ...good, value: new Date() }],
      [{ ...good, value: { constructor: 'invalid' } }],
      [{ ...good, expiresAt: Infinity }],
      [{ ...good, savedAt: 100_001 }],
      [good, good],
      Array.from({ length: 65 }, (_, index) => ({
        ...good,
        key: String(index),
      })),
    ]) {
      await raw.save('application-views:v1', rows);
      expect(await store.load(key, age)).toBeUndefined();
      await store.save(key, 'fresh', age);
      expect(await store.load(key, age)).toMatchObject({ value: 'fresh' });
    }
  } finally {
    raw.close();
  }
});

it('keeps the previous committed snapshot when IndexedDB aborts a replacement transaction', async () => {
  const store = owner();
  await store.save(key, 'committed', age);
  const put = IDBObjectStore.prototype.put;
  vi.spyOn(IDBObjectStore.prototype, 'put').mockImplementationOnce(function (
    this: IDBObjectStore,
    value,
    key,
  ) {
    const request = put.call(this, value, key);
    this.transaction.abort();
    return request;
  });
  await store.save(key, 'interrupted', age);
  expect(await store.load(key, age)).toMatchObject({ value: 'committed' });
});

it('fences pending writes and reads on clear, wipe and concurrent disposal', async () => {
  const onWipe = vi.fn();
  const first = owner(onWipe);
  const second = owner(onWipe);
  await first.save(key, 'old', age);
  const read = first.load(key, age);
  const write = first.save(key, 'stale', age);
  await first.clear();
  expect(await read).toBeUndefined();
  await write;
  expect(onWipe).not.toHaveBeenCalled();
  expect(await second.load(key, age)).toBeUndefined();
  await first.save(key, 'fresh', age);
  const disposing = first.dispose();
  const pending = second.save(key, 'stale', age);
  const wipe = wipeDurableStore(viewSnapshotNamespace(scope));
  expect(onWipe).toHaveBeenCalledTimes(2);
  await Promise.all([wipe, disposing, pending]);
  await second.save(key, 'after wipe', age);
  expect(await second.load(key, age)).toBeUndefined();
  expect(await owner().load(key, age)).toBeUndefined();
});

it('fences a wipe racing the initial database open and leaves no database behind', async () => {
  const onWipe = vi.fn();
  const store = owner(onWipe);
  const saving = store.save(key, 'pending', age);
  await wipeViewSnapshots(scope);
  await saving;
  expect(onWipe).toHaveBeenCalledTimes(1);
  expect(await listDurableNamespaces()).not.toContain(
    viewSnapshotNamespace(scope),
  );
  expect(await owner().load(key, age)).toBeUndefined();
});

it('wipes an inactive owner by scope without mounting or touching a neighboring account', async () => {
  const first = owner();
  const neighbor = createViewSnapshots({ ...scope, principal: 'other' });
  owners.push(neighbor);
  await first.save(key, 'first', age);
  await neighbor.save(key, 'neighbor', age);
  await first.dispose();
  expect(await listDurableNamespaces()).toContain(viewSnapshotNamespace(scope));
  await wipeViewSnapshots(scope);
  expect(await listDurableNamespaces()).not.toContain(
    viewSnapshotNamespace(scope),
  );
  expect(await neighbor.load(key, age)).toMatchObject({ value: 'neighbor' });
  expect(await owner().load(key, age)).toBeUndefined();
});

it('degrades to a cache miss when IndexedDB is absent or throws on open', async () => {
  for (const idb of [
    undefined,
    {
      open() {
        throw new Error('blocked');
      },
    },
  ]) {
    vi.stubGlobal('indexedDB', idb);
    const store = owner();
    await store.save(key, 'body', age);
    expect(await store.load(key, age)).toBeUndefined();
    await store.clear();
    await store.dispose();
  }
});
