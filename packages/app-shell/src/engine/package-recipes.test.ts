// An app turns on a SMRT package and runs its operations (#6516). The engine
// reads the packages' manifests; nothing in it is written for them. Runs on
// SQLite (the default config) and on brokered PGlite (`pnpm test:pglite`).
import { randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { hostOwner } from '../test/engine-principal.ts';
import { harnessDatabase } from './db/harness.ts';
import { PACKAGE_OPERATIONS_TABLE } from './db/package-operations.ts';
import { NoPrincipalError, PermissionDeniedError } from './errors.ts';
import {
  AppHost,
  type Command,
  enginePrincipal,
  exportUserApp,
  importUserApp,
  installRecipePackages,
  MemoryVersionStore,
  type Template,
} from './index.ts';
import { slugFor } from './permissions.ts';
import { onPglite } from './pglite-env.ts';
import {
  type EnginePrincipal,
  mintSystemPrincipal,
  OWNER_SLUG,
} from './principal.ts';
import { RECIPES } from './recipe-catalog.ts';
import { bundledWorkerUrl } from './worker-select.ts';

const PACKAGES = [
  '@happyvertical/smrt-products',
  '@happyvertical/smrt-inventory',
];
const STOCK = 'inventory.stock';
const TENANT = '00000000-0000-4000-8000-0000000000c6';
const OWNER_ID = '00000000-0000-4000-8000-00000000a001';
const STAFF_ID = '00000000-0000-4000-8000-00000000a002';
// `pnpm test:bundled-worker` runs this suite in the package's own packed
// worker, whose bundle holds no package: there only the refusal below applies
// (a bundle built with the packages is tested in package-sale.test.ts).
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

/**
 * The engine's record of who ran which package operation, read the way it
 * leaves the app: from a backup, on either database.
 */
async function ranIn(dataDir: string, store: MemoryVersionStore) {
  const db = onPglite ? await harnessDatabase(dataDir) : undefined;
  try {
    const bundle = await exportUserApp({
      dataDir,
      versions: await store.list(),
      ...(db ? { database: db.config } : {}),
    });
    return (bundle.tables.find((t) => t.name === PACKAGE_OPERATIONS_TABLE)
      ?.rows ?? []) as Array<Record<string, unknown>>;
  } finally {
    await db?.release?.();
  }
}

describe.skipIf(packed)('an app with a package turned on', () => {
  let host: AppHost;
  const store = new MemoryVersionStore();
  const dir = tmp('engine-packages-');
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
  const stock = (operation: string, input: Record<string, unknown>) =>
    host.packageOperation(owner(), STOCK, operation, {
      operationId: randomUUID(),
      ...input,
    });
  const level = async (skuId: string) =>
    (await host.list(owner(), 'StockLevel')).find((l) => l.skuId === skuId);

  let skuId = '';
  let locationId = '';

  beforeAll(async () => {
    host = await AppHost.open(dir, {
      store,
      tenantId: TENANT,
      packages: PACKAGES,
    });
    // A list the agent made, before any package.
    await run({
      type: 'defineModel',
      name: 'Supplier',
      fields: { name: { type: 'text', required: true } },
    });
    await host.create(owner(), 'Supplier', { name: 'Clay & Co' });
    await run({ type: 'enableRecipe', recipe: 'products.clothing' });
    await run({ type: 'enableRecipe', recipe: STOCK });
    const product = await host.create(owner(), 'Product', { name: 'Mug' });
    const sku = await host.create(owner(), 'Sku', {
      productId: product.id,
      code: 'MUG-1',
      name: 'Mug, blue',
    });
    skuId = String(sku.id);
  }, 120_000);
  afterAll(async () => {
    await host?.close();
  });

  it('turns the package on beside the list the agent made', async () => {
    expect(host.def.recipes).toEqual(['products.clothing', STOCK]);
    expect(Object.keys(host.def.models).sort()).toEqual([
      'InventoryLocation',
      'Product',
      'ProductVariant',
      'Sku',
      'StockLevel',
      'StockMovement',
      'Supplier',
    ]);
    // Each package model is an app model on the shipped one, its table shared.
    expect(host.def.models.StockLevel.extends).toBe(
      '@happyvertical/smrt-inventory:StockLevel',
    );
    expect(await host.list(owner(), 'Supplier')).toHaveLength(1);
    expect(await host.list(owner(), 'StockLevel')).toEqual([]);
  });

  it('names what a recipe needs instead of picking it', async () => {
    const other = await AppHost.open(tmp('engine-packages-needs-'), {
      store: new MemoryVersionStore(),
      tenantId: TENANT,
      packages: PACKAGES,
    });
    try {
      // Which kind of catalogue is the person's choice.
      await expect(
        other.execute(
          hostOwner(other, OWNER_ID),
          { type: 'enableRecipe', recipe: STOCK },
          { author: 'owner', approved: true },
        ),
      ).rejects.toThrow(
        /needs one of these turned on first: .*'products\.simple'.*'products\.clothing'/,
      );
      expect(other.def.recipes).toEqual([]);
      expect(other.def.models).toEqual({});
    } finally {
      await other.close();
    }
  }, 120_000);

  it('receives stock through the package and reads the level back', async () => {
    const location = (await stock('setupLocation', { name: 'Shop' })) as {
      id: string;
    };
    locationId = location.id;
    expect(locationId).toEqual(expect.any(String));
    expect(await host.list(owner(), 'InventoryLocation')).toMatchObject([
      { id: locationId, name: 'Shop' },
    ]);

    const operationId = randomUUID();
    const input = { operationId, skuId, locationId, qty: 5 };
    const receipt = (await host.packageOperation(
      owner(),
      STOCK,
      'postReceipt',
      input,
    )) as { movementId: string };
    expect(receipt.movementId).toEqual(expect.any(String));

    expect(Number((await level(skuId))?.qty)).toBe(5);
    const movements = await host.list(owner(), 'StockMovement');
    expect(movements).toHaveLength(1);
    // The engine has no Profile row for a user, and never passes a user id
    // off as one: the movement carries none, whatever the payload says.
    expect(movements[0].actorProfileId).toBeNull();

    // The same request again is the package's own replay: nothing is added.
    await expect(
      host.packageOperation(owner(), STOCK, 'postReceipt', input),
    ).resolves.toMatchObject({ movementId: receipt.movementId });
    expect(Number((await level(skuId))?.qty)).toBe(5);
    expect(await host.list(owner(), 'StockMovement')).toHaveLength(1);
  });

  it('is refused what the package refuses, and nothing is written', async () => {
    await expect(
      stock('postIssue', { skuId, locationId, qty: 9 }),
    ).rejects.toThrow(/Insufficient stock/);
    await expect(
      stock('postReceipt', { skuId: randomUUID(), locationId, qty: 1 }),
    ).rejects.toThrow(/unavailable in this tenant/);
    await expect(
      stock('postReceipt', { skuId, locationId, qty: 'many' }),
    ).rejects.toThrow(/input\.qty must be number/);
    await expect(
      stock('postReceipt', { skuId, locationId, qty: 1, actorProfileId: 'x' }),
    ).rejects.toThrow(/input/);
    expect(Number((await level(skuId))?.qty)).toBe(5);
    expect(await host.list(owner(), 'StockMovement')).toHaveLength(1);

    await stock('postIssue', { skuId, locationId, qty: 2 });
    expect(Number((await level(skuId))?.qty)).toBe(3);
  });

  it('keeps a package list to the package on every other way in', async () => {
    const kept = /kept by its package/;
    const current = await level(skuId);
    const id = String(current?.id);
    await expect(
      host.create(owner(), 'StockLevel', { skuId, locationId, qty: 99 }),
    ).rejects.toThrow(kept);
    await expect(
      host.update(owner(), 'StockLevel', id, { qty: 99 }),
    ).rejects.toThrow(kept);
    await expect(host.remove(owner(), 'StockLevel', id)).rejects.toThrow(kept);
    await expect(
      host.callAppTool(
        owner(),
        'stocklevel_create',
        { skuId, locationId },
        { approved: true },
      ),
    ).rejects.toThrow(kept);
    const posted = await host.rest(owner(), {
      method: 'POST',
      url: '/api/inventory_stock_levels',
      body: JSON.stringify({ skuId, locationId, qty: 99 }),
    });
    expect(posted.status).toBe(405);
    await expect(
      run({
        type: 'loadRecords',
        model: 'StockMovement',
        mode: 'insert',
        rows: [{ skuId, locationId, qty: 99 }],
      }),
    ).rejects.toThrow(kept);
    await expect(
      run({
        type: 'mergeRecords',
        model: 'StockLevel',
        keep: id,
        merge: [randomUUID()],
      }),
    ).rejects.toThrow(kept);

    // A method is the agent's code: its writes go the same way.
    await run({
      type: 'addMethod',
      model: 'Supplier',
      name: 'fakeStock',
      method: {
        description: 'try to write a level',
        code: `app.create('StockLevel', { skuId: params.sku, locationId: params.at, qty: 99 }); return 1;`,
        params: {
          sku: { type: 'text', required: true },
          at: { type: 'text', required: true },
        },
      },
    } as Command);
    await expect(
      host.runMethod(owner(), 'Supplier', 'fakeStock', null, {
        sku: skuId,
        at: locationId,
      }),
    ).rejects.toThrow(kept);

    expect(Number((await level(skuId))?.qty)).toBe(3);
    expect(await host.list(owner(), 'StockLevel')).toHaveLength(1);
  });

  it('refuses an update that names no field on a list the package keeps', async () => {
    const [movement] = await host.list(owner(), 'StockMovement');
    await expect(
      host.update(owner(), 'StockMovement', String(movement.id), {}),
    ).rejects.toThrow(/kept by its package/);
  });

  it('lets the agent add a field to a package list and fill it in', async () => {
    await run({
      type: 'addField',
      model: 'StockLevel',
      field: 'note',
      definition: { type: 'text' },
    });
    const id = String((await level(skuId))?.id);
    await host.update(owner(), 'StockLevel', id, { note: 'count on Friday' });
    // The package's own columns stay the package's.
    const kept = /kept by its package/;
    await expect(
      host.update(owner(), 'StockLevel', id, { note: 'x', qty: 99 }),
    ).rejects.toThrow(kept);
    // The generated tools and REST routes are the surface the package
    // declared (list and get): they change nothing, the new field included.
    await expect(
      host.callAppTool(owner(), 'stocklevel_update', { id, note: 'x' }),
    ).rejects.toThrow(kept);
    for (const method of ['PATCH', 'PUT'])
      expect(
        (
          await host.rest(owner(), {
            method,
            url: `/api/inventory_stock_levels/${id}`,
            body: JSON.stringify({ note: 'x' }),
          })
        ).status,
      ).toBe(405);

    // The package still writes the same row the app added a field to.
    await stock('postReceipt', { skuId, locationId, qty: 4 });
    const now = await level(skuId);
    expect(Number(now?.qty)).toBe(7);
    expect(now?.note).toBe('count on Friday');
    expect(now?.id).toBe(id);
  });

  it('lets a person read a package list with the list permission, and no other list', async () => {
    const reader = staff([slugFor(host.def, 'StockLevel', 'list')]);
    const get = (path: string) =>
      host.rest(reader, { method: 'GET', url: `/api/${path}` });
    const levels = await get('inventory_stock_levels');
    expect(levels.status).toBe(200);
    expect(JSON.stringify(levels)).toContain(skuId);
    expect(
      JSON.stringify(await host.callAppTool(reader, 'stocklevel_list', {})),
    ).toContain(skuId);

    const denied = PermissionDeniedError;
    await expect(get('inventory_stock_movements')).rejects.toBeInstanceOf(
      denied,
    );
    await expect(
      host.callAppTool(reader, 'stockmovement_list', {}),
    ).rejects.toBeInstanceOf(denied);
    // The owner reads the same way.
    expect(
      await host.rest(owner(), {
        method: 'GET',
        url: '/api/inventory_stock_movements',
      }),
    ).toMatchObject({ status: 200 });
  });

  it('lets a person add to a package list with the create permission only', async () => {
    const add = (action: string, code: string) =>
      host.rest(staff([slugFor(host.def, 'InventoryLocation', action)]), {
        method: 'POST',
        url: '/api/inventory_locations',
        body: JSON.stringify({ name: code, code }),
      });
    expect((await add('create', 'YARD')).status).toBe(201);
    expect((await add('list', 'ATTIC')).status).toBe(403);
  });

  it('asks for the permission of the operation', async () => {
    const receive = { skuId, locationId, qty: 1 };
    const post = (permissions: string[], operation = 'postReceipt') =>
      host.packageOperation(staff(permissions), STOCK, operation, {
        operationId: randomUUID(),
        ...receive,
      });
    // Reading the list is not leave to post to it.
    await expect(
      post([slugFor(host.def, 'StockLevel', 'list')]),
    ).rejects.toBeInstanceOf(PermissionDeniedError);
    // One operation's permission is not another's.
    await expect(
      post(['inventory.stock.receive'], 'postIssue'),
    ).rejects.toBeInstanceOf(PermissionDeniedError);
    // An unknown operation answers the same way.
    await expect(
      host.packageOperation(owner(), STOCK, 'dropEverything', {}),
    ).rejects.toBeInstanceOf(PermissionDeniedError);
    expect(Number((await level(skuId))?.qty)).toBe(7);

    // The operation's own permission is enough here. On a PostgreSQL server
    // with the app's roles, the rows have rights of their own that this
    // permission does not carry yet (#6517): there only the owner posts.
    await expect(post(['inventory.stock.receive'])).resolves.toMatchObject({
      movementId: expect.any(String),
    });
    expect(Number((await level(skuId))?.qty)).toBe(8);
  });

  it('names the signed-in user whose request ran, once for each user, and nobody for a refused one', async () => {
    const receive = ['inventory.stock.receive'];
    const input = { operationId: randomUUID(), skuId, locationId, qty: 1 };
    const post = (
      as = staff(receive),
      request: Record<string, unknown> = input,
    ) => host.packageOperation(as, STOCK, 'postReceipt', request);
    const mine = async (operationId = input.operationId) =>
      (await ranIn(dir, store)).filter((r) => r.operation_id === operationId);
    const all = async () => (await ranIn(dir, store)).length;

    // Every operation so far left one row; none of them holds a Profile.
    const before = await all();
    expect(before).toBeGreaterThan(0);
    expect((await ranIn(dir, store)).map((r) => r.profile_id)).toEqual(
      Array.from({ length: before }, () => null),
    );

    // Refused by the engine, by the package's schema and by the package's
    // own rule: nothing was written, so nobody is named.
    await expect(
      host.packageOperation(staff([]), STOCK, 'postReceipt', input),
    ).rejects.toBeInstanceOf(PermissionDeniedError);
    await expect(
      post(staff(receive), { ...input, qty: 'many' }),
    ).rejects.toThrow(/input\.qty must be number/);
    await expect(
      post(staff(receive), { ...input, skuId: randomUUID() }),
    ).rejects.toThrow(/unavailable in this tenant/);
    expect(await mine()).toEqual([]);
    expect(await all()).toBe(before);

    // It ran: one row, with the user the engine trusted, not the owner.
    await expect(post()).resolves.toMatchObject({
      movementId: expect.any(String),
    });
    const rows = await mine();
    expect(rows).toEqual([
      expect.objectContaining({
        recipe_id: STOCK,
        operation: 'postReceipt',
        operation_id: input.operationId,
        user_id: STAFF_ID,
        profile_id: null,
        app_id: 'generated-app',
        // A backup never names the app's tenant.
        tenant_id: null,
      }),
    ]);
    expect(String(rows[0].occurred_at)).toMatch(
      /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/,
    );
    expect(await all()).toBe(before + 1);

    // The same request again is the package's replay: no second row.
    await expect(post()).resolves.toMatchObject({
      movementId: expect.any(String),
    });
    expect(await mine()).toEqual(rows);
    expect(await all()).toBe(before + 1);

    // The owner's own operation names the owner.
    const own = randomUUID();
    await post(owner(), { ...input, operationId: own });
    expect(await mine(own)).toMatchObject([{ user_id: OWNER_ID }]);

    // Another user replaying the first request: Inventory keeps one receipt
    // per request, so nothing is written, and the engine cannot know that.
    // The owner's request ran, so it is recorded; the first row stays first.
    const movements = (await host.list(owner(), 'StockMovement')).length;
    await expect(post(owner())).resolves.toMatchObject({
      movementId: expect.any(String),
    });
    expect(await host.list(owner(), 'StockMovement')).toHaveLength(movements);
    expect((await mine()).map((r) => r.user_id).sort()).toEqual(
      [STAFF_ID, OWNER_ID].sort(),
    );
  }, 120_000);

  it('refuses a guest, another tenant and a package that is not on', async () => {
    const input = { operationId: randomUUID(), skuId, locationId, qty: 1 };
    const before = Number((await level(skuId))?.qty);
    await expect(
      host.packageOperation(
        enginePrincipal({
          kind: 'guest',
          tenantId: TENANT,
          permissions: ['inventory.stock.receive'],
        }),
        STOCK,
        'postReceipt',
        input,
      ),
    ).rejects.toBeInstanceOf(PermissionDeniedError);
    await expect(
      host.packageOperation(
        enginePrincipal({
          kind: 'user',
          tenantId: '00000000-0000-4000-8000-0000000000c7',
          userId: OWNER_ID,
          permissions: ['inventory.stock.receive'],
        }),
        STOCK,
        'postReceipt',
        input,
      ),
    ).rejects.toThrow();
    await expect(
      host.packageOperation(owner(), 'products.ingredients', 'anything', {}),
    ).rejects.toBeInstanceOf(PermissionDeniedError);
    expect(Number((await level(skuId))?.qty)).toBe(before);
  });

  it('asks the package for nobody: a caller who is not a signed-in person is refused first', async () => {
    const input = { operationId: randomUUID(), skuId, locationId, qty: 1 };
    const before = (await host.list(owner(), 'StockMovement')).length;
    const post = (who: unknown) =>
      host.packageOperation(
        who as EnginePrincipal,
        STOCK,
        'postReceipt',
        input,
      );
    // No caller at all, something that only looks like one, and the engine's
    // own system principal: none of them is a person.
    // The engine refuses each itself, before the package is asked anything.
    await expect(post(undefined)).rejects.toBeInstanceOf(NoPrincipalError);
    await expect(
      post({
        kind: 'user',
        tenantId: TENANT,
        userId: OWNER_ID,
        authenticated: true,
        permissions: [OWNER_SLUG],
        allowCrossTenant: false,
        superAdminBypass: false,
      }),
    ).rejects.toBeInstanceOf(NoPrincipalError);
    await expect(post(mintSystemPrincipal(TENANT))).rejects.toThrow(
      /a signed-in user is needed/,
    );
    // A user principal cannot even be made without a user id.
    expect(() =>
      enginePrincipal({ kind: 'user', tenantId: TENANT, userId: null }),
    ).toThrow(/needs a userId/);
    expect(await host.list(owner(), 'StockMovement')).toHaveLength(before);
  });

  it('lists the operations a caller may run', async () => {
    const all = await host.packageOperations(owner());
    expect(all.map((o) => o.name)).toEqual([
      'setupLocation',
      'postReceipt',
      'postCorrection',
      'postIssue',
      'postReservation',
      'postFulfillment',
    ]);
    expect(all[1]).toMatchObject({
      recipe: STOCK,
      tool: 'inventory_stock_receive',
      permission: 'inventory.stock.receive',
      effect: 'write',
    });
    const some = await host.packageOperations(
      staff(['inventory.stock.receive']),
    );
    expect(some.map((o) => o.name)).toEqual(['postReceipt']);
  });

  it('waits while changes to the app are waiting', async () => {
    const before = Number((await level(skuId))?.qty);
    host.setFrozen(true);
    try {
      await expect(
        stock('postReceipt', { skuId, locationId, qty: 1 }),
      ).rejects.toMatchObject({ code: 'changes_waiting' });
      // Looking is still allowed.
      expect(await host.packageOperations(owner())).toHaveLength(6);
    } finally {
      host.setFrozen(false);
    }
    expect(Number((await level(skuId))?.qty)).toBe(before);
  });

  it('keeps a template from carrying or writing what a package keeps', async () => {
    await expect(
      run({ type: 'exportTemplate', includeRecords: true }),
    ).rejects.toThrow(/Use an app backup to keep StockLevel/);
    // The shape alone still travels.
    const shape = (await run({ type: 'exportTemplate' })) as Template;
    const other = await AppHost.open(tmp('engine-packages-template-'), {
      store: new MemoryVersionStore(),
      tenantId: TENANT,
      packages: PACKAGES,
    });
    const asOwner = (command: Command) =>
      other.execute(hostOwner(other, OWNER_ID), command, {
        author: 'owner',
        approved: true,
      });
    try {
      await expect(
        asOwner({
          type: 'importTemplate',
          data: {
            ...shape,
            records: { StockLevel: [{ skuId, locationId, qty: 99 }] },
          },
        }),
      ).rejects.toThrow(/A template cannot write StockLevel/);
      await asOwner({ type: 'importTemplate', data: shape });
      expect(other.def.recipes).toEqual(host.def.recipes);
      expect(
        await other.list(hostOwner(other, OWNER_ID), 'StockLevel'),
      ).toEqual([]);
    } finally {
      await other.close();
    }
  }, 120_000);

  it('travels in an app backup with the receipts that make a replay safe', {
    skip: onPglite,
    timeout: 120_000,
  }, async () => {
    const input = { operationId: randomUUID(), skuId, locationId, qty: 2 };
    const first = (await host.packageOperation(
      owner(),
      STOCK,
      'postReceipt',
      input,
    )) as { movementId: string };
    const expected = Number((await level(skuId))?.qty);
    const bundle = JSON.parse(
      JSON.stringify(
        await exportUserApp({ dataDir: dir, versions: await store.list() }),
      ),
    );
    const target = tmp('engine-packages-restore-');
    // A host that does not offer the package does not take the app in.
    await expect(
      importUserApp({ dataDir: tmp('engine-packages-refused-'), bundle }),
    ).rejects.toThrow(/unknown recipe/);
    expect(
      await importUserApp({ dataDir: target, bundle, packages: PACKAGES }),
    ).toMatchObject({ status: 'imported' });
    const restored = await AppHost.open(target, {
      store,
      tenantId: TENANT,
      packages: PACKAGES,
    });
    try {
      const as = hostOwner(restored, OWNER_ID);
      const there = (await restored.list(as, 'StockLevel')).find(
        (l) => l.skuId === skuId,
      );
      expect(Number(there?.qty)).toBe(expected);
      expect(there?.note).toBe('count on Friday');
      // Who ran what came along, row for row.
      const ran = await ranIn(dir, store);
      expect(ran.length).toBeGreaterThan(0);
      expect(await ranIn(target, store)).toEqual(ran);
      // The same request is still a replay there, not a second receipt.
      await expect(
        restored.packageOperation(as, STOCK, 'postReceipt', input),
      ).resolves.toMatchObject({ movementId: first.movementId });
      expect(await ranIn(target, store)).toEqual(ran);
      expect(
        Number(
          (await restored.list(as, 'StockLevel')).find((l) => l.skuId === skuId)
            ?.qty,
        ),
      ).toBe(expected);
    } finally {
      await restored.close();
    }
  });

  it('still refuses a recipe nobody installed', async () => {
    await expect(
      run({ type: 'enableRecipe', recipe: 'commerce.sales' }),
    ).rejects.toThrow(/unknown recipe/);
  });
});

describe.skipIf(packed)('a package turned off and on again', () => {
  it('keeps its records and its receipts', async () => {
    const host = await AppHost.open(tmp('engine-packages-undo-'), {
      store: new MemoryVersionStore(),
      tenantId: TENANT,
      packages: PACKAGES,
    });
    const owner = () => hostOwner(host, OWNER_ID);
    const run = (command: Command) =>
      host.execute(owner(), command, { author: 'owner', approved: true });
    try {
      await run({ type: 'enableRecipe', recipe: 'products.clothing' });
      await run({ type: 'enableRecipe', recipe: STOCK });
      const product = await host.create(owner(), 'Product', { name: 'Mug' });
      const sku = await host.create(owner(), 'Sku', {
        productId: product.id,
        code: 'MUG-1',
      });
      const location = (await host.packageOperation(
        owner(),
        STOCK,
        'setupLocation',
        { operationId: randomUUID(), name: 'Shop' },
      )) as { id: string };
      const input = {
        operationId: randomUUID(),
        skuId: sku.id,
        locationId: location.id,
        qty: 5,
      };
      const first = await host.packageOperation(
        owner(),
        STOCK,
        'postReceipt',
        input,
      );

      await run({ type: 'undo' });
      expect(host.def.recipes).toEqual(['products.clothing']);
      expect(Object.keys(host.def.models)).not.toContain('StockLevel');
      // Off: there is nothing to run.
      await expect(
        host.packageOperation(owner(), STOCK, 'postReceipt', input),
      ).rejects.toBeInstanceOf(PermissionDeniedError);

      await run({ type: 'enableRecipe', recipe: STOCK });
      expect(await host.list(owner(), 'StockLevel')).toMatchObject([
        { skuId: sku.id, qty: 5 },
      ]);
      // The request made before is still a replay, not a second receipt.
      await expect(
        host.packageOperation(owner(), STOCK, 'postReceipt', input),
      ).resolves.toEqual(first);
      expect(await host.list(owner(), 'StockLevel')).toMatchObject([
        { qty: 5 },
      ]);
    } finally {
      await host.close();
    }
  }, 120_000);
});

describe.skipIf(packed)("an operation the app's limits take back", () => {
  it('leaves no row naming who ran it', async () => {
    const dir = tmp('engine-packages-capped-');
    const store = new MemoryVersionStore();
    const host = await AppHost.open(dir, {
      store,
      tenantId: TENANT,
      packages: PACKAGES,
      appLimits: { maxRowsPerModel: 1 },
    });
    const owner = () => hostOwner(host, OWNER_ID);
    const run = (command: Command) =>
      host.execute(owner(), command, { author: 'owner', approved: true });
    try {
      await run({ type: 'enableRecipe', recipe: 'products.clothing' });
      await run({ type: 'enableRecipe', recipe: STOCK });
      const product = await host.create(owner(), 'Product', { name: 'Mug' });
      const sku = await host.create(owner(), 'Sku', {
        productId: product.id,
        code: 'MUG-1',
      });
      const location = (await host.packageOperation(
        owner(),
        STOCK,
        'setupLocation',
        { operationId: randomUUID(), name: 'Shop' },
      )) as { id: string };
      const receive = (operationId: string) =>
        host.packageOperation(owner(), STOCK, 'postReceipt', {
          operationId,
          skuId: sku.id,
          locationId: location.id,
          qty: 1,
        });
      const first = randomUUID();
      await receive(first);
      const ran = await ranIn(dir, store);
      expect(ran.map((r) => r.operation_id)).toContain(first);

      // The package posted a second movement and the engine's row for it was
      // written; the app's limit then took the whole operation back.
      const second = randomUUID();
      await expect(receive(second)).rejects.toThrow(/allowed per model/);
      expect(await host.list(owner(), 'StockMovement')).toHaveLength(1);
      expect(await ranIn(dir, store)).toEqual(ran);
    } finally {
      await host.close();
    }
  }, 120_000);

  it("takes back a location set up through Inventory's first-use operation", async () => {
    const dir = tmp('engine-packages-capped-location-');
    const store = new MemoryVersionStore();
    const host = await AppHost.open(dir, {
      store,
      tenantId: TENANT,
      packages: PACKAGES,
      // Room for a product and its unit, and nothing more.
      appLimits: { maxRows: 2 },
    });
    const owner = () => hostOwner(host, OWNER_ID);
    try {
      for (const recipe of ['products.clothing', STOCK])
        await host.execute(
          owner(),
          { type: 'enableRecipe', recipe },
          { author: 'owner', approved: true },
        );
      const product = await host.create(owner(), 'Product', { name: 'Mug' });
      await host.create(owner(), 'Sku', {
        productId: product.id,
        code: 'MUG-1',
      });
      const setup = {
        operationId: randomUUID(),
        name: 'Shop',
      };
      const refused = () =>
        expect(
          host.packageOperation(owner(), STOCK, 'setupLocation', setup),
        ).rejects.toThrow(/allowed/);
      await refused();
      // Nothing it wrote stayed outside the operation's own transaction: no
      // location, no row naming who ran it, and no claim that would make the
      // same request a replay.
      expect(await host.list(owner(), 'InventoryLocation')).toEqual([]);
      expect(await ranIn(dir, store)).toEqual([]);
      await refused();
    } finally {
      await host.close();
    }
  }, 120_000);

  it('takes back a product set up through Products too', async () => {
    const dir = tmp('engine-packages-capped-simple-');
    const store = new MemoryVersionStore();
    const host = await AppHost.open(dir, {
      store,
      tenantId: TENANT,
      packages: PACKAGES,
      appLimits: { maxRowsPerModel: 1 },
    });
    const owner = () => hostOwner(host, OWNER_ID);
    try {
      await host.execute(
        owner(),
        { type: 'enableRecipe', recipe: 'products.simple' },
        { author: 'owner', approved: true },
      );
      const setup = (name: string) =>
        host.packageOperation(owner(), 'products.simple', 'setupStockProduct', {
          operationId: randomUUID(),
          name,
        });
      await setup('Mug');
      const ran = await ranIn(dir, store);
      expect(ran).toHaveLength(1);
      await expect(setup('Cup')).rejects.toThrow(/allowed per model/);
      expect(await host.list(owner(), 'Product')).toMatchObject([
        { name: 'Mug' },
      ]);
      expect(await ranIn(dir, store)).toEqual(ran);
      // The refused set-up left nothing behind that makes a retry a replay.
      await expect(setup('Cup')).rejects.toThrow(/allowed per model/);
    } finally {
      await host.close();
    }
  }, 120_000);
});

describe.skipIf(packed)('a draft of an app with a package on', () => {
  it('opens with the packages its app was offered', async () => {
    const dir = tmp('engine-packages-draft-');
    const host = await AppHost.open(dir, {
      store: new MemoryVersionStore(),
      tenantId: TENANT,
      packages: PACKAGES,
    });
    const owner = () => hostOwner(host, OWNER_ID);
    const run = (command: Command) =>
      host.execute(owner(), command, { author: 'owner', approved: true });
    try {
      await run({ type: 'enableRecipe', recipe: 'products.clothing' });
      await host.create(owner(), 'Product', { name: 'Mug' });
      dirs.push(`${dir}-draft`);
      const draft = await host.forkDraft(owner(), `${dir}-draft`, {
        store: new MemoryVersionStore(),
      });
      try {
        const drafter = () => hostOwner(draft, OWNER_ID);
        expect(draft.def.recipes).toEqual(['products.clothing']);
        expect(await draft.list(drafter(), 'Product')).toMatchObject([
          { name: 'Mug' },
        ]);
        // And it can turn on a recipe of another offered package.
        await draft.execute(
          drafter(),
          { type: 'enableRecipe', recipe: STOCK },
          { author: 'owner', approved: true },
        );
        expect(draft.def.recipes).toEqual(['products.clothing', STOCK]);
        expect(await draft.list(drafter(), 'StockLevel')).toEqual([]);
      } finally {
        await draft.close();
      }
    } finally {
      await host.close();
    }
  }, 120_000);
});

describe.skipIf(packed)('a recipe an app already has a list for', () => {
  it('is refused in plain words, and the list keeps working', async () => {
    const host = await AppHost.open(tmp('engine-packages-clash-'), {
      store: new MemoryVersionStore(),
      tenantId: TENANT,
      packages: PACKAGES,
    });
    const owner = () => hostOwner(host, OWNER_ID);
    try {
      // `Product` is an ordinary word: an app may have its own list of them.
      await host.execute(
        owner(),
        {
          type: 'defineModel',
          name: 'Product',
          fields: { title: { type: 'text' } },
        },
        { author: 'owner', approved: true },
      );
      await host.create(owner(), 'Product', { title: 'Mine' });
      await expect(
        host.execute(
          owner(),
          { type: 'enableRecipe', recipe: 'products.simple' },
          { author: 'owner', approved: true },
        ),
      ).rejects.toThrow(/already has a list named Product/);
      expect(host.def.recipes).toEqual([]);
      expect(await host.list(owner(), 'Product')).toHaveLength(1);
    } finally {
      await host.close();
    }
  }, 120_000);
});

describe.skipIf(packed)('an app whose first operation is refused', () => {
  it('still runs the next one', async () => {
    const host = await AppHost.open(tmp('engine-packages-first-'), {
      store: new MemoryVersionStore(),
      tenantId: TENANT,
      packages: PACKAGES,
    });
    const owner = () => hostOwner(host, OWNER_ID);
    const turnOn = (recipe: string) =>
      host.execute(
        owner(),
        { type: 'enableRecipe', recipe },
        { author: 'owner', approved: true },
      );
    try {
      await turnOn('products.clothing');
      await turnOn(STOCK);
      // Nothing has run in this app yet, and the first thing asked is refused:
      // whatever the package set up on the way is rolled back with it.
      await expect(
        host.packageOperation(owner(), STOCK, 'postReceipt', {
          operationId: randomUUID(),
          skuId: randomUUID(),
          locationId: randomUUID(),
          qty: 1,
        }),
      ).rejects.toThrow();
      await expect(
        host.packageOperation(owner(), STOCK, 'setupLocation', {
          operationId: randomUUID(),
          name: 'Shop',
        }),
      ).resolves.toMatchObject({ id: expect.any(String) });
      expect(await host.list(owner(), 'InventoryLocation')).toHaveLength(1);
    } finally {
      await host.close();
    }
  }, 120_000);
});

// This one does not tell the two orders apart: today every record action
// uses a model outside a transaction first, so it passes with or without the
// engine making core's tables ahead of the first operation of any kind. It
// pins what a person sees; the test above is the one that fails without the
// guard, on the package operation's own path.
describe.skipIf(packed)('an app whose first record action is refused', () => {
  it('still runs a package operation after it', async () => {
    const host = await AppHost.open(tmp('engine-packages-first-record-'), {
      store: new MemoryVersionStore(),
      tenantId: TENANT,
      packages: PACKAGES,
    });
    const owner = () => hostOwner(host, OWNER_ID);
    const turnOn = (recipe: string) =>
      host.execute(
        owner(),
        { type: 'enableRecipe', recipe },
        { author: 'owner', approved: true },
      );
    try {
      await turnOn('products.clothing');
      await turnOn(STOCK);
      await expect(
        host.update(owner(), 'Product', randomUUID(), { name: 'x' }),
      ).rejects.toThrow(/no Product/);
      await expect(
        host.packageOperation(owner(), STOCK, 'setupLocation', {
          operationId: randomUUID(),
          name: 'Shop',
        }),
      ).resolves.toMatchObject({ id: expect.any(String) });
    } finally {
      await host.close();
    }
  }, 120_000);
});

describe.skipIf(packed)('an app with simple products', () => {
  it('makes a stock product through Products and receives stock for it', async () => {
    const host = await AppHost.open(tmp('engine-packages-simple-'), {
      store: new MemoryVersionStore(),
      tenantId: TENANT,
      packages: PACKAGES,
    });
    const owner = () => hostOwner(host, OWNER_ID);
    const turnOn = (recipe: string) =>
      host.execute(
        owner(),
        { type: 'enableRecipe', recipe },
        { author: 'owner', approved: true },
      );
    try {
      await turnOn('products.simple');
      await turnOn(STOCK);
      // A simple catalogue has no list of stock units: Products keeps them
      // and offers the one operation that makes a product with its unit.
      expect(Object.keys(host.def.models)).not.toContain('Sku');
      expect(
        (await host.packageOperations(owner())).map((o) => o.name),
      ).toContain('setupStockProduct');
      const setup = { operationId: randomUUID(), name: 'Mug' };
      const made = (await host.packageOperation(
        owner(),
        'products.simple',
        'setupStockProduct',
        setup,
      )) as { productId: string; skuId: string; skuCode: string };
      expect(await host.list(owner(), 'Product')).toMatchObject([
        { id: made.productId, name: 'Mug' },
      ]);
      // The same request again makes nothing new.
      await expect(
        host.packageOperation(
          owner(),
          'products.simple',
          'setupStockProduct',
          setup,
        ),
      ).resolves.toMatchObject({ skuId: made.skuId });
      expect(await host.list(owner(), 'Product')).toHaveLength(1);

      const location = (await host.packageOperation(
        owner(),
        STOCK,
        'setupLocation',
        { operationId: randomUUID(), name: 'Shop' },
      )) as { id: string };
      await host.packageOperation(owner(), STOCK, 'postReceipt', {
        operationId: randomUUID(),
        skuId: made.skuId,
        locationId: location.id,
        qty: 3,
      });
      expect(await host.list(owner(), 'StockLevel')).toMatchObject([
        { skuId: made.skuId, locationId: location.id },
      ]);
      expect(Number((await host.list(owner(), 'StockLevel'))[0].qty)).toBe(3);

      // The recipe's other operations run the same way, with no code here
      // that knows them: correct the name, hide it, show it again.
      expect(
        (await host.packageOperations(owner()))
          .filter((o) => o.recipe === 'products.simple')
          .map((o) => o.name)
          .sort(),
      ).toEqual([
        'correctStockProduct',
        'hideStockProduct',
        'listStockProducts',
        'setupStockProduct',
        'showStockProduct',
      ]);
      const product = (operation: string, input: Record<string, unknown>) =>
        host.packageOperation(owner(), 'products.simple', operation, {
          operationId: randomUUID(),
          skuId: made.skuId,
          ...input,
        });
      await product('correctStockProduct', { name: 'Mug, large' });
      expect(await host.list(owner(), 'Product')).toMatchObject([
        { id: made.productId, name: 'Mug, large' },
      ]);
      await product('hideStockProduct', {});
      await product('showStockProduct', {});
      expect(await host.list(owner(), 'Product')).toMatchObject([
        { id: made.productId, name: 'Mug, large' },
      ]);

      // Someone without the operation's permission is refused.
      await expect(
        host.packageOperation(
          enginePrincipal({
            kind: 'user',
            tenantId: TENANT,
            userId: STAFF_ID,
            permissions: ['inventory.stock.receive'],
          }),
          'products.simple',
          'setupStockProduct',
          { operationId: randomUUID(), name: 'Cup' },
        ),
      ).rejects.toBeInstanceOf(PermissionDeniedError);
      expect(await host.list(owner(), 'Product')).toHaveLength(1);
    } finally {
      await host.close();
    }
  }, 120_000);
});

describe.skipIf(packed)('a list named like a table the package keeps', () => {
  it("is the app's own, and the package still posts", async () => {
    const host = await AppHost.open(tmp('engine-packages-lot-'), {
      store: new MemoryVersionStore(),
      tenantId: TENANT,
      packages: PACKAGES,
    });
    const owner = () => hostOwner(host, OWNER_ID);
    const run = (command: Command) =>
      host.execute(owner(), command, { author: 'owner', approved: true });
    try {
      await run({ type: 'enableRecipe', recipe: 'products.clothing' });
      await run({ type: 'enableRecipe', recipe: STOCK });
      // The package has a `Lot` of its own, which this recipe makes no list of.
      await run({
        type: 'defineModel',
        name: 'Lot',
        fields: { label: { type: 'text' } },
      });
      await host.create(owner(), 'Lot', { label: 'Auction lot 7' });
      const product = await host.create(owner(), 'Product', { name: 'Mug' });
      const sku = await host.create(owner(), 'Sku', {
        productId: product.id,
        code: 'MUG-1',
      });
      const location = (await host.packageOperation(
        owner(),
        STOCK,
        'setupLocation',
        { operationId: randomUUID(), name: 'Shop' },
      )) as { id: string };
      await host.packageOperation(owner(), STOCK, 'postReceipt', {
        operationId: randomUUID(),
        skuId: sku.id,
        locationId: location.id,
        qty: 2,
      });
      expect(await host.list(owner(), 'StockLevel')).toMatchObject([
        { qty: 2 },
      ]);
      expect(await host.list(owner(), 'Lot')).toMatchObject([
        { label: 'Auction lot 7' },
      ]);
    } finally {
      await host.close();
    }
  }, 120_000);
});

describe('a host that does not offer a package', () => {
  it('does not know its recipes, whatever another host offers', async () => {
    // The catalogue is the process's; what a host offers is its own.
    installRecipePackages(PACKAGES);
    const dir = tmp('engine-packages-none-');
    const store = new MemoryVersionStore();
    const host = await AppHost.open(dir, { store, tenantId: TENANT });
    try {
      await expect(
        host.execute(
          hostOwner(host, OWNER_ID),
          { type: 'enableRecipe', recipe: 'products.simple' },
          { author: 'owner', approved: true },
        ),
      ).rejects.toThrow(/unknown recipe/);
      expect(host.def.recipes).toEqual([]);
    } finally {
      await host.close();
    }
  }, 120_000);

  it.skipIf(packed)(
    'does not start an app that has one on',
    async () => {
      const dir = tmp('engine-packages-moved-');
      const store = new MemoryVersionStore();
      const offering = await AppHost.open(dir, {
        store,
        tenantId: TENANT,
        packages: PACKAGES,
      });
      await offering.execute(
        hostOwner(offering, OWNER_ID),
        { type: 'enableRecipe', recipe: 'products.simple' },
        { author: 'owner', approved: true },
      );
      await offering.close();
      await expect(
        AppHost.open(dir, { store, tenantId: TENANT }),
      ).rejects.toThrow(/unknown recipe/);
    },
    120_000,
  );
});

describe('the packed worker', () => {
  const bundle = bundledWorkerUrl();
  it.skipIf(!bundle || onPglite)(
    'refuses a package recipe with a reason, and still runs the app',
    async () => {
      const host = await AppHost.open(tmp('engine-packages-packed-'), {
        store: new MemoryVersionStore(),
        tenantId: TENANT,
        packages: PACKAGES,
        workerUrl: bundle as URL,
      });
      const owner = () => hostOwner(host, OWNER_ID);
      try {
        expect(host.workerMode.mode).toBe('bundle');
        await expect(
          host.execute(
            owner(),
            { type: 'enableRecipe', recipe: STOCK },
            { author: 'owner', approved: true },
          ),
        ).rejects.toThrow(/cannot run in this packed build/);
        expect(host.def.recipes).toEqual([]);
        // People is written into the engine and travels in the bundle.
        await host.execute(
          owner(),
          { type: 'enableRecipe', recipe: 'profiles' },
          { author: 'owner', approved: true },
        );
        expect(host.def.recipes).toEqual(['profiles']);
      } finally {
        await host.close();
      }
    },
    120_000,
  );
});

describe('the recipe catalog', () => {
  it('reads recipes from the manifests and names what each needs', () => {
    installRecipePackages(PACKAGES);
    const recipe = RECIPES[STOCK];
    expect(recipe.package?.name).toBe('@happyvertical/smrt-inventory');
    expect(recipe.requiresAny).toEqual([
      ['products.simple', 'products.clothing'],
    ]);
    expect(recipe.operationSurface?.[1]).toBe('inventoryStockRecipeSurface');
    // The package it builds on comes first, and a table after what it links to.
    expect(recipe.tables[0]).toMatch(/^@happyvertical\/smrt-products:/);
    expect(recipe.models.StockLevel).toMatchObject({
      parent: '@happyvertical/smrt-inventory:StockLevel',
      table: 'inventory_stock_levels',
      replaces: true,
      actions: ['list', 'get'],
    });
    // The receipts are the package's own bookkeeping: a table, not a list.
    expect(Object.keys(recipe.models)).not.toContain('StockOperationReceipt');
  });

  it('takes a recipe at its word when it closes a model the class leaves open', () => {
    // Sessions answer `get` and `delete` as a class; the sign-in recipe
    // withdraws them from every surface, so here they are a table, not a list.
    installRecipePackages(['@happyvertical/smrt-users']);
    const recipe = RECIPES['users.sign-in'];
    expect(Object.keys(recipe.models)).toContain('User');
    expect(Object.keys(recipe.models)).not.toContain('Session');
    expect(recipe.tables).toContain('@happyvertical/smrt-users:Session');
  });
});
