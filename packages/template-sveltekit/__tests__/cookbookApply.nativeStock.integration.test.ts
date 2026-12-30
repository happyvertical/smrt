import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  createOwnerApprovalStore,
  OwnerApprovalAuthority,
} from '@happyvertical/smrt-app-runtime';
import {
  type ApprovedRecipeSurface,
  createRecipeSurfaceMount,
  type RecipeSurfaceDelegation,
  type RecipeSurfaceProvider,
  recipeTransactionDelegations,
} from '@happyvertical/smrt-app-runtime/sveltekit';
import {
  type CommerceRecipeStockBinding,
  type CommerceStockRecipeId,
  ContractCollection,
  ContractLineItemCollection,
  ContractStatus,
  CustomerCollection,
  commerceStockRecipeSurfaces,
  commerceStockRelationshipRegistrations,
  commerceVendorRecipeSurface,
  ensureCommerceTenant,
  FulfillmentCollection,
  FulfillmentLineItemCollection,
  FulfillmentStatus,
  FulfillmentType,
  Order,
  PurchaseOrder,
  postSale,
  VendorCollection,
} from '@happyvertical/smrt-commerce';
import { getTestDatabase, ObjectRegistry } from '@happyvertical/smrt-core';
import {
  createCookbookEngine,
  type EngineCatalog,
  type InstalledRecipeRelationships,
  type RecipeRelationshipPlan,
  type RecipeRelationshipSelection,
  resolveRecipeRelationships,
} from '@happyvertical/smrt-core/cookbook/engine';
import {
  type RecipeSurfaceDefinition,
  type RecipeSurfaceFactoryHost,
  runRecipeSurfaceChecks,
} from '@happyvertical/smrt-core/operation-surface';
import { createCookbookRuntimeExposure } from '@happyvertical/smrt-core/runtime-exposure';
import {
  createStockService,
  inventoryStockRecipeSurface,
  StockRecipe,
} from '@happyvertical/smrt-inventory';
import {
  disableTenancy,
  enableTenancy,
  withTenant,
} from '@happyvertical/smrt-tenancy';
import type { Cookbook } from '@happyvertical/smrt-types';
import { type DatabaseInterface, getDatabase } from '@happyvertical/sql';
import { isTransactionHandle } from '@happyvertical/sql/query';
import { expect, it } from 'vitest';

const tenantId = '00000000-0000-4000-8000-000000000627';
const stranger = '00000000-0000-4000-8000-000000000628';
const owner = '00000000-0000-4000-8000-000000000629';
const viewer = '00000000-0000-4000-8000-000000000630';
const profileId = '00000000-0000-4000-8000-000000000631';
const effectiveAt = '2026-12-14T15:00:00.000Z';
const commerce = '@happyvertical/smrt-commerce';
const inventory = '@happyvertical/smrt-inventory';
const recipes = {
  market: 'commerce.market-stock',
  warehouse: 'commerce.warehouse-stock',
  purchase: 'commerce.purchase-stock',
} satisfies Record<string, CommerceStockRecipeId>;

interface Approval {
  cookbook: Cookbook;
  selections: readonly RecipeRelationshipSelection[];
  operations: readonly ApprovedRecipeSurface[];
  delegations: readonly RecipeSurfaceDelegation[];
  settings: CommerceRecipeStockBinding;
}

async function saved(
  db: DatabaseInterface,
  tenant: string,
): Promise<Approval | null> {
  const { rows } = await db.query(
    'SELECT definition FROM fixture_stock_approval WHERE tenant_id = ?',
    tenant,
  );
  return rows.length ? JSON.parse(String(rows[0].definition)) : null;
}

