// Several package operations run as one transaction (#6692): all of them are
// saved or none is. Runs on SQLite (the default config) and on brokered
// PGlite (`pnpm test:pglite`).
import { randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { hostOwner } from '../test/engine-principal.ts';
import { harnessDatabase } from './db/harness.ts';
import { PACKAGE_OPERATIONS_TABLE } from './db/package-operations.ts';
import { PermissionDeniedError } from './errors.ts';
import {
  AppHost,
  type Command,
  enginePrincipal,
  exportUserApp,
  MAX_PACKAGE_BATCH,
  MemoryVersionStore,
  type PackageOperationStep,
} from './index.ts';
import { onPglite } from './pglite-env.ts';

const PACKAGES = [
  '@happyvertical/smrt-products',
  '@happyvertical/smrt-inventory',
];
const CATALOGUE = 'products.simple';
const STOCK = 'inventory.stock';
const TENANT = '00000000-0000-4000-8000-0000000000e8';
const OWNER_ID = '00000000-0000-4000-8000-00000000c001';
const STAFF_ID = '00000000-0000-4000-8000-00000000c002';
// The packed worker cannot load a package yet (`package-recipes.test.ts`).
const packed = process.env.SMRT_APP_SHELL_WORKER === 'bundle';

const dirs: string[] = [];
afterAll(() => {
  for (const dir of dirs) rmSync(dir, { recursive: true, force: true });
});

describe.skipIf(packed)('a batch of package operations', () => {
  let host: AppHost;
  const store = new MemoryVersionStore();
  const dir = mkdtempSync(join(tmpdir(), 'engine-package-batch-'));
  dirs.push(dir);
  const owner = () => hostOwner(host, OWNER_ID);
  const staff = (permissions: string[]) =>
    enginePrincipal({
      kind: 'user',
      tenantId: TENANT,
      userId: STAFF_ID,
      permissions,
    });

  /** Who ran what, read the way it leaves the app: from a backup. */
  const ran = async () => {
    const db = onPglite ? await harnessDatabase(dir) : undefined;
    try {
      const bundle = await exportUserApp({
        dataDir: dir,
        versions: await store.list(),
        ...(db ? { database: db.config } : {}),
      });
      return (bundle.tables.find((t) => t.name === PACKAGE_OPERATIONS_TABLE)
        ?.rows ?? []) as Array<Record<string, unknown>>;
    } finally {
      await db?.release?.();
    }
  };
  /** Everything the packages hold that a batch here could have written. */
  const counts = async () => ({
    products: (await host.list(owner(), 'Product')).length,
    places: (await host.list(owner(), 'InventoryLocation')).length,
    movements: (await host.list(owner(), 'StockMovement')).length,
    levels: (await host.list(owner(), 'StockLevel')).length,
    ran: (await ran()).length,
  });

  /** A product, a place, and the product's opening stock at that place. */
  const opening = (
    name: string,
    qty: unknown,
    place = 'Shop',
  ): PackageOperationStep[] => [
    {
      recipe: CATALOGUE,
      operation: 'setupStockProduct',
      input: { operationId: randomUUID(), name },
    },
    {
      recipe: STOCK,
      operation: 'setupLocation',
      input: { operationId: randomUUID(), name: place, mode: 'named' },
    },
    {
      recipe: STOCK,
      operation: 'postReceipt',
      input: { operationId: randomUUID(), qty },
      from: {
        skuId: { step: 0, result: 'skuId' },
        locationId: { step: 1, result: 'id' },
      },
    },
  ];

  beforeAll(async () => {
    host = await AppHost.open(dir, {
      store,
      tenantId: TENANT,
      packages: PACKAGES,
    });
    const run = (command: Command) =>
      host.execute(owner(), command, { author: 'owner', approved: true });
    await run({ type: 'enableRecipe', recipe: CATALOGUE });
    await run({ type: 'enableRecipe', recipe: STOCK });
  }, 120_000);
  afterAll(async () => {
    await host?.close();
  });

  it('saves every step, feeding a later one what an earlier one answered', async () => {
    const before = await counts();
    const steps = opening('Mug', 10);
    const result = await host.packageOperationBatch(owner(), steps);
    if (!result.ok) throw new Error(result.message);
    const [product, place, receipt] = result.results as Array<
      Record<string, unknown>
    >;
    expect(product).toMatchObject({ name: 'Mug', skuId: expect.any(String) });
    expect(place).toMatchObject({ name: 'Shop', id: expect.any(String) });
    expect(receipt).toMatchObject({ movementId: expect.any(String) });

    const level = (await host.list(owner(), 'StockLevel')).find(
      (l) => l.skuId === product.skuId,
    );
    expect(level).toMatchObject({ locationId: place.id });
    expect(Number(level?.qty)).toBe(10);
    // The person is named once for each step, as for one operation.
    const after = await counts();
    expect(after).toMatchObject({
      products: before.products + 1,
      places: before.places + 1,
      movements: before.movements + 1,
      ran: before.ran + 3,
    });
    expect(
      (await ran())
        .filter((r) =>
          steps.some((s) => s.input?.operationId === r.operation_id),
        )
        .map((r) => [r.recipe_id, r.operation, r.user_id]),
    ).toEqual([
      [CATALOGUE, 'setupStockProduct', OWNER_ID],
      [STOCK, 'setupLocation', OWNER_ID],
      [STOCK, 'postReceipt', OWNER_ID],
    ]);

    // The same batch again is a replay of every step: nothing is added.
    const again = await host.packageOperationBatch(owner(), steps);
    expect(again).toMatchObject({ ok: true });
    expect(await counts()).toEqual(after);
  }, 120_000);

  it('saves nothing when its package refuses a step, and says which and why', async () => {
    const before = await counts();
    // Two good products, then one whose count the stock package refuses.
    const steps = [
      ...opening('Bowl', 5, 'Stall'),
      ...opening('Jug', 2, 'Stall'),
      ...opening('Vase', -5, 'Stall'),
    ];
    const result = await host.packageOperationBatch(owner(), steps);
    expect(result).toEqual({
      ok: false,
      step: 8,
      message: 'Stock quantity must be a positive finite number',
      // The package's own code for the refusal, as for one operation.
      code: 'invalid',
    });
    // Not the two good products, not the new place, nobody named.
    expect(await counts()).toEqual(before);
    expect(
      (await host.list(owner(), 'Product')).map((p) => p.name),
    ).not.toContain('Bowl');

    // Put right, the very same requests are all saved, once.
    (steps[8].input as Record<string, unknown>).qty = 5;
    expect(await host.packageOperationBatch(owner(), steps)).toMatchObject({
      ok: true,
    });
    expect(await counts()).toMatchObject({
      products: before.products + 3,
      places: before.places + 1,
      movements: before.movements + 3,
      ran: before.ran + 9,
    });
  }, 120_000);

  it('answers a step that cannot be asked for, and saves nothing of the batch', async () => {
    const before = await counts();
    const good = opening('Plate', 1);
    const refused = async (last: PackageOperationStep) =>
      host.packageOperationBatch(owner(), [...good, last]);

    // An operation this app does not offer is refused as one alone is.
    await expect(
      refused({ recipe: STOCK, operation: 'burnItDown', input: {} }),
    ).rejects.toBeInstanceOf(PermissionDeniedError);
    // An answer that is not there, a later step, and its own.
    for (const from of [
      { skuId: { step: 0, result: 'nothing' } },
      { skuId: { step: 5, result: 'skuId' } },
      { skuId: { step: 3, result: 'skuId' } },
      { skuId: { step: -1, result: 'skuId' } },
      { skuId: { step: 0, result: '__proto__' } },
    ])
      expect(
        await refused({
          recipe: STOCK,
          operation: 'postReceipt',
          input: { operationId: randomUUID(), qty: 1 },
          from,
        }),
      ).toEqual({
        ok: false,
        step: 3,
        message: expect.stringMatching(/Action 4 reads/),
      });
    // A result that is not a name, and answers read into a list.
    for (const last of [
      { from: { skuId: { step: 0, result: { toString: null } } } },
      { from: { skuId: { step: 0 } } },
    ])
      expect(
        await refused({
          recipe: STOCK,
          operation: 'postReceipt',
          input: { operationId: randomUUID(), qty: 1 },
          ...last,
        } as unknown as PackageOperationStep),
      ).toMatchObject({
        ok: false,
        step: 3,
        message: expect.stringMatching(/^Action 4 reads/),
      });
    // An input the package does not take is refused by the package, whatever
    // its name: it is never quietly dropped.
    expect(
      await refused({
        recipe: STOCK,
        operation: 'postReceipt',
        input: { operationId: randomUUID(), qty: 1 },
        from: JSON.parse(
          '{"skuId":{"step":0,"result":"skuId"},"locationId":{"step":1,"result":"id"},"__proto__":{"step":0,"result":"skuId"}}',
        ),
      }),
    ).toMatchObject({ ok: false, step: 3 });
    expect(Object.hasOwn(Object.prototype, 'skuId')).toBe(false);
    // Turned away by the host before anything is sent to the app: inputs and
    // answers that are not given by name, as a plain object. Sending would
    // strip what kind of thing they were.
    class Place {
      operationId = randomUUID();
      name = 'Loft';
      mode = 'named';
    }
    for (const last of [
      { input: [] },
      { input: new Map() },
      { input: new Place() },
      { input: new Place(), from: {} },
      { from: [{ step: 0, result: 'skuId' }] },
      { from: new Map([['skuId', { step: 0, result: 'skuId' }]]) },
      { from: { skuId: null } },
      { recipe: 7 },
    ])
      await expect(
        refused({
          recipe: STOCK,
          operation: 'setupLocation',
          input: { operationId: randomUUID(), name: 'Loft', mode: 'named' },
          ...last,
        } as unknown as PackageOperationStep),
      ).rejects.toMatchObject({
        code: 'invalid',
        message: expect.stringMatching(/^Action 4 must /),
      });
    // A gap in the list of steps, and a step that is no step.
    const gapped = [...good];
    gapped.length = 5;
    await expect(host.packageOperationBatch(owner(), gapped)).rejects.toThrow(
      /^Action 4 must name its package/,
    );
    // A list longer than a batch may be is not read: the first step of this
    // one cannot be, and nobody finds out.
    const long = new Array(MAX_PACKAGE_BATCH + 1).fill(good[0]);
    Object.defineProperty(long, 0, {
      get: () => {
        throw new Error('the list was read');
      },
    });
    await expect(host.packageOperationBatch(owner(), long)).rejects.toThrow(
      /^Give between 1 and 20000 actions/,
    );
    expect(await counts()).toEqual(before);
  }, 120_000);

  it('asks of every step what one operation is asked', async () => {
    const before = await counts();
    const steps = opening('Cup', 3);

    // May receive stock, may not add a product: the whole batch is refused.
    await expect(
      host.packageOperationBatch(staff(['inventory.stock.receive']), steps),
    ).rejects.toBeInstanceOf(PermissionDeniedError);
    // The step that is not allowed comes last: the allowed one before it
    // ran, and is undone.
    const place = (await host.packageOperations(owner())).find(
      (o) => o.name === 'setupLocation',
    );
    await expect(
      host.packageOperationBatch(staff([String(place?.permission)]), [
        {
          recipe: STOCK,
          operation: 'setupLocation',
          input: { operationId: randomUUID(), name: 'Attic', mode: 'named' },
        },
        steps[0],
      ]),
    ).rejects.toBeInstanceOf(PermissionDeniedError);
    await expect(
      host.packageOperationBatch(
        enginePrincipal({ kind: 'guest', tenantId: TENANT, permissions: [] }),
        steps,
      ),
    ).rejects.toBeInstanceOf(PermissionDeniedError);
    // A package that is not on in this app, anywhere in the batch.
    await expect(
      host.packageOperationBatch(owner(), [
        ...steps,
        { recipe: 'products.clothing', operation: 'setupStockProduct' },
      ]),
    ).rejects.toBeInstanceOf(PermissionDeniedError);
    // Nothing to run, and not a list.
    await expect(host.packageOperationBatch(owner(), [])).rejects.toThrow(
      /^Give between 1 and 20000 actions/,
    );
    await expect(
      host.packageOperationBatch(
        owner(),
        'all of it' as unknown as PackageOperationStep[],
      ),
    ).rejects.toThrow(/^Give between 1 and 20000 actions/);
    expect(await counts()).toEqual(before);
  }, 120_000);

  it('waits while changes to the app are waiting', async () => {
    const before = await counts();
    host.setFrozen(true);
    try {
      await expect(
        host.packageOperationBatch(owner(), opening('Spoon', 1)),
      ).rejects.toMatchObject({ code: 'changes_waiting' });
    } finally {
      host.setFrozen(false);
    }
    expect(await counts()).toEqual(before);
  }, 120_000);
});

describe.skipIf(packed)('a batch in an app with limits, and a long one', () => {
  const open = async (
    name: string,
    appLimits?: { maxRowsPerModel: number },
  ) => {
    const dir = mkdtempSync(join(tmpdir(), name));
    dirs.push(dir);
    const host = await AppHost.open(dir, {
      store: new MemoryVersionStore(),
      tenantId: TENANT,
      packages: PACKAGES,
      ...(appLimits ? { appLimits } : {}),
    });
    const owner = () => hostOwner(host, OWNER_ID);
    for (const recipe of [CATALOGUE, STOCK])
      await host.execute(
        owner(),
        { type: 'enableRecipe', recipe },
        { author: 'owner', approved: true },
      );
    return { host, owner };
  };
  const product = (name: string): PackageOperationStep => ({
    recipe: CATALOGUE,
    operation: 'setupStockProduct',
    input: { operationId: randomUUID(), name },
  });

  it("is taken back whole by the app's limits, as nobody's step", async () => {
    const { host, owner } = await open('engine-package-batch-capped-', {
      maxRowsPerModel: 1,
    });
    try {
      // Each product fits alone; the two together are over the limit.
      await expect(
        host.packageOperationBatch(owner(), [product('Mug'), product('Bowl')]),
      ).rejects.toThrow(/allowed per model/);
      expect(await host.list(owner(), 'Product')).toEqual([]);
      expect(
        await host.packageOperationBatch(owner(), [product('Mug')]),
      ).toMatchObject({ ok: true });
      expect(await host.list(owner(), 'Product')).toHaveLength(1);
    } finally {
      await host.close();
    }
  }, 120_000);

  it('runs a few thousand steps in one go', async () => {
    const { host, owner } = await open('engine-package-batch-long-');
    try {
      const products = 1000;
      const steps: PackageOperationStep[] = [
        {
          recipe: STOCK,
          operation: 'setupLocation',
          input: { operationId: randomUUID(), name: 'Shop', mode: 'named' },
        },
      ];
      for (let i = 0; i < products; i++) {
        steps.push(product(`Item ${i}`), {
          recipe: STOCK,
          operation: 'postReceipt',
          input: { operationId: randomUUID(), qty: i + 1 },
          from: {
            skuId: { step: steps.length, result: 'skuId' },
            locationId: { step: 0, result: 'id' },
          },
        });
      }
      const result = await host.packageOperationBatch(owner(), steps);
      expect(result).toMatchObject({ ok: true });
      const levels = await host.list(owner(), 'StockLevel', products + 1);
      expect(levels).toHaveLength(products);
      expect(levels.reduce((sum, l) => sum + Number(l.qty), 0)).toBe(
        (products * (products + 1)) / 2,
      );
    } finally {
      await host.close();
    }
  }, 300_000);
});
