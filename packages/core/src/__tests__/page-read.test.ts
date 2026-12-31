import type { DatabaseInterface } from '@happyvertical/sql';
import { expect, it, vi } from 'vitest';
import { withCallerOwnedDatabaseTransaction } from '../embedded-write-queue';
import {
  createPageRead,
  pageTableExists,
  withoutPageReadScope,
  withPageReadScope,
} from '../page-read';

it('isolates declarations, executors, actors, nested and concurrent requests', async () => {
  const db = {} as DatabaseInterface;
  const other = {} as DatabaseInterface;
  const fact = createPageRead<number>();
  const otherFact = createPageRead<number>();
  let counter = 0;
  const read = async () => ++counter;
  const key = ['tenant', 'user'];
  const ask = () => fact(db, key, read);
  const page = () =>
    withPageReadScope(async () => {
      const pair = await Promise.all([ask(), ask()]);
      expect(pair[0]).toBe(pair[1]);
      const rest = await Promise.all([
        fact(other, key, read),
        fact(db, ['tenant', 'other'], read),
        otherFact(db, key, read),
        withPageReadScope(ask),
        withoutPageReadScope(ask),
        withCallerOwnedDatabaseTransaction(db, ask),
      ]);
      expect(await ask()).toBe(pair[0]);
      return [pair[0], ...rest];
    });
  const values = (await Promise.all([page(), page()])).flat();
  expect(new Set(values).size).toBe(14);
  expect(await ask()).not.toBe(await ask());
});

it('retries failed reads and closes inherited asynchronous work on exit', async () => {
  const db = {} as DatabaseInterface;
  const fact = createPageRead<string>();
  const read = vi
    .fn()
    .mockRejectedValueOnce(new Error('transient'))
    .mockResolvedValue('active');
  const ask = () => fact(db, ['tenant', 'user'], read);
  let release = () => {};
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  let late: Promise<string> | undefined;
  await expect(
    withPageReadScope(async () => {
      await expect(ask()).rejects.toThrow('transient');
      expect(await ask()).toBe('active');
      late = gate.then(ask);
      throw new Error('canceled');
    }),
  ).rejects.toThrow('canceled');
  release();
  await late;
  expect(read).toHaveBeenCalledTimes(3);
});

it('shares present and absent tables without retaining errors or transaction reads', async () => {
  const tableExists = vi.fn(async (name: string) => name === 'one');
  const db = { tableExists } as unknown as DatabaseInterface;
  const check = (table = 'one') => pageTableExists(db, table);
  await withPageReadScope(async () => {
    tableExists.mockRejectedValueOnce(new Error('catalog unavailable'));
    await expect(check()).rejects.toThrow('catalog unavailable');
    expect(
      await Promise.all([check(), check(), check('two'), check('two')]),
    ).toEqual([true, true, false, false]);
    expect(tableExists).toHaveBeenCalledTimes(3);
    await withCallerOwnedDatabaseTransaction(db, async () => {
      await check();
      await check();
    });
    expect(tableExists).toHaveBeenCalledTimes(5);
    expect(await check()).toBe(true);
  });
  await withPageReadScope(() => check());
  await check();
  await check();
  expect(tableExists).toHaveBeenCalledTimes(8);
});