async function discovery() {
  const manifest = async (name: string, directory = 'dist') =>
    JSON.parse(
      await readFile(
        new URL(`../../${name}/${directory}/manifest.json`, import.meta.url),
        'utf8',
      ),
    ) as InstalledRecipeRelationships;
  const [commerceManifest, inventoryManifest, productsManifest] =
    await Promise.all([
      manifest('commerce'),
      manifest('inventory'),
      manifest('products', 'dist/lib'),
    ]);
  // One host for every package's factory, as a real host supplies it.
  const registered = new Map<string, RecipeSurfaceDefinition>();
  const surfaceHost: RecipeSurfaceFactoryHost = {
    requireTransaction: true,
    resolveActorProfileId: (context, transaction) => {
      expect(isTransactionHandle(transaction)).toBe(true);
      return context.tenantId === tenantId && context.actor.id === owner
        ? profileId
        : null;
    },
    bindingSettings: async ({ context, database }) => {
      expect(isTransactionHandle(database)).toBe(true);
      const approved = await saved(
        database as DatabaseInterface,
        context.tenantId,
      );
      assert(approved, 'Commerce settings need the current owner approval');
      return approved.settings;
    },
    check: ({ name, subject, context, database }) =>
      runRecipeSurfaceChecks(registered.values(), name, {
        database,
        tenantId: context.tenantId,
        subject,
      }),
  };
  for (const id of Object.values(recipes))
    registered.set(id, commerceStockRecipeSurfaces[id](surfaceHost));
  registered.set(StockRecipe.id, inventoryStockRecipeSurface(surfaceHost));
  const registryHost = {
    database: async () => {
      throw new Error('Discovery cannot access fixture data');
    },
    secretMasterKey: async () => null,
  };
  const register = async (
    recipeId: string,
    offer: { offerId: string; interface: string; version: number },
  ) => {
    const definition = registered.get(recipeId);
    assert(definition);
    return {
      recipeId,
      ...offer,
      surface: await definition.create(registryHost, { permit: () => false }),
    };
  };
  const { productStockRecipeSurface } = await import(
    '../../products/dist/lib/stock-setup.js'
  );
  const registerSetup = (
    manifest: InstalledRecipeRelationships,
    definition: RecipeSurfaceDefinition,
  ) => {
    const declared = manifest.recipes.find(
      ({ id }) => id === definition.recipeId,
    );
    const offers = declared?.relationships?.offers;
    assert(offers?.length === 1);
    const { id, interface: contract, version } = offers[0];
    registered.set(definition.recipeId, definition);
    return register(definition.recipeId, {
      offerId: id,
      interface: contract,
      version,
    });
  };
  const vendorSetup = await registerSetup(
    commerceManifest,
    commerceVendorRecipeSurface(surfaceHost),
  );
  const productSetup = await registerSetup(
    productsManifest,
    productStockRecipeSurface(surfaceHost),
  );
  const stockOffer = StockRecipe.relationships.offers[0];
  const installed: InstalledRecipeRelationships[] = [
    {
      ...commerceManifest,
      events: commerceStockRelationshipRegistrations.events,
      triggers: commerceStockRelationshipRegistrations.triggers,
      offers: [
        ...(await Promise.all(
          commerceStockRelationshipRegistrations.offers.map(
            ({ recipeId, offerId, interface: contract, version }) =>
              register(recipeId, { offerId, interface: contract, version }),
          ),
        )),
        vendorSetup,
      ],
    },
    {
      ...inventoryManifest,
      offers: [
        await register(StockRecipe.id, {
          offerId: stockOffer.id,
          interface: stockOffer.interface,
          version: stockOffer.version,
        }),
      ],
    },
    { ...productsManifest, offers: [productSetup] },
  ];
  const allRecipes = installed.flatMap(({ recipes }) => recipes);
  const models = [...new Set(allRecipes.flatMap(({ models }) => models))];
  const catalog: EngineCatalog = {
    recipes: allRecipes,
    models: models.map((id) => ({
      id,
      name: id.slice(id.lastIndexOf(':') + 1),
      packageId: id.split(':')[0],
    })),
  };
  return { catalog, installed, registered };
}

type Discovery = Awaited<ReturnType<typeof discovery>>;

function cookbookFor(data: Discovery, selected: readonly string[]) {
  const engine = createCookbookEngine({ catalog: data.catalog });
  const composed = engine.run({
    name: 'add_recipes',
    input: { ids: selected },
  });
  assert(composed.ok, composed.ok ? '' : JSON.stringify(composed.error));
  return { ...engine.cookbook(), name: 'Native stock fixture' };
}

function compiler(data: Discovery, cookbook: Cookbook) {
  const engine = createCookbookEngine({ catalog: data.catalog, cookbook });
  const gate = createCookbookRuntimeExposure({
    catalog: data.catalog,
    engineFor: ({ tenantId: current }) =>
      current === tenantId ? engine : null,
  });
  try {
    return {
      catalog: data.catalog,
      cookbook,
      installed: data.installed,
      scope: {
        tenantId,
        modelIds: data.catalog.models
          .filter(
            ({ id }) =>
              ObjectRegistry.getClass(id) &&
              gate.isEnabled(
                { qualifiedName: id },
                { tenantId, surface: 'rest' },
              ),
          )
          .map(({ id }) => id),
        authorize: ({ provider }: RecipeRelationshipPlan['bindings'][number]) =>
          provider.recipe.id === StockRecipe.id,
      },
    };
  } finally {
    gate.dispose();
  }
}

function verifiedPlan(
  data: Discovery,
  cookbook: Cookbook,
): RecipeRelationshipPlan {
  const compiled = resolveRecipeRelationships(compiler(data, cookbook));
  assert(compiled.ok, compiled.ok ? '' : JSON.stringify(compiled.diagnostics));
  return compiled.plan;
}

