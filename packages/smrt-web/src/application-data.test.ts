import 'fake-indexeddb/auto';
import { afterEach, expect, it, onTestFinished, vi } from 'vitest';
import {
  type ApplicationCollectionHydration,
  type ApplicationDataScope,
  type ApplicationView,
  createApplicationCollectionSeed,
  createApplicationData,
  registerApplicationInspection,
  type SmrtWebCollectionDefinition,
  type SmrtWebEventSource,
  type WebMcpBespokeToolSpec,
  wipeViewSnapshots,
} from './index.js';

const scope: ApplicationDataScope = {
  app: 'host',
  server: 'local',
  tenant: 'tenant',
  principal: 'actor',
  authorization: 'session',
  learner: 'person',
  contract: '1',
};

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

function owner(input = scope) {
  const data = createApplicationData(input);
  onTestFinished(() => data.dispose());
  return data;
}

function summary(name = 'orders.summary', sources = ['orders']) {
  const read = (input: unknown) => {
    if (typeof input !== 'string') throw new Error('Expected a string');
    return input;
  };
  const load = vi.fn<ApplicationView<string, string>['load']>(
    async (params, context) => ({
      kind: 'data',
      value: context.scope.principal + params,
    }),
  );
  return {
    name,
    version: '1',
    dependencies: sources,
    policy: 'protected',
    parseParams: read,
    parseResult: read,
    load,
  } satisfies ApplicationView<string, string>;
}

const definition: SmrtWebCollectionDefinition<{ title: string }> = {
  name: 'orders',
  className: 'Order',
  endpoint: '/orders',
  idField: 'id',
  fields: { title: { type: 'text' } },
  actions: ['list', 'create'],
  relationships: [
    { field: 'items', kind: 'oneToMany', relatedCollection: 'items' },
  ],
};

function collectionBootstrap() {
  const seed = createApplicationCollectionSeed(
    scope,
    definition,
    [{ id: 'first', title: 'authorized' }],
    'r1',
  );
  const admit = vi.fn<
    NonNullable<ApplicationCollectionHydration<{ title: string }>['admit']>
  >(async (revision) => ({ kind: 'unchanged', revision }));
  const list = vi.fn(async () => [{ id: 'first', title: 'current' }]);
  const parseRow = (input: unknown) => {
    const row = input as { id: unknown; title: unknown };
    if (typeof row.id !== 'string' || typeof row.title !== 'string')
      throw new Error('Invalid row');
    return { id: row.id, title: row.title };
  };
  return {
    seed,
    admit,
    list,
    options: {
      fetchers: { list, create: async () => ({}) },
      hydration: { policy: 'protected' as const, seed, parseRow, admit },
    },
  };
}

it('admits a scoped collection once without downloading the list body again', async () => {
  const data = owner();
  const { options, list, admit } = collectionBootstrap();
  const collection = data.collection(definition, options);
  expect(collection.toArray).toEqual([]);
  await Promise.all([collection.preload(), collection.preload()]);
  expect(admit).toHaveBeenCalledTimes(1);
  expect(admit.mock.calls[0][0]).toBe('r1');
  expect(collection.toArray).toEqual([{ id: 'first', title: 'authorized' }]);
  expect(list).not.toHaveBeenCalled();
  data.invalidate(['orders']);
  await vi.waitFor(() =>
    expect(collection.get('first')?.title).toBe('current'),
  );
  expect(list).toHaveBeenCalledTimes(1);
  expect(admit).toHaveBeenCalledTimes(1);
  expect(() =>
    owner({ ...scope, authorization: 'new' }).collection(definition, options),
  ).toThrow();
});

