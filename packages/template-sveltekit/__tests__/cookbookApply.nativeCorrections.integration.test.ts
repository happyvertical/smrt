import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtemp, realpath, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { disableTenancy, withTenant } from '@happyvertical/smrt-tenancy';
import { afterAll, beforeAll, expect, it, vi } from 'vitest';
import {
  type App,
  application,
  compileFixture,
  type Fixture,
  type Review,
  selectTemplate,
  setup,
  stockApprovalTargets,
  templateId,
} from './support/nativeCookbookApp.js';

// The compiled host imports this virtual module; the mock only supplies the
// artifact the scaffold compiler emitted from the installed packages.
let generatedNativeProfile: unknown;
vi.mock('virtual:smrt-cookbook-native-profile', () => ({
  nativeStockProfile: generatedNativeProfile,
}));

const product = '@happyvertical/smrt-products:Product';
const sku = '@happyvertical/smrt-products:Sku';
const order = '@happyvertical/smrt-commerce:Order';
const level = '@happyvertical/smrt-inventory:StockLevel';
const market = 'commerce.market-stock';
const approvalPath = '/api/recipes/approval';

let root: string;
let fixtureData: Fixture;

beforeAll(async () => {
  root = await realpath(await mkdtemp(join(tmpdir(), 'smrt-corrections-')));
  fixtureData = await compileFixture(join(root, 'source'), (profile) => {
    generatedNativeProfile = profile;
  });
});

afterAll(async () => {
  disableTenancy();
  await rm(root, { recursive: true, force: true });
});

interface Approval {
  active: { id: string } | null;
  needsReview: boolean;
  savedSettings?: Record<string, unknown>;
}

async function approve(app: App, settings: unknown) {
  const preview = await app.dataOf<Review>(approvalPath, {
    action: 'preview',
    settings,
  });
  await app.dataOf(approvalPath, {
    action: 'approve',
    settings,
    revision: preview.revision,
    digest: preview.digest,
  });
}