function providers(
  data: Discovery,
  plan: RecipeRelationshipPlan,
): RecipeSurfaceProvider[] {
  return plan.offers.map(
    ({ identity, packageVersion, operations, surface: registration }) => {
      const surface = data.registered.get(identity.recipeId);
      assert(surface);
      return {
        surface,
        registration,
        packageName: identity.packageName,
        packageVersion,
        offerId: identity.offerId,
        contractId: identity.interface,
        contractVersion: identity.version,
        operations: Object.values(operations),
      };
    },
  );
}

async function approve(
  db: DatabaseInterface,
  data: Discovery,
  cookbook: Cookbook,
  settings: CommerceRecipeStockBinding,
) {
  const plan = verifiedPlan(data, cookbook);
  const proposal: Approval = {
    cookbook,
    settings,
    selections: plan.selections,
    operations: plan.offers
      .filter(({ identity }) => identity.packageName === commerce)
      .map(({ identity, operations }) => ({
        recipeId: identity.recipeId,
        packageName: identity.packageName,
        offerId: identity.offerId,
        contractId: identity.interface,
        contractVersion: identity.version,
        operations: Object.values(operations),
      })),
    delegations: recipeTransactionDelegations(plan),
  };
  const approval = new OwnerApprovalAuthority(
    await createOwnerApprovalStore(db),
    async ({ id, tenantId: target }) => id === owner && target === tenantId,
  );
  const request = await approval.request({
    tenantId,
    requestedBy: viewer,
    tool: 'stock.apply',
    callId: randomUUID(),
    summary: 'Approve the native stock plan',
    args: { proposal },
    context: {},
  });
  const previous = await saved(db, tenantId);
  await expect(
    approval.decide({ id: viewer, tenantId }, request.id, true),
  ).rejects.toThrow();
  expect(await saved(db, tenantId)).toEqual(previous);
  await approval.decide({ id: owner, tenantId }, request.id, true);
  const entry = await approval.consume(tenantId, request.id);
  await db.query(
    'INSERT INTO fixture_stock_approval VALUES (?, ?) ON CONFLICT (tenant_id) DO UPDATE SET definition = excluded.definition',
    tenantId,
    JSON.stringify(entry.args.proposal),
  );
  await approval.complete(tenantId, request.id, true, { applied: true });
  return proposal;
}

function start(
  db: DatabaseInterface,
  data: Discovery,
  requested: Cookbook,
  reverse = false,
) {
  const loaded = providers(data, verifiedPlan(data, requested));
  const permissions = loaded.flatMap(({ surface }) =>
    surface.operations.map(({ permission }) => permission),
  );
  const callers = {
    tenantId,
    user: { id: owner },
    principalKind: 'human',
    permissions,
  };
  const completed: Array<{ name: string; artifact?: string }> = [];
  const mount = createRecipeSurfaceMount(
    {
      databaseConfig: () => db,
      secretMasterKey: async () => null,
    },
    {
      providers: reverse ? [...loaded].reverse() : loaded,
      approvalFor: async (target, transaction) =>
        (await saved(transaction ?? db, target))?.operations ?? null,
      compositionFor: async (target, transaction) => {
        expect(isTransactionHandle(transaction)).toBe(true);
        const definition = await saved(transaction, target);
        return (
          definition && {
            relationships: {
              ...compiler(data, definition.cookbook),
              selections: definition.selections,
            },
            delegations: definition.delegations,
          }
        );
      },
      around: async ({ operation, provider }, run) => {
        const result = await run();
        completed.push({
          name: operation.name,
          artifact: provider?.packageName,
        });
        return result;
      },
    },
  );
  return {
    mount,
    completed,
    callers,
    invoke: (id: string, op: string, input: unknown, principal = callers) =>
      mount.invoke(id, op, principal, input),
    rest: async (id: string, op: string, input: unknown) => {
      const operation = data.registered
        .get(id)
        ?.operations.find(({ name }) => name === op);
      assert(operation);
      const url = new URL(operation.http.path, 'https://fixture.test');
      const response = await mount.rest({
        request: new Request(url, {
          method: operation.http.method,
          headers: { origin: url.origin, 'content-type': 'application/json' },
          body: JSON.stringify(input),
        }),
        url,
        params: { path: url.pathname },
        locals: callers,
      });
      expect(response.status, await response.clone().text()).toBe(200);
      return response.json();
    },
  };
}

