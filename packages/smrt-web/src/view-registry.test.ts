import { afterEach, expect, it, onTestFinished, vi } from 'vitest';
import { type ApplicationView, createApplicationData } from './index.js';

function setup(policy: 'public' | 'protected' = 'protected') {
  const scope = {
    app: 'app',
    server: 'local',
    tenant: 'tenant',
    principal: 'actor',
    authorization: 'session',
    learner: 'student',
    contract: 'v1',
  };
  const data = createApplicationData(scope);
  onTestFinished(() => data.dispose());
  const view: ApplicationView<unknown, { title: string }> = {
    name: 'orders.detail',
    version: '1',
    policy,
    dependencies: ['orders'],
    parseParams: (value) => value,
    parseResult(value) {
      const title = (value as { title?: unknown })?.title;
      if (typeof title !== 'string') throw new Error('Bad title');
      return { title };
    },
    load: vi.fn(async () => ({
      kind: 'data' as const,
      value: { title: 'loaded' },
      revision: 'r1',
    })),
  };
  const seed = {
    scope,
    name: view.name,
    version: view.version,
    value: { title: 'seed' },
    revision: 'seed-rev',
  };
  return { data, view, seed, load: vi.mocked(view.load) };
}

afterEach(() => vi.useRealTimers());

it('keys frozen copies by normalized object order and ordered arrays', async () => {
  const { data, view, load } = setup();
  const input = { keys: [1, 2], nested: { a: 'a', b: 'b' } };
  const result = { title: 'original' };
  const pending =
    Promise.withResolvers<Awaited<ReturnType<typeof view.load>>>();
  load.mockReturnValueOnce(pending.promise);
  const first = data.open(view, input);
  input.keys.reverse();
  input.nested.a = 'changed';
  const second = data.open(view, { nested: { b: 'b', a: 'a' }, keys: [1, 2] });
  expect(second.state.status).toBe('loading');
  expect(load).toHaveBeenCalledTimes(1);
  expect(load.mock.calls[0][0]).toEqual({
    keys: [1, 2],
    nested: { a: 'a', b: 'b' },
  });
  expect(Object.isFrozen(load.mock.calls[0][0])).toBe(true);
  const third = data.open(view, { keys: [2, 1], nested: { a: 'a', b: 'b' } });
  expect(load).toHaveBeenCalledTimes(2);
  first.dispose();
  expect(load.mock.calls[0][1].signal.aborted).toBe(false);
  pending.resolve({ kind: 'data', value: result });
  await pending.promise;
  result.title = 'mutated';
  expect(second.state.value).toEqual({ title: 'original' });
  expect(Object.isFrozen(second.state.value)).toBe(true);
  expect(third.state.value).toEqual({ title: 'loaded' });
  expect(first.state).toEqual({ status: 'idle', value: undefined });
});

it('rejects unsafe shapes, duplicate descriptors and invalid metadata before transport', () => {
  const { data, view, load } = setup();
  const cycle: Record<string, unknown> = {};
  cycle.self = cycle;
  for (const params of [
    undefined,
    NaN,
    Infinity,
    new Date(),
    1n,
    cycle,
    Array(1),
    { extra: undefined },
    {
      get id() {
        throw new Error('getter');
      },
    },
    JSON.parse('{"__proto__":{}}'),
    { constructor: 'unsafe' },
    { [Symbol()]: 1 },
    'é'.repeat(8192),
  ]) {
    expect(() => data.open(view, params)).toThrow();
  }
  for (const patch of [
    { dependencies: [] },
    { name: 'bad name' },
    { version: ' ' },
    { staleTimeMs: -1 },
    { staleTimeMs: Infinity },
    { policy: 'other' },
  ]) {
    expect(() => data.open({ ...view, ...patch } as typeof view, 1)).toThrow();
  }
  expect(load).not.toHaveBeenCalled();
  data.open(view, 1);
  expect(() => data.open({ ...view }, 1)).toThrow();
  expect(() => data.open({ ...view, version: '2' }, 2)).toThrow();
  view.policy = 'public';
  expect(() => data.open(view, 1)).toThrow();
  expect(load).toHaveBeenCalledTimes(1);
});

