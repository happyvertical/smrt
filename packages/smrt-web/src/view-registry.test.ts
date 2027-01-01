import { afterEach, expect, it, onTestFinished, vi } from 'vitest';
import { type ApplicationView, createApplicationData } from './index.js';
import { createApplicationViewSeed } from './view-registry.js';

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

it('binds a single projected SSR handoff to the full scope, operation and normalized key', async () => {
  const { data, view, load } = setup();
  view.parseParams = (input) => ({ id: Number(input) });
  const seed = createApplicationViewSeed(data.scope, view, '1', {
    value: { title: 'display', private: 'redacted' },
    revision: 'v1',
  });
  expect(seed.params).toEqual({ id: 1 });
  expect(seed.value).toEqual({ title: 'display' });
  expect(Object.isFrozen(seed.value)).toBe(true);
  expect(() => data.hydrate(view, 2, seed)).toThrow();
  for (const key of Object.keys(data.scope)) {
    const other = { ...seed, scope: { ...seed.scope, [key]: 'other' } };
    expect(() => data.hydrate(view, 1, other)).toThrow();
  }
  for (const patch of [
    { name: 'other' },
    { version: '2' },
    { params: { id: 1, extra: true } },
    { revision: '' },
    { issuedAt: NaN },
    { issuedAt: Date.now() + 60_000 },
    { value: { title: 1 } },
    { value: { title: 'display', extra: true } },
    { value: { title: 'x'.repeat(262_144) } },
    { extra: true },
  ]) {
    expect(() => data.hydrate(view, 1, { ...seed, ...patch })).toThrow();
  }
  const initial = data.hydrate(view, 1, JSON.parse(JSON.stringify(seed)));
  expect(initial).toEqual({
    status: 'ready',
    value: { title: 'display' },
    initial: true,
  });
  expect(data.hydrate(view, 1, seed)).toBeUndefined();
  expect(load).not.toHaveBeenCalled();
  load.mockResolvedValueOnce({ kind: 'unchanged', revision: 'v1' });
  const first = data.open(view, '1');
  const second = data.open(view, 1);
  expect(first.initial).toBe(initial);
  expect(second.initial).toBeUndefined();
  expect(first.state.value).toBeUndefined();
  expect(load).toHaveBeenCalledTimes(1);
  expect(load.mock.calls[0][1].revision).toBe('v1');
  await Promise.resolve();
  expect(first.initial).toBeUndefined();
  expect(second.state.value).toEqual({ title: 'display' });
  first.dispose();
  second.dispose();
  expect(data.hydrate(view, 1, seed)).toBeUndefined();
  const next = data.open(view, 1);
  expect(next.initial).toBeUndefined();
  expect(next.state.value).toBeUndefined();
  expect(load).toHaveBeenCalledTimes(2);
});

it('validates transformed protected projections without reapplying the wire parser', () => {
  const { data, view, load } = setup();
  view.parseSnapshot = view.parseResult;
  view.parseResult = (value) => ({ title: String(value) });
  const seed = createApplicationViewSeed(data.scope, view, 1, {
    value: 'projected',
  });
  expect(data.hydrate(view, 1, seed)?.value).toEqual({ title: 'projected' });
  expect(load).not.toHaveBeenCalled();
  const handle = data.open(view, 1);
  expect(handle.initial?.value).toEqual({ title: 'projected' });
  void handle.refresh();
  expect(handle.initial).toBeUndefined();
});

it('drops expired bootstrap data before activation and during an unfinished admission', async () => {
  vi.useFakeTimers();
  const { data, view, load, seed } = setup();
  const initial = createApplicationViewSeed(data.scope, view, 1, {
    value: seed.value,
    revision: seed.revision,
  });
  const second = { ...initial, params: 2 };
  data.hydrate(view, 1, initial);
  vi.advanceTimersByTime(30_000);
  expect(data.hydrate(view, 2, second)).toBeDefined();
  const pending =
    Promise.withResolvers<Awaited<ReturnType<typeof view.load>>>();
  load.mockReturnValueOnce(pending.promise);
  const handle = data.open(view, 1);
  const changes = vi.fn(() => handle.initial);
  handle.subscribe(changes);
  expect(changes.mock.results[0].value).toBeDefined();
  vi.advanceTimersByTime(1);
  expect(changes.mock.results[1].value).toBeUndefined();
  expect(handle.initial).toBeUndefined();
  expect(data.hydrate(view, 3, { ...initial, params: 3 })).toBeUndefined();
  const other = data.open(view, 2);
  expect(other.initial).toBeUndefined();
  expect(load.mock.calls[1][1].revision).toBeUndefined();
  pending.resolve({ kind: 'unchanged', revision: seed.revision });
  await pending.promise;
  expect(handle.state.value).toEqual(seed.value);
});

it('discards handoffs on invalidation, supersession and account change', async () => {
  const { data, view, load, seed } = setup();
  const initial = createApplicationViewSeed(data.scope, view, 1, {
    value: seed.value,
    revision: seed.revision,
  });
  const replacement = createApplicationData({
    ...data.scope,
    principal: 'new',
  });
  onTestFinished(() => replacement.dispose());
  expect(() => replacement.hydrate(view, 1, initial)).toThrow();
  expect(() =>
    createApplicationViewSeed({ ...data.scope, mode: 'local' }, view, 1, seed),
  ).toThrow();
  data.hydrate(view, 1, initial);
  const handle = data.open(view, 1);
  expect(handle.initial).toBeDefined();
  data.invalidate(['orders']);
  expect(handle.initial).toBeUndefined();
  expect(load.mock.calls[0][1].signal.aborted).toBe(true);
  expect(load.mock.calls[1][1].revision).toBeUndefined();
  expect(data.hydrate(view, 2, { ...initial, params: 2 })).toBeUndefined();
  await data.dispose();
  expect(handle.state.value).toBeUndefined();
  expect(() => data.hydrate(view, 1, initial)).toThrow();
});