it('retires a pending collection admission on invalidation, including an abort-ignoring service', async () => {
  const data = owner();
  const { options, list, admit } = collectionBootstrap();
  const deferred = Promise.withResolvers<Awaited<ReturnType<typeof admit>>>();
  admit.mockReturnValueOnce(deferred.promise);
  const collection = data.collection(definition, options);
  const pending = collection.preload();
  await vi.waitFor(() => expect(admit).toHaveBeenCalledOnce());
  data.invalidate(['orders']);
  expect(admit.mock.calls[0][1].aborted).toBe(true);
  await pending;
  deferred.resolve({ kind: 'unchanged', revision: 'r1' });
  await deferred.promise;
  expect(list).toHaveBeenCalledTimes(1);
  expect(collection.toArray).toEqual([{ id: 'first', title: 'current' }]);
});

it('replaces an obsolete initial list even if the old transport never settles', async () => {
  const data = owner();
  const first = Promise.withResolvers<unknown>();
  const list = vi
    .fn()
    .mockReturnValueOnce(first.promise)
    .mockResolvedValueOnce([{ id: 'one', title: 'fresh' }]);
  const collection = data.collection(definition, {
    fetchers: { list, create: async () => ({}) },
  });
  const pending = collection.preload();
  await vi.waitFor(() => expect(list).toHaveBeenCalledOnce());
  data.invalidate(['orders']);
  await pending;
  expect(list).toHaveBeenCalledTimes(2);
  expect(collection.get('one')?.title).toBe('fresh');
  first.resolve([{ id: 'one', title: 'old' }]);
  await first.promise;
  expect(collection.get('one')?.title).toBe('fresh');
});

it('joins a slow first list across timer checks and refreshes it on the next tick', async () => {
  vi.useFakeTimers();
  const data = createApplicationData(scope, {
    live: {
      eventsUrl: '/events',
      changesUrl: '/changes',
      tables: {},
      eventSourceFactory: () => null,
      recheckMs: 1000,
    },
  });
  onTestFinished(() => data.dispose());
  const first = Promise.withResolvers<unknown>();
  const list = vi
    .fn()
    .mockReturnValueOnce(first.promise)
    .mockResolvedValue([{ id: 'one', title: 'fresh' }]);
  const collection = data.collection(definition, {
    fetchers: { list, create: async () => ({}) },
  });
  const pending = collection.preload();
  await vi.advanceTimersByTimeAsync(2000);
  expect(list).toHaveBeenCalledOnce();
  first.resolve([{ id: 'one', title: 'slow' }]);
  await pending;
  expect(collection.get('one')?.title).toBe('slow');
  await vi.advanceTimersByTimeAsync(1000);
  expect(list).toHaveBeenCalledTimes(2);
  expect(collection.get('one')?.title).toBe('fresh');
});

it('keeps a committed mutation successful when the host pauses during transport', async () => {
  const data = owner();
  const created = Promise.withResolvers<{ id: string; title: string }>();
  const create = vi.fn(() => created.promise);
  const persisted: { id: string; title: string }[] = [];
  const collection = data.collection(definition, {
    fetchers: { list: async () => [...persisted], create },
  });
  await collection.preload();
  const write = collection.insert({ id: 'temp', title: 'saved' });
  await vi.waitFor(() => expect(create).toHaveBeenCalledOnce());
  data.suspend();
  expect(collection.toArray).toEqual([]);
  expect(() =>
    collection.insert({ id: 'other', title: 'forbidden' }),
  ).toThrow();
  persisted.push({ id: 'saved', title: 'saved' });
  created.resolve(persisted[0]);
  await write.isPersisted.promise;
  data.resume();
  await vi.waitFor(() => expect(collection.toArray).toEqual(persisted));
  expect(create).toHaveBeenCalledOnce();
});

it('clears the whole owner when conditional collection admission is denied', async () => {
  const data = owner();
  const { options, list, admit } = collectionBootstrap();
  admit.mockResolvedValueOnce({ kind: 'denied' });
  const handle = data.open(summary(), 'one');
  const collection = data.collection(definition, options);
  void collection.preload().catch(() => {});
  await vi.waitFor(() => expect(data.status).toBe('denied'));
  expect(handle.state.status).toBe('denied');
  expect(collection.toArray).toEqual([]);
  expect(list).not.toHaveBeenCalled();
});

