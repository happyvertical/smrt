// A sale that takes stock, made by the packages themselves (#6516). An app
// turns on Products, Inventory and Commerce, and the sale's own operation
// calls the stock operation inside the engine's one transaction, joined by
// SMRT's coordinator. Nothing in the engine is written for these packages:
// it reads their manifests. Runs on SQLite (the default config) and on
// brokered PGlite (`pnpm test:pglite`).

import { execFileSync } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { hostOwner } from '../test/engine-principal.ts';
import { harnessDatabase } from './db/harness.ts';
import { PACKAGE_BINDINGS_TABLE } from './db/package-bindings.ts';
import { keptByRecipe, packageWriteProblem, routeFor } from './definition.ts';
import { PermissionDeniedError } from './errors.ts';
import {
  AppHost,
  type Command,
  enginePrincipal,
  exportUserApp,
  importUserApp,
  MemoryVersionStore,
} from './index.ts';
import { onPglite } from './pglite-env.ts';
import { digestVersionHistory } from './portable-export.ts';
import { OWNER_SLUG } from './principal.ts';
import { RECIPES } from './recipe-catalog.ts';
import { bundledWorkerUrl } from './worker-select.ts';

// App Shell depends on no business package. The packages are found from a
// workspace package that has all four (as a product's own host would be).
// Commerce's build is a prerequisite of App Shell's test tasks in
// `turbo.json` for this suite.
const PACKAGES_FROM = pathToFileURL(
  join(
    dirname(fileURLToPath(import.meta.url)),
    '../../../template-sveltekit/package.json',
  ),
);
const PACKAGES = [
  '@happyvertical/smrt-profiles',
  '@happyvertical/smrt-products',
  '@happyvertical/smrt-inventory',
  '@happyvertical/smrt-commerce',
];
const PRODUCTS = 'products.simple';
const STOCK = 'inventory.stock';
const SALE = 'commerce.market-stock';
const RECIPES_ON = [
  PRODUCTS,
  STOCK,
  'profiles.identity',
  'commerce.customers',
  'commerce.sales',
  SALE,
];
const TENANT = '00000000-0000-4000-8000-0000000000c7';
const OWNER_ID = '00000000-0000-4000-8000-00000000a001';
const STAFF_ID = '00000000-0000-4000-8000-00000000a002';
const AT = '2026-12-24T12:00:00.000Z';
// `pnpm test:bundled-worker` runs the package's own packed worker, whose
// bundle holds no package; the last suite here builds one that does.
const packed = process.env.SMRT_APP_SHELL_WORKER === 'bundle';

const dirs: string[] = [];
const tmp = (name: string) => {
  const dir = mkdtempSync(join(tmpdir(), name));
  dirs.push(dir);
  return dir;
};
afterAll(() => {
  for (const dir of dirs) rmSync(dir, { recursive: true, force: true });
});

/** The approved bindings as they leave the app: from a backup, on either database. */
async function approvedIn(dataDir: string, store: MemoryVersionStore) {
  const db = onPglite ? await harnessDatabase(dataDir) : undefined;
  try {
    const bundle = await exportUserApp({
      dataDir,
      versions: await store.list(),
      packages: PACKAGES,
      packagesFrom: PACKAGES_FROM,
      ...(db ? { database: db.config } : {}),
    });
    return (bundle.tables.find((t) => t.name === PACKAGE_BINDINGS_TABLE)
      ?.rows ?? []) as Array<Record<string, unknown>>;
  } finally {
    await db?.release?.();
  }
}

