import { afterEach, expect, it, vi } from 'vitest';
import {
  type ApplicationCollectionHydration,
  createApplicationCollectionSeed,
  prepareCollectionHydration,
} from './application-collection.js';
import type { ApplicationDataScope } from './application-data.js';
import type { SmrtWebCollectionDefinition } from './index.js';
import { isDenied, MAX_RESULT } from './view-registry.js';

const scope: ApplicationDataScope = {
  app: 'app',
  server: 'server',
  tenant: 'tenant',
  principal: 'actor',
  authorization: 'session',
  learner: 'learner',
  contract: '1',
};
const definition: SmrtWebCollectionDefinition<{ title: string }> = {
  name: 'orders',
  endpoint: '/orders',
  className: 'Order',
  objectRef: '@app/orders:Order',
  idField: 'id',
  fields: { title: { type: 'text' } },
  actions: ['list'],
};
const row = { id: 'one', title: 'First' };
type Hydration = ApplicationCollectionHydration<{ title: string }>;

function hydration(): Hydration {
  return {
    policy: 'protected',
    seed: createApplicationCollectionSeed(scope, definition, [row], 'rev'),
    parseRow(value) {
      const { id, title } = value as typeof row;
      if (typeof title !== 'string') throw new TypeError('Invalid title');
      return { id, title };
    },
    async admit(revision) {
      return { kind: 'unchanged', revision };
    },
  };
}

function prepare(overrides: Partial<Hydration> = {}) {
  return prepareCollectionHydration(scope, definition, {
    ...hydration(),
    ...overrides,
  });
}

afterEach(() => vi.useRealTimers());

it('isolates public rows and permits an empty list without a revision', () => {
  const source = { ...row };
  const seed = createApplicationCollectionSeed(scope, definition, [source]);
  source.title = 'changed';
  const options = { policy: 'public' as const, admit: undefined };
  const result = prepare({ ...options, seed });
  expect(result.rows).toEqual([row]);
  expect(result.admit).toBeUndefined();
  expect(Object.isFrozen(seed.rows[0])).toBe(true);
  expect(prepare({ ...options, seed: { ...seed, rows: [] } }).rows).toEqual([]);
});

it('binds the full hosted identity and collection definition before parsing', () => {
  const options = hydration();
  const parseRow = vi.fn(options.parseRow);
  for (const key of [...Object.keys(scope), 'mode']) {
    const changed = {
      ...scope,
      [key]: key === 'mode' ? 'hosted' : 'different',
    };
    expect(() =>
      prepareCollectionHydration(changed, definition, {
        ...options,
        parseRow,
      }),
    ).toThrow();
  }
  for (const key of ['name', 'endpoint', 'className', 'idField', 'objectRef']) {
    const changed = { ...definition, [key]: 'different' };
    expect(() =>
      prepareCollectionHydration(scope, changed, {
        ...options,
        parseRow,
      }),
    ).toThrow();
  }
  expect(parseRow).not.toHaveBeenCalled();
  expect(() =>
    createApplicationCollectionSeed({ ...scope, mode: 'local' }, definition, [
      row,
    ]),
  ).toThrow();
});

it('rejects invalid seed metadata and unsafe list bodies', () => {
  const { seed } = hydration();
  const getter = vi.fn(() => row);
  const accessor = Object.defineProperty({}, 'id', {
    get: getter,
    enumerable: true,
  });
  for (const invalid of [
    { ...seed, extra: true },
    { ...seed, scope: { ...scope, extra: true } },
    { ...seed, rows: {} },
    { ...seed, rows: [row, row] },
    { ...seed, rows: [null] },
    { ...seed, rows: [accessor] },
    { ...seed, rows: [{ ...row, id: ' ' }] },
    { ...seed, rows: [{ ...row, title: 1 }] },
    { ...seed, rows: [{ ...row, $key: 'hidden' }] },
    { ...seed, rows: [{ ...row, title: 'x'.repeat(MAX_RESULT) }] },
    { ...seed, revision: 'x'.repeat(513) },
  ]) {
    expect(() => prepare({ seed: invalid as typeof seed })).toThrow(TypeError);
  }
  expect(getter).not.toHaveBeenCalled();
  expect(() =>
    prepare({ parseRow: () => ({ ...row, id: 'other' }) }),
  ).toThrow();
  expect(() =>
    prepare({ parseRow: () => ({ ...row, title: 'x'.repeat(MAX_RESULT) }) }),
  ).toThrow();
});

