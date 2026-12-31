import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SmrtCollection } from '../collection';
import { field, foreignKey } from '../decorators';
import { GlobalInterceptors } from '../interceptors';
import type { MetadataQuery } from '../metadata';
import { SmrtObject } from '../object';
import { smrt } from '../registry';
import { getTestDatabase } from '../testing/database';

@smrt({ idType: 'uuid' })
class SearchSubject extends SmrtObject {
  @field() tenantId: string | null = null;
  @field() metadata = '';
  @field() visible = true;
  @field({ sensitive: true }) secret = '';
  @field({ readPermission: 'internal.read' }) internal = '';
}
class Subjects extends SmrtCollection<SearchSubject> {
  static readonly _itemClass = SearchSubject;
}
@smrt({ idType: 'uuid' })
class SearchLink extends SmrtObject {
  @field() tenantId: string | null = null;
  @foreignKey(SearchSubject) subjectId: string | null = null;
  @field() visible = true;
  @field() platform = '';
  @field() status = '';
}
class Links extends SmrtCollection<SearchLink> {
  static readonly _itemClass = SearchLink;
}
const tenantId = '11111111-1111-4111-8111-111111111111';
const foreign = '22222222-2222-4222-8222-222222222222';
const fields = {
  population: { column: 'metadata', key: 'population', type: 'number' },
  open: { column: 'metadata', key: 'open', type: 'boolean' },
  label: { column: 'metadata', key: 'label', type: 'string' },
} as const;
const population = {
  kind: 'condition',
  field: 'population',
  operator: 'gt',
  value: 10000,
} as const;
const query = { tenantId, fields, conditions: [population] } as const;

const engines =
  process.env.SMRT_TEST_PGLITE === '1'
    ? (['pglite'] as const)
    : (['sqlite', 'duckdb'] as const);
