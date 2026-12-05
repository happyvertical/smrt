// `_events` streams and the shell's transaction-bound handles (#5291). Core
// refuses to build a stream from a handle carrying the SDK's transaction
// marker, or inside a transaction a registered context guard names. The
// shell's wrappers route a root's statements into a transaction, so they
// carry the marker while they do (copies included), and the shell registers a
// guard for its tenant-bound transaction. On an in-process PGlite.
import { randomUUID } from 'node:crypto';
import {
  ensureChangeFeedTable,
  registerChangeFeedWriter,
  resetChangeSignals,
} from '@happyvertical/smrt-core';
import {
  buildChangeEventStream,
  resolveChangeEventStartCursor,
} from '@happyvertical/smrt-core/generators';
import { withTenant } from '@happyvertical/smrt-tenancy';
import { type DatabaseInterface, getDatabase } from '@happyvertical/sql';
import { importPGlite } from '@happyvertical/sql/pglite';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { tenantBoundDb, wrapTransactionDb } from './shell-tenancy.ts';

const SCOPE = { enforced: false, tenantId: null } as const;
const HANDLE = /cannot be built from a transaction handle/;
const SHELL = /the shell's tenant-bound transaction is open/;

let pglite: { close(): Promise<void> };
let base: DatabaseInterface;

beforeAll(async () => {
  const { PGlite } = await importPGlite();
  pglite = await PGlite.create();
  base = await getDatabase({ type: 'pglite', client: pglite } as never);
  registerChangeFeedWriter();
  await ensureChangeFeedTable(base);
});

afterAll(async () => {
  resetChangeSignals();
  await pglite.close();
});

/** Both entry points refuse `handle` with `pattern`; a supplied slot is released once. */
async function expectRefused(
  handle: DatabaseInterface,
  pattern: RegExp,
): Promise<void> {
  const release = vi.fn();
  expect(() =>
    buildChangeEventStream(handle, {
      cursor: 0,
      tenantScope: SCOPE,
      releaseSubscriberSlot: release,
    }),
  ).toThrow(pattern);
  expect(release).toHaveBeenCalledTimes(1);
  await expect(resolveChangeEventStartCursor(handle, null)).rejects.toThrow(
    pattern,
  );
  await expect(resolveChangeEventStartCursor(handle, 3)).rejects.toThrow(
    pattern,
  );
}

/** Both entry points accept `handle` (a cursor-carrying start reads nothing). */
async function expectAccepted(handle: DatabaseInterface): Promise<void> {
  await expect(resolveChangeEventStartCursor(handle, 3)).resolves.toBe(3);
  const stream = buildChangeEventStream(handle, {
    cursor: 0,
    tenantScope: SCOPE,
  });
  await stream.cancel();
}

describe('wrapTransactionDb', () => {
  it('carries the transaction marker of its tx, copies included, and leaves the base unmarked', async () => {
    let wrapped: DatabaseInterface | undefined;
    await base.transaction?.(async (tx) => {
      wrapped = wrapTransactionDb(base, tx);
      await expectRefused(wrapped, HANDLE);
      await expectRefused({ ...wrapped } as DatabaseInterface, HANDLE);
      await expectRefused(
        Object.assign({}, wrapped) as DatabaseInterface,
        HANDLE,
      );
      // From another async context while the transaction is open: the
      // marker is on the handle, not in the context.
      await new Promise<void>((resolve, reject) => {
        setImmediate(() => {
          expectRefused(wrapped as DatabaseInterface, HANDLE).then(
            resolve,
            reject,
          );
        });
      });
    });
    // The wrapper keeps refusing after the transaction (it is still bound to
    // the finished tx); the base was never marked.
    await expectRefused(wrapped as DatabaseInterface, HANDLE);
    await expectAccepted(base);
  });
});

describe('tenantBoundDb', () => {
  it('is accepted outside a transaction, also with no tenant context', async () => {
    const handle = tenantBoundDb(base);
    await expectAccepted(handle);
    await withTenant({ tenantId: `t-${randomUUID()}` }, () =>
      expectAccepted(handle),
    );
  });

  it('inside its transaction refuses the handle, the root and a copy made outside', async () => {
    const handle = tenantBoundDb(base);
    const copy = { ...handle } as DatabaseInterface;
    await withTenant({ tenantId: `t-${randomUUID()}` }, async () => {
      await handle.transaction?.(async () => {
        // The guard names the open transaction for every handle.
        await expectRefused(base, SHELL);
        await expectRefused(copy, SHELL);
        // The handle itself also carries the marker while it reuses the
        // transaction; the marker check runs first.
        await expectRefused(handle, HANDLE);
        await expectRefused({ ...handle } as DatabaseInterface, HANDLE);
      });
      await expectAccepted(handle);
      await expectAccepted(base);
    });
  });

  it('a callback scheduled inside a transaction but run after it settled is outside it', async () => {
    const handle = tenantBoundDb(base);
    const transaction = vi.spyOn(base, 'transaction');
    try {
      let later: Promise<unknown> | undefined;
      await withTenant({ tenantId: `t-${randomUUID()}` }, async () => {
        await handle.transaction?.(async () => {
          later = new Promise((resolve, reject) => {
            setTimeout(() => {
              (async () => {
                await expectAccepted(base);
                await expectAccepted(handle);
                const before = transaction.mock.calls.length;
                // A read here opens a new transaction instead of reusing the
                // finished one.
                await handle.query('SELECT 1');
                expect(transaction.mock.calls.length).toBe(before + 1);
              })().then(resolve, reject);
            }, 20);
          });
        });
      });
      await later;
    } finally {
      transaction.mockRestore();
    }
  });
});
