import assert from 'node:assert/strict';
import { mkdtemp, realpath, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { CustomerCollection } from '@happyvertical/smrt-commerce';
import { StockRecipe } from '@happyvertical/smrt-inventory';
import type { OnboardingState } from '@happyvertical/smrt-svelte/onboarding';
import { disableTenancy } from '@happyvertical/smrt-tenancy';
import {
  createSheet,
  createWorkbook,
  getSpreadsheets,
} from '@happyvertical/spreadsheets';
import { afterAll, beforeAll, expect, it, vi } from 'vitest';
import type { createCookbookApplication } from '../host/server.js';
import {
  type App,
  application,
  compileFixture,
  type Fixture,
  type FixtureResponse,
  type Review,
  setup,
} from './support/nativeCookbookApp.js';

let generatedNativeProfile: unknown;
vi.mock('virtual:smrt-cookbook-native-profile', () => ({
  nativeStockProfile: generatedNativeProfile,
}));

type WorkbookApi = NonNullable<
  ReturnType<typeof createCookbookApplication>['workbookImport']
>;
type Rows = (string | number)[][];

const path = '/api/onboarding';
let root: string;
let fixtureData: Fixture;

beforeAll(async () => {
  root = await realpath(await mkdtemp(join(tmpdir(), 'smrt-workbook-setup-')));
  fixtureData = await compileFixture(join(root, 'source'), (profile) => {
    generatedNativeProfile = profile;
  });
});

afterAll(async () => {
  disableTenancy();
  await rm(root, { recursive: true, force: true });
});

/** The setup screens and the import page, as a person without AI uses them. */
function person(app: App) {
  async function step(
    action: string,
    extra: Record<string, unknown> = {},
  ): Promise<OnboardingState> {
    const { revision } = await app.dataOf<OnboardingState>(path);
    return app.dataOf<OnboardingState>(path, { action, revision, ...extra });
  }
  async function create(state: OnboardingState) {
    const shown = await step('preview', { id: state.proposal?.id });
    const applied = await step('apply');
    if (applied.approvalId)
      await app.dataOf(
        `/api/assistant/approvals/${applied.approvalId}/decide`,
        { approve: true },
      );
    expect(await app.dataOf<OnboardingState>(path)).toMatchObject({
      step: 'done',
      completed: true,
    });
    return shown.preview;
  }
  async function ok<Key extends keyof WorkbookApi>(
    key: Key,
    args: Omit<Parameters<WorkbookApi[Key]>[0], 'event'>,
  ) {
    const result = await app.workbook(key, args);
    expect(result.ok, await result.clone().text()).toBe(true);
    return result.json() as ReturnType<WorkbookApi[Key]>;
  }
  async function upload(sheets: Record<string, Rows>) {
    const bytes = await (await getSpreadsheets({ type: 'xlsx' })).write(
      createWorkbook(
        Object.entries(sheets).map(([name, rows]) => {
          const sheet = createSheet(name);
          rows.forEach((values, row) => {
            values.forEach((value, index) => {
              sheet.cells.set(row + 1, index + 1, {
                value,
                type: typeof value === 'number' ? 'number' : 'text',
              });
            });
          });
          return sheet;
        }),
      ),
    );
    return (await ok('inspect', { bytes, filename: 'shop.xlsx' })).uploadId;
  }
  const chosen = (state: OnboardingState) =>
    state.proposal?.recipes.flatMap(({ id, selected }) =>
      selected ? [id] : [],
    ) ?? [];
  return { step, create, ok, upload, chosen };
}

async function rowCount(app: App, table: string) {
  const db = await app.runtime().database();
  const { rows } = await db.query(
    `SELECT COUNT(*) AS total FROM ${table} WHERE tenant_id = ?`,
    app.owner.tenantId,
  );
  return Number(rows[0].total);
}

const shop: Record<string, Rows> = {
  'Repair jobs': [
    ['Date', 'Job', 'Count', 'Price', 'Status'],
    ['2026-11-02', 'Brake pads', 1, 80, 'Done'],
    ['2026-11-03', 'New chain', 1, 45, 'Done'],
  ],
  'Parts stock': [
    ['Part no', 'Item', 'On hand', 'Unit'],
    ['P1', 'Brake pad', 12, 'each'],
    ['P2', 'Chain', 4, 'each'],
  ],
  'Service prices': [
    ['Service', 'Price'],
    ['Tune-up', 60],
    ['Wheel true', 25],
  ],
};
const partsMapping = {
  sheet: 'Parts stock',
  headerRow: 1,
  sku: 1,
  product: 2,
  quantity: 3,
  unit: { column: 4 },
  location: { value: 'Shop' },
};
const jobsMapping = {
  sheet: 'Repair jobs',
  headerRow: 1,
  date: 1,
  product: 2,
  quantity: 3,
  unitPrice: 4,
  unit: { value: 'job' },
  currency: { value: 'CAD' },
  transaction: { mode: 'row' },
};

it('proposes what a first workbook needs, and a later review keeps what is in use', async () => {
  const app = await application(join(root, 'shop'), fixtureData);
  try {
    const { step, create, ok, upload, chosen } = person(app);
    await step('welcome');
    await step('skip');
    const uploadId = await upload(shop);
    const proposed = await step('propose', { uploadId });
    expect(chosen(proposed)).toEqual(
      expect.arrayContaining([
        'commerce.historical-sales',
        'commerce.market-stock',
        'inventory.stock',
      ]),
    );
    await create(proposed);
    // Straight from the first setup to an import, with no feature missing.
    const args = {
      uploadId,
      openingOn: '2026-11-30',
      mapping: { stock: partsMapping },
    };
    const checked = await ok('preview', args);
    expect(checked).toMatchObject({ canSave: true, missing: [] });
    const { proposalId } = await ok('save', {
      ...args,
      digest: checked.digest,
    });
    await ok('apply', { proposalId, digest: checked.digest });
    expect(await rowCount(app, 'products')).toBe(2);

    // A list the owner turned on by hand stays when setup is reviewed again.
    await step('restart');
    const again = await step('propose', { uploadId: await upload(shop) });
    await step('edit', {
      recipeIds: [...chosen(again), 'commerce.invoicing'],
    });
    await create(await app.dataOf<OnboardingState>(path));
    await step('restart');
    const kept = await step('propose', {
      uploadId: await upload({ 'Parts stock': shop['Parts stock'] }),
    });
    expect(chosen(kept)).toContain('commerce.invoicing');
    const inUse = kept.proposal?.recipes.filter((recipe) => recipe.inUse) ?? [];
    expect(inUse.map(({ id }) => id).sort()).toEqual(
      [...(await app.saved()).cookbook.recipes].sort(),
    );
    expect(inUse.find(({ id }) => id === 'inventory.stock')?.holdsRecords).toBe(
      true,
    );
    expect(
      inUse.find(({ id }) => id === 'commerce.invoicing')?.holdsRecords,
    ).toBeUndefined();
    const review = await step('preview', { id: kept.proposal?.id });
    expect(
      review.preview?.before.filter(
        (name) => !review.preview?.after.includes(name),
      ),
    ).toEqual([]);
  } finally {
    await app.close();
    disableTenancy();
  }
}, 90000);

it('names the features an import needs and adds them with the file and columns kept', async () => {
  const app = await application(join(root, 'missing'), fixtureData);
  try {
    const { step, create, ok, upload } = person(app);
    await step('welcome');
    await step('skip');
    await step('blank');
    await create(await step('edit', { recipeIds: ['products.simple'] }));
    const uploadId = await upload(shop);
    const args = {
      uploadId,
      openingOn: '2026-11-30',
      mapping: { stock: partsMapping },
    };
    const before = await ok('preview', args);
    expect(before).toMatchObject({
      canSave: false,
      ready: true,
      allowed: false,
    });
    expect(before.missing.map(({ id }) => id)).toEqual(
      expect.arrayContaining(['commerce.market-stock', 'inventory.stock']),
    );
    expect(before.missing.every(({ id, label }) => label && label !== id)).toBe(
      true,
    );
    expect((await app.workbook('addFeatures', { uploadId }, false)).ok).toBe(
      false,
    );
    const { added } = await ok('addFeatures', { uploadId });
    expect(added).toEqual(before.missing);
    expect((await app.saved()).cookbook.recipes).toEqual(
      expect.arrayContaining(['products.simple', 'commerce.market-stock']),
    );
    expect(await ok('loadUpload', { uploadId })).toMatchObject({
      draft: { mapping: { stock: { sheet: 'Parts stock', product: 2 } } },
    });
    const after = await ok('preview', args);
    expect(after).toMatchObject({ canSave: true, missing: [] });
    const saved = await ok('save', { ...args, digest: after.digest });
    await ok('apply', { proposalId: saved.proposalId, digest: after.digest });
    expect(await rowCount(app, 'products')).toBe(2);

    // Pickers tell products apart by code, so the list has to hand it over.
    const picker = await app.request('/', {}, true, async (event) => {
      const surface = app.surface();
      assert(surface);
      return Response.json(
        await surface.modelPage(
          '@happyvertical/smrt-products:Sku',
          event.locals,
          1,
          '',
        ),
      );
    });
    expect(
      ((await picker.json()) as { rows: { code?: string }[] }).rows.map(
        ({ code }) => code,
      ),
    ).toEqual(['P1', 'P2']);

    // A hidden product keeps its code, so an import cannot use that code again.
    const db = await app.runtime().database();
    await db.query(
      `UPDATE product_skus SET active = 0 WHERE tenant_id = ? AND code = 'P2'`,
      app.owner.tenantId,
    );
    const recount = {
      openingOn: '2026-12-01',
      uploadId: await upload({
        'Parts stock': [
          shop['Parts stock'][0],
          ['P1', 'Brake pad', 10, 'each'],
          ['P2', 'Chain', 3, 'each'],
        ],
      }),
      mapping: { stock: partsMapping },
    };
    const counted = await ok('preview', recount);
    expect(counted).toMatchObject({ canSave: true });
    const recounted = await ok('save', { ...recount, digest: counted.digest });
    const { receipt } = await ok('apply', {
      proposalId: recounted.proposalId,
      digest: counted.digest,
    });
    expect(receipt?.products.map(({ skuCode }) => skuCode)).toEqual([
      'P1',
      expect.stringMatching(/^SKU-[0-9A-F]{16}$/),
    ]);

    // Its code is changed after the review: the workbook's code is free then.
    const recode = (from: string, to: string) =>
      db.query(
        `UPDATE product_skus SET code = ? WHERE tenant_id = ? AND active = 0 AND code = ?`,
        to,
        app.owner.tenantId,
        from,
      );
    await recode('P2', 'P9');
    const bells = {
      openingOn: '2026-12-02',
      uploadId: await upload({
        'Parts stock': [shop['Parts stock'][0], ['P9', 'Bell', 3, 'each']],
      }),
      mapping: { stock: partsMapping },
    };
    const bell = await ok('preview', bells);
    const savedBell = await ok('save', { ...bells, digest: bell.digest });
    await recode('P9', 'P3');
    const addedBell = await ok('apply', {
      proposalId: savedBell.proposalId,
      digest: bell.digest,
    });
    expect(addedBell.receipt?.products.map(({ skuCode }) => skuCode)).toEqual([
      'P9',
    ]);

    // Sales that only have codes: the products are known, a feature is missing.
    const coded = await ok('preview', {
      uploadId: await upload({
        'Sold parts': [
          ['Date', 'Part no', 'Count', 'Price'],
          ['2026-11-04', 'P1', 1, 80],
        ],
      }),
      mapping: {
        sales: {
          ...jobsMapping,
          sheet: 'Sold parts',
          product: undefined,
          sku: 2,
        },
      },
    });
    expect(coded).toMatchObject({ allowed: false });
    expect(coded.missing.map(({ id }) => id)).toEqual([
      'commerce.historical-sales',
    ]);

    // Past sales from the job sheet: one more feature, and stock settings that
    // were approved by the first import stay usable.
    const jobs = {
      uploadId: await upload(shop),
      mapping: { sales: jobsMapping },
    };
    const sales = await ok('preview', jobs);
    if (sales.missing.length)
      await ok('addFeatures', { uploadId: jobs.uploadId });
    const ready = await ok('preview', jobs);
    expect(ready).toMatchObject({ canSave: true, missing: [] });
    const past = await ok('save', { ...jobs, digest: ready.digest });
    await ok('apply', { proposalId: past.proposalId, digest: ready.digest });
    expect(await rowCount(app, 'historical_sales')).toBe(2);
  } finally {
    await app.close();
    disableTenancy();
  }
}, 90000);

it('imports past sales into an app without stock features', async () => {
  const app = await application(join(root, 'sales-only'), fixtureData);
  try {
    const { step, create, ok, upload } = person(app);
    await step('welcome');
    await step('skip');
    await step('blank');
    await create(await step('edit', { recipeIds: ['products.simple'] }));
    const args = {
      uploadId: await upload(shop),
      mapping: { sales: jobsMapping },
    };
    await ok('preview', args);
    await ok('addFeatures', { uploadId: args.uploadId });
    const ready = await ok('preview', args);
    expect(ready).toMatchObject({ canSave: true, missing: [] });
    const saved = await ok('save', { ...args, digest: ready.digest });
    await ok('apply', { proposalId: saved.proposalId, digest: ready.digest });
    expect(await rowCount(app, 'historical_sales')).toBe(2);
  } finally {
    await app.close();
    disableTenancy();
  }
}, 90000);

it('goes from Start blank to products, customers and a sale, with no AI and no workbook', async () => {
  const app = await application(join(root, 'blank'), fixtureData);
  try {
    const { step, create } = person(app);
    await step('welcome');
    await step('skip');
    // An empty app first, the way the button offers it.
    expect((await create(await step('blank')))?.after).toEqual([]);
    expect((await app.saved()).cookbook.recipes).toEqual([]);

    // "Set up your app" on the empty app, then three tasks from the list.
    await step('restart');
    const blank = await step('blank');
    expect(blank.proposal?.recipes.map(({ id }) => id)).toEqual(
      expect.arrayContaining([
        'products.simple',
        'commerce.customers',
        'commerce.market-stock',
      ]),
    );
    const shown = await create(
      await step('edit', {
        recipeIds: [
          'products.simple',
          'commerce.customers',
          'commerce.market-stock',
          'inventory.stock',
        ],
      }),
    );
    expect(shown?.after.length).toBeGreaterThan(2);

    const { skuId } = await setup<{ skuId: string }>(
      app,
      'products.simple',
      'setupStockProduct',
      { operationId: 'first-product', name: 'Mug' },
    );
    const { id: locationId } = await setup<{ id: string }>(
      app,
      StockRecipe.id,
      'setupLocation',
      { operationId: 'first-location', name: 'Shop' },
    );
    const settings = {
      'commerce.market-stock': {
        stock: { locationId, skuUnits: { [skuId]: 'each' } },
      },
    };
    const approval = '/api/recipes/approval';
    const review = await app.dataOf<Review>(approval, {
      action: 'preview',
      settings,
    });
    await app.dataOf(approval, {
      action: 'approve',
      settings,
      revision: review.revision,
      digest: review.digest,
    });
    const effectiveAt = '2026-12-14T15:00:00.000Z';
    await app.dataOf('/api/recipes/inventory/stock/receive', {
      operationId: 'first-stock',
      skuId,
      locationId,
      qty: 5,
      sourceId: 'first-stock',
      sourceType: 'Manual',
      effectiveAt,
    });
    const { tenantId, userId } = app.owner;
    const customerId = await app
      .runtime()
      .runAsPrincipal(
        { id: userId, tenantId, scopes: [], kind: 'human' },
        async () => {
          const customers = await CustomerCollection.create({
            db: await app.runtime().database(),
          });
          const customer = await customers.create({
            tenantId,
            name: 'Pat',
          } as never);
          await customer.save();
          return customer.id;
        },
      );
    assert(customerId);
    // The form pages call the operation with the signed-in request's owner.
    async function submit<T>(operation: string, input: FixtureResponse) {
      const response = await app.request('/', {}, true, async (event) => {
        const surface = app.surface();
        assert(surface);
        return Response.json(
          await surface.invoke(
            'commerce.market-stock',
            operation,
            event.locals,
            input,
          ),
        );
      });
      expect(response.ok).toBe(true);
      return (await response.json()) as T;
    }
    const { receipt } = await submit<{ receipt: { contractId: string } }>(
      'createDraftOrder',
      {
        operationId: 'first-sale',
        customerId,
        currency: 'CAD',
        reference: 'First sale',
        effectiveAt,
        lines: [{ skuId, quantity: 2, unitPrice: 1200 }],
      },
    );
    await submit('postMarketSale', {
      operationId: 'post-first-sale',
      contractId: receipt.contractId,
      effectiveAt,
    });
    const db = await app.runtime().database();
    const { rows } = await db.query(
      "SELECT qty FROM inventory_stock_levels WHERE tenant_id = ? AND state = 'available'",
      tenantId,
    );
    expect(rows.map(({ qty }) => Number(qty))).toEqual([3]);
  } finally {
    await app.close();
    disableTenancy();
  }
}, 90000);
