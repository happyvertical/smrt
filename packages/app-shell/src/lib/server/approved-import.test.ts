import { randomUUID } from 'node:crypto';
import { validatePlan } from '@happyvertical/smrt-spreadsheets/import';
import { createSheet, createWorkbook } from '@happyvertical/spreadsheets';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { EMPTY_APP } from '../../engine/definition.ts';
import type { VersionRecord } from '../../engine/index.ts';
import { AppApprovedImportCollection } from '../objects/AppApprovedImport.ts';
import { AppDraft, AppDraftCollection } from '../objects/AppDraft.ts';
import { AppImportCollection } from '../objects/AppImport.ts';
import {
  type ImportPublication,
  workbookSourceSchemas,
} from './approved-import.ts';
import { openShell, type ShellHarness } from './test-support.ts';
import { ShellVersionStore } from './version-store.ts';

let h: ShellHarness;
beforeEach(async () => {
  h = await openShell();
});
afterEach(async () => {
  vi.restoreAllMocks();
  await h.close();
});

const plan = validatePlan({
  version: 1,
  tables: [
    {
      key: 'inventory',
      label: 'Inventory',
      source: { sheet: 'Stock', range: 'A1:B3', headerRow: 1 },
      lookupKey: ['sku'],
      fields: [
        { key: 'sku', label: 'SKU', column: 1, type: 'text', required: true },
        {
          key: 'tier',
          label: 'Tier',
          column: 2,
          type: 'choice',
          choices: ['private sample'],
        },
      ],
    },
    {
      key: 'history',
      label: 'History',
      source: { sheet: 'History', range: 'A1:A2', headerRow: 1 },
      fields: [{ key: 'item', label: 'Item', column: 1, type: 'text' }],
    },
  ],
});

const workbook = () => {
  const stock = createSheet('Stock');
  stock.cells.set('A1', { type: 'text', value: 'SKU' });
  stock.cells.set('B1', { type: 'text', value: 'Tier' });
  stock.cells.set('A2', { type: 'text', value: 'source record' });
  return createWorkbook([stock, createSheet('History')]);
};

async function staged() {
  const draft = await (await AppDraftCollection.create({ db: h.db })).create({
    name: 'Workbook import',
    status: 'open',
  });
  await draft.save();
  const draftId = draft.id as string;
  const importId = randomUUID();
  const sourceDigest = 'ab'.repeat(32);
  const sourceSchemas = workbookSourceSchemas(plan, workbook());
  const row = await (await AppImportCollection.create({ db: h.db })).create({
    id: importId,
    ownerId: h.owner.id,
    tenantId: h.owner.tenantId,
    draftId,
    status: 'review',
    detail: JSON.stringify({
      sourceDigest,
      sourceSchemas,
      proof: { ok: true, persistedOnlyInWorkflow: 'private proof input' },
      plan: {
        ...plan,
        engineNames: {
          tables: {
            inventory: {
              model: 'Inventory2',
              fields: { sku: 'stockCode', tier: 'tier' },
            },
            history: { model: 'History', fields: { item: 'item' } },
          },
          reports: {},
        },
      },
      proposal: {
        recipeRefs: [
          { id: 'inventory.stock', version: 1, models: ['Inventory2'] },
          {
            id: 'commerce.sales',
            version: 1,
            models: ['Inventory2', 'History'],
            postingModel: 'Sale',
          },
        ],
      },
    }),
  });
  await row.save();
  const base: VersionRecord = {
    version: 0,
    parent: null,
    author: h.owner.id,
    summary: 'Start',
    definition: EMPTY_APP,
    migration: null,
    createdAt: new Date().toISOString(),
  };
  const published: VersionRecord = {
    ...base,
    version: 1,
    parent: 0,
    definition: {
      ...EMPTY_APP,
      models: {
        Inventory2: {
          fields: {
            stockCode: { type: 'text', required: true },
            tier: { type: 'choice', choices: ['private sample'] },
          },
        },
      },
    },
  };
  const store = new ShellVersionStore(h.db);
  await store.commit([base], base.version);
  const card = {
    id: randomUUID(),
    revision: 3,
    model: 'Inventory2',
    draftVersions: [7],
  };
  const publication: ImportPublication = {
    owner: h.owner,
    batchId: randomUUID(),
    generation: 12,
    digest: 'review digest',
    engineDigest: 'engine digest',
    versions: [{ draftVersion: 7, version: published.version }],
    imports: new Map([[importId, [card]]]),
  };
  const receipts = await AppApprovedImportCollection.create({ db: h.db });
  return {
    store,
    draft,
    row,
    published,
    publication,
    receipts,
    card,
    sourceDigest,
    sourceSchemas,
  };
}

