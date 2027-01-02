import type { ApplicationDataScope } from '../application-data.js';
import {
  durableStoreNamespace,
  registerDurableResource,
  wipeDurableStore,
} from '../durable-store.js';
import { json, MAX_RESULT, snapshotScope } from '../view-registry.js';
import {
  openSnapshotStore,
  SNAPSHOT_DB_SUFFIX,
  type SnapshotStore,
} from './snapshot-store.js';

const COLLECTION = 'application-views:v1';
const MAX_ENTRIES = 64;
const MAX_BYTES = 2 * 1024 * 1024;
const MAX_AGE = 86_400_000;
const encoder = new TextEncoder();

interface Snapshot {
  key: string;
  savedAt: number;
  expiresAt: number;
  value: unknown;
}

export function viewSnapshotNamespace(
  input: Readonly<ApplicationDataScope>,
): string {
  const scope = snapshotScope(input);
  if (scope.learner !== undefined || (scope.mode ?? 'hosted') !== 'hosted') {
    throw new TypeError(
      'View snapshots require a hosted scope without a learner',
    );
  }
  return durableStoreNamespace({
    apiBase: JSON.stringify([
      'application-views',
      'hosted',
      scope.app,
      scope.server,
    ]),
    tenantId: scope.tenant,
    identityId: scope.principal,
    manifestHash: JSON.stringify([scope.authorization, scope.contract]),
  });
}

/** Remove a scope's snapshots even when no owner is mounted on this device. */
export async function wipeViewSnapshots(
  scope: Readonly<ApplicationDataScope>,
): Promise<void> {
  const namespace = viewSnapshotNamespace(scope);
  const active = wipeDurableStore(namespace);
  if (!globalThis.indexedDB) return active;
  const removal = new Promise<void>((resolve, reject) => {
    const request = indexedDB.deleteDatabase(namespace + SNAPSHOT_DB_SUFFIX);
    request.onsuccess = () => resolve();
    request.onerror = request.onblocked = () =>
      reject(new Error('View snapshot wipe failed'));
  });
  await Promise.all([active, removal]);
}

function validAge(age: number): boolean {
  return Number.isSafeInteger(age) && age > 0 && age <= MAX_AGE;
}

// One bounded blob per scope makes eviction and replacement a single IndexedDB
// transaction. Count the entire encoded record, including keys and timestamps.
function bytes(rows: Snapshot[]): number {
  return encoder.encode(JSON.stringify({ collection: COLLECTION, rows }))
    .length;
}

function restore(rows: unknown, now: number): Snapshot[] {
  if (!Array.isArray(rows) || rows.length > MAX_ENTRIES) return [];
  const valid: Snapshot[] = [];
  const keys = new Set<string>();
  for (const row of rows) {
    if (
      !row ||
      typeof row !== 'object' ||
      Array.isArray(row) ||
      Object.keys(row).length !== 4 ||
      typeof row.key !== 'string' ||
      row.key.length > MAX_RESULT ||
      keys.has(row.key) ||
      !Number.isSafeInteger(row.savedAt) ||
      row.savedAt < 0 ||
      !Number.isSafeInteger(row.expiresAt) ||
      !validAge(row.expiresAt - row.savedAt) ||
      row.savedAt > now
    )
      return [];
    keys.add(row.key);
    try {
      valid.push({
        key: row.key,
        savedAt: row.savedAt,
        expiresAt: row.expiresAt,
        value: json(row.value, MAX_RESULT).value,
      });
    } catch {
      return [];
    }
  }
  if (bytes(valid) > MAX_BYTES) return [];
  return valid.filter((row) => row.expiresAt > now);
}

export function createViewSnapshots(
  scope: Readonly<ApplicationDataScope>,
  onWipe?: () => void,
) {
  const namespace = viewSnapshotNamespace(scope);
  let wiped = false;
  let disposed = false;
  let generation = 0;
  let pending = Promise.resolve();
  let shutdown: Promise<void> | undefined;

  function revoke(): void {
    if (wiped) return;
    wiped = true;
    generation++;
    try {
      onWipe?.();
    } catch {
      // A failing observer must never prevent the durable wipe.
    }
  }

  async function connect(): Promise<SnapshotStore | undefined> {
    try {
      return await openSnapshotStore(namespace, revoke);
    } catch {
      return undefined;
    }
  }
  const ready = connect();
  // Keep the registration until outstanding transactions drain, including during
  // disposal. A wipe fences queued writes synchronously before awaiting the DB.
  function enqueue<T>(
    work: (store: SnapshotStore) => Promise<T>,
  ): Promise<T | undefined> {
    const operation = pending
      .then(async () => {
        const store = await ready;
        if (store) return work(store);
      })
      .catch(() => undefined);
    pending = operation.then(() => {});
    return operation;
  }

  function clear(): Promise<void> {
    generation++;
    return enqueue((store) => store.clear());
  }

  const unregister = registerDurableResource(namespace, {
    kind: 'persisted-collection',
    clear() {
      revoke();
      return clear();
    },
  });

  return {
    async load(key: string, maxAgeMs: number) {
      if (disposed || wiped || !validAge(maxAgeMs)) return;
      const current = generation;
      const row = await enqueue(async (store) => {
        const rows = await store.load(COLLECTION);
        return restore(rows, Date.now()).find((entry) => entry.key === key);
      });
      if (!row || current !== generation || disposed) return;
      const { value, savedAt } = row;
      const expiresAt = Math.min(row.expiresAt, savedAt + maxAgeMs);
      const now = Date.now();
      if (now < savedAt || now >= expiresAt) return;
      return { value, savedAt, expiresAt };
    },
    async save(key: string, value: unknown, maxAgeMs: number): Promise<void> {
      if (disposed || wiped || !validAge(maxAgeMs) || key.length > MAX_RESULT)
        return;
      const current = generation;
      const savedAt = Date.now();
      const expiresAt = savedAt + maxAgeMs;
      const entry = {
        key,
        value: json(value, MAX_RESULT).value,
        savedAt,
        expiresAt,
      };
      await enqueue(async (store) => {
        if (current !== generation) return;
        await store.update(COLLECTION, (rows) => {
          const now = Date.now();
          const next = restore(rows, now).filter((row) => row.key !== key);
          if (savedAt <= now && now < expiresAt) next.push(entry);
          while (next.length > MAX_ENTRIES || bytes(next) > MAX_BYTES)
            next.shift();
          return next.map((row) => ({ ...row }));
        });
      });
    },
    clear() {
      return disposed || wiped ? Promise.resolve() : clear();
    },
    dispose() {
      if (shutdown) return shutdown;
      disposed = true;
      shutdown = ready.then(async (store) => {
        // A wipe may enqueue a clear while disposal is draining.
        let drain: Promise<void>;
        do {
          drain = pending;
          await drain;
        } while (drain !== pending);
        unregister();
        store?.close();
      });
      return shutdown;
    },
  };
}