it('keeps custom engine keys unique and stable', () => {
  const custom = { ...definition, idField: 'title' };
  expect(() =>
    createApplicationCollectionSeed(scope, custom, [
      row,
      { ...row, id: 'two' },
    ]),
  ).toThrow();
  const seed = createApplicationCollectionSeed(scope, custom, [row], 'rev');
  expect(() =>
    prepareCollectionHydration(scope, custom, {
      ...hydration(),
      seed,
      parseRow: () => ({ ...row, title: 'changed' }),
    }),
  ).toThrow();
});

it('requires explicit policy and a conditional grant for protected lists', () => {
  const { seed } = hydration();
  expect(() => prepare({ admit: undefined })).toThrow();
  expect(() => prepare({ policy: undefined })).toThrow();
  for (const revision of [undefined, '', '  ']) {
    expect(() => prepare({ seed: { ...seed, revision } })).toThrow();
  }
});

it('admits the exact revision or validates a replacement body in full', async () => {
  const signal = new AbortController().signal;
  const admit = vi.fn(hydration().admit);
  const prepared = prepare({ admit });
  prepared.rows.pop();
  await expect(prepared.admit?.(signal)).resolves.toEqual([row]);
  expect(admit).toHaveBeenCalledWith('rev', signal);
  const replacement = { ...row, title: 'New' };
  const current = prepare({
    admit: async () => ({ kind: 'data', value: [replacement] }),
  });
  await expect(current.admit?.(signal)).resolves.toEqual([replacement]);
});

it('distinguishes denial from malformed and mismatched admissions', async () => {
  const signal = new AbortController().signal;
  const denied = prepare({ admit: async () => ({ kind: 'denied' }) });
  await expect(denied.admit?.(signal)).rejects.toSatisfy(isDenied);
  for (const reply of [
    { kind: 'unchanged' },
    { kind: 'unchanged', revision: 'other' },
    { kind: 'unchanged', revision: 'rev', value: [] },
    { kind: 'data', value: [row, row] },
    { kind: 'data', value: [row, { id: 'two' }] },
    { kind: 'denied', value: [] },
    { kind: 'offline' },
  ]) {
    const invalid = prepare({ admit: async () => reply as never });
    await expect(invalid.admit?.(signal)).rejects.toThrow(TypeError);
  }
});

it('bounds seed age before and during conditional admission', async () => {
  vi.useFakeTimers();
  const { seed } = hydration();
  for (const issuedAt of [NaN, 0.5, Date.now() + 1, Date.now() - 30_001]) {
    expect(() => prepare({ seed: { ...seed, issuedAt } })).toThrow();
  }
  const pending = prepare({
    seed: { ...seed, issuedAt: Date.now() - 30_000 },
  }).admit?.(new AbortController().signal);
  vi.advanceTimersByTime(1);
  await expect(pending).rejects.toThrow(TypeError);
});

it('ignores a late response after abort and never starts an aborted request', async () => {
  const controller = new AbortController();
  const admit = vi.fn(hydration().admit);
  const prepared = prepare({ admit });
  const pending = prepared.admit?.(controller.signal);
  controller.abort();
  await expect(pending).rejects.toBe(controller.signal.reason);
  await expect(prepared.admit?.(controller.signal)).rejects.toBe(
    controller.signal.reason,
  );
  expect(admit).toHaveBeenCalledTimes(1);
});
