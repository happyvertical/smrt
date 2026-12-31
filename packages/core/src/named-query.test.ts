import { clearCache, setConfig } from '@happyvertical/smrt-config';
import type { DatabaseInterface } from '@happyvertical/sql';
import { afterEach, describe, expect, expectTypeOf, it } from 'vitest';
import { SmrtCollection } from './collection.js';
import { field } from './decorators/index.js';
import { GlobalInterceptors } from './interceptors.js';
import { defineNamedQuery } from './named-query.js';
import { SmrtObject } from './object.js';
import { smrt } from './registry.js';
import { getTestDatabase } from './testing/database.js';

@smrt({ idType: 'text' })
class NamedQueryRecord extends SmrtObject {
  @field({ type: 'text' })
  title: string = '';
  @field({ type: 'text' })
  owner: string = '';
  @field({ type: 'text', sensitive: true })
  secret: string = '';
}
class Records extends SmrtCollection<NamedQueryRecord> {
  static readonly _itemClass = NamedQueryRecord;
}
const definition = {
  packageName: 'namedTest',
  name: 'cards',
  select: ['id', 'title'] as const,
  allowedSelect: ['id', 'title', 'owner'] as const,
  requiredSelect: ['id'] as const,
  batchSize: 2,
  maxBatchSize: 4,
};
const query = defineNamedQuery(definition);
function override(value: unknown) {
  clearCache();
  setConfig({ packages: { namedTest: { queries: { cards: value } } } });
}
let db: DatabaseInterface | undefined;
afterEach(async () => {
  clearCache();
  GlobalInterceptors.unregister('named-query-scope');
  await db?.close?.();
  db = undefined;
});

describe('named queries', () => {
  it('resolves fresh configuration without mutating defaults', () => {
    expect(query.resolve()).toEqual({ select: ['id', 'title'], batchSize: 2 });
    override({ select: { mode: 'extend', fields: ['owner'] }, batchSize: 4 });
    expect(query.resolve()).toEqual({
      select: ['id', 'title', 'owner'],
      batchSize: 4,
    });
    override({ select: { mode: 'restrict', fields: ['id'] } });
    expect(query.resolve().select).toEqual(['id']);
    override({ select: { mode: 'replace', fields: ['id', 'owner'] } });
    expect(query.resolve().select).toEqual(['id', 'owner']);
    clearCache();
    expect(query.resolve().select).toEqual(['id', 'title']);
  });

  it.each([
    null,
    [],
    { where: { owner: 'other' } },
    { tenantId: 'other' },
    { batchSize: 0 },
    { batchSize: 5 },
    { batchSize: '2' },
    { batchSize: 1.5 },
    { select: ['id'] },
    { select: { mode: 'replace', fields: ['title'] } },
    { select: { mode: 'extend', fields: ['secret'] } },
    { select: { mode: 'restrict', fields: ['id', 'owner'] } },
    { select: { mode: 'replace', fields: ['id'], where: {} } },
    { select: { mode: 'unknown', fields: ['id'] } },
    { select: { mode: 'replace', fields: ['id', 'id'] } },
  ])('rejects invalid or authority-bearing override %j', (value) => {
    override(value);
    expect(() => query.resolve()).toThrow();
  });

  it('validates definitions and snapshots mutable inputs', () => {
    expect(() => defineNamedQuery({ ...definition, select: [] })).toThrow();
    expect(() =>
      defineNamedQuery({ ...definition, maxBatchSize: 1 }),
    ).toThrow();
    const select: ('id' | 'title')[] = ['id'];
    const local = defineNamedQuery({ ...definition, select });
    select.push('title');
    expect(local.resolve().select).toEqual(['id']);
  });

  it('executes typed plain bounded projections with live scope on real collections', async () => {
    db = await getTestDatabase({
      type: 'sqlite',
      url: ':memory:',
      classes: ['NamedQueryRecord'],
    });
    const collection = await Records.create({ db });
    await collection.create({ title: 'A', owner: 'alice' });
    await collection.create({ title: 'B', owner: 'bob' });
    await collection.create({ title: 'C', owner: 'alice' });
    let actor = 'alice';
    GlobalInterceptors.register({
      name: 'named-query-scope',
      beforeList(_name, options) {
        return { ...options, where: { ...options.where, owner: actor } };
      },
    });
    const rows = await query.list(collection, {
      where: { owner: 'bob' },
      orderBy: 'title ASC',
    });
    expectTypeOf(rows[0].title).toEqualTypeOf<string | undefined>();
    expect(rows.map((row) => row.title)).toEqual(['A', 'C']);
    expect(rows[0]).not.toBeInstanceOf(SmrtObject);
    expect(Object.keys(rows[0]).sort()).toEqual(['id', 'title']);
    actor = 'bob';
    expect((await query.list(collection)).map((row) => row.title)).toEqual([
      'B',
    ]);
    expect(await query.list(collection, { limit: 0 })).toEqual([]);
    await expect(query.list(collection, { limit: 3 })).rejects.toThrow();
    actor = 'alice';
    override({
      batchSize: 1,
      select: { mode: 'replace', fields: ['id', 'owner'] },
    });
    const projected = await query.list(collection, {
      orderBy: 'title ASC',
      offset: 1,
    });
    expect(projected).toHaveLength(1);
    expect(projected[0].owner).toBe('alice');
    expect(projected[0]).not.toHaveProperty('title');
    const sensitive = defineNamedQuery({
      ...definition,
      name: 'sensitive',
      select: ['secret'] as const,
      allowedSelect: ['secret'] as const,
      requiredSelect: ['secret'] as const,
    });
    await expect(sensitive.list(collection)).rejects.toThrow();
    const unknown = defineNamedQuery({
      ...definition,
      name: 'unknown',
      select: ['missing'] as const,
      allowedSelect: ['missing'] as const,
      requiredSelect: ['missing'] as const,
    });
    await expect(unknown.list(collection)).rejects.toThrow();
    const capped = await Records.create({ db, maxListLimit: 1 });
    clearCache();
    expect(await query.list(capped)).toHaveLength(1);
  });
});