async function seed(
  db: DatabaseInterface,
  quantity: number,
  name = 'Synthetic lentils',
) {
  await ensureCommerceTenant(db, tenantId);
  const products = await ObjectRegistry.getCollection(
    '@happyvertical/smrt-products:Product',
    { db },
  );
  const skus = await ObjectRegistry.getCollection(
    '@happyvertical/smrt-products:Sku',
    { db },
  );
  const product = await products.create({ name });
  assert(product.id);
  const code = randomUUID();
  const sku = await skus.create({ productId: product.id, code });
  const stock = await createStockService({ db });
  const location = await stock.locations.create({
    code: randomUUID(),
    name: 'Native fixture dock',
  });
  assert(sku.id && location.id);
  const settings = {
    id: 'approved-dock',
    locationId: location.id,
    skuUnits: { [sku.id]: 'kg' },
  };
  await stock.postReceipt({
    skuId: sku.id,
    locationId: location.id,
    qty: quantity,
    operationId: randomUUID(),
    effectiveAt,
    reasonCode: 'harvest',
    sourceType: 'FixtureOpening',
    sourceId: randomUUID(),
    actorProfileId: profileId,
  });
  return { productId: product.id, skuId: sku.id, code, settings };
}

type Seed = Awaited<ReturnType<typeof seed>>;

async function orderWithLine(
  db: DatabaseInterface,
  target: Seed,
  quantity: number | number[],
  kind: 'sale' | 'purchase',
) {
  const party =
    kind === 'sale'
      ? await (await CustomerCollection.create({ db })).create({})
      : await (await VendorCollection.create({ db })).create({
          name: 'Synthetic vendor',
        });
  const order =
    kind === 'sale'
      ? new Order({ db, customerId: party.id, currency: 'CAD' })
      : new PurchaseOrder({ db, vendorId: party.id, currency: 'CAD' });
  await order.initialize();
  await order.save();
  assert(order.id);
  const actions = await ContractLineItemCollection.create({ db });
  const lines = [];
  for (const amount of Array.isArray(quantity) ? quantity : [quantity]) {
    lines.push(
      await actions.create({
        contractId: order.id,
        productId: target.productId,
        skuId: target.skuId,
        sku: target.code,
        description: 'Synthetic lentils',
        unit: 'kg',
        quantity: amount,
        unitPrice: 100,
      }),
    );
  }
  const line = lines[0];
  assert(line?.id);
  return {
    contractId: order.id,
    lineId: line.id,
    operationId: randomUUID(),
    effectiveAt,
  };
}

async function quantities(db: DatabaseInterface, item: Seed) {
  const stock = await createStockService({ db });
  const [available, reserved] = await Promise.all([
    stock.levels.getLevel(item.skuId, item.settings.locationId),
    stock.levels.getLevel(item.skuId, item.settings.locationId, 'allocated'),
  ]);
  return [available?.qty ?? 0, reserved?.qty ?? 0];
}

async function status(db: DatabaseInterface, id: string) {
  const contracts = await ContractCollection.create({ db });
  return (await contracts.get({ id }, { cache: false }))?.status;
}

async function open(path: string, type: 'sqlite' | 'pglite' = 'sqlite') {
  const db = await getTestDatabase({ type, url: path });
  await db.query(
    'CREATE TABLE fixture_stock_approval (tenant_id TEXT PRIMARY KEY, definition TEXT NOT NULL)',
  );
  return db;
}