it('admits a public list immediately and ignores late seeds after invalidation', async () => {
  const data = owner();
  const { options, list } = collectionBootstrap();
  const publicOptions = {
    ...options,
    hydration: {
      ...options.hydration,
      policy: 'public' as const,
      admit: undefined,
    },
  };
  const collection = data.collection(definition, publicOptions);
  await collection.preload();
  expect(collection.toArray).toEqual([{ id: 'first', title: 'authorized' }]);
  expect(list).not.toHaveBeenCalled();
  const later = owner();
  later.invalidate();
  const cold = later.collection(definition, publicOptions);
  await cold.preload();
  expect(cold.toArray).toEqual([{ id: 'first', title: 'current' }]);
  expect(list).toHaveBeenCalledOnce();
});

it('partitions every scope dimension and isolates identical SSR requests', async () => {
  const input = { ...scope };
  const first = owner(input);
  input.principal = 'changed';
  expect(first.scope.principal).toBe('actor');
  expect(Object.isFrozen(first.scope)).toBe(true);
  const view = summary();
  const seed = {
    scope,
    name: view.name,
    version: view.version,
    value: 'private',
    revision: '1',
  };
  first.seed(view, 'one', seed);
  for (const key of Object.keys(scope)) {
    const changed = owner({ ...scope, [key]: 'changed' });
    expect(() => changed.seed(view, 'one', seed)).toThrow();
    expect(() => createApplicationData({ ...scope, [key]: '' })).toThrow();
  }
  const second = owner();
  second.open(view, 'one');
  first.open(view, 'one');
  expect(view.load.mock.calls.map(([, context]) => context.revision)).toEqual([
    undefined,
    '1',
  ]);
  expect(JSON.stringify(first.diagnostics())).not.toMatch(
    /actor|session|person|private|tenant|one/,
  );
  await first.dispose();
  expect(second.diagnostics().total).toBe(1);
});

it('drops all visible and retained state on denial and ignores a late transport', async () => {
  const data = owner();
  const view = summary();
  const first = data.open(view, 'one');
  const pending =
    Promise.withResolvers<Awaited<ReturnType<typeof view.load>>>();
  view.load.mockReturnValueOnce(pending.promise);
  const second = data.open(view, 'two');
  const observer = vi.fn();
  first.subscribe(observer);
  await Promise.resolve();
  expect(first.state.value).toBe('actorone');
  view.load.mockResolvedValueOnce({ kind: 'denied' });
  await first.refresh();
  expect(second.state).toEqual({ status: 'denied', value: undefined });
  expect(observer).toHaveBeenLastCalledWith({
    status: 'denied',
    value: undefined,
  });
  expect(view.load.mock.calls[1][1].signal.aborted).toBe(true);
  expect(data.diagnostics().total).toBe(0);
  expect(() => data.open(view, 'one')).toThrow();
  pending.resolve({ kind: 'data', value: 'late' });
  await pending.promise;
  expect(second.state.status).toBe('denied');
  await second.refresh();
  expect(view.load).toHaveBeenCalledTimes(3);
});

it.each([401, 403])('revokes the whole owner on HTTP %i', async (status) => {
  const data = owner();
  const view = summary();
  const handle = data.open(view, 'one');
  const other = data.open(view, 'two');
  await Promise.resolve();
  view.load.mockRejectedValueOnce({ status, message: 'private' });
  await handle.refresh();
  expect(other.state).toEqual({ status: 'denied', value: undefined });
  expect(handle.state.status).toBe('denied');
  expect(() => data.collection(definition)).toThrow();
});