describe.skipIf(packed)('a sale that takes stock, through the packages', () => {
  let host: AppHost;
  const store = new MemoryVersionStore();
  const dir = tmp('engine-sale-');
  const owner = () => hostOwner(host, OWNER_ID);
  const staff = (permissions: string[]) =>
    enginePrincipal({
      kind: 'user',
      tenantId: TENANT,
      userId: STAFF_ID,
      permissions,
    });
  const run = (command: Command) =>
    host.execute(owner(), command, { author: 'owner', approved: true });
  const op = (
    recipe: string,
    operation: string,
    input: Record<string, unknown>,
    as = owner(),
  ) => host.packageOperation(as, recipe, operation, input);
  const onHand = async (skuId: string, on = host, as = owner()) =>
    Number(
      (await on.list(as, 'StockLevel')).find(
        (l) => l.skuId === skuId && l.state === 'available',
      )?.qty ?? 0,
    );
  const orders = async () =>
    (await host.list(owner(), 'Order'))
      .map((o) => `${o.status} ${o.totalAmount}`)
      .sort();
  const draft = async (
    lines: Array<{ skuId: string; quantity: number; unitPrice: number }>,
    as = owner(),
  ) =>
    (
      (await op(
        SALE,
        'createDraftOrder',
        {
          operationId: randomUUID(),
          effectiveAt: AT,
          currency: 'CAD',
          customerId,
          lines,
        },
        as,
      )) as { receipt: { contractId: string; totalAmount: number } }
    ).receipt;
  const post = (contractId: string, as = owner(), operationId = randomUUID()) =>
    op(
      SALE,
      'postMarketSale',
      { operationId, effectiveAt: AT, contractId },
      as,
    );

  let carrots = '';
  let beets = '';
  let locationId = '';
  let customerId = '';
  /** The permission each operation names, by `recipe/operation`. */
  const permission = new Map<string, string>();

  beforeAll(async () => {
    host = await AppHost.open(dir, {
      store,
      tenantId: TENANT,
      packages: PACKAGES,
      packagesFrom: PACKAGES_FROM,
    });
    for (const recipe of RECIPES_ON)
      await run({ type: 'enableRecipe', recipe });
    for (const o of await host.packageOperations(owner()))
      permission.set(`${o.recipe}/${o.name}`, o.permission);
  }, 240_000);
  afterAll(async () => {
    await host?.close();
  });

  it('turns on Products and Commerce and makes a product through Products', async () => {
    expect(host.def.recipes).toEqual(RECIPES_ON);
    // What the host offers, read from the manifests: what is on, what a
    // recipe needs first, and which lists a package keeps to its operations.
    const offered = host.packageRecipes();
    expect(offered.find((r) => r.id === SALE)).toMatchObject({
      label: 'Market sales with stock',
      package: '@happyvertical/smrt-commerce',
      on: true,
      requires: ['commerce.sales'],
      operations: true,
    });
    expect(offered.find((r) => r.id === 'commerce.wholesale')?.on).toBe(false);
    expect(
      offered
        .find((r) => r.id === STOCK)
        ?.models.find((m) => m.name === 'StockLevel')?.actions,
    ).toEqual([]);
    // An operation carries the form its package wrote for it.
    const listed = await host.packageOperations(owner());
    expect(
      listed.find((o) => o.recipe === STOCK && o.name === 'postReceipt'),
    ).toMatchObject({
      idempotent: true,
      form: {
        title: 'Receive stock',
        fields: { qty: { label: 'Quantity received' } },
      },
    });
    expect(
      listed.find((o) => o.recipe === SALE && o.name === 'postMarketSale')?.form
        ?.recipeId,
    ).toBe(SALE);
    // Every operation the three packages publish is offered, from one list.
    expect([...permission.keys()]).toEqual(
      expect.arrayContaining([
        `${PRODUCTS}/setupStockProduct`,
        `${STOCK}/postReceipt`,
        `${SALE}/createDraftOrder`,
        `${SALE}/postMarketSale`,
      ]),
    );
    const made = async (name: string) =>
      (
        (await op(PRODUCTS, 'setupStockProduct', {
          operationId: randomUUID(),
          name,
        })) as { skuId: string }
      ).skuId;
    carrots = await made('Carrots');
    beets = await made('Beets');
    expect(
      (await host.list(owner(), 'Product')).map((p) => p.name).sort(),
    ).toEqual(['Beets', 'Carrots']);
    // A simple catalogue has no list of stock units: Products' declared read
    // links each name to the unit the other operations take.
    const stockProducts = (await op(PRODUCTS, 'listStockProducts', {})) as {
      products: Array<Record<string, unknown>>;
    };
    expect(
      stockProducts.products.find((p) => p.skuId === carrots),
    ).toMatchObject({
      name: 'Carrots',
      ownCode: false,
      active: true,
    });
    expect(stockProducts.products).toHaveLength(2);
    // A read needs its permission like any operation.
    await expect(
      op(PRODUCTS, 'listStockProducts', {}, staff([])),
    ).rejects.toBeInstanceOf(PermissionDeniedError);

    locationId = (
      (await op(STOCK, 'setupLocation', {
        operationId: randomUUID(),
        name: 'Market stall',
      })) as { id: string }
    ).id;
    for (const [skuId, qty] of [
      [carrots, 10],
      [beets, 3],
    ] as const)
      await op(STOCK, 'postReceipt', {
        operationId: randomUUID(),
        skuId,
        locationId,
        qty,
      });
    const person = await host.create(owner(), 'Profile', { name: 'Ada' });
    customerId = String(
      (await host.create(owner(), 'Customer', { profileId: person.id })).id,
    );
  }, 120_000);

  it('refuses a sale until the owner approves where stock leaves from', async () => {
    expect(await host.packageBindings(owner())).toEqual([
      { recipe: SALE, binding: 'stock', needsSettings: true, settings: null },
    ]);
    await expect(
      draft([{ skuId: carrots, quantity: 1, unitPrice: 350 }]),
    ).rejects.toThrow(/owner has to finish setting that up/);
    expect(await orders()).toEqual([]);
  });

  it('lets only the owner approve, and only what the package accepts', async () => {
    const settings = {
      locationId,
      skuUnits: { [carrots]: 'bunch', [beets]: 'bunch' },
    };
    // Every operation permission is still not the owner.
    await expect(
      host.approvePackageBinding(
        staff([...permission.values()]),
        SALE,
        'stock',
        settings,
      ),
    ).rejects.toBeInstanceOf(PermissionDeniedError);
    await expect(
      host.packageBindings(staff([...permission.values()])),
    ).rejects.toBeInstanceOf(PermissionDeniedError);
    // The package refuses a location this app does not have, a shape it does
    // not know, and a binding the recipe does not declare.
    await expect(
      host.approvePackageBinding(owner(), SALE, 'stock', {
        ...settings,
        locationId: randomUUID(),
      }),
    ).rejects.toThrow(/not valid for this app/);
    await expect(
      host.approvePackageBinding(owner(), SALE, 'stock', { where: 'shop' }),
    ).rejects.toThrow(/not valid for this app/);
    await expect(
      host.approvePackageBinding(owner(), SALE, 'shelf', settings),
    ).rejects.toThrow(/nothing like that to set up/);
    await expect(
      host.approvePackageBinding(owner(), STOCK, 'stock', settings),
    ).rejects.toThrow(/nothing like that to set up/);
    expect(await approvedIn(dir, store)).toEqual([]);

    await expect(
      host.approvePackageBinding(owner(), SALE, 'stock', settings),
    ).resolves.toMatchObject({ recipe: SALE, binding: 'stock', settings });
    expect(await host.packageBindings(owner())).toMatchObject([
      { recipe: SALE, binding: 'stock', settings },
    ]);
    // One row, naming who approved; the tenant is not carried in a backup.
    expect(await approvedIn(dir, store)).toMatchObject([
      { recipe_id: SALE, binding_id: 'stock', user_id: OWNER_ID },
    ]);
  });

  it('posts a sale and takes the stock in the same transaction', async () => {
    const order = await draft([
      { skuId: carrots, quantity: 2, unitPrice: 350 },
      { skuId: beets, quantity: 1, unitPrice: 200 },
    ]);
    expect(order.totalAmount).toBe(900);
    // A draft moves nothing.
    expect([await onHand(carrots), await onHand(beets)]).toEqual([10, 3]);
    expect(await orders()).toEqual(['draft 900']);
    const movementsBefore = (await host.list(owner(), 'StockMovement')).length;

    const operationId = randomUUID();
    await expect(
      post(order.contractId, owner(), operationId),
    ).resolves.toMatchObject({ replayed: false });
    // Read back through the ordinary lists: the order, the levels and the
    // movements the stock package wrote for it.
    expect(await orders()).toEqual(['accepted 900']);
    expect([await onHand(carrots), await onHand(beets)]).toEqual([8, 2]);
    expect(await host.list(owner(), 'StockMovement')).toHaveLength(
      movementsBefore + 2,
    );

    // The same request again is the package's own replay.
    await expect(
      post(order.contractId, owner(), operationId),
    ).resolves.toMatchObject({ replayed: true });
    expect([await onHand(carrots), await onHand(beets)]).toEqual([8, 2]);
  });

  it('is refused what the packages refuse, and nothing is written', async () => {
    // One line has enough stock and one has not: all or nothing.
    const order = await draft([
      { skuId: carrots, quantity: 1, unitPrice: 350 },
      { skuId: beets, quantity: 5, unitPrice: 200 },
    ]);
    const movements = (await host.list(owner(), 'StockMovement')).length;
    // The package's own words, and its own code beside them.
    await expect(post(order.contractId)).rejects.toMatchObject({
      message: expect.stringMatching(/Insufficient stock/),
      details: { code: 'conflict' },
    });
    expect(await orders()).toEqual(['accepted 900', 'draft 1350']);
    expect([await onHand(carrots), await onHand(beets)]).toEqual([8, 2]);
    expect(await host.list(owner(), 'StockMovement')).toHaveLength(movements);

    // A product the owner approved no unit for, and one that does not exist.
    const honey = (
      (await op(PRODUCTS, 'setupStockProduct', {
        operationId: randomUUID(),
        name: 'Honey',
      })) as { skuId: string }
    ).skuId;
    await expect(
      draft([{ skuId: honey, quantity: 1, unitPrice: 900 }]),
    ).rejects.toMatchObject({ details: { code: 'invalid' } });
    await expect(
      draft([{ skuId: randomUUID(), quantity: 1, unitPrice: 900 }]),
    ).rejects.toMatchObject({ details: { code: 'invalid' } });
    expect(await orders()).toEqual(['accepted 900', 'draft 1350']);

    // More stock arrives: the same draft posts.
    await op(STOCK, 'postReceipt', {
      operationId: randomUUID(),
      skuId: beets,
      locationId,
      qty: 5,
    });
    await post(order.contractId);
    expect(await orders()).toEqual(['accepted 1350', 'accepted 900']);
    expect([await onHand(carrots), await onHand(beets)]).toEqual([7, 2]);
  });

  it('needs the permission of the sale and of the stock it takes', async () => {
    const sell = permission.get(`${SALE}/postMarketSale`) as string;
    const issue = permission.get(`${STOCK}/postIssue`) as string;
    expect(sell).toEqual(expect.any(String));
    expect(issue).toEqual(expect.any(String));
    const contract = async () =>
      (await draft([{ skuId: carrots, quantity: 1, unitPrice: 350 }]))
        .contractId;
    const before = await onHand(carrots);

    await expect(post(await contract(), staff([issue]))).rejects.toBeInstanceOf(
      PermissionDeniedError,
    );
    // Posting a sale does not carry the right to take stock.
    await expect(post(await contract(), staff([sell]))).rejects.toBeInstanceOf(
      PermissionDeniedError,
    );
    // The owner of another business is nobody here.
    await expect(
      post(
        await contract(),
        enginePrincipal({
          kind: 'user',
          tenantId: '00000000-0000-4000-8000-0000000000c8',
          userId: STAFF_ID,
          permissions: [OWNER_SLUG],
        }),
      ),
    ).rejects.toBeInstanceOf(PermissionDeniedError);
    expect(await onHand(carrots)).toBe(before);

    await expect(
      post(await contract(), staff([sell, issue])),
    ).resolves.toMatchObject({ replayed: false });
    expect(await onHand(carrots)).toBe(before - 1);
  });

  it("keeps a posted sale to the sale's own operations on every other way in", async () => {
    // Market sales with stock keeps the Order list (which Sales brought) and
    // its lines: changed from outside, a posted sale would keep its stock out.
    const kept = /kept by its package/;
    const sold = (await host.list(owner(), 'Order')).find(
      (o) => o.status === 'accepted',
    );
    const id = String(sold?.id);
    const [line] = await host.list(owner(), 'ContractLineItem');
    const before = await onHand(carrots);
    const standing = await orders();
    expect(
      host
        .packageRecipes()
        .find((r) => r.id === 'commerce.sales')
        ?.models.map((m) => [m.name, m.actions, m.keptBy]),
    ).toEqual([
      ['Order', [], SALE],
      ['ContractLineItem', [], SALE],
    ]);

    await expect(
      host.update(owner(), 'Order', id, { status: 'cancelled' }),
    ).rejects.toThrow(kept);
    await expect(host.remove(owner(), 'Order', id)).rejects.toThrow(kept);
    await expect(
      host.create(owner(), 'Order', { customerId, status: 'accepted' }),
    ).rejects.toThrow(kept);
    await expect(
      host.update(owner(), 'ContractLineItem', String(line.id), {
        quantity: 99,
      }),
    ).rejects.toThrow(kept);
    await expect(
      host.callAppTool(
        owner(),
        'order_update',
        { id, status: 'cancelled' },
        { approved: true },
      ),
    ).rejects.toThrow(kept);
    for (const method of ['PATCH', 'PUT', 'DELETE'])
      expect(
        (
          await host.rest(
            owner(),
            {
              method,
              url: `/api/${routeFor('Order', host.def.models.Order)}/${id}`,
              ...(method === 'DELETE'
                ? {}
                : { body: JSON.stringify({ status: 'cancelled' }) }),
            },
            { approved: true },
          )
        ).status,
      ).toBe(405);
    await expect(
      run({
        type: 'loadRecords',
        model: 'Order',
        mode: 'insert',
        rows: [{ customerId, status: 'accepted' }],
      }),
    ).rejects.toThrow(kept);
    // A method is the agent's code: its writes go the same way.
    await run({
      type: 'addMethod',
      model: 'Customer',
      name: 'cancelSale',
      method: {
        description: 'try to cancel a posted sale',
        code: `app.update('Order', params.order, { status: 'cancelled' }); return 1;`,
        params: { order: { type: 'text', required: true } },
      },
    } as Command);
    await expect(
      host.runMethod(owner(), 'Customer', 'cancelSale', null, { order: id }),
    ).rejects.toThrow(kept);
    expect(await orders()).toEqual(standing);
    expect(await onHand(carrots)).toBe(before);

    // A field the app added to the list is the app's to fill in.
    await run({
      type: 'addField',
      model: 'Order',
      field: 'stall',
      definition: { type: 'text' },
    });
    await host.update(owner(), 'Order', id, { stall: 'north gate' });
    await expect(
      host.update(owner(), 'Order', id, { stall: 'x', status: 'cancelled' }),
    ).rejects.toThrow(kept);
    expect(
      (await host.list(owner(), 'Order')).find((o) => o.id === id),
    ).toMatchObject({ stall: 'north gate', status: 'accepted' });

    // Agreements brings the list of every contract, the orders among them:
    // a posted sale is as kept there. An agreement is not an order, and its
    // own list does not reach one.
    await run({ type: 'enableRecipe', recipe: 'commerce.agreements' });
    expect(keptByRecipe(host.def, 'Contract')).toBe(SALE);
    expect([...(RECIPES[SALE].keeps ?? [])].sort()).toEqual(
      [
        'CommerceOrderAction',
        'Contract',
        'ContractLineItem',
        'Order',
        'SalesContract',
      ].map((name) => `@happyvertical/smrt-commerce:${name}`),
    );
    await expect(
      host.update(owner(), 'Contract', id, { status: 'cancelled' }),
    ).rejects.toThrow(kept);
    await expect(host.remove(owner(), 'Contract', id)).rejects.toThrow(kept);
    expect(packageWriteProblem(host.def, 'Agreement', 'update')).toBeNull();
    await host
      .update(owner(), 'Agreement', id, { status: 'cancelled' })
      .catch(() => undefined);
    await host.remove(owner(), 'Agreement', id).catch(() => undefined);
    // The ways in that take ids in bulk, through the same sibling list: a
    // real agreement to merge into, and the sale's own id.
    const agreement = await host.create(owner(), 'Agreement', {
      customerId,
      reference: 'AGR-1',
    });
    await run({
      type: 'mergeRecords',
      model: 'Agreement',
      keep: String(agreement.id),
      merge: [id],
    } as Command).catch(() => undefined);
    // By id, and by what the sale and no agreement has (its customer and
    // status): a match would change the sale's total.
    for (const key of [['id'], ['customerId', 'status']])
      await run({
        type: 'loadRecords',
        model: 'Agreement',
        mode: 'upsert',
        key,
        rows: [{ id, customerId, status: 'accepted', totalAmount: 0 }],
      } as Command).catch(() => undefined);
    expect((await host.list(owner(), 'Agreement')).map((a) => a.id)).toContain(
      agreement.id,
    );
    expect(await orders()).toEqual(standing);
    expect(
      (await host.list(owner(), 'Order')).find((o) => o.id === id),
    ).toMatchObject({ status: 'accepted' });
    expect(await onHand(carrots)).toBe(before);

    // The sale's own operations still change it, and the stock with it.
    await op(SALE, 'reverseMarketSale', {
      operationId: randomUUID(),
      effectiveAt: AT,
      contractId: id,
    });
    expect(await onHand(carrots)).toBeGreaterThan(before);
    // Put back as it was for the tests that follow.
    const again = await draft([
      {
        skuId: carrots,
        quantity: (await onHand(carrots)) - before,
        unitPrice: 1,
      },
    ]);
    await post(again.contractId);
    expect(await onHand(carrots)).toBe(before);
  }, 240_000);

  it('asks the other packages before a product code changes', async () => {
    // Commerce objects while an open order still carries the old code; the
    // question reaches it through the host, not through Products.
    await draft([{ skuId: carrots, quantity: 1, unitPrice: 350 }]);
    await expect(
      op(PRODUCTS, 'correctStockProduct', {
        operationId: randomUUID(),
        skuId: carrots,
        name: 'Carrots',
        skuCode: 'CARROT-2',
      }),
    ).rejects.toThrow(/order that is still a draft/);
    expect(
      (await host.list(owner(), 'Product')).map((p) => p.name).sort(),
    ).toEqual(['Beets', 'Carrots', 'Honey']);
  });

  it('keeps the approval through a restart and in a backup', {
    skip: onPglite,
    timeout: 240_000,
  }, async () => {
    const bundle = JSON.parse(
      JSON.stringify(
        await exportUserApp({
          dataDir: dir,
          versions: await store.list(),
          packages: PACKAGES,
          packagesFrom: PACKAGES_FROM,
        }),
      ),
    );
    const target = tmp('engine-sale-restore-');
    expect(
      await importUserApp({
        dataDir: target,
        bundle,
        packages: PACKAGES,
        packagesFrom: PACKAGES_FROM,
      }),
    ).toMatchObject({ status: 'imported' });
    // A backup from before approvals existed carries no table for them: it
    // still restores, with nothing approved.
    const tables = bundle.tables.filter(
      (t: { name: string }) => t.name !== PACKAGE_BINDINGS_TABLE,
    ) as Array<{ name: string; rows: unknown[]; digest: string }>;
    // Sealed again as an export of that time would be.
    const older = {
      ...bundle,
      tables,
      digest: createHash('sha256')
        .update(
          `${digestVersionHistory(bundle.versions)}\n${tables
            .filter((t) => !t.name.startsWith('_smrt_'))
            .map((t) => `${t.name}:${t.rows.length}:${t.digest}`)
            .sort()
            .join('\n')}`,
        )
        .digest('hex'),
    };
    expect(older.tables).toHaveLength(bundle.tables.length - 1);
    expect(
      await importUserApp({
        dataDir: tmp('engine-sale-restore-older-'),
        bundle: older,
        packages: PACKAGES,
        packagesFrom: PACKAGES_FROM,
      }),
    ).toMatchObject({ status: 'imported' });
    const restored = await AppHost.open(target, {
      store,
      tenantId: TENANT,
      packages: PACKAGES,
      packagesFrom: PACKAGES_FROM,
    });
    try {
      const as = hostOwner(restored, OWNER_ID);
      expect(await restored.packageBindings(as)).toMatchObject([
        { recipe: SALE, binding: 'stock', settings: { locationId } },
      ]);
      const before = await onHand(carrots, restored, as);
      const order = (
        (await restored.packageOperation(as, SALE, 'createDraftOrder', {
          operationId: randomUUID(),
          effectiveAt: AT,
          currency: 'CAD',
          customerId,
          lines: [{ skuId: carrots, quantity: 2, unitPrice: 350 }],
        })) as { receipt: { contractId: string } }
      ).receipt;
      await restored.packageOperation(as, SALE, 'postMarketSale', {
        operationId: randomUUID(),
        effectiveAt: AT,
        contractId: order.contractId,
      });
      expect(await onHand(carrots, restored, as)).toBe(before - 2);
    } finally {
      await restored.close();
    }
  });

  it('keeps selling while another stock feature waits for its approval', {
    // On PostgreSQL an app cannot yet have Sales and Purchases on together:
    // their orders share one table, and the engine writes no row policy for
    // a shared table (smrt#6699). What the door joins does not depend on the
    // database.
    skip: onPglite,
    timeout: 240_000,
  }, async () => {
    // Purchase receipts ask for an approval of their own. Until the owner
    // gives it, they are refused; the approved sale is not held up.
    for (const recipe of [
      'commerce.vendors',
      'commerce.purchases',
      'commerce.purchase-stock',
    ])
      await run({ type: 'enableRecipe', recipe });
    expect(await host.packageBindings(owner())).toMatchObject([
      { recipe: SALE, binding: 'stock', needsSettings: true },
      {
        recipe: 'commerce.purchase-stock',
        binding: 'stock',
        needsSettings: true,
        settings: null,
      },
    ]);
    await expect(
      op('commerce.purchase-stock', 'issueStockedPurchaseOrder', {
        operationId: randomUUID(),
        effectiveAt: AT,
        contractId: randomUUID(),
      }),
    ).rejects.toMatchObject({ details: { code: 'unavailable' } });
    const before = await onHand(carrots);
    const order = await draft([
      { skuId: carrots, quantity: 1, unitPrice: 350 },
    ]);
    await post(order.contractId);
    expect(await onHand(carrots)).toBe(before - 1);

    const next = await draft([{ skuId: carrots, quantity: 1, unitPrice: 350 }]);
    // Two approved features that both take stock for a posted sale cannot
    // work together. Leaving one out is only for a missing approval: here
    // both are refused until the owner turns one off.
    for (const recipe of ['commerce.fulfillment', 'commerce.warehouse-stock'])
      await run({ type: 'enableRecipe', recipe });
    const approved = (await host.packageBindings(owner())).find(
      (b) => b.recipe === SALE,
    )?.settings;
    await host.approvePackageBinding(
      owner(),
      'commerce.warehouse-stock',
      'stock',
      approved,
    );
    const standing = await orders();
    await expect(post(next.contractId)).rejects.toMatchObject({
      details: { code: 'unavailable' },
    });
    await expect(
      op('commerce.warehouse-stock', 'acceptWarehouseSale', {
        operationId: randomUUID(),
        effectiveAt: AT,
        contractId: next.contractId,
      }),
    ).rejects.toMatchObject({ details: { code: 'unavailable' } });
    expect(await orders()).toEqual(standing);
    expect(await onHand(carrots)).toBe(before - 1);
  });
});