it('executes scanner-approved market sales and PO receipts through real package mounts and retained data', async () => {
  const scratch = await mkdtemp(join(tmpdir(), 'smrt-native-stock-'));
  const path = join(scratch, 'fixture.sqlite');
  let db: DatabaseInterface | undefined;
  enableTenancy();
  try {
    db = await open(path);
    await withTenant({ tenantId, userId: owner }, async () => {
      const initial = db;
      assert(initial);
      const data = await discovery();
      const cookbook = cookbookFor(data, [
        recipes.market,
        recipes.purchase,
        StockRecipe.id,
        'products.simple',
      ]);
      const item = await seed(initial, 10);
      const sale = await orderWithLine(initial, item, 3, 'sale');
      const saleInput = {
        contractId: sale.contractId,
        effectiveAt,
        operationId: sale.operationId,
      };
      const pre = start(initial, data, cookbook);
      await expect(
        pre.invoke(recipes.market, 'postMarketSale', saleInput),
      ).rejects.toMatchObject({ code: 'not_found' });
      const approval = await approve(initial, data, cookbook, item.settings);
      expect(approval.delegations).toMatchObject([
        {
          sourceOperation: 'postMarketSale',
          operation: 'issue',
          event: `${commerce}:sale-posted`,
          phase: 'transaction',
        },
        {
          sourceOperation: 'reverseMarketSale',
          operation: 'receive',
          event: `${commerce}:sale-reversed`,
          phase: 'transaction',
        },
        {
          sourceOperation: 'receiveStockedPurchaseLine',
          operation: 'receive',
          event: `${commerce}:purchase-line-received`,
          phase: 'transaction',
        },
      ]);
      const app = start(initial, data, cookbook);
      const openingStock = await createStockService({ db: initial });
      const approvedLocation = await openingStock.locations.get(
        item.settings.locationId,
      );
      assert(approvedLocation);
      approvedLocation.active = false;
      await approvedLocation.save();
      await expect(
        app.invoke(recipes.market, 'postMarketSale', saleInput),
      ).rejects.toMatchObject({ code: 'conflict' });
      approvedLocation.active = true;
      await approvedLocation.save();

      const products = await ObjectRegistry.getCollection(
        '@happyvertical/smrt-products:Product',
        { db: initial },
      );
      const skus = await ObjectRegistry.getCollection(
        '@happyvertical/smrt-products:Sku',
        { db: initial },
      );
      const foreign = await withTenant({ tenantId: stranger }, async () => {
        const location = await openingStock.locations.create({
          code: randomUUID(),
          name: 'Another tenant dock',
        });
        const product = await products.create({
          name: 'Another tenant product',
        });
        assert(location.id && product.id);
        const sku = await skus.create({
          productId: product.id,
          code: randomUUID(),
        });
        assert(sku.id);
        return {
          locationId: location.id,
          productId: product.id,
          skuId: sku.id,
        };
      });
      const mismatched = await skus.create({
        productId: foreign.productId,
        code: randomUUID(),
      });
      assert(mismatched.id);
      for (const settings of [
        { ...item.settings, locationId: foreign.locationId },
        { ...item.settings, skuUnits: { [foreign.skuId]: 'kg' } },
        { ...item.settings, skuUnits: { [mismatched.id]: 'kg' } },
      ]) {
        await initial.query(
          'UPDATE fixture_stock_approval SET definition = ? WHERE tenant_id = ?',
          JSON.stringify({ ...approval, settings }),
          tenantId,
        );
        await expect(
          app.invoke(recipes.market, 'postMarketSale', saleInput),
        ).rejects.toMatchObject({ code: 'conflict' });
      }
      await initial.query(
        'UPDATE fixture_stock_approval SET definition = ? WHERE tenant_id = ?',
        JSON.stringify(approval),
        tenantId,
      );
      expect(app.completed).toEqual([]);
      expect(await status(initial, sale.contractId)).toBe(ContractStatus.DRAFT);
      expect(await quantities(initial, item)).toEqual([10, 0]);

      const mounted = await app.rest(
        recipes.market,
        'postMarketSale',
        saleInput,
      );
      expect(mounted).toMatchObject({
        replayed: false,
        receipt: {
          actorId: owner,
          tenantId,
          lines: [{ skuId: item.skuId, quantity: 3 }],
        },
      });
      expect(await quantities(initial, item)).toEqual([7, 0]);
      expect(await status(initial, sale.contractId)).toBe(
        ContractStatus.ACCEPTED,
      );
      expect(app.completed).toEqual([
        { name: 'postIssue', artifact: inventory },
        { name: 'postMarketSale', artifact: commerce },
      ]);
      const tooLarge = await orderWithLine(initial, item, [4, 4], 'sale');
      await expect(
        app.invoke(recipes.market, 'postMarketSale', {
          contractId: tooLarge.contractId,
          operationId: tooLarge.operationId,
          effectiveAt,
        }),
      ).rejects.toMatchObject({ code: 'conflict' });
      expect(await status(initial, tooLarge.contractId)).toBe(
        ContractStatus.DRAFT,
      );
      expect(await quantities(initial, item)).toEqual([7, 0]);
      // The first sibling ran before the second sibling oversold. Neither
      // package can retain the failed order's committed state or receipt.
      expect(app.completed.at(-1)).toEqual({
        name: 'postIssue',
        artifact: inventory,
      });
      const actions = await ObjectRegistry.getCollection(
        '@happyvertical/smrt-commerce:CommerceOrderAction',
        { db: initial },
      );
      expect(
        await actions.list({ where: { contractId: tooLarge.contractId } }),
      ).toEqual([]);
      const priorStock = await createStockService({ db: initial });
      expect(
        await priorStock.movements.list({ where: { skuId: item.skuId } }),
      ).toHaveLength(2);

      const standalone = cookbookFor(data, [
        'commerce.sales',
        'products.simple',
      ]);
      expect(
        recipeTransactionDelegations(verifiedPlan(data, standalone)),
      ).toEqual([]);
      const standaloneSale = await orderWithLine(initial, item, 1, 'sale');
      expect(
        await postSale(
          initial,
          { tenantId, actorId: owner },
          {
            contractId: standaloneSale.contractId,
            operationId: standaloneSale.operationId,
            effectiveAt,
          },
        ),
      ).toMatchObject({ replayed: false });
      expect(await quantities(initial, item)).toEqual([7, 0]);

      await initial.close?.();
      const reopened = await getDatabase({ type: 'sqlite', url: path });
      db = reopened;
      expect(await saved(reopened, tenantId)).toEqual(approval);
      const reversed = start(reopened, data, approval.cookbook, true);
      expect(
        await reversed.rest(recipes.market, 'postMarketSale', saleInput),
      ).toEqual({ ...mounted, replayed: true });
      expect(await quantities(reopened, item)).toEqual([7, 0]);

      const purchase = await orderWithLine(reopened, item, 10, 'purchase');
      const issued = {
        contractId: purchase.contractId,
        operationId: purchase.operationId,
        effectiveAt,
      };
      expect(
        await reversed.rest(
          recipes.purchase,
          'issueStockedPurchaseOrder',
          issued,
        ),
      ).toMatchObject({ receipt: { kind: 'purchase-issue' } });
      expect(await quantities(reopened, item)).toEqual([7, 0]);
      const receipt = {
        ...issued,
        operationId: randomUUID(),
        lineId: purchase.lineId,
        skuId: item.skuId,
        unit: 'kg',
        locationId: item.settings.locationId,
        quantity: 4,
      };
      await expect(
        reversed.invoke(
          recipes.purchase,
          'receiveStockedPurchaseLine',
          receipt,
          {
            ...reversed.callers,
            tenantId: stranger,
          },
        ),
      ).rejects.toMatchObject({ code: 'not_found' });
      await expect(
        reversed.invoke(
          recipes.purchase,
          'receiveStockedPurchaseLine',
          receipt,
          {
            ...reversed.callers,
            permissions: reversed.callers.permissions.filter(
              (entry) => !entry.startsWith('inventory.'),
            ),
          },
        ),
      ).rejects.toMatchObject({ code: 'forbidden' });
      await expect(
        reversed.invoke(recipes.purchase, 'receiveStockedPurchaseLine', {
          ...receipt,
          unit: 'box',
        }),
      ).rejects.toMatchObject({ code: 'invalid' });
      const extra = await seed(reopened, 1, 'Synthetic barley');
      expect(extra.productId).not.toBe(item.productId);
      const expanded = {
        ...item.settings,
        skuUnits: { ...item.settings.skuUnits, [extra.skuId]: 'each' },
      };
      await approve(reopened, data, approval.cookbook, {
        ...expanded,
        skuUnits: { ...expanded.skuUnits, [item.skuId]: 'box' },
      });
      await expect(
        reversed.invoke(recipes.purchase, 'receiveStockedPurchaseLine', {
          ...receipt,
          unit: 'box',
        }),
      ).rejects.toMatchObject({ code: 'invalid' });
      await approve(reopened, data, approval.cookbook, {
        ...expanded,
        locationId: extra.settings.locationId,
      });
      await expect(
        reversed.invoke(recipes.purchase, 'receiveStockedPurchaseLine', {
          ...receipt,
          locationId: extra.settings.locationId,
        }),
      ).rejects.toMatchObject({ code: 'invalid' });
      expect(await quantities(reopened, item)).toEqual([7, 0]);
      expect(await quantities(reopened, extra)).toEqual([1, 0]);
      const reopenedActions = await ObjectRegistry.getCollection(
        '@happyvertical/smrt-commerce:CommerceOrderAction',
        { db: reopened },
      );
      expect(
        await reopenedActions.list({
          where: { contractId: purchase.contractId },
        }),
      ).toHaveLength(1);

      await approve(reopened, data, approval.cookbook, expanded);
      await expect(
        reversed.invoke(recipes.purchase, 'receiveStockedPurchaseLine', {
          ...receipt,
          skuId: extra.skuId,
          unit: 'each',
        }),
      ).rejects.toMatchObject({ code: 'invalid' });
      expect(
        await reversed.rest(
          recipes.purchase,
          'receiveStockedPurchaseLine',
          receipt,
        ),
      ).toMatchObject({ replayed: false, receipt: { remainingQuantity: 6 } });
      expect(
        await reversed.rest(
          recipes.purchase,
          'receiveStockedPurchaseLine',
          receipt,
        ),
      ).toMatchObject({ replayed: true });
      expect(await quantities(reopened, item)).toEqual([11, 0]);
      const stock = await createStockService({ db: reopened });
      expect(
        (await stock.movements.list({ where: { skuId: item.skuId } })).map(
          ({ qty, actorProfileId }) => ({ qty, actorProfileId }),
        ),
      ).toEqual(
        expect.arrayContaining([
          { qty: 3, actorProfileId: profileId },
          { qty: 4, actorProfileId: profileId },
        ]),
      );
      expect(
        await stock.movements.list({ where: { skuId: item.skuId } }),
      ).toHaveLength(3);

      await reopened.query(
        'UPDATE fixture_stock_approval SET definition = ? WHERE tenant_id = ?',
        JSON.stringify({
          ...approval,
          delegations: approval.delegations.filter(
            ({ recipeId }) => recipeId !== recipes.purchase,
          ),
        }),
        tenantId,
      );
      await expect(
        reversed.invoke(recipes.purchase, 'receiveStockedPurchaseLine', {
          ...receipt,
          operationId: randomUUID(),
        }),
      ).rejects.toMatchObject({ code: 'forbidden' });
      expect(await quantities(reopened, item)).toEqual([11, 0]);
    });
  } finally {
    await db?.close?.();
    disableTenancy();
    await rm(scratch, { recursive: true, force: true });
  }
});