it('clears handles synchronously on disposal and prevents old generations publishing', async () => {
  const data = owner();
  const view = summary();
  const first = data.open(view, 'one');
  const pending =
    Promise.withResolvers<Awaited<ReturnType<typeof view.load>>>();
  view.load.mockReturnValueOnce(pending.promise);
  const other = data.open(view, 'two');
  await Promise.resolve();
  const observer = vi.fn();
  first.subscribe(observer);
  const shutdown = data.dispose();
  expect(observer).toHaveBeenLastCalledWith({
    status: 'idle',
    value: undefined,
  });
  expect(other.state.status).toBe('idle');
  expect(data.dispose()).toBe(shutdown);
  const next = owner({ ...scope, principal: 'other' }).open(view, 'two');
  pending.resolve({ kind: 'data', value: 'late' });
  await shutdown;
  expect(other.state.value).toBeUndefined();
  expect(next.state.value).toBe('othertwo');
});

it('keeps partial views out of CRUD and invalidates related views once on successful writes', async () => {
  const data = owner();
  const view = summary('orders.summary', ['orders', 'items']);
  const other = summary('reports.daily', ['reports']);
  const handle = data.open(view, 'one');
  data.open(other, 'one');
  const list = vi.fn(async () => [{ id: '1', title: 'authored' }]);
  const custom = vi.fn(async () => ({ ok: true }));
  const options = {
    initialData: [{ id: '1', title: 'partial' }],
    fetchers: {
      list,
      custom,
      create: async (input: Record<string, unknown>) => ({ id: '2', ...input }),
    },
  };
  const collection = data.collection(definition, options);
  await collection.preload();
  expect(list).toHaveBeenCalledTimes(1);
  expect(collection.get('1')?.title).toBe('authored');
  handle.subscribe(() => {
    throw new Error('bad listener');
  });
  await collection.insert({ id: 'temp', title: 'new' }).isPersisted.promise;
  expect(view.load).toHaveBeenCalledTimes(2);
  expect(other.load).toHaveBeenCalledTimes(1);
  await collection.action('publish', {});
  expect(view.load).toHaveBeenCalledTimes(3);
  expect(other.load).toHaveBeenCalledTimes(1);
  data.resume();
  expect(view.load).toHaveBeenCalledTimes(4);
  expect(other.load).toHaveBeenCalledTimes(2);
  view.load.mockResolvedValueOnce({ kind: 'denied' });
  await handle.refresh();
  expect(collection.toArray).toEqual([]);
  expect(collection.size).toBe(0);
  expect(collection.get('1')).toBeUndefined();
  expect(() => collection.insert({ id: 'temp', title: 'new' })).toThrow();
  await expect(collection.action('publish', {})).rejects.toThrow();
  expect(custom).toHaveBeenCalledTimes(1);
});

it('revokes views on a denied collection action and blocks late writes', async () => {
  const data = owner();
  const view = summary();
  const handle = data.open(view, 'one');
  const pending = Promise.withResolvers<unknown>();
  const custom = vi
    .fn()
    .mockReturnValueOnce(pending.promise)
    .mockRejectedValueOnce({ status: 403 });
  const collection = data.collection(definition, {
    fetchers: { list: async () => [], create: async () => ({}), custom },
  });
  const before = collection.action('update', {});
  await expect(collection.action('publish', {})).rejects.toMatchObject({
    status: 403,
  });
  expect(handle.state.status).toBe('denied');
  pending.resolve({ ok: true });
  await expect(before).rejects.toThrow('disposed');
  expect(view.load).toHaveBeenCalledTimes(1);
});