describe.skipIf(packed)('sales with no stock feature on', () => {
  it('leaves orders to the record form, as before', async () => {
    const store = new MemoryVersionStore();
    const host = await AppHost.open(tmp('engine-sale-plain-'), {
      store,
      tenantId: TENANT,
      packages: PACKAGES,
      packagesFrom: PACKAGES_FROM,
    });
    try {
      for (const recipe of [
        'profiles.identity',
        'commerce.customers',
        'commerce.sales',
      ])
        await host.execute(
          hostOwner(host, OWNER_ID),
          { type: 'enableRecipe', recipe },
          { author: 'owner', approved: true },
        );
      expect(keptByRecipe(host.def, 'Order')).toBeUndefined();
      for (const action of ['create', 'update'] as const)
        expect(packageWriteProblem(host.def, 'Order', action)).toBeNull();
      expect(
        host
          .packageRecipes()
          .find((r) => r.id === 'commerce.sales')
          ?.models.find((m) => m.name === 'Order'),
      ).toEqual({ name: 'Order', actions: ['create', 'update'] });
    } finally {
      await host.close();
    }
  });
  // Sales and Purchases cannot both be on in PostgreSQL yet (smrt#6699).
  it.skipIf(onPglite)(
    'closes the route orders share with purchase orders once orders are kept',
    async () => {
      const host = await AppHost.open(tmp('engine-sale-route-'), {
        store: new MemoryVersionStore(),
        tenantId: TENANT,
        packages: PACKAGES,
        packagesFrom: PACKAGES_FROM,
      });
      const owner = () => hostOwner(host, OWNER_ID);
      const on = (recipe: string) =>
        host.execute(
          owner(),
          { type: 'enableRecipe', recipe },
          { author: 'owner', approved: true },
        );
      const patch = async () =>
        (
          await host.rest(
            owner(),
            {
              method: 'PATCH',
              url: `/api/${routeFor('Order', host.def.models.Order)}/${randomUUID()}`,
              body: JSON.stringify({ status: 'cancelled' }),
            },
            { approved: true },
          )
        ).status;
      try {
        // Purchases first: its list is the first on the shared route.
        for (const recipe of [
          'profiles.identity',
          'commerce.vendors',
          'commerce.purchases',
          'commerce.customers',
          'commerce.sales',
        ])
          await on(recipe);
        expect(routeFor('PurchaseOrder', host.def.models.PurchaseOrder)).toBe(
          routeFor('Order', host.def.models.Order),
        );
        expect(await patch()).not.toBe(405);
        for (const recipe of [PRODUCTS, STOCK, SALE]) await on(recipe);
        expect(
          packageWriteProblem(host.def, 'PurchaseOrder', 'update'),
        ).toBeNull();
        expect(await patch()).toBe(405);
      } finally {
        await host.close();
      }
    },
    240_000,
  );
});