it.each([
  'sqlite',
  'pglite',
] as const)('%s reserves and consumes a warehouse shipment and rejects conflicting legacy or market effects', async (type) => {
  enableTenancy();
  let db: DatabaseInterface | undefined;
  try {
    const current = await open(
      type === 'sqlite' ? ':memory:' : 'memory://',
      type,
    );
    db = current;
    await withTenant({ tenantId, userId: owner }, async () => {
      const data = await discovery();
      const selection = ['products.simple', StockRecipe.id, recipes.warehouse];
      const cookbook = cookbookFor(data, selection);
      const permuted = {
        ...data,
        installed: [...data.installed].reverse(),
        catalog: {
          ...data.catalog,
          recipes: [...data.catalog.recipes].reverse(),
        },
      };
      const originalPlan = verifiedPlan(data, cookbook);
      const otherPlan = verifiedPlan(
        permuted,
        cookbookFor(permuted, [...selection].reverse()),
      );
      expect(otherPlan.selections).toEqual(originalPlan.selections);
      expect(recipeTransactionDelegations(otherPlan)).toEqual(
        recipeTransactionDelegations(originalPlan),
      );
      const duplicate = cookbookFor(data, [...selection, recipes.market]);
      expect(
        resolveRecipeRelationships(compiler(data, duplicate)),
      ).toMatchObject({
        ok: false,
        diagnostics: expect.arrayContaining([
          {
            code: 'conflicting_recipe_effect',
            severity: 'error',
            path: expect.any(String),
            message: expect.any(String),
          },
        ]),
      });
      const legacy = {
        ...compiler(data, cookbook),
        legacyEffects: [
          {
            event: `${commerce}:sale-posted`,
            effect: `${commerce}:order-stock`,
          },
        ],
      };
      expect(resolveRecipeRelationships(legacy)).toMatchObject({
        ok: false,
        diagnostics: expect.arrayContaining([
          expect.objectContaining({ code: 'conflicting_recipe_effect' }),
        ]),
      });
      const item = await seed(current, 10);
      const { contractId, lineId, operationId } = await orderWithLine(
        current,
        item,
        3,
        'sale',
      );
      const approved = await approve(current, data, cookbook, item.settings);
      expect(approved.delegations.map(({ operation }) => operation)).toEqual([
        'reserve',
        'fulfill',
      ]);
      const app = start(current, data, cookbook, true);
      expect(
        await app.rest(recipes.warehouse, 'acceptWarehouseSale', {
          contractId,
          operationId,
          effectiveAt,
        }),
      ).toMatchObject({ replayed: false });
      expect(await quantities(current, item)).toEqual([7, 3]);
      const fulfillments = await FulfillmentCollection.create({ db: current });
      const fulfillment = await fulfillments.create({
        contractId,
        fulfillmentType: FulfillmentType.SHIPMENT,
      });
      assert(fulfillment.id);
      await (
        await FulfillmentLineItemCollection.create({ db: current })
      ).create({
        fulfillmentId: fulfillment.id,
        contractLineItemId: lineId,
        quantityFulfilled: 3,
      });
      const shipment = {
        contractId,
        fulfillmentId: fulfillment.id,
        operationId: randomUUID(),
        effectiveAt,
      };
      const extra = await seed(current, 1, 'Synthetic barley');
      expect(extra.productId).not.toBe(item.productId);
      const expanded = {
        ...item.settings,
        skuUnits: { ...item.settings.skuUnits, [extra.skuId]: 'each' },
      };
      await approve(current, data, cookbook, {
        ...expanded,
        skuUnits: { ...expanded.skuUnits, [item.skuId]: 'box' },
      });
      await expect(
        app.invoke(recipes.warehouse, 'shipWarehouseFulfillment', shipment),
      ).rejects.toMatchObject({ code: 'invalid' });
      await approve(current, data, cookbook, {
        ...expanded,
        locationId: extra.settings.locationId,
      });
      await expect(
        app.invoke(recipes.warehouse, 'shipWarehouseFulfillment', shipment),
      ).rejects.toMatchObject({ code: 'invalid' });
      expect(
        (await fulfillments.get({ id: fulfillment.id }, { cache: false }))
          ?.status,
      ).toBe(FulfillmentStatus.PENDING);
      expect(await quantities(current, item)).toEqual([7, 3]);
      expect(await quantities(current, extra)).toEqual([1, 0]);

      await approve(current, data, cookbook, expanded);
      expect(
        await app.rest(recipes.warehouse, 'shipWarehouseFulfillment', shipment),
      ).toMatchObject({ replayed: false });
      expect(
        await app.rest(recipes.warehouse, 'shipWarehouseFulfillment', shipment),
      ).toMatchObject({ replayed: true });
      expect(
        (await fulfillments.get({ id: fulfillment.id }, { cache: false }))
          ?.status,
      ).toBe(FulfillmentStatus.SHIPPED);
      expect(await quantities(current, item)).toEqual([7, 0]);
      expect(
        app.completed
          .filter(({ artifact }) => artifact === inventory)
          .map(({ name }) => name),
      ).toEqual(['postReservation', 'postFulfillment']);
    });
  } finally {
    await db?.close?.();
    disableTenancy();
  }
});