it('clears collection observers and tells the host once when a view denies access', async () => {
  const onDenied = vi.fn(() => {
    throw new Error('host failure');
  });
  const data = createApplicationData(scope, { onDenied });
  onTestFinished(() => data.dispose());
  const view = summary();
  const handle = data.open(view, 'one');
  const collection = data.collection(definition, {
    fetchers: {
      list: async () => [{ id: '1', title: 'private' }],
      create: async () => ({}),
    },
  });
  await collection.preload();
  let visible = collection.toArray;
  const seen = vi.fn();
  collection.subscribeChanges(() => {
    throw new Error('broken observer');
  });
  collection.subscribeChanges(() => {
    visible = collection.toArray;
    seen(data.status, handle.state.status, visible);
  });
  expect(visible).toHaveLength(1);
  expect(data.status).toBe('active');
  view.load.mockResolvedValueOnce({ kind: 'denied' });
  await handle.refresh();
  expect(visible).toEqual([]);
  expect(seen).toHaveBeenLastCalledWith('denied', 'denied', []);
  expect(data.status).toBe('denied');
  await data.dispose();
  expect(onDenied).toHaveBeenCalledTimes(1);
});

it('invalidates one shared physical table, fences old flights and rechecks silent loss', async () => {
  vi.useFakeTimers();
  const callbacks = new Map<
    string,
    (event: { data: string; lastEventId: string }) => void
  >();
  const stream: SmrtWebEventSource = {
    readyState: 1,
    onmessage: null,
    onopen: null,
    onerror: null,
    addEventListener: (name, callback) => {
      callbacks.set(name, callback);
    },
    close: vi.fn(),
  };
  const data = createApplicationData(scope, {
    live: {
      eventsUrl: '/events',
      changesUrl: '/changes',
      tables: { records: ['orders', 'items'] },
      eventSourceFactory: () => stream,
      recheckMs: 1000,
    },
  });
  onTestFinished(() => data.dispose());
  const view = summary('orders.summary', ['orders', 'items']);
  const other = summary('reports.daily', ['reports']);
  const pending =
    Promise.withResolvers<Awaited<ReturnType<typeof view.load>>>();
  view.load.mockReturnValueOnce(pending.promise);
  const handle = data.open(view, 'private');
  const second = data.open(other, 'other');
  await Promise.resolve();
  callbacks.get('change')?.({ data: '{"table":"records"}', lastEventId: '1' });
  expect(view.load).toHaveBeenCalledTimes(2);
  expect(view.load.mock.calls[0][1].signal.aborted).toBe(true);
  expect(other.load).toHaveBeenCalledTimes(1);
  pending.resolve({ kind: 'data', value: 'obsolete' });
  await pending.promise;
  expect(handle.state.value).toBe('actorprivate');
  expect(data.diagnostics().views[0]).toMatchObject({
    reason: 'live',
    misses: 2,
  });
  view.load.mockResolvedValueOnce({ kind: 'denied' });
  await vi.advanceTimersByTimeAsync(1000);
  expect(handle.state.status).toBe('denied');
  expect(second.state.status).toBe('denied');
  expect(stream.close).toHaveBeenCalledTimes(1);
  expect(vi.getTimerCount()).toBe(0);
});

it('hides all active values before aborting and reauthorizes after suspend', async () => {
  const data = owner();
  const view = summary();
  const handle = data.open(view, 'home');
  const other = data.open(view, 'away');
  await Promise.resolve();
  const pending =
    Promise.withResolvers<Awaited<ReturnType<typeof view.load>>>();
  view.load.mockReturnValueOnce(pending.promise);
  const refresh = other.refresh();
  const observed: unknown[] = [];
  view.load.mock.calls[2][1].signal.addEventListener('abort', () =>
    observed.push(handle.state.value),
  );
  data.suspend();
  expect(observed).toEqual([undefined]);
  expect(() => data.open(view, 'home')).toThrow('suspended');
  await handle.refresh();
  expect(view.load).toHaveBeenCalledTimes(3);
  pending.resolve({ kind: 'data', value: 'late' });
  await refresh;
  expect(other.state.value).toBeUndefined();
  data.resume();
  await Promise.resolve();
  expect(view.load).toHaveBeenCalledTimes(5);
  expect(handle.state.value).toBe('actorhome');
  expect(other.state.value).toBe('actoraway');
});