it('prevents replay after the original entry leaves the bounded cache', async () => {
  const { data, view, seed } = setup();
  const initial = createApplicationViewSeed(data.scope, view, 1, {
    value: seed.value,
  });
  await data.preload(view, 1).done;
  expect(data.hydrate(view, 1, initial)).toBeUndefined();
  for (let i = 2; i <= 65; i++) data.seed(view, i, seed);
  expect(data.hydrate(view, 1, initial)).toBeUndefined();
});

it('shares pending preloads, cancels independently and caps speculative transport', async () => {
  const { data, view, load } = setup();
  const pending =
    Promise.withResolvers<Awaited<ReturnType<typeof view.load>>>();
  load.mockReturnValue(pending.promise);
  const first = data.preload(view, 1);
  const second = data.preload(view, 1);
  const rest = Array.from({ length: 8 }, (_, index) =>
    data.preload(view, index + 2),
  );
  expect(load).toHaveBeenCalledTimes(8);
  await rest[7].done;
  expect(data.diagnostics().views[0]).toMatchObject({
    subscribers: 0,
    inFlight: true,
  });
  first.cancel();
  first.cancel();
  await first.done;
  expect(load.mock.calls[0][1].signal.aborted).toBe(false);
  second.cancel();
  await second.done;
  expect(load.mock.calls[0][1].signal.aborted).toBe(true);
  expect(data.diagnostics().total).toBe(7);
  const fresh = data.preload(view, 9);
  expect(load).toHaveBeenCalledTimes(9);
  data.suspend();
  await Promise.all([fresh.done, ...rest.map(({ done }) => done)]);
  expect(data.diagnostics().total).toBe(0);
  pending.resolve({ kind: 'data', value: { title: 'late' } });
  await pending.promise;
  expect(data.diagnostics().total).toBe(0);
});

it('preserves preloader ownership when the last visible subscriber leaves', async () => {
  const { data, view, load } = setup();
  const pending =
    Promise.withResolvers<Awaited<ReturnType<typeof view.load>>>();
  load.mockReturnValueOnce(pending.promise);
  const first = data.open(view, 1);
  const preload = data.preload(view, 1);
  first.dispose();
  expect(load.mock.calls[0][1].signal.aborted).toBe(false);
  const second = data.open(view, 1);
  pending.resolve({ kind: 'data', value: { title: 'stale' }, revision: 'r' });
  await preload.done;
  expect(load.mock.calls[1][1].revision).toBe('r');
  expect(second.state.value).toEqual({ title: 'loaded' });
  preload.cancel();
  expect(load.mock.calls[1][1].signal.aborted).toBe(false);
});

it('reauthorizes a protected pending join and never publishes the speculative result directly', async () => {
  const { data, view, load } = setup();
  const speculative =
    Promise.withResolvers<Awaited<ReturnType<typeof view.load>>>();
  const authorized =
    Promise.withResolvers<Awaited<ReturnType<typeof view.load>>>();
  load
    .mockReturnValueOnce(speculative.promise)
    .mockReturnValueOnce(authorized.promise);
  const preload = data.preload(view, 1);
  const handle = data.open(view, 1);
  preload.cancel();
  expect(load.mock.calls[0][1].signal.aborted).toBe(false);
  speculative.resolve({
    kind: 'data',
    value: { title: 'cached' },
    revision: 'r',
  });
  await speculative.promise;
  expect(handle.state.value).toBeUndefined();
  expect(load).toHaveBeenCalledTimes(2);
  expect(load.mock.calls[1][1].revision).toBe('r');
  authorized.resolve({ kind: 'denied' });
  await authorized.promise;
  expect(handle.state.status).toBe('denied');
  expect(data.status).toBe('denied');
  expect(data.diagnostics().total).toBe(0);
});

it('reuses public pending and fresh preloads and expires a parked result', async () => {
  vi.useFakeTimers();
  const { data, view, load } = setup('public');
  const preload = data.preload(view, 1);
  const handle = data.open(view, 1);
  await preload.done;
  expect(handle.state.value).toEqual({ title: 'loaded' });
  handle.dispose();
  await data.preload(view, 1).done;
  expect(load).toHaveBeenCalledTimes(1);
  vi.advanceTimersByTime(30_000);
  await data.preload(view, 1).done;
  expect(load).toHaveBeenCalledTimes(2);
  expect(data.diagnostics().views[0]).toMatchObject({
    status: 'idle',
    subscribers: 0,
  });
  vi.advanceTimersByTime(300_000);
  expect(data.diagnostics().total).toBe(0);
});

it('invalidates a pending preload before a late result can replace the live read', async () => {
  const { data, view, load } = setup();
  const pending =
    Promise.withResolvers<Awaited<ReturnType<typeof view.load>>>();
  load.mockReturnValueOnce(pending.promise);
  const preload = data.preload(view, 1);
  const handle = data.open(view, 1);
  data.invalidate(['orders']);
  await preload.done;
  expect(load.mock.calls[0][1].signal.aborted).toBe(true);
  expect(load.mock.calls[1][1].revision).toBeUndefined();
  pending.resolve({ kind: 'data', value: { title: 'stale' }, revision: 'r' });
  await pending.promise;
  expect(handle.state.value).toEqual({ title: 'loaded' });
  expect(load).toHaveBeenCalledTimes(2);
  load.mockRejectedValueOnce(new Error('sensitive'));
  await data.preload(view, 2).done;
  expect(data.diagnostics().total).toBe(1);
  expect(JSON.stringify(data.diagnostics())).not.toContain('sensitive');
});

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
