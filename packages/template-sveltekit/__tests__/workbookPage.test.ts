import { beforeEach, expect, it, vi } from 'vitest';

const workbookImport = vi.hoisted(() => ({
  loadUpload: vi.fn(), preview: vi.fn(), save: vi.fn(), apply: vi.fn(), addFeatures: vi.fn(),
}));
vi.mock('#lib/server/smrt.js', () => ({ host: { workbookImport } }));

import { actions } from '../cookbook-template/src/routes/workbook/+page.server.js';

const region = JSON.stringify(['Stock', 1]);
const columns = {
  'opening.region': region, 'opening.product': '1', 'opening.quantity': '2',
  'opening.unit': 'value', 'opening.unit.value': 'each', 'opening.location': 'value', 'opening.location.value': 'Shop',
  openingOn: '2026-12-01',
};
const preview = {
  cookbookId: 'stock-market', sourceDigest: 'd', summary: { openingRows: 2, saleLines: 0 }, sales: [],
  opening: [
    { sourceRowId: 'r2', row: 2, productKey: 'mug', product: 'Mug', quantity: 7, unit: 'each', location: 'Shop', onHand: 10 },
    { sourceRowId: 'r3', row: 3, productKey: 'jug', product: 'Jug', quantity: 4, unit: 'each', location: 'Shop' },
  ],
  links: { mug: { productId: 'p', skuId: 's', skuCode: 'M1', product: 'Mug' } },
  mapping: {},
  leftOut: [{ sheet: 'Stock', reason: 'total', from: 4, to: 4, count: 1, text: 'Total' }],
};
function event(fields: Record<string, string>, search = 'upload=u1') {
  const body = new FormData();
  for (const [name, value] of Object.entries(fields)) body.append(name, value);
  const url = new URL(`http://127.0.0.1:4998/workbook?${search}`);
  return { url, request: new Request(url, { method: 'POST', body }), locals: {} } as never;
}
beforeEach(() => {
  vi.clearAllMocks();
  workbookImport.loadUpload.mockResolvedValue({ uploadId: 'u1', filename: 'x.xlsx', inspection: { sheets: [{ name: 'Stock', regions: [{ headerRows: [1], columns: [{ column: 1, header: 'Item' }, { column: 2, header: 'Count' }] }] }] } });
});

it('shows what an import will add, change and leave out, and what it still needs', async () => {
  const missing = [{ id: 'inventory.stock', label: 'Inventory' }];
  workbookImport.preview.mockResolvedValue({ preview, digest: 'one', canSave: false, ready: true, allowed: false, missing });
  const shown = await actions.preview(event(columns)) as Record<string, any>;
  expect(shown).toMatchObject({ canSave: false, ready: true, allowed: false, missing, questions: null, replayedHref: null });
  expect(shown.review).toMatchObject({
    newProducts: 1, newProductNames: ['Jug'], linkedProducts: 1, leftOutRows: 1,
    recounts: [{ row: 2, before: 10, after: 7 }], recountsChanged: 1, recountsSame: 0,
  });
});

it('carries answers from one check to the next and into the import', async () => {
  const question = { id: 'sales:mug', role: 'sales', reason: 'several', product: 'Mug', unit: 'each', rows: [2], rowCount: 1, options: [] };
  workbookImport.preview.mockResolvedValue({
    preview, digest: 'one', canSave: false, ready: false, allowed: true, missing: [],
    questions: { products: [question], locations: [], problems: [], repeats: [] },
  });
  const first = await actions.preview(event({ ...columns, 'answer.product.sales:mug': 'sku:s' })) as Record<string, any>;
  expect(workbookImport.preview.mock.lastCall?.[0].decisions).toEqual({ products: { 'sales:mug': 'sku:s' } });
  expect(first.questions.products).toEqual([question]);
  // The next form sends the kept values, and one more answer.
  const next = await actions.preview(event({ ...first.values, 'answer.repeats': 'choose', 'answer.repeat': '5' })) as Record<string, any>;
  expect(workbookImport.preview.mock.lastCall?.[0].decisions).toEqual({ products: { 'sales:mug': 'sku:s' }, repeats: [5] });
  // An answer can be changed: leaving every repeated row out is an empty list.
  await actions.preview(event({ ...next.values, 'answer.repeats': 'leave' }));
  expect(workbookImport.preview.mock.lastCall?.[0].decisions).toEqual({ products: { 'sales:mug': 'sku:s' }, repeats: [] });

  workbookImport.save.mockResolvedValue({ proposalId: 'p1' });
  workbookImport.apply.mockResolvedValue({});
  await expect(actions.save(event({ ...next.values, digest: 'one' }))).rejects.toMatchObject({ status: 303 });
  expect(workbookImport.save.mock.lastCall?.[0]).toMatchObject({ digest: 'one', decisions: { products: { 'sales:mug': 'sku:s' }, repeats: [5] } });
});

it('adds the missing features and goes back to the same upload', async () => {
  workbookImport.addFeatures.mockResolvedValue({ added: [] });
  await expect(actions.features(event({}))).rejects.toMatchObject({ status: 303, location: '/workbook?upload=u1' });
  expect(workbookImport.addFeatures.mock.lastCall?.[0]).toMatchObject({ uploadId: 'u1' });
});

it('uses one answer for all products only for the questions it was given to', async () => {
  workbookImport.preview.mockResolvedValue({
    preview, digest: 'one', canSave: false, ready: false, allowed: true, missing: [],
    questions: { products: [{ id: 'stock:a', rows: [2] }, { id: 'stock:b', rows: [3] }, { id: 'stock:c', rows: [4], answer: 'new' }], locations: [], problems: [], repeats: [] },
  });
  const answers = { products: { 'stock:c': 'new' } };
  const shown = await actions.preview(event({ ...columns, answers: JSON.stringify(answers), 'answer.product.stock:a': 'sku:s', 'answer.product.*': 'skip' })) as Record<string, any>;
  // First the questions the person saw, then every one of those answered by itself.
  const [seen, checked] = workbookImport.preview.mock.calls.map(([{ decisions }]) => decisions);
  expect(seen).toEqual(answers);
  expect(checked).toEqual({ products: { 'stock:a': 'sku:s', 'stock:b': 'skip', 'stock:c': 'new' } });
  expect(JSON.parse(shown.values.answers)).toEqual(checked);
});

it('replaces an earlier answer for the same place in another spelling', async () => {
  workbookImport.preview.mockResolvedValue({ preview, digest: 'one', canSave: true, ready: true, allowed: true, missing: [] });
  const answers = JSON.stringify({ locations: { 'Main store': 'location:l1', Shop: 'new' } });
  await actions.preview(event({ ...columns, answers, 'answer.location.main  store': 'location:l2' }));
  expect(workbookImport.preview.mock.lastCall?.[0].decisions).toEqual({ locations: { Shop: 'new', 'main  store': 'location:l2' } });
});

it('says which repeated sales an answer is about', async () => {
  workbookImport.preview.mockResolvedValue({ preview, digest: 'one', canSave: true, ready: true, allowed: true, missing: [] });
  const shown = await actions.preview(event({ ...columns, 'answer.repeats': 'leave', 'answer.repeatsFor': 'f1' })) as Record<string, any>;
  expect(workbookImport.preview.mock.lastCall?.[0].decisions).toEqual({ repeats: [], repeatsFor: 'f1' });
  await actions.preview(event(shown.values));
  expect(workbookImport.preview.mock.lastCall?.[0].decisions).toEqual({ repeats: [], repeatsFor: 'f1' });
});