it('checks the current revision in the background without admitting new subscribers early', async () => {
  vi.useFakeTimers();
  const data = createApplicationData(scope, {
    live: {
      eventsUrl: '/events',
      changesUrl: '/changes',
      tables: {},
      eventSourceFactory: () => null,
      recheckMs: 1000,
    },
  });
  onTestFinished(() => data.dispose());
  const view = summary();
  view.load.mockResolvedValueOnce({
    kind: 'data',
    value: 'first',
    revision: 'v1',
  });
  const handle = data.open(view, 'home');
  await Promise.resolve();
  const pending =
    Promise.withResolvers<Awaited<ReturnType<typeof view.load>>>();
  view.load.mockReturnValueOnce(pending.promise);
  await vi.advanceTimersByTimeAsync(1000);
  expect(handle.state.value).toBe('first');
  expect(view.load.mock.calls[1][1].revision).toBe('v1');
  const entrant = data.open(view, 'home');
  expect(entrant.state.value).toBeUndefined();
  expect(view.load).toHaveBeenCalledTimes(2);
  await vi.advanceTimersByTimeAsync(1000);
  expect(view.load.mock.calls[1][1].signal.aborted).toBe(false);
  expect(view.load).toHaveBeenCalledTimes(2);
  expect(handle.state.value).toBe('first');
  expect(entrant.state.value).toBeUndefined();
  pending.resolve({ kind: 'unchanged', revision: 'v1' });
  await pending.promise;
  expect(handle.state.value).toBe('first');
  expect(entrant.state.value).toBe('first');
  expect(data.diagnostics().views[0]).toMatchObject({
    reason: 'recheck',
    source: 'unchanged',
  });
  view.load.mockRejectedValueOnce(new Error('transport failed'));
  await vi.advanceTimersByTimeAsync(1000);
  expect(handle.state.value).toBeUndefined();
  expect(entrant.state.value).toBeUndefined();
});

it('keeps a validated public projection through a dropped feed and rechecks it on reconnect', async () => {
  const hosted = { ...scope, learner: undefined, app: 'offline-live' };
  const stream: SmrtWebEventSource = {
    readyState: 1,
    onmessage: null,
    onopen: null,
    onerror: null,
    addEventListener: vi.fn(),
    close: vi.fn(),
  };
  const data = createApplicationData(hosted, {
    live: {
      eventsUrl: '/events',
      changesUrl: '/changes',
      tables: { orders: ['orders'] },
      eventSourceFactory: () => stream,
    },
    offline: true,
  });
  onTestFinished(() => data.dispose());
  const original = summary();
  const view = {
    ...original,
    policy: 'public' as const,
    offlineMaxAgeMs: 60_000,
    parseResult(value: unknown) {
      return original.parseResult((value as { title: string }).title);
    },
    parseSnapshot: original.parseResult,
  };
  stream.onopen?.(null);
  view.load.mockResolvedValueOnce({
    kind: 'data',
    value: { title: 'catalog', extra: 'unpublished' },
  });
  const handle = data.open(view, 'abc');
  await Promise.resolve();
  expect(handle.state.value).toBe('catalog');
  view.load.mockResolvedValueOnce({ kind: 'offline' });
  stream.onerror?.(null);
  expect(handle.state.value).toBeUndefined();
  await vi.waitFor(() => expect(handle.state.offline).toBeDefined());
  expect(handle.state.value).toBe('catalog');
  expect(data.diagnostics().views[0]).toMatchObject({
    source: 'offline',
    reason: 'unavailable',
  });
  view.load.mockResolvedValueOnce({
    kind: 'data',
    value: { title: 'updated' },
  });
  stream.onopen?.(null);
  await vi.waitFor(() => expect(handle.state.value).toBe('updated'));
  expect(handle.state.offline).toBeUndefined();
});