it('admits a protected seed and revisit only after matching live confirmation', async () => {
  const { data, view, seed, load } = setup();
  for (const patch of [
    { scope: { ...seed.scope, learner: 'other' } },
    { name: 'other' },
    { version: '2' },
    { revision: '' },
    { value: { title: 1 } },
  ])
    expect(() => data.seed(view, 1, { ...seed, ...patch })).toThrow();
  data.seed(view, 1, seed);
  seed.value.title = 'changed';
  load.mockResolvedValueOnce({ kind: 'unchanged', revision: 'seed-rev' });
  const first = data.open(view, 1);
  expect(first.state).toEqual({ status: 'loading', value: undefined });
  expect(load.mock.calls[0][1].revision).toBe('seed-rev');
  await Promise.resolve();
  expect(first.state.value).toEqual({ title: 'seed' });
  first.dispose();
  const second = data.open(view, 1);
  expect(second.state.value).toBeUndefined();
  expect(load.mock.calls[1][1].revision).toBe('seed-rev');
  await Promise.resolve();
  expect(second.state.value).toEqual({ title: 'loaded' });
  data.seed(view, 1, seed);
  expect(second.state.value).toEqual({ title: 'loaded' });
  load.mockResolvedValueOnce({ kind: 'unchanged', revision: 'wrong' });
  await second.refresh();
  expect(second.state).toEqual({ status: 'error', value: undefined });
  load.mockResolvedValueOnce({ kind: 'unchanged', revision: 'r1' });
  await second.refresh();
  expect(load.mock.calls[3][1].revision).toBeUndefined();
  expect(second.state.status).toBe('error');
});

it('rejects malformed envelopes, invalid bodies and untrusted errors without stale values', async () => {
  const { data, view, load } = setup();
  const handle = data.open(view, 1);
  for (const envelope of [
    { kind: 'unknown' },
    { kind: 'data', value: { title: 'ok' }, extra: true },
    { kind: 'data', value: { title: 1 } },
    { kind: 'data', value: { title: 'x'.repeat(262144) } },
    { kind: 'data', value: { title: 'ok' }, revision: '' },
    { kind: 'unchanged', revision: 'r1', value: 1 },
  ]) {
    load.mockResolvedValueOnce(
      envelope as Awaited<ReturnType<typeof view.load>>,
    );
    await handle.refresh();
    expect(handle.state).toEqual({ status: 'error', value: undefined });
  }
  load.mockRejectedValueOnce(new Error('private detail'));
  await handle.refresh();
  expect(JSON.stringify(data.diagnostics())).not.toContain('private detail');
  expect(handle.state.status).toBe('error');
});

it('supersedes pending loads on refresh and invalidation and aborts on last release', async () => {
  const { data, view, load } = setup();
  const pending =
    Promise.withResolvers<Awaited<ReturnType<typeof view.load>>>();
  load.mockReturnValue(pending.promise);
  const handle = data.open(view, 1);
  const stale = handle.refresh();
  expect(load.mock.calls[0][1].signal.aborted).toBe(true);
  load.mockResolvedValueOnce({ kind: 'data', value: { title: 'fresh' } });
  data.invalidate(['orders']);
  await stale;
  expect(load.mock.calls[1][1].signal.aborted).toBe(true);
  pending.resolve({ kind: 'data', value: { title: 'stale' } });
  await pending.promise;
  expect(handle.state.value).toEqual({ title: 'fresh' });
  const last = Promise.withResolvers<Awaited<ReturnType<typeof view.load>>>();
  load.mockReturnValueOnce(last.promise);
  const cancelled = handle.refresh();
  handle.dispose();
  await cancelled;
  expect(load.mock.calls[3][1].signal.aborted).toBe(true);
  last.resolve({ kind: 'data', value: { title: 'late' } });
  await last.promise;
  expect(handle.state.status).toBe('idle');
});

it('bounds public freshness, retained entry count, bytes and idle lifetime', async () => {
  vi.useFakeTimers();
  const { data, view, seed, load } = setup('public');
  data.seed(view, 1, seed);
  const handle = data.open(view, 1);
  expect(handle.state.value).toEqual({ title: 'seed' });
  expect(load).not.toHaveBeenCalled();
  await handle.refresh();
  handle.dispose();
  vi.advanceTimersByTime(30_000);
  const next = data.open(view, 1);
  expect(next.state.status).toBe('loading');
  await Promise.resolve();
  next.dispose();
  for (let i = 2; i <= 65; i++) data.seed(view, i, seed);
  expect(data.diagnostics().total).toBe(64);
  expect(data.open(view, 1).state.status).toBe('loading');
  await Promise.resolve();
  vi.advanceTimersByTime(300_000);
  expect(data.diagnostics().total).toBe(1);
  for (let i = 66; i <= 74; i++) {
    data.seed(view, i, { ...seed, value: { title: 'a'.repeat(250_000) } });
  }
  expect(data.diagnostics().total).toBe(9);
  vi.advanceTimersByTime(300_000);
  expect(data.diagnostics().total).toBe(1);
});
