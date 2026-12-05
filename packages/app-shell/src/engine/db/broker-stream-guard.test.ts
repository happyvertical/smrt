// `_events` streams and brokered operations (#5291). Inside a `data` or
// `owner` operation every statement of the worker runs in the host's open
// transaction: the operation's pinned handle carries the SDK's transaction
// marker (copies included), and the broker's context guard refuses a stream
// built there from any handle, before a statement reaches the broker. A
// `none` operation has no transaction and is accepted.
import {
  buildChangeEventStream,
  resolveChangeEventStartCursor,
} from '@happyvertical/smrt-core/generators';
import { type DatabaseInterface, getDatabase } from '@happyvertical/sql';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { BrokeredDatabase, type Transport } from './broker-client.ts';

const SCOPE = { enforced: false, tenantId: null } as const;
const HANDLE = /cannot be built from a transaction handle/;
const BROKER = /a brokered database operation is open/;

let root: DatabaseInterface;

beforeAll(async () => {
  root = await getDatabase({ type: 'sqlite', url: ':memory:' } as never);
});

afterAll(async () => {
  await root.close?.();
});

function brokered() {
  const call = vi.fn(async (_m: Parameters<Transport['call']>[0]) => ({
    rows: [],
  }));
  const base = { query: vi.fn(), engine: 'postgres' };
  return {
    call,
    db: new BrokeredDatabase({ call } as Transport, base),
    statements: () => call.mock.calls.filter(([m]) => m.kind !== 'open').length,
  };
}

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

describe.each(['data', 'owner'] as const)('a %s operation', (lane) => {
  it('refuses its pinned handle and copies, and a root, before any broker statement', async () => {
    const w = brokered();
    await w.db.run(1, lane, async () => {
      const pinned = w.db.current() as DatabaseInterface;
      await expectRefused(pinned, HANDLE);
      await expectRefused({ ...pinned } as DatabaseInterface, HANDLE);
      await expectRefused(
        Object.assign({}, pinned) as DatabaseInterface,
        HANDLE,
      );
      await expectRefused(root, BROKER);
    });
    expect(w.statements()).toBe(0);
    // After the operation ended, a root is accepted again.
    await expect(resolveChangeEventStartCursor(root, 3)).resolves.toBe(3);
  });
});

describe('a none operation', () => {
  it('has no transaction: its handle and a root are accepted', async () => {
    const w = brokered();
    await w.db.run(1, 'none', async () => {
      const pinned = w.db.current() as DatabaseInterface;
      await expect(resolveChangeEventStartCursor(pinned, 3)).resolves.toBe(3);
      await expect(resolveChangeEventStartCursor(root, 3)).resolves.toBe(3);
      const stream = buildChangeEventStream(root, {
        cursor: 0,
        tenantScope: SCOPE,
      });
      await stream.cancel();
    });
    expect(w.call).not.toHaveBeenCalled();
  });
});