describe.each(engines)('collection metadata on %s', (type) => {
  let subjects: Subjects;
  let links: Links;
  beforeEach(async () => {
    const db = await getTestDatabase({
      type,
      url: ':memory:',
      omitForeignKeyConstraints: type === 'duckdb',
    });
    subjects = await Subjects.create({ db, maxListLimit: 2 });
    links = await Links.create({ db });
  });
  afterEach(async () => {
    GlobalInterceptors.unregister('metadata-query-test');
    vi.restoreAllMocks();
    await subjects.db.close?.();
  });
  async function add(
    metadata: string,
    scope: string | null = tenantId,
    visible = true,
  ) {
    const record = await subjects.create({
      tenantId: scope,
      metadata,
      visible,
    });
    if (!record.id) throw new Error('Missing fixture id');
    return record.id;
  }
  it('checks JSON types, guards malformed data and binds literal strings', async () => {
    const label = "a' OR 1=1 --";
    const id = await add(JSON.stringify({ population: 0, open: false, label }));
    for (const input of [
      '{}',
      '',
      'broken',
      'null',
      '{"population":"0","open":0}',
      '{"population":false,"open":"false"}',
      '{"population":null,"open":null}',
    ])
      await add(input);
    for (const condition of [
      { ...population, operator: 'eq', value: 0 },
      { ...population, field: 'open', operator: 'eq', value: false },
      { ...population, field: 'label', operator: 'eq', value: label },
      { kind: 'condition', field: 'open', operator: 'isNotNull' },
      { kind: 'condition', field: 'population', operator: 'isNotNull' },
    ] as const)
      expect(
        await subjects.queryMetadata({ ...query, conditions: [condition] }),
      ).toEqual({ ids: [id], total: 1 });
  });
  it('distinguishes typed text values, empty strings and missing keys', async () => {
    const zero = await add('0');
    const negative = await add('-1.5');
    const off = await add('false');
    const blank = await add('');
    for (const value of [
      'null',
      '"false"',
      '"0"',
      'FALSE',
      'bogus',
      '9007199254740993',
      ' 0 ',
      ' false ',
    ])
      await add(value);
    const text = { column: 'metadata' } as const;
    const search = {
      tenantId,
      fields: {
        population: { ...text, type: 'number' },
        open: { ...text, type: 'boolean' },
        label: { ...text, type: 'string' },
      },
    } as const;
    for (const [condition, ids] of [
      [{ ...population, operator: 'lte', value: 0 }, [zero, negative].sort()],
      [{ ...population, field: 'open', operator: 'eq', value: false }, [off]],
      [{ ...population, field: 'label', operator: 'eq', value: '' }, [blank]],
      [{ ...population, operator: 'gt', value: 0 }, []],
    ] as const)
      expect(
        await subjects.queryMetadata({ ...search, conditions: [condition] }),
      ).toEqual({ ids, total: ids.length });
  });
  it('counts before paging, preserves an exact shared scope and executes one data read', async () => {
    const json = '{"population":10001}';
    const ids = [await add(json), await add(json), await add(json)].sort();
    const shared = await add(json, null);
    await add(json, foreign);
    await add('{"population":9999}');
    await add('{"population":10000}');
    expect(await subjects.queryMetadata({ ...query, tenantId: null })).toEqual({
      ids: [shared],
      total: 1,
    });
    const sql = vi.spyOn(subjects.db, 'query');
    expect(await subjects.queryMetadata({ ...query, limit: 100 })).toEqual({
      ids: ids.slice(0, 2),
      total: 3,
    });
    expect(
      sql.mock.calls.filter(([statement]) =>
        String(statement).includes('WITH matched AS'),
      ),
    ).toHaveLength(1);
    expect(await subjects.queryMetadata({ ...query, offset: 2 })).toEqual({
      ids: ids.slice(2),
      total: 3,
    });
    expect(await subjects.queryMetadata({ ...query, offset: 3 })).toEqual({
      ids: [],
      total: 3,
    });
    expect(await subjects.queryMetadata({ ...query, limit: 0 })).toEqual({
      ids: [],
      total: 3,
    });
  });
  it('applies parent and related access policy before counting, without cross-binding matches', async () => {
    const good = await add('{}');
    const hidden = await add('{}', tenantId, false);
    const split = await add('{}');
    async function link(
      subjectId: string,
      platform = 'linkedin',
      status = 'verified',
      scope: string | null = tenantId,
      visible = true,
    ) {
      return links.create({
        subjectId,
        platform,
        status,
        tenantId: scope,
        visible,
      });
    }
    await link(good);
    await link(good);
    await link(hidden);
    await link(split, 'x');
    await link(split, 'linkedin', 'pending');
    await link(split, 'linkedin', 'verified', foreign);
    await link(split, 'linkedin', 'verified', null);
    await link(split, 'linkedin', 'verified', tenantId, false);
    const search = {
      tenantId,
      related: [
        {
          collection: links,
          localField: 'id',
          foreignField: 'subjectId',
          where: { platform: 'linkedin', status: 'verified' },
        },
      ],
    };
    let denyLinks = false;
    GlobalInterceptors.register({
      name: 'metadata-query-test',
      beforeList(name, options) {
        if (name !== 'SearchSubject' && name !== 'SearchLink') return options;
        return {
          ...options,
          where: {
            ...options.where,
            visible: true,
            ...(denyLinks && name === 'SearchLink' ? { id: foreign } : {}),
          },
        };
      },
    });
    expect(await subjects.queryMetadata(search)).toEqual({
      ids: [good],
      total: 1,
    });
    denyLinks = true;
    expect(await subjects.queryMetadata(search)).toEqual({ ids: [], total: 0 });
  });
  it('rejects cross-database links before executing the search', async () => {
    const other = await getTestDatabase({ type: 'sqlite', url: ':memory:' });
    try {
      const foreignLinks = await Links.create({ db: other });
      await expect(
        subjects.queryMetadata({
          tenantId,
          related: [
            {
              collection: foreignLinks,
              localField: 'id',
              foreignField: 'subjectId',
            },
          ],
        }),
      ).rejects.toThrow(/database handle/);
    } finally {
      await other.close?.();
    }
  });
  it('rejects invalid schemas, gated columns, ill-typed conditions and unbounded requests', async () => {
    for (const patch of [
      { tenantId: undefined },
      { tenantId: '' },
      { limit: -1 },
      { offset: 1.2 },
      { where: { internal: 'no' } },
      { where: { secret: 'no' } },
      ...['secret', 'internal', 'bogus', 'metadata FROM users'].map(
        (column) => ({
          fields: { population: { ...fields.population, column } },
        }),
      ),
      {
        fields: { population: { ...fields.population, key: "a') OR 1=1 --" } },
      },
      { conditions: [{ ...population, field: 'missing' }] },
      { conditions: [{ ...population, value: '10000' }] },
      { conditions: [{ ...population, operator: 'like' }] },
      { conditions: Array(51).fill(population) },
      {
        related: [
          {
            collection: links,
            localField: 'secret',
            foreignField: 'subjectId',
          },
        ],
      },
    ])
      await expect(
        subjects.queryMetadata({ ...query, ...patch } as MetadataQuery),
      ).rejects.toThrow();
  });
});