it('registers a read-only tool against the actual owner, then revokes it on denial', async () => {
  vi.useFakeTimers({ toFake: ['Date'] });
  const data = owner();
  const view = summary();
  const handle = data.open(view, 'PRIVATE_SENTINEL');
  const registerTool =
    vi.fn<
      (tool: WebMcpBespokeToolSpec, options: { signal: AbortSignal }) => void
    >();
  vi.stubGlobal('document', { modelContext: { registerTool } });
  const registration = registerApplicationInspection(data);
  await registration.ready;
  const [[tool, { signal }]] = registerTool.mock.calls;
  const output = await tool.execute({});
  expect(output).not.toContain('PRIVATE_SENTINEL');
  expect(JSON.parse(String(output))).toEqual(data.diagnostics());
  view.load.mockResolvedValueOnce({ kind: 'denied' });
  await handle.refresh();
  expect(signal.aborted).toBe(true);
  expect(() => tool.execute({})).toThrow();
});

it('keeps reentrant resume flights alive when a suspended transport aborts', async () => {
  const data = owner();
  const view = summary();
  const first = data.open(view, 'a');
  const second = data.open(view, 'b');
  view.load.mock.calls[0][1].signal.addEventListener('abort', () =>
    data.resume(),
  );
  data.suspend();
  await Promise.resolve();
  expect(view.load).toHaveBeenCalledTimes(4);
  expect(first.state.value).toBe('actora');
  expect(second.state.value).toBe('actorb');
});

it('restores only eligible public data on an explicit offline response and clears it on wipe', async () => {
  const hosted = { ...scope, learner: undefined, app: 'offline-fixture' };
  const view = {
    ...summary(),
    policy: 'public' as const,
    offlineMaxAgeMs: 60_000,
  };
  const first = createApplicationData(hosted, { offline: true });
  const handle = first.open(view, 'abc');
  await Promise.resolve();
  expect(handle.state.value).toBe('actorabc');
  await first.dispose();
  view.load.mockResolvedValue({ kind: 'offline' });
  const second = createApplicationData(hosted, { offline: true });
  onTestFinished(() => second.dispose());
  const restored = second.open(view, 'abc');
  await vi.waitFor(() => expect(restored.state.offline).toBeDefined());
  expect(restored.state.value).toBe('actorabc');
  expect(second.diagnostics().views[0]).toMatchObject({
    source: 'offline',
    hits: 1,
  });
  const other = second.open(view, 'xyz');
  await vi.waitFor(() => expect(other.state.status).toBe('error'));
  await wipeViewSnapshots(hosted);
  expect(restored.state.value).toBeUndefined();
  await restored.refresh();
  expect(restored.state.status).toBe('error');
});

it('rejects private persistence and never treats denial or failure as offline', async () => {
  const hosted = { ...scope, learner: undefined, app: 'denial-fixture' };
  const view = {
    ...summary(),
    policy: 'public' as const,
    offlineMaxAgeMs: 60_000,
  };
  expect(() => createApplicationData(scope, { offline: true })).toThrow();
  const first = createApplicationData(hosted, { offline: true });
  expect(() => first.open({ ...view, policy: 'protected' }, 'abc')).toThrow();
  first.open(view, 'abc');
  await Promise.resolve();
  await first.dispose();
  const second = createApplicationData(hosted, { offline: true });
  onTestFinished(() => second.dispose());
  view.load.mockRejectedValueOnce(new Error('private'));
  const handle = second.open(view, 'abc');
  await Promise.resolve();
  expect(handle.state.status).toBe('error');
  view.load.mockResolvedValueOnce({ kind: 'denied' });
  await handle.refresh();
  expect(handle.state.status).toBe('denied');
  await second.dispose();
  const third = createApplicationData(hosted, { offline: true });
  onTestFinished(() => third.dispose());
  view.load.mockResolvedValueOnce({ kind: 'offline' });
  const check = third.open(view, 'abc');
  await vi.waitFor(() => expect(check.state.status).toBe('error'));
});