// The packed worker holds its own copy of core, so a package runs in it only
// from the bundle itself: built here as a product's build does it, with the
// packages' modules as entries of the same bundle (`tools/bundle-worker.mjs
// --packages`). It needs the compiled engine (`dist/`, the package build).
describe.skipIf(onPglite)(
  'a packed worker with the packages in its bundle',
  () => {
    const root = join(dirname(fileURLToPath(import.meta.url)), '../..');
    const built = existsSync(join(root, 'dist/engine/app-worker.js'));
    const outdir = join(root, '.packed-packages', 'worker-bundle');

    it.skipIf(!built && process.env.SMRT_REQUIRE_WORKER_BUNDLE !== '1')(
      'turns on Products, Inventory and Commerce and posts a sale that takes stock',
      async () => {
        execFileSync(
          process.execPath,
          [
            join(root, 'tools/bundle-worker.mjs'),
            '--packages',
            PACKAGES.join(','),
            '--from',
            fileURLToPath(PACKAGES_FROM),
            '--outdir',
            outdir,
          ],
          { cwd: root, stdio: 'pipe' },
        );
        const bundle = JSON.parse(
          readFileSync(join(outdir, 'manifest.json'), 'utf8'),
        ) as {
          outputs: Record<string, string>;
          packages: Record<
            string,
            { version: string; modules: Record<string, string> }
          >;
        };
        expect(Object.keys(bundle.packages).sort()).toEqual(
          [...PACKAGES].sort(),
        );
        for (const pkg of Object.values(bundle.packages))
          for (const output of Object.values(pkg.modules))
            expect(bundle.outputs[output]).toMatch(/^[0-9a-f]{64}$/);

        const host = await AppHost.open(tmp('engine-sale-packed-'), {
          store: new MemoryVersionStore(),
          tenantId: TENANT,
          packages: PACKAGES,
          packagesFrom: PACKAGES_FROM,
          workerUrl: pathToFileURL(join(outdir, 'app-worker.js')),
        });
        const owner = () => hostOwner(host, OWNER_ID);
        const op = (
          recipe: string,
          name: string,
          input: Record<string, unknown>,
        ) =>
          host.packageOperation(owner(), recipe, name, {
            operationId: randomUUID(),
            ...input,
          });
        try {
          expect(host.workerMode.mode).toBe('bundle');
          for (const recipe of RECIPES_ON)
            await host.execute(
              owner(),
              { type: 'enableRecipe', recipe },
              { author: 'owner', approved: true },
            );
          expect(host.def.recipes).toEqual(RECIPES_ON);
          const { skuId } = (await op(PRODUCTS, 'setupStockProduct', {
            name: 'Carrots',
          })) as { skuId: string };
          const { id: locationId } = (await op(STOCK, 'setupLocation', {
            name: 'Market stall',
          })) as { id: string };
          await op(STOCK, 'postReceipt', { skuId, locationId, qty: 10 });
          const person = await host.create(owner(), 'Profile', { name: 'Ada' });
          const customer = await host.create(owner(), 'Customer', {
            profileId: person.id,
          });
          await host.approvePackageBinding(owner(), SALE, 'stock', {
            locationId,
            skuUnits: { [skuId]: 'bunch' },
          });
          const { receipt } = (await op(SALE, 'createDraftOrder', {
            effectiveAt: AT,
            currency: 'CAD',
            customerId: customer.id,
            lines: [{ skuId, quantity: 2, unitPrice: 350 }],
          })) as { receipt: { contractId: string } };
          await op(SALE, 'postMarketSale', {
            effectiveAt: AT,
            contractId: receipt.contractId,
          });
          // Commerce called Inventory inside one worker with one registry.
          expect(
            Number(
              (await host.list(owner(), 'StockLevel')).find(
                (l) => l.skuId === skuId && l.state === 'available',
              )?.qty,
            ),
          ).toBe(8);
          expect(
            (await host.list(owner(), 'Order')).map((o) => o.status),
          ).toEqual(['accepted']);
          // The kept list is kept in the packed worker too.
          await expect(
            host.update(owner(), 'Order', receipt.contractId, {
              status: 'cancelled',
            }),
          ).rejects.toThrow(/kept by its package/);
        } finally {
          await host.close();
        }
      },
      300_000,
    );

    it.skipIf(!bundledWorkerUrl())(
      'still refuses a package the bundle does not hold',
      async () => {
        const host = await AppHost.open(tmp('engine-sale-unpacked-'), {
          store: new MemoryVersionStore(),
          tenantId: TENANT,
          packages: PACKAGES,
          packagesFrom: PACKAGES_FROM,
          workerUrl: bundledWorkerUrl() as URL,
        });
        try {
          await expect(
            host.execute(
              hostOwner(host, OWNER_ID),
              { type: 'enableRecipe', recipe: PRODUCTS },
              { author: 'owner', approved: true },
            ),
          ).rejects.toThrow(/cannot run in this packed build/);
        } finally {
          await host.close();
        }
      },
      120_000,
    );
  },
);
