/**
 * `_events` streams refuse transactions (#5291).
 *
 * A stream outlives the call that builds it, so no transaction is a valid
 * source. `buildChangeEventStream` throws synchronously and
 * `resolveChangeEventStartCursor` rejects for a transaction handle (the SDK
 * marker, kept by copies and Proxies) and inside a transaction a registered
 * context guard names. Everything the stream runs later runs in its build
 * context, not the context of the writer whose signal woke it.
 *
 * SQLite and DuckDB run here; the PGlite block runs under
 * `pnpm test:pglite` (SMRT_TEST_PGLITE=1).
 */
import { AsyncLocalStorage } from 'node:async_hooks';
import type { DatabaseInterface } from '@happyvertical/sql';
import { afterEach, describe, expect, it, vi } from 'vitest';
import * as changeFeed from '../change-feed';
import {
  appendChange,
  getChangesSince,
  registerChangeFeedWriter,
  resetChangeFeedWarnings,
} from '../change-feed';
import {
  setChangeFeedAuthorizer,
  setChangeFeedEntryVisibility,
} from '../change-feed-authz';
import {
  changeSignalSubscriberCount,
  publishChangeSignal,
  resetChangeSignals,
} from '../change-signals';
import { registerChangeStreamContextGuard } from '../change-stream-context-guards';
import { withEmbeddedWriteTransaction } from '../embedded-write-queue';
import {
  buildChangeEventStream,
  handleEventsRoute,
  resolveChangeEventStartCursor,
} from '../generators/events-route';
import { getTestDatabase } from '../testing/database';

vi.mock('../change-feed', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../change-feed')>();
  return {
    ...actual,
    getChangesSinceUnlessCancelled: vi.fn(
      actual.getChangesSinceUnlessCancelled,
    ),
  };
});

const TABLE = 'transaction_refusal_items';
const SCOPE = { enforced: false, tenantId: null } as const;
const REFUSED = /cannot be built from a transaction handle/;

const feedReads = () =>
  vi.mocked(changeFeed.getChangesSinceUnlessCancelled).mock.calls.length;

/** A Proxy over `target` that counts the data calls made through it. */
function counting<T extends object>(target: T): { handle: T; calls: number } {
  const counter = { handle: target, calls: 0 };
  counter.handle = new Proxy(target, {
    get(t, prop, receiver) {
      const value = Reflect.get(t, prop, receiver);
      if (typeof value !== 'function') return value;
      return (...args: unknown[]) => {
        counter.calls++;
        return (value as (...a: unknown[]) => unknown).apply(t, args);
      };
    },
  });
  return counter;
}

/**
 * Close `db` once every feed read a cancelled stream left queued has run: on
 * an embedded engine those reads wait in the write queue, so one more queued
 * read settles after them. Closing under a running native read can crash the
 * process (DuckDB).
 */
async function closeAfterReads(db: DatabaseInterface | undefined) {
  if (!db) return;
  await changeFeed
    .getChangesSinceUnlessCancelled(db, { since: 0 }, () => false)
    .catch(() => {});
  await db.close?.();
}

/** Read the stream until `predicate` holds for the text so far. */
async function readUntil(
  stream: ReadableStream<Uint8Array>,
  predicate: (text: string) => boolean,
  timeoutMs = 4000,
): Promise<string> {
  const reader = stream.getReader();
  const decoder = new TextDecoder();
  let text = '';
  const deadline = Date.now() + timeoutMs;
  try {
    while (!predicate(text)) {
      const remaining = deadline - Date.now();
      if (remaining <= 0) break;
      const next = await Promise.race([
        reader.read(),
        new Promise<'timeout'>((resolve) =>
          setTimeout(() => resolve('timeout'), remaining),
        ),
      ]);
      if (next === 'timeout' || next.done) break;
      text += decoder.decode(next.value, { stream: true });
    }
  } finally {
    await reader.cancel().catch(() => {});
  }
  return text;
}

/**
 * Assert both entry points refuse `handle` without subscribing, holding a
 * slot or reading the feed.
 */
