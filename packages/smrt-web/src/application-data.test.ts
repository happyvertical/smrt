import { expect, it, onTestFinished, vi } from 'vitest';
import {
  type ApplicationDataScope,
  type ApplicationView,
  createApplicationData,
  type SmrtWebCollectionDefinition,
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
