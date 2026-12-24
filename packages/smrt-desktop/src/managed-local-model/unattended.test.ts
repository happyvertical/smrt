import { expect, it, vi } from 'vitest';
import type { ModelBankDownload } from '../model-bank/index.js';
import { untilComplete } from './unattended.js';

const interrupted = () => Object.assign(new Error('x'), { code: 'network' });
const http = (status: number) =>
  Object.assign(new Error(`The download returned HTTP ${status}.`), {
    code: 'http',
  });

function run(
  attempts: (
    attempt: number,
    report: (bytesWritten: number) => void,
  ) => unknown,
) {
  const controller = new AbortController();
  const waits: number[] = [];
  const onProgress = vi.fn();
  let attempt = 0;
  const download = vi.fn(async (input: ModelBankDownload) =>
    attempts(++attempt, (bytesWritten) => input.onProgress({ bytesWritten })),
  );
  const result = untilComplete(download, async (ms) => {
    waits.push(ms);
    controller.signal.throwIfAborted();
  })({
    url: 'https://models.invalid/a.gguf',
    storageRoot: '/tmp',
    destination: 'a.gguf',
    expectedBytes: 1_000_000,
    digest: { algorithm: 'sha256', encoding: 'hex', value: '' },
    signal: controller.signal,
    onProgress,
  });
  return { controller, waits, onProgress, download, result };
}
const fail = (error: unknown): never => {
  throw error;
};

it('carries on through a night of dropped connections and busy servers', async () => {
  const { result, download, onProgress, waits } = run((attempt, report) => {
    if (attempt === 500) return 'complete';
    // Hours offline in the middle, after the transfer has worked.
    if (attempt > 100 && attempt < 400) return fail(interrupted());
    report(attempt * 10);
    return fail(attempt % 2 ? interrupted() : http(503));
  });
  await expect(result).resolves.toBe('complete');
  expect(download).toHaveBeenCalledTimes(500);
  expect(onProgress).toHaveBeenLastCalledWith({ bytesWritten: 4990 });
  expect(Math.max(...waits)).toBe(60_000);
  // A connection that works again is retried quickly the next time.
  expect(waits.at(-1)).toBe(1000);
});

it('says promptly that a computer is offline when nothing has arrived', async () => {
  const { result, download, waits } = run(() => fail(interrupted()));
  await expect(result).rejects.toMatchObject({ code: 'network' });
  expect(download).toHaveBeenCalledTimes(4);
  expect(waits).toEqual([1000, 2000, 4000]);
});

it('stops when a server only ever starts over', async () => {
  const { result, download } = run((_, report) => {
    report(10);
    return fail(interrupted());
  });
  await expect(result).rejects.toMatchObject({ code: 'network' });
  expect(download).toHaveBeenCalledTimes(1440);
});

it.each([
  http(404),
  Object.assign(new Error('x'), { code: 'digest-mismatch' }),
  Object.assign(new Error('x'), { code: 'filesystem' }),
])('never repeats a failure that trying again cannot mend', async (error) => {
  const { result, download } = run((_, report) => {
    report(10);
    return fail(error);
  });
  await expect(result).rejects.toBe(error);
  expect(download).toHaveBeenCalledOnce();
});

it('ends at once when the owner cancels between tries', async () => {
  const held = run((attempt, report) => {
    report(attempt);
    if (attempt === 3) held.controller.abort(new Error('cancelled'));
    return fail(interrupted());
  });
  await expect(held.result).rejects.toThrow('cancelled');
  expect(held.download).toHaveBeenCalledTimes(3);
});