async function expectRefused(
  root: DatabaseInterface,
  handle: DatabaseInterface,
  pattern: RegExp = REFUSED,
): Promise<void> {
  const counter = counting(handle);
  const subscribers = changeSignalSubscriberCount(root);
  const reads = feedReads();
  const release = vi.fn();
  expect(() =>
    buildChangeEventStream(counter.handle, {
      cursor: 0,
      tenantScope: SCOPE,
      releaseSubscriberSlot: release,
    }),
  ).toThrow(pattern);
  expect(() =>
    buildChangeEventStream(counter.handle, {
      cursor: null,
      tenantScope: SCOPE,
    }),
  ).toThrow(pattern);
  expect(release).toHaveBeenCalledTimes(1);
  await expect(
    resolveChangeEventStartCursor(counter.handle, null),
  ).rejects.toThrow(pattern);
  await expect(
    resolveChangeEventStartCursor(counter.handle, 7),
  ).rejects.toThrow(pattern);
  expect(changeSignalSubscriberCount(root)).toBe(subscribers);
  expect(changeSignalSubscriberCount(counter.handle)).toBe(0);
  expect(counter.calls).toBe(0);
  expect(feedReads()).toBe(reads);
}

/** Copies a caller might make of a transaction handle. */
function copiesOf(tx: DatabaseInterface): Record<string, DatabaseInterface> {
  return {
    spread: { ...tx } as DatabaseInterface,
    assign: Object.assign({}, tx) as DatabaseInterface,
    prototype: Object.create(tx) as DatabaseInterface,
    proxy: new Proxy(tx, {}) as DatabaseInterface,
  };
}

async function expectAccepted(root: DatabaseInterface): Promise<void> {
  const cursor = await resolveChangeEventStartCursor(root, null);
  expect(cursor).toBeGreaterThanOrEqual(0);
  const text = await readUntil(
    buildChangeEventStream(root, { cursor: 0, tenantScope: SCOPE }),
    (t) => t.includes('"rowId":"committed"'),
  );
  expect(text).toContain('"rowId":"committed"');
}

const engines = [
  { engine: 'sqlite', savepoints: true },
  { engine: 'duckdb', savepoints: false },
  { engine: 'pglite', savepoints: true },
] as const;

