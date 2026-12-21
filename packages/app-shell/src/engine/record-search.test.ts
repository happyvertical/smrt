import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, expect, it, vi } from 'vitest';
import { hostOwner } from '../test/engine-principal.ts';
import { AppHost, type Command, MemoryVersionStore } from './index.ts';
import { slugFor } from './permissions.ts';
import { enginePrincipal } from './principal.ts';
import { searchModelRecords } from './record-search.ts';
import { RECORD_SEARCH_PAGE_SIZE } from './record-search-contract.ts';

const dir = mkdtempSync(join(tmpdir(), 'record-search-'));
let host: AppHost;
let firstTarget: string;
let secondTarget: string;
const matchingIds: string[] = [];

const run = (command: Command) =>
  host.execute(hostOwner(host), command, { author: 'test', approved: true });

function staff(models: string[] = ['Ticket']) {
  return enginePrincipal({
    kind: 'user',
    userId: 'read-staff',
    tenantId: host.tenantId,
    permissions: models.map((model) => slugFor(host.def, model, 'list')),
  });
}

beforeAll(async () => {
  host = await AppHost.open(dir, { store: new MemoryVersionStore() });
  await run({
    type: 'defineModel',
    name: 'Customer',
    fields: { name: { type: 'text' }, importedSecret: { type: 'text' } },
  });
  await run({ type: 'hideField', model: 'Customer', field: 'importedSecret' });
  const created = await Promise.all([
    host.create(hostOwner(host), 'Customer', { name: 'To be renamed' }),
    host.create(hostOwner(host), 'Customer', { name: 'To be renamed as well' }),
  ]);
  [firstTarget, secondTarget] = created.map((row) => String(row.id)).sort();
  await host.update(hostOwner(host), 'Customer', firstTarget, { name: 'Zulu' });
  await host.update(hostOwner(host), 'Customer', secondTarget, {
    name: 'Alpha',
  });
  await run({
    type: 'defineModel',
    name: 'Ticket',
    fields: {
      subject: { type: 'text' },
      priority: { type: 'integer' },
      status: { type: 'choice', choices: ['Open', 'Closed'] },
      due: { type: 'date', label: 'Date' },
      customer: { type: 'reference', ref: 'Customer' },
      importToken: { type: 'text' },
    },
  });
  await run({ type: 'hideField', model: 'Ticket', field: 'importToken' });
  for (let i = 0; i < 55; i++) {
    const row = await host.create(hostOwner(host), 'Ticket', {
      subject: i % 2 === 0 ? 'Cafe\u0301 %_BATCH' : 'CAFÉ %_Batch',
      priority: i === 54 ? null : i % 2 ? 2 : 10,
      status: i % 2 ? 'Open' : 'Closed',
      due: i === 0 ? '2027-01-01' : i === 54 ? null : '2026-01-01',
      customer: i === 54 ? null : i % 2 ? secondTarget : firstTarget,
    });
    matchingIds.push(String(row.id));
  }
  for (const size of [5000, 4945]) {
    await run({
      type: 'loadRecords',
      model: 'Ticket',
      mode: 'insert',
      rows: Array.from({ length: size }, (_, i) => ({
        subject: i % 2 ? 'Café %XBatch' : 'Café X_Batch',
        priority: 20,
        status: 'Closed',
      })),
    });
  }
}, 120_000);

afterAll(async () => {
  await host?.close();
  rmSync(dir, { recursive: true, force: true });
});

it('finds literal, NFC, case-folded matches beyond both browse caps with exact pages', async () => {
  const owner = hostOwner(host);
  const browse = await host.list(owner, 'Ticket', 1000);
  expect(browse.some((row) => matchingIds.includes(String(row.id)))).toBe(
    false,
  );
  const search = { field: 'subject', query: 'café %_batch' };
  const pages = await Promise.all(
    [1, 2, 3].map((page) =>
      host.searchRecords(owner, 'Ticket', { ...search, page }),
    ),
  );
  expect(pages.map((page) => page.total)).toEqual([55, 55, 55]);
  expect(pages.map((page) => page.rows.length)).toEqual([25, 25, 5]);
  expect(pages[0].rows[0].id).toBe(matchingIds[0]);
  expect(pages[2].rows.at(-1)?.id).toBe(matchingIds[54]);
  expect(
    pages.flatMap((page) => page.rows.map((row) => row.id)).sort(),
  ).toEqual([...matchingIds].sort());
  expect(
    (await host.searchRecords(owner, 'Ticket', { ...search, page: 999 })).page,
  ).toBe(3);
  expect(
    await host.searchRecords(owner, 'Ticket', {
      ...search,
      query: '%__',
      page: 1,
    }),
  ).toMatchObject({ total: 0, page: 1, rows: [] });
});

it('searches the literal stored date-named text of readable records', async () => {
  await run({
    type: 'defineModel',
    name: 'DatedNote',
    fields: { date: { type: 'text' } },
  });
  const owner = hostOwner(host);
  const literal = await host.create(owner, 'DatedNote', {
    date: '2026-01-15',
  });
  const other = await host.create(owner, 'DatedNote', {
    date: 'Jan 15, 2026',
  });
  const browse = await host.list(owner, 'DatedNote');
  const search = (query: string) =>
    host.searchRecords(owner, 'DatedNote', { field: 'date', query, page: 1 });
  expect(browse.map(({ id }) => id)).toEqual(
    expect.arrayContaining([literal.id, other.id]),
  );
  expect(await search('2026-01-15')).toMatchObject({
    rows: browse.filter(({ id }) => id === literal.id),
    total: 1,
  });
  expect(await search('JAN 15')).toMatchObject({
    rows: browse.filter(({ id }) => id === other.id),
    total: 1,
  });
  expect(await search('T00:00')).toMatchObject({ rows: [], total: 0 });
});