it('posts goods and labour on one sale and takes stock for the goods only (#6503)', async () => {
  const scratch = await mkdtemp(join(tmpdir(), 'smrt-native-stock-'));
  let db: DatabaseInterface | undefined;
  enableTenancy();
  try {
    db = await open(join(scratch, 'fixture.sqlite'));
    await withTenant({ tenantId, userId: owner }, async () => {
      const initial = db;
      assert(initial);
      const data = await discovery();
      const cookbook = cookbookFor(data, [
        recipes.market,
        recipes.purchase,
        StockRecipe.id,
        'products.simple',
      ]);
      const item = await seed(initial, 10);
      const products = await ObjectRegistry.getCollection(
        '@happyvertical/smrt-products:Product',
        { db: initial },
      );
      const skus = await ObjectRegistry.getCollection(
        '@happyvertical/smrt-products:Sku',
        { db: initial },
      );
      // Labour: sold, never counted, and no unit was approved for it.
      const labour = await products.create({
        name: 'Synthetic fitting',
        stockCounted: false,
      });
      assert(labour.id);
      const labourSku = await skus.create({
        productId: labour.id,
        code: randomUUID(),
      });
      assert(labourSku.id);
      await approve(initial, data, cookbook, item.settings);
      const app = start(initial, data, cookbook);
      const customer = await (
        await CustomerCollection.create({ db: initial })
      ).create({});
      const draft = (await app.rest(recipes.market, 'createDraftOrder', {
        customerId: customer.id,
        currency: 'CAD',
        effectiveAt,
        operationId: randomUUID(),
        lines: [
          { skuId: item.skuId, quantity: 3, unitPrice: 100 },
          { skuId: labourSku.id, quantity: 2, unitPrice: 500 },
        ],
      })) as {
        receipt: { contractId: string; subtotal: number; totalAmount: number };
      };
      // Both lines are in the money.
      expect(draft.receipt.subtotal).toBe(1300);
      expect(draft.receipt.totalAmount).toBeGreaterThanOrEqual(1300);
      expect(await quantities(initial, item)).toEqual([10, 0]);

      const posted = await app.rest(recipes.market, 'postMarketSale', {
        contractId: draft.receipt.contractId,
        effectiveAt,
        operationId: randomUUID(),
      });
      expect(posted).toMatchObject({
        replayed: false,
        receipt: {
          lines: [{ skuId: item.skuId, quantity: 3 }],
          unlinkedLineCount: 1,
        },
      });
      expect(await status(initial, draft.receipt.contractId)).toBe(
        ContractStatus.ACCEPTED,
      );
      // Real Inventory was asked once, for the goods.
      expect(await quantities(initial, item)).toEqual([7, 0]);
      expect(
        app.completed.filter(({ name }) => name === 'postIssue'),
      ).toHaveLength(1);
      const stock = await createStockService({ db: initial });
      expect(
        await stock.movements.list({ where: { skuId: labourSku.id } }),
      ).toEqual([]);
      const contracts = await ContractCollection.create({ db: initial });
      const order = await contracts.get(
        { id: draft.receipt.contractId },
        { cache: false },
      );
      expect(order?.totalAmount).toBe(draft.receipt.totalAmount);
    });
  } finally {
    await db?.close?.();
    disableTenancy();
    await rm(scratch, { recursive: true, force: true });
  }
});