for (const { engine, savepoints } of engines) {
  const run =
    engine === 'pglite' && process.env.SMRT_TEST_PGLITE !== '1'
      ? describe.skip
      : describe;
  run(`_events streams refuse transaction handles (${engine})`, () => {
    let root: DatabaseInterface | undefined;

    async function openRoot(): Promise<DatabaseInterface> {
      registerChangeFeedWriter();
      resetChangeFeedWarnings();
      resetChangeSignals();
      root = (await getTestDatabase({
        type: engine,
        url: ':memory:',
        classes: [],
      })) as DatabaseInterface;
      await getChangesSince(root, { since: 0 });
      await appendChange(root, { table: TABLE, rowId: 'committed' });
      return root;
    }

    afterEach(async () => {
      resetChangeSignals();
      await closeAfterReads(root);
      root = undefined;
    });

    it('refuses the transaction() callback handle and its copies', async () => {
      const db = await openRoot();
      await db.transaction?.(async (tx) => {
        await expectRefused(db, tx);
        for (const [name, copy] of Object.entries(copiesOf(tx))) {
          await expect(
            expectRefused(db, copy),
            `${name} copy`,
          ).resolves.toBeUndefined();
        }
      });
      await expectAccepted(db);
    });

    it('refuses the beginTransaction() handle', async () => {
      const db = await openRoot();
      const begin = (
        db as { beginTransaction?: () => Promise<DatabaseInterface> }
      ).beginTransaction;
      if (!begin) return;
      const tx = (await begin.call(db)) as DatabaseInterface & {
        rollback(): Promise<void>;
      };
      try {
        await expectRefused(db, tx);
      } finally {
        await tx.rollback();
      }
    });

    it('refuses the framework transaction handle', async () => {
      const db = await openRoot();
      await withEmbeddedWriteTransaction(db, true, async (tx) => {
        await expectRefused(db, tx);
      });
      await expectAccepted(db);
    });

    if (savepoints) {
      it('refuses a nested savepoint handle', async () => {
        const db = await openRoot();
        let reached = false;
        await db.transaction?.(async (outer) => {
          await outer.transaction?.(async (inner) => {
            reached = true;
            await expectRefused(db, inner);
          });
        });
        expect(reached).toBe(true);
      });
    } else {
      it('refuses the handle a nested framework transaction reuses', async () => {
        const db = await openRoot();
        let reached = false;
        await withEmbeddedWriteTransaction(db, true, async (outer) => {
          await withEmbeddedWriteTransaction(
            outer,
            true,
            async (inner) => {
              reached = true;
              expect(inner).toBe(outer);
              await expectRefused(db, inner);
            },
            true,
          );
        });
        expect(reached).toBe(true);
      });
    }

    it('accepts the root', async () => {
      const db = await openRoot();
      await expectAccepted(db);
    });

    if (engine === 'pglite') {
      it('delivers the committed change that reuses a rolled-back sequence, and refuses the writer', async () => {
        const db = await openRoot();
        const head = await resolveChangeEventStartCursor(db, null);
        const stream = buildChangeEventStream(db, {
          cursor: head,
          tenantScope: SCOPE,
          heartbeatMs: 50,
        });
        await expect(
          db.transaction?.(async (tx) => {
            await appendChange(tx, { table: TABLE, rowId: 'rolled-back' });
            // While the writer holds the sequence, its handle is refused.
            expect(() =>
              buildChangeEventStream(tx, { cursor: null, tenantScope: SCOPE }),
            ).toThrow(REFUSED);
            await expect(
              resolveChangeEventStartCursor(tx, null),
            ).rejects.toThrow(REFUSED);
            throw new Error('roll back');
          }),
        ).rejects.toThrow('roll back');
        await appendChange(db, { table: TABLE, rowId: 'after-rollback' });
        const text = await readUntil(stream, (t) =>
          t.includes('"rowId":"after-rollback"'),
        );
        expect(text).toContain('"rowId":"after-rollback"');
        expect(text).not.toContain('rolled-back');
      });

      it('does not share a feed read between streams opened under different tenant scopes', async () => {
        const db = await openRoot();
        const head = await resolveChangeEventStartCursor(db, null);
        const readsFor = async (
          scopes: Array<{ enforced: boolean; tenantId: string | null }>,
        ) => {
          vi.mocked(changeFeed.getChangesSinceUnlessCancelled).mockClear();
          const streams = scopes.map((tenantScope) =>
            buildChangeEventStream(db, { cursor: head, tenantScope }),
          );
          // Let both catch-up reads start and finish.
          await new Promise((resolve) => setTimeout(resolve, 200));
          const calls = vi
            .mocked(changeFeed.getChangesSinceUnlessCancelled)
            .mock.calls.filter(([, options]) => options?.since === head);
          await Promise.all(streams.map((s) => s.cancel()));
          return calls.length;
        };
        expect(
          await readsFor([
            { enforced: true, tenantId: 'tenant-a' },
            { enforced: true, tenantId: 'tenant-a' },
          ]),
        ).toBe(1);
        expect(
          await readsFor([
            { enforced: true, tenantId: 'tenant-a' },
            { enforced: true, tenantId: 'tenant-b' },
          ]),
        ).toBe(2);
        // No tenant and an empty tenant id are different scopes.
        expect(
          await readsFor([
            { enforced: true, tenantId: null },
            { enforced: true, tenantId: '' },
          ]),
        ).toBe(2);
      });
    }
  });
}