it('corrects products and sales by hand with no AI connected', async () => {
  let app: App | undefined;
  try {
    app = await application(join(root, 'owner'), fixtureData);
    const own = app;
    await selectTemplate(own, templateId);
    const correct = <T = Record<string, unknown>>(
      operation: string,
      input: Record<string, unknown>,
    ) =>
      setup<T>(own, 'products.simple', operation, {
        operationId: randomUUID(),
        ...input,
      });
    const add = async (name: string) =>
      (
        await correct<{ skuId: string }>('setupStockProduct', {
          name,
          skuCode: `${name}-1`,
        })
      ).skuId;
    const bread = await add('Bread');
    const bred = await add('Bred');
    const { id: shop } = await setup<{ id: string }>(
      own,
      'inventory.stock',
      'setupLocation',
      { operationId: randomUUID(), name: 'Shop' },
    );
    const settings = Object.fromEntries(
      stockApprovalTargets.map(({ recipeId }) => [
        recipeId,
        {
          stock: {
            locationId: shop,
            skuUnits: { [bread]: 'each', [bred]: 'each' },
          },
        },
      ]),
    );
    await approve(own, settings);

    const surface = own.surface();
    assert(surface);
    const permissions = (
      await own
        .request('/', undefined, true, async (event) =>
          Response.json({
            permissions: (event.locals as { permissions?: string[] })
              .permissions,
          }),
        )
        .then((response) => response.json())
    ).permissions as string[];
    const locals = {
      user: { id: own.owner.userId },
      tenantId: own.owner.tenantId,
      principalKind: 'human',
      permissions,
    };
    const run = (recipe: string, operation: string, input: object) =>
      // Every real request carries its tenant context.
      withTenant({ tenantId: own.owner.tenantId }, () =>
        surface.invoke(recipe, operation, locals, {
          operationId: randomUUID(),
          effectiveAt: '2026-12-14T15:00:00.000Z',
          ...input,
        }),
      ) as Promise<{ receipt: { contractId: string } }>;
    const names = async (model: string, hidden?: 'only' | 'include' | 'omit') =>
      (
        await surface.modelPage(model, locals, 1, '', undefined, hidden)
      ).rows.map(({ name }) => name);
    const status = async () => own.dataOf<Approval>(approvalPath);

    await own.dataOf('/api/recipes/inventory/stock/receive', {
      operationId: randomUUID(),
      effectiveAt: '2026-12-14T15:00:00.000Z',
      skuId: bread,
      locationId: shop,
      qty: 10,
      sourceType: 'Bake',
      sourceId: 'bake-1',
    });
    const customerId = await (async () => {
      const { ProfileCollection, ProfileTypeCollection } = await import(
        '@happyvertical/smrt-profiles'
      );
      const { CustomerCollection } = await import(
        '@happyvertical/smrt-commerce'
      );
      const db = await own.runtime().database();
      return withTenant({ tenantId: own.owner.tenantId }, async () => {
        const type = await (
          await ProfileTypeCollection.create({ db })
        ).getOrCreateBySlug('person', { name: 'Person' });
        const profile = await (await ProfileCollection.create({ db })).create({
          name: 'Maya',
          typeId: type.id ?? '',
        });
        const customer = await (await CustomerCollection.create({ db })).create(
          { profileId: profile.id ?? '' },
        );
        assert(customer.id);
        return customer.id;
      });
    })();
    const draft = async (skuId: string) =>
      (
        await run(market, 'createDraftOrder', {
          customerId,
          currency: 'CAD',
          lines: [{ skuId, quantity: 2, unitPrice: 450 }],
        })
      ).receipt.contractId;
    const stuck = await draft(bred);
    const sale = await draft(bread);

    // A code an open draft relies on stays, with the reason; the name may go.
    const recode = {
      operationId: randomUUID(),
      skuId: bred,
      name: 'Brioche',
      skuCode: 'BRI-1',
    };
    const preview = await own.dataOf<Review>('/api/recipes/setup', {
      action: 'preview',
      recipeId: 'products.simple',
      operation: 'correctStockProduct',
      input: recode,
    });
    const refused = await own.request('/api/recipes/setup', {
      ...preview,
      action: 'approve',
      recipeId: 'products.simple',
      operation: 'correctStockProduct',
    });
    expect(refused.ok).toBe(false);
    expect(await refused.json()).toMatchObject({
      message: expect.stringContaining('still a draft'),
    });
    expect(
      await correct('correctStockProduct', { skuId: bred, name: 'Brioche' }),
    ).toMatchObject({ name: 'Brioche', skuCode: 'Bred-1' });

    // Hidden: gone from lists and pickers, still named where history needs it,
    // and recording stays on for everything else.
    await correct('hideStockProduct', { skuId: bred });
    for (const model of [product, sku]) {
      expect(await names(model)).toEqual(['Bread']);
      expect(await names(model, 'only')).toEqual(['Brioche']);
      expect(await names(model, 'include')).toEqual(['Bread', 'Brioche']);
    }
    // Whether a product is hidden is read from its stock items.
    const without = {
      ...locals,
      permissions: permissions.filter((slug) => slug !== 'skus.read'),
    };
    const hiddenRead = await surface.modelPage(
      product,
      without,
      1,
      '',
      undefined,
      'only',
    );
    expect(hiddenRead.rows).toEqual([]);
    expect(
      (await surface.modelPage(product, without, 1, '')).rows.map(
        ({ name }) => name,
      ),
    ).toEqual(['Bread', 'Brioche']);
    expect(
      (await surface.modelRowsByIds(sku, locals, [bred]))[0],
    ).toMatchObject({ name: 'Brioche', active: false });
    expect((await status()).active).not.toBeNull();
    await expect(draft(bred)).rejects.toMatchObject({ code: 'invalid' });

    // Pickers ask only for drafts; cancelling takes the stuck one away.
    const drafts = async () =>
      (
        await surface.modelPage(order, locals, 1, '', {
          field: 'status',
          values: ['draft'],
        })
      ).rows
        .map(({ id }) => id)
        .sort();
    expect(await drafts()).toEqual([stuck, sale].sort());
    await run(market, 'cancelDraftOrder', { contractId: stuck });
    expect(await drafts()).toEqual([sale]);

    // Posting and undoing go through the real stock provider.
    const available = async () =>
      (await surface.modelChildren(level, 'skuId', bread, locals)).map(
        ({ qty }) => Number(qty),
      );
    await run(market, 'postMarketSale', { contractId: sale });
    expect(await available()).toEqual([8]);
    expect(await drafts()).toEqual([]);
    await run(market, 'reverseMarketSale', { contractId: sale });
    expect(await available()).toEqual([10]);
    expect(await surface.modelRecord(order, sale, locals)).toMatchObject({
      status: 'cancelled',
      totalAmount: 900,
    });

    // The assistant proposes the very same operations.
    const offered = (await own.assistantTools()).map(
      ({ definition }) => definition.name,
    );
    expect(offered).toEqual(
      expect.arrayContaining([
        'products_simple_correct_stock_product',
        'products_simple_hide_stock_product',
        'products_simple_show_stock_product',
        'commerce_change_draft_order',
        'commerce_cancel_draft_order',
        'commerce_reverse_market_sale',
      ]),
    );
    await surface.invokeSetup(
      { tenantId: own.owner.tenantId, userId: own.owner.userId },
      'products.simple',
      'showStockProduct',
      { operationId: randomUUID(), skuId: bred },
    );
    expect(await names(product, 'only')).toEqual([]);
    expect(await names(product)).toEqual(['Bread', 'Brioche']);

    // A product that turns out to be labour stops being counted. It then goes
    // on a sale with no unit approved for it, and posting moves no stock.
    const fitting = await add('Fitting');
    await expect(draft(fitting)).rejects.toMatchObject({ code: 'invalid' });
    expect(
      await correct('correctStockProduct', {
        skuId: fitting,
        name: 'Fitting',
        stock: 'not_counted',
      }),
    ).toMatchObject({ stockCounted: false, previous: { stockCounted: true } });
    const labour = await draft(fitting);
    await run(market, 'postMarketSale', { contractId: labour });
    expect(await surface.modelRecord(order, labour, locals)).toMatchObject({
      status: 'accepted',
      totalAmount: 900,
    });
    expect(
      await surface.modelChildren(level, 'skuId', fitting, locals),
    ).toEqual([]);
    expect(await available()).toEqual([10]);

    // Counting turned off after a sale took stock: the undo is refused whole,
    // and it goes through once counting is on again. Nothing is lost between.
    const taken = await draft(bread);
    await run(market, 'postMarketSale', { contractId: taken });
    expect(await available()).toEqual([8]);
    const recount = (stock: string) =>
      correct('correctStockProduct', { skuId: bread, name: 'Bread', stock });
    await recount('not_counted');
    await expect(
      run(market, 'reverseMarketSale', { contractId: taken }),
    ).rejects.toMatchObject({
      message: expect.stringContaining('Stock is not counted'),
    });
    expect(await surface.modelRecord(order, taken, locals)).toMatchObject({
      status: 'accepted',
    });
    expect(await available()).toEqual([8]);
    await recount('counted');
    await run(market, 'reverseMarketSale', { contractId: taken });
    expect(await available()).toEqual([10]);
    expect(await surface.modelRecord(order, taken, locals)).toMatchObject({
      status: 'cancelled',
    });

    // An app approved before these operations existed keeps its choices and
    // asks its owner to review them once.
    const db = await own.runtime().database();
    const { rows } = await db.query(
      "SELECT state FROM _smrt_cookbook_host WHERE tenant_id = ? AND user_id = ''",
      own.owner.tenantId,
    );
    const state = JSON.parse(String(rows[0].state));
    for (const entry of state.nativeApproval.operations)
      entry.operations = entry.operations.filter(
        (name: string) =>
          ![
            'changeDraftOrder',
            'cancelDraftOrder',
            'reverseMarketSale',
          ].includes(name),
      );
    // Its fingerprint was taken over that shorter list.
    state.nativeApproval.fingerprint = 'a'.repeat(64);
    await db.query(
      "UPDATE _smrt_cookbook_host SET state = ? WHERE tenant_id = ? AND user_id = ''",
      JSON.stringify(state),
      own.owner.tenantId,
    );
    await own.reopen();
    const older = await status();
    expect(older).toMatchObject({
      active: null,
      needsReview: true,
      savedSettings: settings,
    });
    await approve(own, older.savedSettings);
    expect((await status()).active).not.toBeNull();
  } finally {
    await app?.close();
    disableTenancy();
  }
}, 180_000);