it('sorts all matches by numeric values, dates and readable target labels', async () => {
  const owner = hostOwner(host);
  const search = { field: 'subject', query: 'café %_batch', page: 1 };
  const numeric = await host.searchRecords(owner, 'Ticket', {
    ...search,
    sort: { field: 'priority', direction: 'asc' },
  });
  expect(numeric.rows.map((row) => row.priority)).toEqual([
    null,
    ...Array(24).fill(2),
  ]);
  const dates = await host.searchRecords(owner, 'Ticket', {
    ...search,
    sort: { field: 'due', direction: 'asc' },
  });
  expect(dates.rows[0].id).toBe(matchingIds[54]);

  const refSort = {
    ...search,
    sort: { field: 'customer', direction: 'asc' as const },
  };
  const allowed = await host.searchRecords(
    staff(['Ticket', 'Customer']),
    'Ticket',
    refSort,
  );
  expect(
    allowed.rows.slice(1).every((row) => row.customer === secondTarget),
  ).toBe(true);
  expect(allowed.references.Customer).toEqual([
    { id: secondTarget, name: 'Alpha' },
  ]);
  const denied = await host.searchRecords(staff(), 'Ticket', refSort);
  expect(
    denied.rows.slice(1).every((row) => row.customer === firstTarget),
  ).toBe(true);
  expect(denied.references.Customer).toEqual([]);
});

it('combines exact typed predicates with the current relationship filter', async () => {
  const owner = hostOwner(host);
  const where = { field: 'customer', id: secondTarget };
  const common = { page: 1, where };
  const integer = await host.searchRecords(owner, 'Ticket', {
    ...common,
    field: 'priority',
    query: '2',
  });
  const choice = await host.searchRecords(owner, 'Ticket', {
    ...common,
    field: 'status',
    query: 'Open',
  });
  expect(integer.total).toBe(27);
  expect(integer.rows.map((row) => row.id)).toEqual(
    choice.rows.map((row) => row.id),
  );
  expect(choice.total).toBe(27);
  expect(
    await host.searchRecords(owner, 'Ticket', {
      ...common,
      field: 'status',
      query: 'Closed',
    }),
  ).toMatchObject({ total: 0, rows: [] });
});

it('refuses hidden fields, invalid typed requests, denied models, guests and other tenants', async () => {
  const owner = hostOwner(host);
  const base = { field: 'subject', query: 'café', page: 1 };
  for (const invalid of [
    { ...base, field: 'importToken' },
    { ...base, field: 'priority', query: '2.5' },
    { ...base, field: 'status', query: 'open' },
    { ...base, where: { field: 'importToken', id: firstTarget } },
    { ...base, sort: { field: 'importToken', direction: 'asc' as const } },
  ])
    await expect(
      host.searchRecords(owner, 'Ticket', invalid),
    ).rejects.toThrow();
  await expect(host.searchRecords(staff([]), 'Ticket', base)).rejects.toThrow(
    /permission denied/,
  );
  await expect(
    host.searchRecords(
      enginePrincipal({
        kind: 'guest',
        tenantId: host.tenantId,
        permissions: [slugFor(host.def, 'Ticket', 'list')],
      }),
      'Ticket',
      base,
    ),
  ).rejects.toThrow(/guest/);
  await expect(
    host.searchRecords(
      enginePrincipal({
        kind: 'user',
        tenantId: 'dddddddd-dddd-4ddd-8ddd-dddddddddddd',
        userId: 'other',
        permissions: [slugFor(host.def, 'Ticket', 'list')],
      }),
      'Ticket',
      base,
    ),
  ).rejects.toThrow(/tenant/);
});

it('completes a 10,000-match broad query inside the search deadline', async () => {
  const start = performance.now();
  const result = await host.searchRecords(hostOwner(host), 'Ticket', {
    field: 'subject',
    query: 'Café',
    page: 400,
  });
  const elapsed = Math.round(performance.now() - start);
  process.stdout.write(`10,000-row record search: ${elapsed} ms\n`);
  expect(result).toMatchObject({ total: 10_000, page: 400 });
  expect(result.rows).toHaveLength(RECORD_SEARCH_PAGE_SIZE);
  expect(elapsed).toBeLessThan(5000);
});

it('refuses a timed-out scan without returning a partial count or hydrating its page', async () => {
  const clock = vi.spyOn(performance, 'now').mockReturnValue(0);
  const project = vi.fn(async () => {
    clock.mockReturnValue(5001);
    return [{ id: matchingIds[0], subject: 'match' }];
  });
  const hydrate = vi.fn(async () => []);
  try {
    await expect(
      searchModelRecords(
        {
          def: host.def,
          principal: hostOwner(host),
          tenantId: null,
          project,
          hydrate,
        },
        'Ticket',
        { field: 'subject', query: 'match', page: 1 },
      ),
    ).rejects.toThrow(/resource limit/);
    expect(hydrate).not.toHaveBeenCalled();
  } finally {
    clock.mockRestore();
  }
});

it('refuses a complete count when the selected page changes before hydration', async () => {
  const id = matchingIds[0];
  const project = vi.fn(
    async (_model: string, _keys: string[], where: Record<string, unknown>) =>
      where['id >'] ? [] : [{ id, subject: 'match' }],
  );
  await expect(
    searchModelRecords(
      {
        def: host.def,
        principal: hostOwner(host),
        tenantId: null,
        project,
        hydrate: async () => [],
      },
      'Ticket',
      { field: 'subject', query: 'match', page: 1 },
    ),
  ).rejects.toThrow(/changed during search/);
});