describe('change-stream context guards', () => {
  let root: DatabaseInterface | undefined;
  const unregister: Array<() => void> = [];

  async function openRoot(): Promise<DatabaseInterface> {
    registerChangeFeedWriter();
    resetChangeFeedWarnings();
    resetChangeSignals();
    root = await getTestDatabase({
      type: 'sqlite',
      url: ':memory:',
      classes: [],
    });
    await getChangesSince(root, { since: 0 });
    await appendChange(root, { table: TABLE, rowId: 'committed' });
    return root;
  }

  afterEach(async () => {
    for (const fn of unregister.splice(0)) fn();
    resetChangeSignals();
    await closeAfterReads(root);
    root = undefined;
  });

  it('refuses both entry points with the guard reason while it names a transaction', async () => {
    const db = await openRoot();
    const store = new AsyncLocalStorage<boolean>();
    unregister.push(
      registerChangeStreamContextGuard(() =>
        store.getStore() ? 'the test transaction is open' : undefined,
      ),
    );
    await store.run(true, () =>
      expectRefused(db, db, /the test transaction is open/),
    );
    await expectAccepted(db);
  });

  it('refuses when a guard returns an empty reason', async () => {
    const db = await openRoot();
    unregister.push(registerChangeStreamContextGuard(() => ''));
    await expectRefused(db, db, /names an open transaction/);
  });

  it('refuses when a guard throws, and unregistering restores the stream', async () => {
    const db = await openRoot();
    const off = registerChangeStreamContextGuard(() => {
      throw new Error('boom');
    });
    await expectRefused(db, db, /context guard failed \(boom\)/);
    off();
    off();
    await expectAccepted(db);
  });

  it('the REST route refuses a transaction handle before any statement runs on it', async () => {
    const db = await openRoot();
    await db.transaction?.(async (tx) => {
      const counter = counting(tx);
      const reads = feedReads();
      const response = await handleEventsRoute(
        new Request('http://x/api/v1/_events'),
        {
          authMiddleware: () => async (req: Request) => req,
          db: counter.handle,
        } as never,
      );
      expect(response.status).toBe(200);
      expect(await response.text()).toBe('retry: 3000\n\n');
      expect(counter.calls).toBe(0);
      expect(feedReads()).toBe(reads);
      expect(changeSignalSubscriberCount(counter.handle)).toBe(0);
    });
  });

  it('is shared by separately loaded copies of core in one realm', async () => {
    const db = await openRoot();
    vi.resetModules();
    const guardsA = await import('../change-stream-context-guards');
    vi.resetModules();
    const guardsB = await import('../change-stream-context-guards');
    const routeB = await import('../generators/events-route');
    expect(guardsA.registerChangeStreamContextGuard).not.toBe(
      guardsB.registerChangeStreamContextGuard,
    );
    expect(routeB.buildChangeEventStream).not.toBe(buildChangeEventStream);
    const off = guardsA.registerChangeStreamContextGuard(
      () => 'copy A names a transaction',
    );
    try {
      expect(() =>
        routeB.buildChangeEventStream(db, { cursor: 0, tenantScope: SCOPE }),
      ).toThrow(/copy A names a transaction/);
      await expect(routeB.resolveChangeEventStartCursor(db, 3)).rejects.toThrow(
        /copy A names a transaction/,
      );
      expect(() =>
        buildChangeEventStream(db, { cursor: 0, tenantScope: SCOPE }),
      ).toThrow(/copy A names a transaction/);
    } finally {
      off();
    }
    await expect(routeB.resolveChangeEventStartCursor(db, 3)).resolves.toBe(3);
    await expectAccepted(db);
  });
});

describe('stream callbacks run in the build context', () => {
  let root: DatabaseInterface | undefined;

  afterEach(async () => {
    setChangeFeedAuthorizer(undefined);
    setChangeFeedEntryVisibility(undefined);
    resetChangeSignals();
    await closeAfterReads(root);
    root = undefined;
  });

  it('runs reads and authorization hooks in the context the stream was built in, not the waking writer', async () => {
    registerChangeFeedWriter();
    resetChangeFeedWarnings();
    resetChangeSignals();
    const db = await getTestDatabase({
      type: 'sqlite',
      url: ':memory:',
      classes: [],
    });
    root = db;
    await getChangesSince(db, { since: 0 });
    // Another package's transaction store, as app-shell's tenant-bound handle
    // keeps one.
    const foreign = new AsyncLocalStorage<string>();
    const seen: Array<[string, string | undefined]> = [];
    setChangeFeedAuthorizer(() => {
      seen.push(['tables', foreign.getStore()]);
      return [TABLE];
    });
    setChangeFeedEntryVisibility(({ entry }) => {
      seen.push([`row:${entry.rowId}`, foreign.getStore()]);
      return true;
    });
    const stream = foreign.run('reader', () =>
      buildChangeEventStream(db, { cursor: 0, tenantScope: SCOPE }),
    );
    const reading = readUntil(
      stream,
      (t) => t.includes('"rowId":"sequenced"') && t.includes('"rowId":"bare"'),
    );
    // Let the start settle its table authorization.
    await new Promise((resolve) => setTimeout(resolve, 100));
    await foreign.run('writer', async () => {
      const appended = await appendChange(db, {
        table: TABLE,
        rowId: 'sequenced',
      });
      publishChangeSignal(db, {
        table: TABLE,
        operation: 'create',
        rowId: 'sequenced',
        tenantId: null,
        seq: appended ?? 1,
      });
      publishChangeSignal(db, {
        table: TABLE,
        operation: 'create',
        rowId: 'bare',
        tenantId: null,
        // No feed sequence: framed directly, after the row check.
        seq: 0,
      });
    });
    const text = await reading;
    expect(text).toContain('"rowId":"sequenced"');
    expect(text).toContain('"rowId":"bare"');
    expect(seen.map(([what]) => what)).toEqual(
      expect.arrayContaining(['tables', 'row:sequenced', 'row:bare']),
    );
    for (const [what, store] of seen) {
      expect(store, what).toBe('reader');
    }
  });
});
