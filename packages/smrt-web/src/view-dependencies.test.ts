import { describe, expect, it, vi } from 'vitest';
import {
  createSmrtCollection,
  type SmrtWebCollectionDefinition,
} from './index.js';
import {
  createViewDependencies,
  viewInvalidation,
} from './view-dependencies.js';

describe('view dependencies', () => {
  it('combines direct matches once and falls back to all views for uncertain writes or resume', () => {
    const index = createViewDependencies();
    index.register('orders.summary', ['orders', 'order_items']);
    index.register('orders.items', ['order_items']);
    index.register('reports.daily', ['reports']);
    const all = new Set(['orders.summary', 'orders.items', 'reports.daily']);
    expect(index.affected(['orders', 'order_items', 'orders'])).toEqual(
      new Set(['orders.summary', 'orders.items']),
    );
    expect(index.affected(['reports'])).toEqual(new Set(['reports.daily']));
    expect(index.affected(['orders', 'unknown'])).toEqual(all);
    expect(index.affected([])).toEqual(all);
    expect(index.affected()).toEqual(all);
    index.clear();
    expect(index.affected()).toEqual(new Set());
    index.register('orders.summary', ['orders']);
    expect(index.affected(['orders'])).toEqual(new Set(['orders.summary']));
  });

  it('rejects invalid registrations atomically and keeps the original edges', () => {
    const index = createViewDependencies();
    index.register('orders.summary', ['orders']);
    expect(() => index.register('orders.summary', ['reports'])).toThrow();
    expect(() => index.register('bad name', ['orders'])).toThrow();
    for (const sources of [
      [],
      ['orders', 'https://example.org'],
      ['orders\n'],
      ['x'.repeat(129)],
      Array(33).fill('orders'),
      Array(1),
    ]) {
      expect(() => index.register('orders.items', sources)).toThrow();
    }
    expect(index.affected(['orders'])).toEqual(new Set(['orders.summary']));
    index.register('orders.items', ['reports']);
    expect(index.affected(['reports'])).toEqual(new Set(['orders.items']));
  });

  it('invalidates related views only after a successful collection write, even if an observer throws', async () => {
    const index = createViewDependencies();
    index.register('orders.summary', ['orders', 'order_items']);
    index.register('orders.items', ['order_items']);
    index.register('reports.daily', ['reports']);

    const definition: SmrtWebCollectionDefinition<{ title: string }> = {
      name: 'orders',
      className: 'Order',
      endpoint: '/orders',
      idField: 'id',
      fields: { title: { type: 'text' } },
      actions: ['list', 'create'],
      relationships: [
        { field: 'items', kind: 'oneToMany', relatedCollection: 'order_items' },
      ],
    };
    const writes: ReadonlySet<string>[] = [];
    const rows: { id: string; title: string }[] = [];
    const collection = createSmrtCollection(definition, {
      capabilities: [
        viewInvalidation(() => {
          writes.push(
            index.affected([
              definition.name,
              ...(definition.relationships ?? []).map(
                (edge) => edge.relatedCollection,
              ),
            ]),
          );
          throw new Error('Observer failed');
        }),
      ],
      fetchers: {
        list: async () => rows,
        create: async (data) => {
          if (data.title === 'Rejected') return { error: 'Write rejected' };
          const row = { id: 'saved', title: String(data.title) };
          rows.push(row);
          return row;
        },
      },
    });
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      await collection.preload();
      const rejected = collection.insert({ id: 'temp', title: 'Rejected' });
      expect(collection.has('temp')).toBe(true);
      await expect(rejected.isPersisted.promise).rejects.toThrow(
        'Write rejected',
      );
      expect(collection.has('temp')).toBe(false);
      expect(writes).toEqual([]);

      const saved = collection.insert({ id: 'temp', title: 'Saved' });
      await saved.isPersisted.promise;
      expect(collection.toArray).toMatchObject([
        { id: 'saved', title: 'Saved' },
      ]);
      expect(writes).toEqual([new Set(['orders.summary', 'orders.items'])]);
    } finally {
      warn.mockRestore();
      await collection.cleanup();
    }
  });
});
