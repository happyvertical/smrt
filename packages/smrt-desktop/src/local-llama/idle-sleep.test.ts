import { expect, it, vi } from 'vitest';
import { withIdleSleepInhibition } from './index.js';

it('scopes a host idle-sleep lease to each background job, even on failure or cancellation', async () => {
  const release = vi.fn(async () => {});
  const acquire = vi.fn(async () => release);
  const job = vi.fn(async () => {
    expect(acquire).toHaveBeenCalledOnce();
    expect(release).not.toHaveBeenCalled();
    return 42;
  });
  await expect(withIdleSleepInhibition(acquire, job)).resolves.toBe(42);
  expect(release).toHaveBeenCalledOnce();
  await expect(
    withIdleSleepInhibition(acquire, async () => {
      throw new Error('cancelled');
    }),
  ).rejects.toThrow('cancelled');
  expect(release).toHaveBeenCalledTimes(2);
  await expect(
    withIdleSleepInhibition(async () => {
      throw new Error('unavailable');
    }, job),
  ).rejects.toThrow('unavailable');
  expect(job).toHaveBeenCalledOnce();
});