it('signs selected header geometry and contents independently of data rows', () => {
  const book = workbook();
  const first = workbookSourceSchemas(plan, book);
  expect(first.inventory).toMatch(/^[0-9a-f]{64}$/);
  book.sheets[0].cells.set('A2', { type: 'text', value: 'edited record' });
  expect(workbookSourceSchemas(plan, book)).toEqual(first);
  book.sheets[0].cells.set('B1', { type: 'text', value: 'New header' });
  const edited = workbookSourceSchemas(plan, book);
  expect(edited.inventory).not.toBe(first.inventory);
  expect(edited.history).toBe(first.history);
});

it('rolls back the receipt with the draft and versions, then commits only enacted lineage on retry', async () => {
  const {
    store,
    draft,
    row,
    published,
    publication,
    receipts,
    card,
    sourceDigest,
    sourceSchemas,
  } = await staged();
  expect(await receipts.list()).toEqual([]);
  store.publishing = {
    draftId: draft.id as string,
    importPublication: publication,
  };
  vi.spyOn(AppDraft.prototype, 'save').mockRejectedValueOnce(
    new Error('draft journal write failed'),
  );
  await expect(store.commit([published], 1)).rejects.toThrow(
    'draft journal write failed',
  );
  expect(await receipts.list()).toEqual([]);
  expect(await store.current()).toBe(0);
  expect(await store.get(1)).toBeNull();
  const drafts = await AppDraftCollection.create({ db: h.db });
  expect((await drafts.get(draft.id as string))?.status).toBe('open');

  await store.commit([published], 1);
  const reopened = new ShellVersionStore(h.db);
  expect(await reopened.current()).toBe(1);
  expect(await drafts.get(draft.id as string)).toMatchObject({
    status: 'published',
    publishedVersions: '[1]',
  });
  const receipt = await receipts.get(row.id as string);
  expect(receipt).toMatchObject({
    ownerId: h.owner.id,
    tenantId: h.owner.tenantId,
  });
  expect(receipt?.mapping).not.toMatch(
    /History|private sample|source record|private proof input/,
  );
  expect(JSON.parse(receipt?.mapping ?? '{}')).toEqual({
    format: 1,
    planVersion: 1,
    source: { type: 'xlsx', digest: sourceDigest },
    tables: [
      {
        key: 'inventory',
        source: plan.tables[0].source,
        schemaDigest: sourceSchemas.inventory,
        lookupKey: ['sku'],
        engine: { model: 'Inventory2', table: 'u_inventory2s', version: 1 },
        fields: [
          {
            key: 'sku',
            type: 'text',
            column: 1,
            required: true,
            engine: { field: 'stockCode', column: 'stock_code' },
          },
          {
            key: 'tier',
            type: 'choice',
            column: 2,
            engine: { field: 'tier', column: 'tier' },
          },
        ],
      },
    ],
    reports: [],
    recipeRefs: [{ id: 'inventory.stock', version: 1, models: ['Inventory2'] }],
    publication: {
      draftId: draft.id,
      batchId: publication.batchId,
      generation: publication.generation,
      digest: publication.digest,
      engineDigest: publication.engineDigest,
      current: 1,
      cards: [{ id: card.id, revision: card.revision, versions: [1] }],
    },
  });
  await expect(store.commit([published], 1)).rejects.toThrow(
    'version 1 already exists',
  );
  expect(await receipts.list()).toHaveLength(1);
});

it.each([
  'owner',
  'tenant',
  'draft',
  'version',
] as const)('refuses mismatched %s before a receipt or publication can survive', async (mismatch) => {
  const { store, draft, published, publication, receipts } = await staged();
  const owner = { ...publication.owner };
  let draftId = draft.id as string;
  if (mismatch === 'owner') owner.id = h.member.id;
  if (mismatch === 'tenant') owner.tenantId = randomUUID();
  if (mismatch === 'draft') {
    const other = await (await AppDraftCollection.create({ db: h.db })).create({
      status: 'open',
    });
    await other.save();
    draftId = other.id as string;
  }
  if (mismatch === 'version') publication.versions[0].version = 2;
  store.publishing = { draftId, importPublication: { ...publication, owner } };
  await expect(store.commit([published], 1)).rejects.toThrow(
    'The workbook mapping no longer matches',
  );
  expect(await store.current()).toBe(0);
  expect(await receipts.list()).toEqual([]);
});
