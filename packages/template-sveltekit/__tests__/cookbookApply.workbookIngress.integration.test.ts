import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import {
  mkdir,
  mkdtemp,
  readFile,
  realpath,
  rm,
  symlink,
  writeFile,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { defaultWriterLease } from '@happyvertical/smrt-app-runtime/sveltekit';
import { resolveApplicationRuntime } from '@happyvertical/smrt-config';
import { generateActivationRegistration } from '@happyvertical/smrt-core/activation/generate';
import {
  canonical,
  type EngineState,
} from '@happyvertical/smrt-core/cookbook/engine';
import type { SmartObjectManifest } from '@happyvertical/smrt-core/manifest';
import { OperationError } from '@happyvertical/smrt-core/operation-surface';
import { loadVerifiedSmrtGenerationSnapshot } from '@happyvertical/smrt-core/vite-plugin';
import { StockRecipe } from '@happyvertical/smrt-inventory';
import {
  ProductCollection,
  SkuCollection,
} from '@happyvertical/smrt-products/collections';
import { disableTenancy } from '@happyvertical/smrt-tenancy';
import {
  PermissionCollection,
  TenantPermissionOverrideCollection,
} from '@happyvertical/smrt-users';
import {
  createSheet,
  createWorkbook,
  getSpreadsheets,
  profileWorkbook,
} from '@happyvertical/spreadsheets';
import type { RequestEvent } from '@sveltejs/kit';
import { build } from 'esbuild';
import { afterAll, beforeAll, expect, it, vi } from 'vitest';
import {
  readWorkspacePackages,
  workspaceClosure,
} from '../../smrt-desktop/wrapper/scripts/build-desktop-app.mjs';
import { testHomeEnvironment } from '../../vitest/src/test-home.js';
import { prepareCookbookHost } from '../host/generate.js';
import { createCookbookApplication } from '../host/server.js';
import { withApprovalRevision } from './support/approvalRevision.js';

const origin = 'http://127.0.0.1:4999';
const fixture = new URL('../fixtures/native-stock-market/', import.meta.url);
const templateId = 'stock-market';
const productRecipeId = 'products.simple';
const stockApprovalTargets = [
  'commerce.market-stock',
  'commerce.purchase-stock',
].map((recipeId) => ({ recipeId, bindingId: 'stock' }));
const workbookHash =
  '7736f6719f7120523557e4364da45047ec2234d46d9d3e738ecb82a20ac0a80b';
type Host = ReturnType<typeof createCookbookApplication>;
type Surface = NonNullable<Host['recipeSurfaces']>;

const sha256 = (value: Uint8Array | string) =>
  createHash('sha256').update(value).digest('hex');

async function workbookOpening() {
  const bytes = await readFile(new URL('opening-stock.xlsx', fixture));
  expect(sha256(bytes)).toBe(workbookHash);
  const book = await (await getSpreadsheets({ type: 'xlsx' })).read(bytes, {
    maxSheets: 2,
    maxCells: 100,
  });
  const profile = profileWorkbook(book, { maxCells: 100, sampleSize: 3 });
  expect(profile.sheets.map(({ name }) => name)).toEqual([
    'Stock Snapshot',
    'Historical Sales',
  ]);
  expect(
    profile.sheets[0].regions.flatMap(({ columns }) =>
      columns.map(({ header }) => header),
    ),
  ).toEqual(['Product ID', 'Product', 'Stock on Hand']);
  const snapshot = book.sheets.find(({ name }) => name === 'Stock Snapshot');
  assert(snapshot);
  expect(snapshot.cells.get('A2')?.value).toBe('A');
  const name = snapshot.cells.get('B2')?.value;
  const qty = snapshot.cells.get('C2')?.value;
  assert(typeof name === 'string' && typeof qty === 'number');
  expect({ name, qty }).toEqual({ name: 'Product A', qty: 10 });
  return {
    name,
    qty,
    sourceId: `xlsx:${workbookHash}:Stock Snapshot!A2:C2:A`,
    templateId,
  };
}

// The server host imports this virtual module after the scaffold compiler has
// emitted the installed packages, so the mock only supplies that real artifact.
let generatedNativeProfile: unknown;
vi.mock('virtual:smrt-cookbook-native-profile', () => ({
  nativeStockProfile: generatedNativeProfile,
}));

async function compileFixture(sourceRoot: string) {
  const packageName = '@fixture/workbook-ingress';
  const workspace = readWorkspacePackages(
    resolve(import.meta.dirname, '../../..'),
  );
  const project = JSON.parse(
    await readFile(new URL('../package.json', import.meta.url), 'utf8'),
  );
  const packages = workspaceClosure(workspace, project);
  await mkdir(join(sourceRoot, 'node_modules/@happyvertical'), {
    recursive: true,
  });
  for (const name of packages) {
    const entry = workspace.get(name);
    assert(entry);
    await symlink(entry.dir, join(sourceRoot, 'node_modules', name));
  }
  const vite = dirname(fileURLToPath(import.meta.resolve('vite/package.json')));
  await symlink(vite, join(sourceRoot, 'node_modules/vite'));
  await writeFile(
    join(sourceRoot, 'package.json'),
    JSON.stringify({
      name: packageName,
      type: 'module',
      smrtNativeProfile: templateId,
      dependencies: Object.fromEntries(
        packages.map((name) => [name, 'workspace:*']),
      ),
    }),
  );
  const cookbook = await readFile(new URL('smrt.cookbook.json', fixture));
  await writeFile(join(sourceRoot, 'smrt.cookbook.json'), cookbook);
  const prepared = await prepareCookbookHost({ root: sourceRoot });
  async function compile(name: string, source: string) {
    const entry = join(sourceRoot, `${name}.ts`);
    const output = join(sourceRoot, `${name}.mjs`);
    await writeFile(entry, source);
    await build({
      entryPoints: [entry],
      outfile: output,
      bundle: true,
      packages: 'external',
      format: 'esm',
      platform: 'node',
      tsconfigRaw: { compilerOptions: { experimentalDecorators: true } },
    });
    return import(pathToFileURL(output).href);
  }
  generatedNativeProfile = (
    await compile('native-profile', prepared.nativeProfile)
  ).nativeStockProfile;
  const snapshot = loadVerifiedSmrtGenerationSnapshot<SmartObjectManifest>(
    prepared.generationSnapshot,
    sourceRoot,
  );
  const generated = generateActivationRegistration(snapshot, {
    projectRoot: sourceRoot,
    outputDir: sourceRoot,
  });
  const { activationManifest, activationLoaders } = await compile(
    'register',
    generated.source,
  );
  const { createNativeRecipes, nativeStorageModels } = await import(
    '../cookbook-template/src/lib/server/native-recipes.js'
  );
  return {
    app: prepared.app,
    sourceRoot,
    packageName,
    createNativeRecipes,
    activationManifest,
    activationLoaders,
    nativeStorageModels,
  };
}

type Fixture = Awaited<ReturnType<typeof compileFixture>>;
type FixtureResponse = Record<string, unknown>;

let generatedRoot: string | undefined;
let fixtureData: Fixture;

beforeAll(async () => {
  generatedRoot = await realpath(
    await mkdtemp(join(tmpdir(), 'smrt-workbook-source-')),
  );
  fixtureData = await compileFixture(join(generatedRoot, 'source'));
});

afterAll(async () => {
  if (generatedRoot) await rm(generatedRoot, { recursive: true, force: true });
});

async function application(root: string, data: Fixture) {
  const { sourceRoot, packageName, activationManifest, activationLoaders } =
    data;
  const appId = `workbook-${randomUUID()}`;
  let release: (() => void) | undefined;
  let session: string | undefined;
  let host: Host;
  let database: Awaited<ReturnType<Host['runtime']['database']>> | undefined;
  let workflowRevision = 0;
  const nativeRecipes = await data.createNativeRecipes(
    (tenantId, recipeId, bindingId, tx) => {
      const surfaces: Surface | undefined = host?.recipeSurfaces;
      assert(surfaces);
      return surfaces.bindingSettings(tenantId, recipeId, bindingId, tx);
    },
  );
  const lazyActivation = {
    manifest: activationManifest,
    loaders: activationLoaders,
    alwaysOn: [
      ...Object.keys(activationManifest.models).filter((id) =>
        /^@happyvertical\/smrt-(users|profiles|tenancy|chat|approvals|preferences|inference|secrets|jobs|languages):/.test(
          id,
        ),
      ),
      ...data.nativeStorageModels,
    ],
  };
  async function open() {
    host = createCookbookApplication({
      lazyActivation: { ...lazyActivation, scope: randomUUID() },
      runtimeOptions: {
        appId,
        sourceRoot,
        dataDirectory: join(root, 'data'),
        runtime: resolveApplicationRuntime({ profile: 'local' }),
        env: Object.fromEntries([
          ...Object.entries(testHomeEnvironment()),
          ['NODE_ENV', 'development'],
          ['HOST', '127.0.0.1'],
        ]),
        acquireWriterLease: (context) => {
          const lease = defaultWriterLease(context);
          release = () => lease.release();
          return lease;
        },
        session: { cookieName: 'sid', cookieSecure: false },
      },
      packageName,
      root: sourceRoot,
      onboarding: true,
      app: data.app,
      nativeRecipes,
      workflowBudget: { steps: 3 },
      assistant: {
        ai: {
          chat: async () => ({
            content: JSON.stringify({
              summary: 'Use Stock and orders.',
              personSummary: 'Use Stock and orders.',
              checks: ['The requested template is installed.'],
              ready: true,
              operations: [
                {
                  tool: 'cookbook.apply',
                  args: { id: templateId, expectedRevision: workflowRevision },
                },
              ],
            }),
            finishReason: 'stop',
          }),
        } as never,
      },
    });
    await host.init();
    database = await host.runtime.database();
    return host;
  }
  async function close() {
    await host?.shutdown();
    host?.dispose();
    await database?.close?.();
    database = undefined;
    release?.();
    release = undefined;
  }
  const initial = await open();
  const local = await initial.runtime.localRuntime();
  const invitation = await local.rotateBootstrapInvitation();
  const owner = await local.claimOwner({
    token: invitation.token,
    name: 'Workbook test owner',
    email: 'workbook-owner@example.test',
  });
  session = owner.sessionToken;

  async function request(
    path: string,
    body?: unknown,
    authenticated = true,
    handler?: (event: RequestEvent) => Promise<Response>,
  ) {
    const sent = await withApprovalRevision(path, body, () =>
      request('/api/assistant/approvals', undefined, authenticated),
    );
    body = sent;
    const url = new URL(path, origin);
    const native = host.recipeSurfaces;
    assert(native);
    const effective =
      handler ??
      (path.startsWith('/api/assistant/')
        ? host.assistant.handle
        : path === '/api/onboarding'
          ? host.onboarding
          : path === '/api/recipes/setup'
            ? native.setup
            : path === '/api/recipes/approval'
              ? native.approval
              : native.rest);
    const event = {
      url,
      request: new Request(url, {
        method: body === undefined ? 'GET' : 'POST',
        headers: {
          origin,
          host: url.host,
          'content-type': 'application/json',
          accept: 'application/json',
        },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      }),
      params: {
        path: url.pathname.replace(/^\/api\/(?:assistant|recipes)\//, ''),
      },
      locals: {},
      cookies: {
        get: (name: string) =>
          authenticated && name === 'sid' ? session : undefined,
        getAll: () => [],
      },
      getClientAddress: () => '127.0.0.1',
      route: { id: null },
    } as unknown as RequestEvent;
    return host.handle({
      event,
      resolve: async (owned) => (await effective(owned)) as Response,
    });
  }
  async function dataOf<T>(path: string, body?: unknown) {
    const response = await request(path, body);
    expect(response.ok, await response.clone().text()).toBe(true);
    return (await response.json()) as T;
  }
  const saved = async (): Promise<EngineState> => {
    const db = await host.runtime.database();
    const { rows } = await db.query(
      "SELECT state FROM _smrt_cookbook_host WHERE tenant_id = ? AND user_id = ''",
      owner.tenantId,
    );
    assert(rows[0], 'Authenticated host must persist the current cookbook');
    return JSON.parse(String(rows[0].state));
  };
  type WorkbookApi = NonNullable<Host['workbookImport']>;
  function workbook<Key extends keyof WorkbookApi>(
    key: Key,
    args: Omit<Parameters<WorkbookApi[Key]>[0], 'event'>,
    authenticated = true,
  ) {
    return request('/fixture/workbook', {}, authenticated, async (event) => {
      assert(host.workbookImport);
      const invoke = host.workbookImport[key] as (
        input: typeof args & { event: RequestEvent },
      ) => Promise<unknown>;
      try {
        return Response.json(await invoke({ ...args, event }));
      } catch (error) {
        if (!(error instanceof OperationError))
          return new Response(null, { status: 500 });
        return Response.json(
          {
            code: error.code,
            message: error.message,
            ...('proposalId' in error && { proposalId: error.proposalId }),
          },
          { status: error.status },
        );
      }
    });
  }
  return {
    request,
    workbook,
    dataOf,
    saved,
    setWorkflowRevision: (revision: number) => {
      workflowRevision = revision;
    },
    close,
    reopen: async () => {
      await close();
      await open();
    },
    runtime: () => host.runtime,
    surface: () => host.recipeSurfaces,
    owner,
  };
}

type App = Awaited<ReturnType<typeof application>>;

async function selectTemplate(
  app: App,
  id: string,
  unapproved: () => Promise<void> = async () => {},
) {
  interface Step {
    revision: string;
    step: string;
    completed?: boolean;
    approvalId?: string | null;
  }
  const on = '/api/onboarding';
  let state = await app.dataOf<Step>(on);
  async function transition(action: string, extra = {}) {
    state = await app.dataOf<Step>(on, {
      action,
      revision: state.revision,
      ...extra,
    });
  }
  if (state.step === 'welcome') await transition('welcome');
  if (state.step === 'ai') await transition('skip');
  if (state.step === 'done') await transition('restart');
  const before = await app.saved();
  await transition('preview', { id });
  expect(await app.saved()).toEqual(before);
  await unapproved();
  await transition('apply');
  if (state.approvalId) {
    const decision = `/api/assistant/approvals/${state.approvalId}/decide`;
    expect((await app.request(decision, { approve: true }, false)).ok).toBe(
      false,
    );
    expect(await app.saved()).toEqual(before);
    const receipt = await app.dataOf<{ approval: { status: string } }>(
      decision,
      { approve: true },
    );
    expect(receipt.approval.status).toBe('succeeded');
    state = await app.dataOf<Step>(on);
  }
  expect(state).toMatchObject({ step: 'done', completed: true });
  return sha256(JSON.stringify(canonical((await app.saved()).cookbook)));
}

async function selectWithAssistant(app: App) {
  const before = await app.saved();
  app.setWorkflowRevision(before.revision);
  const { thread } = await app.dataOf<{ thread: { id: string } }>(
    '/api/assistant/threads',
    { title: 'Stock and orders' },
  );
  const run = await app.request('/api/assistant/runs', {
    threadId: thread.id,
    content: 'Use Stock and orders.',
  });
  expect(run.status, await run.clone().text()).toBe(202);
  const route = `/api/assistant/threads/${thread.id}/approvals`;
  const { approvals } = await vi.waitFor(
    async () => {
      const listed = await app.dataOf<{
        approvals: Array<{ id: string; status: string }>;
      }>(route);
      expect(listed.approvals).toHaveLength(1);
      expect(listed.approvals[0].status).toBe('pending');
      return listed;
    },
    { timeout: 15000 },
  );
  expect(await app.saved()).toEqual(before);
  const decision = `/api/assistant/approvals/${approvals[0].id}/decide`;
  expect((await app.request(decision, { approve: true }, false)).ok).toBe(
    false,
  );
  expect(await app.saved()).toEqual(before);
  const approved = await app.dataOf<{ approval: { status: string } }>(
    decision,
    { approve: true },
  );
  expect(approved.approval.status).toBe('succeeded');
  return sha256(JSON.stringify(canonical((await app.saved()).cookbook)));
}

interface Review {
  revision: number;
  digest: string;
  input: FixtureResponse;
}

async function setup<T>(
  app: App,
  recipeId: string,
  operation: string,
  input: FixtureResponse,
) {
  const path = '/api/recipes/setup';
  const preview = await app.dataOf<Review>(path, {
    action: 'preview',
    recipeId,
    operation,
    input,
  });
  expect(preview.input).toMatchObject(input);
  expect(
    (
      await app.request(path, {
        ...preview,
        action: 'approve',
        recipeId,
        operation,
        digest: 'stale',
      })
    ).status,
  ).toBe(409);
  return app.dataOf<T>(path, {
    ...preview,
    action: 'approve',
    recipeId,
    operation,
  });
}

async function stockRows(app: App) {
  const database = await app.runtime().database();
  return {
    movements: (
      await database.query(
        'SELECT id, qty, source_id AS sourceId, source_type AS sourceType, tenant_id AS tenantId FROM inventory_stock_movements',
      )
    ).rows,
    receipts: (
      await database.query(
        'SELECT movement_id AS movementId, tenant_id AS tenantId FROM inventory_stock_operation_receipts',
      )
    ).rows,
    levels: (
      await database.query(
        "SELECT qty FROM inventory_stock_levels WHERE state = 'available'",
      )
    ).rows,
  };
}

it('selects the same installed cookbook and applies one approved workbook opening receipt', async () => {
  const root = await realpath(
    await mkdtemp(join(tmpdir(), 'smrt-workbook-ingress-')),
  );
  let app: App | undefined;
  try {
    app = await application(join(root, 'picker'), fixtureData);
    await selectTemplate(app, 'fresh');
    const pickerHash = await selectTemplate(app, templateId);
    const foreignTenantId = app.owner.tenantId;
    await app.close();
    app = undefined;

    app = await application(join(root, 'assistant'), fixtureData);
    await selectTemplate(app, 'fresh');
    const assistantHash = await selectWithAssistant(app);
    expect(assistantHash).toBe(pickerHash);
    await app.close();
    app = undefined;

    const opening = await workbookOpening();
    const workbookApp = await application(join(root, 'workbook'), fixtureData);
    app = workbookApp;
    await selectTemplate(app, 'fresh');
    const receiptRoute = '/api/recipes/inventory/stock/receive';
    const workbookSelectionHash = await selectTemplate(
      app,
      opening.templateId,
      async () => {
        expect((await workbookApp.request(receiptRoute, {})).status).toBe(404);
        expect(await stockRows(workbookApp)).toEqual({
          movements: [],
          receipts: [],
          levels: [],
        });
      },
    );
    expect(workbookSelectionHash).toBe(pickerHash);
    expect((await app.request(receiptRoute, {})).status).toBe(404);
    const { productId, skuId } = await setup<{
      productId: string;
      skuId: string;
    }>(app, productRecipeId, 'setupStockProduct', {
      operationId: `product:${workbookHash}:A`,
      name: opening.name,
    });
    expect(productId).toBeTruthy();
    expect(skuId).toBeTruthy();
    const { id: locationId } = await setup<{ id: string }>(
      app,
      StockRecipe.id,
      'setupLocation',
      { operationId: 'opening-location', name: 'Market dock' },
    );

    const approvalPath = '/api/recipes/approval';
    const value = { locationId, skuUnits: { [skuId]: 'each' } };
    const settings = Object.fromEntries(
      stockApprovalTargets.map(({ recipeId }) => [recipeId, { stock: value }]),
    );
    const preview = await app.dataOf<Review>(approvalPath, {
      action: 'preview',
      settings,
    });
    expect((await app.request(receiptRoute, {})).status).toBe(404);
    expect(await stockRows(workbookApp)).toEqual({
      movements: [],
      receipts: [],
      levels: [],
    });
    await app.dataOf(approvalPath, {
      action: 'approve',
      settings,
      revision: preview.revision,
      digest: preview.digest,
    });

    const receipt = {
      operationId: `opening:${sha256(opening.sourceId)}`,
      skuId,
      locationId,
      qty: opening.qty,
      sourceId: opening.sourceId,
      sourceType: 'WorkbookOpening',
      effectiveAt: '2026-12-14T15:00:00.000Z',
    };
    const posted = await app.dataOf<{
      movementId: string;
      effectiveAt: string;
    }>(receiptRoute, receipt);
    expect(posted.movementId).toBeTruthy();
    expect(posted.effectiveAt).toBe(receipt.effectiveAt);
    await app.reopen();
    expect(await app.dataOf(receiptRoute, receipt)).toEqual(posted);
    expect(
      (await app.request(receiptRoute, { ...receipt, qty: opening.qty + 1 }))
        .status,
    ).toBe(409);
    await expect(
      app.surface()?.invoke(
        StockRecipe.id,
        'postReceipt',
        {
          user: { id: app.owner.userId },
          tenantId: foreignTenantId,
          principalKind: 'human',
          permissions: ['inventory.stock.receive'],
        },
        receipt,
      ),
    ).rejects.toMatchObject({ code: 'not_found' });
    expect(
      (
        await app.request(receiptRoute, {
          ...receipt,
          tenantId: foreignTenantId,
        })
      ).status,
    ).toBe(400);
    const rows = await stockRows(workbookApp);
    expect(rows.movements).toEqual([
      {
        id: posted.movementId,
        qty: opening.qty,
        sourceId: opening.sourceId,
        sourceType: 'WorkbookOpening',
        tenantId: app.owner.tenantId,
      },
    ]);
    expect(rows.receipts).toEqual([
      { movementId: posted.movementId, tenantId: app.owner.tenantId },
    ]);
    expect(rows.levels).toEqual([{ qty: opening.qty }]);
    if (process.env.SMRT_WORKBOOK_INGRESS_EVIDENCE === '1') {
      console.info(
        JSON.stringify({
          pickerHash,
          assistantHash,
          workbookSelectionHash,
          sourceId: opening.sourceId,
          operationId: receipt.operationId,
          qty: opening.qty,
          unit: 'each',
          posted,
          receipts: rows.receipts.length,
          movements: rows.movements.length,
        }),
      );
    }
  } finally {
    await app?.close();
    disableTenancy();
    await rm(root, { recursive: true, force: true });
  }
}, 90000);

it('paginates and approves a full native stock catalog without bypassing authority', async () => {
  const root = await realpath(
    await mkdtemp(join(tmpdir(), 'smrt-workbook-catalog-')),
  );
  let app: App | undefined;
  try {
    const catalogApp = await application(root, fixtureData);
    app = catalogApp;
    await selectTemplate(app, templateId);
    const receiptRoute = '/api/recipes/inventory/stock/receive';
    const { skuId } = await setup<{ skuId: string }>(
      app,
      productRecipeId,
      'setupStockProduct',
      { operationId: 'catalog-first-product', name: 'First catalog product' },
    );
    const { id: locationId } = await setup<{ id: string }>(
      app,
      StockRecipe.id,
      'setupLocation',
      { operationId: 'catalog-location', name: 'Catalog dock' },
    );

    // Exercise the entire supported workbook catalog size against SQLite and the
    // real mounted provider. Seed through package collections to avoid 1,998
    // individual setup reviews in this test.
    const entries = Array.from({ length: 999 }, (_, index) => ({
      productId: randomUUID(),
      skuId: randomUUID(),
      // One name holds the characters a LIKE pattern treats as wildcards.
      name:
        index === 500
          ? 'Catalog_product 100%'
          : `Catalog product ${String(index).padStart(3, '0')}`,
      code: `CATALOG-${index}`,
    }));
    await app.runtime().runAsPrincipal(
      {
        id: app.owner.userId,
        tenantId: app.owner.tenantId,
        scopes: [],
        kind: 'human',
      },
      async () => {
        const db = await catalogApp.runtime().database();
        await (await ProductCollection.create({ db })).createMany(
          entries.map((entry) => ({
            id: entry.productId,
            slug: `catalog-product-${entry.productId}`,
            tenantId: catalogApp.owner.tenantId,
            name: entry.name,
          })),
        );
        await (await SkuCollection.create({ db })).createMany(
          entries.map((entry) => ({
            id: entry.skuId,
            slug: `catalog-sku-${entry.skuId}`,
            tenantId: catalogApp.owner.tenantId,
            productId: entry.productId,
            name: entry.name,
            code: entry.code,
          })),
        );
      },
    );
    const skuModel = '@happyvertical/smrt-products:Sku';
    // Products list by name, so the last one is on the last page.
    const later = entries.at(-1);
    assert(later);
    const result = await app.request(
      '/fixture/catalog',
      undefined,
      true,
      async ({ locals }) => {
        const surface = catalogApp.surface();
        assert(surface);
        const [first, second, match, wildcard, exact, last, denied] =
          await Promise.all([
            surface.modelPage(skuModel, locals, 1),
            surface.modelPage(skuModel, locals, 2),
            surface.modelPage(skuModel, locals, 1, later.name),
            surface.modelPage(skuModel, locals, 1, 'Catalog_product 100%'),
            surface.modelRowsByIds(skuModel, locals, [
              later.skuId,
              'missing',
              later.skuId,
            ]),
            surface.modelPage(skuModel, locals, 20),
            surface.modelPage(skuModel, {}, 1, later.name),
          ]);
        return Response.json({
          first,
          second,
          match,
          wildcard,
          exact,
          last,
          denied,
        });
      },
    );
    const pages = await result.json();
    expect(pages.first).toMatchObject({ more: true, searchable: true });
    expect(pages.first.rows).toHaveLength(50);
    expect(pages.second.rows).toHaveLength(50);
    const names = [...pages.first.rows, ...pages.second.rows].map(
      (row: { name: string }) => row.name,
    );
    expect(names).toEqual([...names].sort());
    expect(
      pages.first.rows.some((row: { id: string }) =>
        pages.second.rows.some(({ id }: { id: string }) => id === row.id),
      ),
    ).toBe(false);
    expect(
      pages.first.rows.some(({ id }: { id: string }) => id === later.skuId),
    ).toBe(false);
    expect(pages.match.rows).toContainEqual(
      expect.objectContaining({ id: later.skuId, name: later.name }),
    );
    // Typed text is searched for as it is: `_` and `%` match only themselves.
    expect(pages.wildcard.rows).toEqual([
      expect.objectContaining({ name: 'Catalog_product 100%' }),
    ]);
    expect(pages.exact).toEqual([expect.objectContaining({ id: later.skuId })]);
    expect(pages.last).toMatchObject({
      more: false,
      rows: expect.arrayContaining([
        expect.objectContaining({ id: later.skuId }),
      ]),
    });
    expect(pages.denied).toEqual({ rows: [], more: false, searchable: false });
    const db = await app.runtime().database();
    const skuRead = await (
      await PermissionCollection.create({ db })
    ).findBySlug('skus.read');
    assert(skuRead?.id);
    const skuOverrides = await TenantPermissionOverrideCollection.create({
      db,
    });
    await skuOverrides.denyPermission(app.owner.tenantId, skuRead.id);
    const denied = await app.request(
      '/fixture/catalog',
      undefined,
      true,
      async ({ locals }) => {
        const surface = catalogApp.surface();
        assert(surface);
        return Response.json({
          page: await surface.modelPage(skuModel, locals, 1, later.name),
          exact: await surface.modelRowsByIds(skuModel, locals, [later.skuId]),
        });
      },
    );
    expect(await denied.json()).toEqual({
      page: { rows: [], more: false, searchable: false },
      exact: [],
    });
    await skuOverrides.inheritPermission(app.owner.tenantId, skuRead.id);

    const value = {
      locationId,
      skuUnits: Object.fromEntries(
        [skuId, ...entries.map((entry) => entry.skuId)].map((id) => [
          id,
          'each',
        ]),
      ),
    };
    const targets = stockApprovalTargets;
    const legacy = {
      action: 'preview',
      settings: Object.fromEntries(
        targets.map(({ recipeId }) => [recipeId, { stock: value }]),
      ),
    };
    const sharedSettings = { targets, value };
    const approvalPath = '/api/recipes/approval';
    const current = await app.dataOf<{
      revision: number;
      savedApprovalId: string | null;
    }>(approvalPath);
    const draft = {
      action: 'preview',
      sharedSettings,
      expectedRevision: current.revision,
      expectedApprovalId: current.savedApprovalId,
    };
    expect(Buffer.byteLength(JSON.stringify(legacy))).toBeGreaterThan(65_536);
    expect(Buffer.byteLength(JSON.stringify(draft))).toBeLessThan(65_536);
    expect((await app.request(approvalPath, legacy)).status).toBe(200);
    const single = { locationId, skuUnits: { [skuId]: 'each' } };
    const smallShared = { targets, value: single };
    const ordinary = await app.dataOf<Review>(approvalPath, {
      action: 'preview',
      settings: Object.fromEntries(
        targets.map(({ recipeId }) => [recipeId, { stock: single }]),
      ),
    });
    const equivalent = await app.dataOf<Review>(approvalPath, {
      ...draft,
      sharedSettings: smallShared,
    });
    expect(equivalent.digest).toBe(ordinary.digest);
    expect(
      (
        await app.request(approvalPath, {
          ...draft,
          sharedSettings: smallShared,
          settings: {},
        })
      ).status,
    ).toBe(400);
    expect(
      (
        await app.request(approvalPath, {
          ...draft,
          sharedSettings: { ...smallShared, targets: [targets[0], targets[0]] },
        })
      ).status,
    ).toBe(400);
    expect(
      (
        await app.request(approvalPath, {
          ...draft,
          sharedSettings: { ...smallShared, value: [] },
        })
      ).status,
    ).toBe(400);
    const unknownSku = {
      ...single,
      skuUnits: { ...single.skuUnits, [randomUUID()]: 'each' },
    };
    expect(
      (
        await app.request(approvalPath, {
          ...draft,
          sharedSettings: { targets, value: unknownSku },
        })
      ).status,
    ).toBe(422);
    const nonStringUnit = { ...single, skuUnits: { [skuId]: 1 } };
    expect(
      (
        await app.request(approvalPath, {
          ...draft,
          sharedSettings: { targets, value: nonStringUnit },
        })
      ).status,
    ).toBe(422);
    const named = (unit: string) => ({
      ...draft,
      sharedSettings: {
        targets,
        value: {
          locationId,
          skuUnits: Object.fromEntries(
            Object.keys(value.skuUnits).map((id) => [id, unit]),
          ),
        },
      },
    });
    // 1,000 products with long unit names are reviewed; past 8 MiB is not read.
    expect(Object.keys(value.skuUnits)).toHaveLength(1_000);
    const long = named('x'.repeat(200));
    expect(Buffer.byteLength(JSON.stringify(long))).toBeGreaterThan(200_000);
    expect((await app.request(approvalPath, long)).status).toBe(200);
    expect(
      (await app.request(approvalPath, named('x'.repeat(9_000)))).status,
    ).toBe(413);
    expect((await app.request(approvalPath, draft, false)).status).toBe(403);

    expect(
      (
        await app.request(approvalPath, {
          ...draft,
          expectedRevision: current.revision + 1,
        })
      ).status,
    ).toBe(409);
    const preview = await app.dataOf<Review>(approvalPath, draft);
    const approve = {
      ...draft,
      revision: preview.revision,
      digest: preview.digest,
      action: 'approve',
    };
    expect(
      (await app.request(approvalPath, { ...approve, digest: 'wrong' })).status,
    ).toBe(409);
    expect((await app.request(approvalPath, approve, false)).status).toBe(403);
    expect((await app.request(receiptRoute, {})).status).toBe(404);
    expect(await stockRows(catalogApp)).toEqual({
      movements: [],
      receipts: [],
      levels: [],
    });
    await app.dataOf(approvalPath, approve);
    expect((await app.request(approvalPath, approve)).status).toBe(409);
    await app.reopen();
    const accepted = await app.dataOf<{
      active: { settings: Record<string, { stock: typeof value }> };
    }>(approvalPath);
    expect(accepted.active.settings['commerce.market-stock'].stock).toEqual(
      value,
    );
    expect(accepted.active.settings['commerce.purchase-stock'].stock).toEqual(
      value,
    );

    const laterReceipt = {
      operationId: 'receive-later-catalog-product',
      skuId: later.skuId,
      locationId,
      sourceId: 'catalog-page-20',
      sourceType: 'WorkbookOpening',
      qty: 1,
      effectiveAt: '2026-12-14T15:00:00.000Z',
    };
    const laterPosted = await app.dataOf<{ movementId: string }>(
      receiptRoute,
      laterReceipt,
    );
    expect(laterPosted.movementId).toBeTruthy();
    expect(await app.dataOf(receiptRoute, laterReceipt)).toEqual(laterPosted);
    // The long-named settings are not only reviewed but saved.
    const now = await app.dataOf<{
      revision: number;
      savedApprovalId: string | null;
    }>(approvalPath);
    const replace = {
      ...named('x'.repeat(200)),
      expectedRevision: now.revision,
      expectedApprovalId: now.savedApprovalId,
    };
    const review = await app.dataOf<Review>(approvalPath, replace);
    await app.dataOf(approvalPath, {
      ...replace,
      action: 'approve',
      revision: review.revision,
      digest: review.digest,
    });
  } finally {
    await app?.close();
    disableTenancy();
    await rm(root, { recursive: true, force: true });
  }
}, 90000);

it('applies a saved owner workbook atomically and reopens exact opening and historical receipts', async () => {
  const root = await realpath(
    await mkdtemp(join(tmpdir(), 'smrt-workbook-apply-')),
  );
  let app: App | undefined;
  try {
    app = await application(join(root, 'owner'), fixtureData);
    const active = app;
    await selectTemplate(active, 'fresh');
    const stock = createSheet('Stock');
    const sales = createSheet('Sales');
    function write(sheet: typeof stock, rows: (string | number)[][]) {
      rows.forEach((cells, row) => {
        cells.forEach((value, col) => {
          sheet.cells.set(row + 1, col + 1, {
            value,
            type: typeof value === 'number' ? 'number' : 'text',
          });
        });
      });
    }
    write(stock, [
      ['ID', 'Name', 'On hand', 'Location'],
      ['A', 'Mugs', 4, 'Shop'],
      ['A', 'Mugs', 2, 'Warehouse'],
      ['B', 'Bowls', 0, 'Shop'],
    ]);
    write(sales, [
      [
        'Date',
        'Document',
        'Row',
        'ID',
        'Name',
        'Quantity',
        'Unit price',
        'Customer',
      ],
      ['2026-12-01', 'Receipt 7', '7-1', 'A', 'Mugs', 1, 2.05, ''],
      ['2026-12-01', 'Receipt 7', '7-2', 'A', 'Mugs', 2, 3.01, 'Canteen'],
    ]);
    const bytes = await (await getSpreadsheets({ type: 'xlsx' })).write(
      createWorkbook([stock, sales]),
    );
    const mapping = {
      stock: {
        sheet: 'Stock',
        headerRow: 1,
        productKey: 1,
        product: 2,
        quantity: 3,
        unit: { value: 'each' },
        location: { column: 4 },
      },
      sales: {
        sheet: 'Sales',
        headerRow: 1,
        date: 1,
        transaction: { column: 2 },
        rowKey: 3,
        productKey: 4,
        product: 5,
        quantity: 6,
        unitPrice: 7,
        unit: { value: 'each' },
        currency: { value: 'CAD' },
        counterparty: 8,
      },
    };
    type WorkbookApi = NonNullable<Host['workbookImport']>;
    async function ok<Key extends keyof WorkbookApi>(
      key: Key,
      args: Omit<Parameters<WorkbookApi[Key]>[0], 'event'>,
    ) {
      const response = await active.workbook(key, args);
      expect(response.ok, await response.clone().text()).toBe(true);
      return response.json() as ReturnType<WorkbookApi[Key]>;
    }
    const { uploadId } = await ok('inspect', {
      bytes,
      filename: 'opening-and-history.xlsx',
    });
    const input = { uploadId, mapping, openingOn: '2026-12-02' };
    const firstReview = await ok('preview', input);
    expect(firstReview).toMatchObject({
      canSave: false,
      salesTotals: [{ currency: 'CAD', amountMinor: 807 }],
    });
    expect(
      (await active.workbook('save', { ...input, digest: firstReview.digest }))
        .status,
    ).toBe(409);
    expect(await ok('list', {})).toEqual({ entries: [], next: null });

    await selectTemplate(active, templateId);
    const reviewed = await ok('preview', input);
    expect(reviewed).toMatchObject({
      canSave: true,
      digest: firstReview.digest,
    });
    const saved = await ok('save', { ...input, digest: reviewed.digest });
    const previous = { proposalId: saved.proposalId, digest: saved.digest };
    expect(saved).toMatchObject({ canApply: true, receipt: null });
    expect((await active.workbook('apply', previous, false)).status).toBe(403);
    expect(
      (await active.workbook('apply', { ...previous, digest: 'changed' }))
        .status,
    ).toBe(409);
    expect(
      (await active.request('/api/recipes/inventory/stock/receive', {})).status,
    ).toBe(404);

    // Owner changes Starter via the real onboarding flow after saving a mapping.
    await selectTemplate(active, 'fresh');
    expect((await active.workbook('reconfirm', previous)).status).toBe(409);
    await selectTemplate(active, templateId);
    await active.reopen();
    const stale = await ok('load', { proposalId: previous.proposalId });
    expect(stale).toMatchObject({
      canApply: false,
      canReconfirm: true,
      receipt: null,
    });
    expect((await active.workbook('apply', previous)).status).toBe(409);
    expect((await active.workbook('reconfirm', previous, false)).status).toBe(
      403,
    );
    expect(
      (await active.workbook('reconfirm', { ...previous, digest: 'changed' }))
        .status,
    ).toBe(409);
    const confirmed = await ok('reconfirm', previous);
    expect(confirmed).toMatchObject({
      digest: previous.digest,
      preview: saved.preview,
      canApply: true,
      receipt: null,
    });
    expect(confirmed.proposalId).not.toBe(previous.proposalId);
    expect((await ok('reconfirm', previous)).proposalId).toBe(
      confirmed.proposalId,
    );
    expect(
      (await ok('load', { proposalId: previous.proposalId }))?.canApply,
    ).toBe(false);
    const decision = {
      proposalId: confirmed.proposalId,
      digest: confirmed.digest,
    };

    const workflow = '/api/onboarding';
    type Setup = {
      revision: string;
      step: string;
      completed: boolean;
      rerunning: boolean;
    };
    const done = await active.dataOf<Setup>(workflow);
    const restart = await active.dataOf<Setup>(workflow, {
      action: 'restart',
      revision: done.revision,
    });
    expect(restart).toMatchObject({
      step: 'template',
      completed: true,
      rerunning: true,
    });
    expect((await active.workbook('apply', decision)).status).toBe(409);
    expect((await active.workbook('reconfirm', previous)).status).toBe(409);
    expect(
      (await ok('load', { proposalId: decision.proposalId }))?.receipt,
    ).toBeNull();
    expect(
      await active.dataOf<Setup>(workflow, {
        action: 'cancel',
        revision: restart.revision,
      }),
    ).toMatchObject({ step: 'done', completed: true, rerunning: false });

    const adapter = await getSpreadsheets({ type: 'xlsx' });
    const resavedBytes = await adapter.write(
      createWorkbook([stock, sales, createSheet('Metadata')]),
    );
    expect(sha256(resavedBytes)).not.toBe(sha256(bytes));
    const resaved = await ok('inspect', {
      bytes: resavedBytes,
      filename: 'copy.xlsx',
    });
    const resavedInput = { ...input, uploadId: resaved.uploadId };
    const resavedReview = await ok('preview', resavedInput);
    const preexisting = await ok('save', {
      ...resavedInput,
      digest: resavedReview.digest,
    });

    async function tally(table: string) {
      const db = await active.runtime().database();
      const [row] = (
        await db.query(
          `SELECT COUNT(*) AS total FROM ${table} WHERE tenant_id = ?`,
          active.owner.tenantId,
        )
      ).rows;
      return Number(row.total);
    }
    expect(await tally('products')).toBe(0);
    expect(await tally('inventory_stock_movements')).toBe(0);
    expect(await tally('historical_sales')).toBe(0);

    // An older pending review can retain duplicate normalized IDs with a valid digest.
    const db = await active.runtime().database();
    const receiptTable = '_smrt_cookbook_workbook_imports';
    const [pending] = (
      await db.query(
        `SELECT plan FROM ${receiptTable} WHERE tenant_id = ? AND id = ?`,
        active.owner.tenantId,
        decision.proposalId,
      )
    ).rows;
    const older = JSON.parse(String(pending.plan)) as {
      preview: typeof confirmed.preview;
      openingOn: string;
      counterpartyReview?: number;
    };

    // A legacy preview lost the distinction between invalid text and an empty cell.
    expect(older.counterpartyReview).toBe(2);
    const { counterpartyReview: _freshMarker, ...stalePlan } = older;
    const stalePlanJson = JSON.stringify(stalePlan);
    const staleDecision = {
      ...decision,
      digest: sha256(
        JSON.stringify([
          1,
          stalePlan.preview.previewDigest,
          stalePlan.openingOn,
        ]),
      ),
    };
    await db.query(
      `UPDATE ${receiptTable} SET plan = ?, digest = ? WHERE tenant_id = ? AND id = ?`,
      stalePlanJson,
      staleDecision.digest,
      active.owner.tenantId,
      decision.proposalId,
    );
    expect(await ok('load', { proposalId: decision.proposalId })).toMatchObject(
      {
        canApply: false,
        canReconfirm: false,
        receipt: null,
        refreshReason: 'counterparty',
      },
    );
    for (const action of ['apply', 'reconfirm'] as const) {
      const refused = await active.workbook(action, staleDecision);
      expect(refused.status).toBe(409);
      expect(await refused.json()).toMatchObject({
        message: expect.stringContaining('verify blank counterparty cells'),
      });
    }
    expect(await tally('products')).toBe(0);
    expect(await tally('inventory_stock_movements')).toBe(0);
    expect(await tally('historical_sales')).toBe(0);

    const { previewDigest: _original, ...legacyFacts } = older.preview;
    const identity = legacyFacts.sales[0].sourceLineIdentity;
    assert(identity);
    legacyFacts.sales[1].sourceLineIdentity = identity;
    const invalidDigest = sha256(JSON.stringify(legacyFacts));
    const invalidDecision = {
      ...decision,
      digest: sha256(
        JSON.stringify([
          older.counterpartyReview,
          invalidDigest,
          older.openingOn,
        ]),
      ),
    };
    await db.query(
      `UPDATE ${receiptTable} SET plan = ?, digest = ? WHERE tenant_id = ? AND id = ?`,
      JSON.stringify({
        ...older,
        preview: { ...legacyFacts, previewDigest: invalidDigest },
      }),
      invalidDecision.digest,
      active.owner.tenantId,
      decision.proposalId,
    );
    for (const action of ['apply', 'reconfirm'] as const) {
      const refused = await active.workbook(action, invalidDecision);
      expect(refused.status).toBe(409);
      expect(await refused.json()).toMatchObject({
        message: expect.stringContaining('repeats a historical line ID'),
      });
    }
    expect(await tally('historical_sales')).toBe(0);
    await db.query(
      `UPDATE ${receiptTable} SET plan = ?, digest = ? WHERE tenant_id = ? AND id = ?`,
      pending.plan,
      decision.digest,
      active.owner.tenantId,
      decision.proposalId,
    );

    // A previously saved review can contain conflicting counterparties.
    const oldConflict = JSON.parse(String(pending.plan)) as typeof older;
    const { previewDigest: _priorDigest, ...conflictFacts } =
      oldConflict.preview;
    conflictFacts.sales[0].counterparty = 'Bakery';
    const conflictDigest = sha256(JSON.stringify(conflictFacts));
    const conflictDecision = {
      ...decision,
      digest: sha256(
        JSON.stringify([
          oldConflict.counterpartyReview,
          conflictDigest,
          oldConflict.openingOn,
        ]),
      ),
    };
    await db.query(
      `UPDATE ${receiptTable} SET plan = ?, digest = ? WHERE tenant_id = ? AND id = ?`,
      JSON.stringify({
        ...oldConflict,
        preview: { ...conflictFacts, previewDigest: conflictDigest },
      }),
      conflictDecision.digest,
      active.owner.tenantId,
      decision.proposalId,
    );
    const conflict = await active.workbook('apply', conflictDecision);
    expect(conflict.status).toBe(400);
    expect(await conflict.json()).toMatchObject({
      message: expect.stringContaining('different counterparties'),
    });
    expect(await tally('products')).toBe(0);
    expect(await tally('historical_sales')).toBe(0);
    await db.query(
      `UPDATE ${receiptTable} SET plan = ?, digest = ? WHERE tenant_id = ? AND id = ?`,
      pending.plan,
      decision.digest,
      active.owner.tenantId,
      decision.proposalId,
    );

    // A late owning-package failure must undo already executed setup and stock receipts.
    await db.query(
      "CREATE TRIGGER fixture_refuse_history BEFORE INSERT ON historical_sales BEGIN SELECT RAISE(ABORT, 'fixture refuses historical evidence'); END",
    );
    expect((await active.workbook('apply', decision)).ok).toBe(false);
    expect(
      (await ok('load', { proposalId: confirmed.proposalId }))?.receipt,
    ).toBeNull();
    expect(await tally('products')).toBe(0);
    expect(await tally('product_skus')).toBe(0);
    expect(await tally('inventory_locations')).toBe(0);
    expect(await tally('inventory_stock_movements')).toBe(0);
    expect(await tally('inventory_stock_operation_receipts')).toBe(0);
    await db.query('DROP TRIGGER fixture_refuse_history');

    const applied = await ok('apply', decision);
    expect(applied.receipt?.products).toHaveLength(2);
    expect(applied.receipt?.openings).toHaveLength(2);
    expect(applied.receipt?.sales).toMatchObject([
      { currency: 'CAD', amountMinor: 807, rowCount: 2 },
    ]);
    expect(await tally('inventory_locations')).toBe(2);
    expect(await tally('inventory_stock_movements')).toBe(2);
    const levels = await db.query(
      "SELECT SUM(qty) AS qty FROM inventory_stock_levels WHERE tenant_id = ? AND state = 'available'",
      active.owner.tenantId,
    );
    expect(Number(levels.rows[0].qty)).toBe(6);
    expect(await tally('historical_sale_source_rows')).toBe(2);

    // A valid legacy review with the same source facts predates the fresh marker.
    const [priorPending] = (
      await db.query(
        `SELECT plan FROM ${receiptTable} WHERE tenant_id = ? AND id = ?`,
        active.owner.tenantId,
        previous.proposalId,
      )
    ).rows;
    await db.query(
      `UPDATE ${receiptTable} SET plan = ?, digest = ? WHERE tenant_id = ? AND id = ?`,
      stalePlanJson,
      staleDecision.digest,
      active.owner.tenantId,
      previous.proposalId,
    );
    expect(await ok('load', { proposalId: previous.proposalId })).toMatchObject(
      {
        proposalId: confirmed.proposalId,
        receipt: applied.receipt,
        refreshReason: null,
      },
    );
    await db.query(
      `UPDATE ${receiptTable} SET plan = ?, digest = ? WHERE tenant_id = ? AND id = ?`,
      priorPending.plan,
      previous.digest,
      active.owner.tenantId,
      previous.proposalId,
    );

    await active.reopen();
    expect(
      (await ok('load', { proposalId: confirmed.proposalId }))?.receipt,
    ).toEqual(applied.receipt);
    expect((await ok('apply', decision)).receipt).toEqual(applied.receipt);
    expect((await ok('reconfirm', previous)).receipt).toEqual(applied.receipt);
    const again = await ok('inspect', { bytes, filename: 'renamed.xlsx' });
    expect(again.priorAppliedProposalId).toBe(confirmed.proposalId);
    const reopened = await ok('loadUpload', { uploadId: again.uploadId });
    expect(reopened?.priorAppliedProposalId).toBe(confirmed.proposalId);
    expect(
      (await active.workbook('loadUpload', { uploadId: again.uploadId }, false))
        .status,
    ).toBe(403);
    const repeated = { ...input, uploadId: again.uploadId };
    const reReviewed = await ok('preview', repeated);
    expect(
      (await ok('save', { ...repeated, digest: reReviewed.digest })).receipt,
    ).toEqual(applied.receipt);
    const priorView = await ok('load', { proposalId: previous.proposalId });
    expect(priorView).toMatchObject({
      proposalId: confirmed.proposalId,
      receipt: applied.receipt,
      canApply: false,
      canReconfirm: false,
    });
    const savedList = await ok('list', {});
    expect(
      savedList.entries.map(({ proposalId }) => proposalId).sort(),
    ).toEqual([confirmed.proposalId, preexisting.proposalId].sort());
    expect(
      (await ok('load', { proposalId: preexisting.proposalId }))?.canApply,
    ).toBe(false);
    expect(
      (
        await active.workbook('apply', {
          proposalId: preexisting.proposalId,
          digest: preexisting.digest,
        })
      ).status,
    ).toBe(409);
    // Another date is another import: the count is unchanged, and the sales
    // wait for the owner to say whether they are the same ones.
    const heldRepeats = {
      canSave: false,
      preview: {
        opening: [
          { quantity: 4, onHand: 4 },
          { quantity: 2, onHand: 2 },
          { quantity: 0 },
        ],
      },
      questions: {
        repeats: [
          { row: 2, reason: 'same', filename: 'opening-and-history.xlsx' },
          { row: 3, reason: 'same' },
        ],
      },
    };
    expect(
      await ok('preview', { ...repeated, openingOn: '2026-12-03' }),
    ).toMatchObject(heldRepeats);

    const reimport = await ok('inspect', {
      bytes: resavedBytes,
      filename: 'resaved-after-apply.xlsx',
    });
    expect(reimport.priorAppliedProposalId).toBeUndefined();
    expect(
      await ok('preview', { ...input, uploadId: reimport.uploadId }),
    ).toMatchObject(heldRepeats);
    expect(
      (
        await active.workbook('save', {
          ...input,
          uploadId: reimport.uploadId,
          digest: resavedReview.digest,
        })
      ).status,
    ).toBe(409);
    expect(
      await ok('preview', {
        uploadId: reimport.uploadId,
        mapping: { sales: mapping.sales },
      }),
    ).toMatchObject({ canSave: false, questions: heldRepeats.questions });
    stock.cells.set('C2', { type: 'number', value: 9 });
    const editedBytes = await adapter.write(createWorkbook([stock, sales]));
    const edited = await ok('inspect', {
      bytes: editedBytes,
      filename: 'changed.xlsx',
    });
    expect(
      await ok('preview', { ...input, uploadId: edited.uploadId }),
    ).toMatchObject({
      canSave: false,
      preview: {
        opening: [
          { quantity: 9, onHand: 4 },
          { quantity: 2, onHand: 2 },
          { quantity: 0 },
        ],
      },
      questions: heldRepeats.questions,
    });
    expect(
      (
        await active.workbook('save', {
          ...input,
          uploadId: edited.uploadId,
          digest: reviewed.digest,
        })
      ).status,
    ).toBe(409);
    expect(await tally('inventory_stock_movements')).toBe(2);

    const historical = await ok('historyList', {
      from: '2026-12-01',
      to: '2026-12-02',
    });
    expect(historical.sales).toMatchObject([
      { amountMinor: 807, rowCount: 2, counterparty: 'Canteen' },
    ]);
    const detail = await ok('historyGet', { id: historical.sales[0].id });
    expect(
      detail?.lines.map(({ amountMinor }) => amountMinor).sort((a, b) => a - b),
    ).toEqual([205, 602]);
    expect(
      await ok('historyReport', { from: '2026-12-01', to: '2026-12-02' }),
    ).toMatchObject({
      totals: [
        { currency: 'CAD', amountMinor: 807, saleCount: 1, rowCount: 2 },
      ],
    });
    expect(
      (
        await active.workbook(
          'historyGet',
          { id: historical.sales[0].id },
          false,
        )
      ).status,
    ).toBe(403);

    // Model a previously applied v1 receipt whose parser had no comparable
    // line hashes. Exact bytes and mapping still reopen that original receipt.
    const originalDb = await active.runtime().database();
    const [original] = (
      await originalDb.query(
        `SELECT digest, plan FROM ${receiptTable} WHERE tenant_id = ? AND id = ?`,
        active.owner.tenantId,
        confirmed.proposalId,
      )
    ).rows;
    const originalPlan = JSON.parse(String(original.plan)) as {
      preview: typeof confirmed.preview;
      openingOn: string;
      counterpartyReview?: number;
    };
    const { counterpartyReview: _newMarker, ...originalLegacyPlan } =
      originalPlan;
    const { previewDigest: _digest, ...oldFacts } = originalPlan.preview;
    const compatibleFacts = {
      ...oldFacts,
      sales: oldFacts.sales.map(
        ({ sourceLineIdentity: _identity, ...line }) => line,
      ),
    };
    const oldDigest = sha256(JSON.stringify(compatibleFacts));
    const oldPlan = {
      ...originalLegacyPlan,
      preview: { ...compatibleFacts, previewDigest: oldDigest },
    };
    const oldReviewDigest = sha256(
      JSON.stringify([1, oldDigest, oldPlan.openingOn]),
    );
    await originalDb.query(
      `UPDATE ${receiptTable} SET plan = ?, digest = ? WHERE tenant_id = ? AND id = ?`,
      JSON.stringify(oldPlan),
      oldReviewDigest,
      active.owner.tenantId,
      confirmed.proposalId,
    );
    expect(
      (await ok('inspect', { bytes, filename: 'legacy-applied.xlsx' }))
        .priorAppliedProposalId,
    ).toBe(confirmed.proposalId);
    expect(
      (await ok('apply', { ...decision, digest: oldReviewDigest })).receipt,
    ).toEqual(applied.receipt);
    const fromLegacy = await ok('preview', repeated);
    expect(
      (await ok('save', { ...repeated, digest: fromLegacy.digest })).receipt,
    ).toEqual(applied.receipt);
    // Earlier parsers omitted the overlong source cell, preserving the rest
    // of the reviewed facts. Keep the prior lineage as with a refreshed file.
    stock.cells.set('C2', { type: 'number', value: 4 });
    sales.cells.set('H2', { type: 'text', value: 'x'.repeat(161) });
    const legacySourceBytes = await adapter.write(
      createWorkbook([stock, sales]),
    );
    const sourceDigest = sha256(legacySourceBytes);
    const malformedFacts = { ...compatibleFacts, sourceDigest };
    const malformedDigest = sha256(JSON.stringify(malformedFacts));
    const malformedPlan = {
      ...oldPlan,
      preview: { ...malformedFacts, previewDigest: malformedDigest },
    };
    const malformedReviewDigest = sha256(
      JSON.stringify([1, malformedDigest, malformedPlan.openingOn]),
    );
    await originalDb.query(
      `UPDATE ${receiptTable} SET source_digest = ?, plan = ?, digest = ? WHERE tenant_id = ? AND id = ?`,
      sourceDigest,
      JSON.stringify(malformedPlan),
      malformedReviewDigest,
      active.owner.tenantId,
      confirmed.proposalId,
    );
    const legacyUpload = await ok('inspect', {
      bytes: legacySourceBytes,
      filename: 'legacy-overlong.xlsx',
    });
    expect(legacyUpload.priorAppliedProposalId).toBe(confirmed.proposalId);
    const legacyInput = {
      ...input,
      uploadId: legacyUpload.uploadId,
      existingProposalId: confirmed.proposalId,
    };
    const legacyPreview = await ok('preview', legacyInput);
    expect(legacyPreview).toMatchObject({
      digest: malformedReviewDigest,
      canSave: true,
    });
    expect(
      await ok('save', { ...legacyInput, digest: legacyPreview.digest }),
    ).toMatchObject({
      proposalId: confirmed.proposalId,
      receipt: applied.receipt,
    });
    const { existingProposalId: _lineage, ...withoutLineage } = legacyInput;
    expect(await ok('preview', withoutLineage)).toMatchObject({
      digest: malformedReviewDigest,
      replayed: confirmed.proposalId,
    });
    expect(
      (
        await active.workbook('preview', {
          ...legacyInput,
          openingOn: '2026-12-03',
        })
      ).status,
    ).toBe(400);
    const { counterparty: _mappedBuyer, ...unmappedSales } = mapping.sales;
    expect(
      await ok('preview', {
        ...legacyInput,
        mapping: { ...mapping, sales: unmappedSales },
      }),
    ).toMatchObject({
      canSave: false,
      questions: { repeats: [{ row: 2 }, { row: 3 }] },
    });
    expect((await active.workbook('preview', legacyInput, false)).status).toBe(
      403,
    );
    expect(await tally('inventory_stock_movements')).toBe(2);
    expect(await tally('historical_sales')).toBe(1);
    await originalDb.query(
      `UPDATE ${receiptTable} SET source_digest = ?, plan = ?, digest = ? WHERE tenant_id = ? AND id = ?`,
      sha256(bytes),
      original.plan,
      original.digest,
      active.owner.tenantId,
      confirmed.proposalId,
    );

    const salesHeaders = [
      'Date',
      'Document',
      'Row',
      'ID',
      'Name',
      'Quantity',
      'Unit price',
      'Customer',
    ];
    async function historyUpload(row: (string | number)[], filename: string) {
      const sheet = createSheet('Sales');
      write(sheet, [salesHeaders, row]);
      const upload = await ok('inspect', {
        bytes: await adapter.write(createWorkbook([sheet])),
        filename,
      });
      return { uploadId: upload.uploadId, mapping: { sales: mapping.sales } };
    }

    const corrected = await historyUpload(
      [
        '2026-12-07',
        'Corrected reference',
        '7-1',
        'A',
        'Mugs',
        1,
        2.05,
        'Canteen',
      ],
      'corrected-export.xlsx',
    );
    const sameDay = await historyUpload(
      ['2026-12-01', 'Receipt 9', '9-1', 'A', 'Mugs', 1, 4, 'Canteen'],
      'distinct-same-day.xlsx',
    );
    // The same line ID and figures under another receipt number.
    const heldCorrection = {
      canSave: false,
      questions: {
        repeats: [
          { row: 2, reason: 'changed', filename: 'opening-and-history.xlsx' },
        ],
      },
    };
    expect(await ok('preview', corrected)).toMatchObject(heldCorrection);

    // An active same-tenant owner without the history grant gets identical
    // review availability for an overlap and a disjoint source.
    const currentDb = await active.runtime().database();
    const { tenantId, userId } = active.owner;
    const authority = await PermissionCollection.create({ db: currentDb });
    const permission = await authority.findBySlug(
      'commerce.historical-sales.record',
    );
    assert(permission?.id);
    const overrides = await TenantPermissionOverrideCollection.create({
      db: currentDb,
    });
    await currentDb.query(
      `UPDATE ${receiptTable} SET owner_id = ? WHERE tenant_id = ? AND id = ?`,
      'different-owner',
      tenantId,
      confirmed.proposalId,
    );
    await overrides.denyPermission(tenantId, permission.id);
    for (const review of [corrected, sameDay])
      expect(await ok('preview', review)).toMatchObject({
        canSave: false,
        questions: { products: [], locations: [], repeats: [], problems: [] },
      });
    await overrides.inheritPermission(tenantId, permission.id);
    // The review compares rows with products, locations and stock in the app,
    // so it needs the permission to read each of them.
    for (const slug of [
      'products.read',
      'skus.read',
      'inventorylocations.read',
      'stocklevels.read',
    ]) {
      const read = await authority.findBySlug(slug);
      assert(read?.id, slug);
      await overrides.denyPermission(tenantId, read.id);
      expect(await ok('preview', corrected), slug).toMatchObject({
        canSave: false,
        allowed: false,
        questions: { products: [], locations: [], repeats: [], problems: [] },
      });
      await overrides.inheritPermission(tenantId, read.id);
    }
    // Sales another person imported are held too, without naming their file.
    const foreign = await ok('preview', corrected);
    expect(foreign).toMatchObject({
      canSave: false,
      questions: { repeats: [{ row: 2, reason: 'changed' }] },
    });
    expect(foreign.questions?.repeats[0]).not.toHaveProperty('filename');
    await currentDb.query(
      `UPDATE ${receiptTable} SET owner_id = ? WHERE tenant_id = ? AND id = ?`,
      userId,
      tenantId,
      confirmed.proposalId,
    );

    // Past the former cap, page across unrelated opening receipts and retain
    // the real, later-sorted historical receipt as overlap evidence.
    assert(
      currentDb.transaction,
      'The SQLite fixture must support transactions',
    );
    await currentDb.transaction(async (tx) => {
      for (let index = 0; index < 102; index++) {
        const key = `paging-fixture-${index}`;
        await tx.query(
          `INSERT INTO ${receiptTable}
            (tenant_id, owner_id, id, source_key, source_digest, digest, authority, plan, receipt, created_at)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          tenantId,
          userId,
          `0000-${key}`,
          key,
          key,
          key,
          'fixture',
          JSON.stringify({
            preview: {
              opening: [{ product: key, productKey: `external:${key}` }],
              sales: [],
            },
          }),
          JSON.stringify({ products: [] }),
          '2026-12-01',
        );
      }
    });
    expect(await ok('preview', corrected)).toMatchObject(heldCorrection);
    const sameDayPreview = await ok('preview', sameDay);
    const sameDaySaved = await ok('save', {
      ...sameDay,
      digest: sameDayPreview.digest,
    });
    const sameDayReceipt = await ok('apply', {
      proposalId: sameDaySaved.proposalId,
      digest: sameDaySaved.digest,
    });
    expect(sameDayReceipt.receipt?.sales).toMatchObject([
      { currency: 'CAD', amountMinor: 400 },
    ]);
    expect(await tally('inventory_stock_movements')).toBe(2);

    const distinctStock = createSheet('Stock');
    const distinctSales = createSheet('Sales');
    write(distinctStock, [
      ['ID', 'Name', 'On hand', 'Location'],
      ['Z', 'Spoons', 3, 'Shop'],
    ]);
    write(distinctSales, [
      [
        'Date',
        'Document',
        'Row',
        'ID',
        'Name',
        'Quantity',
        'Unit price',
        'Customer',
      ],
      ['2026-12-03', 'Receipt 8', '8-1', 'Z', 'Spoons', 1, 3.5, 'Canteen'],
    ]);
    const distinct = await ok('inspect', {
      bytes: await adapter.write(
        createWorkbook([distinctStock, distinctSales]),
      ),
      filename: 'unrelated.xlsx',
    });
    const separateInput = { ...input, uploadId: distinct.uploadId };
    const separateReview = await ok('preview', separateInput);
    const separate = await ok('save', {
      ...separateInput,
      digest: separateReview.digest,
    });
    const second = await ok('apply', {
      proposalId: separate.proposalId,
      digest: separate.digest,
    });
    expect(second.receipt?.openings).toHaveLength(1);
    expect(second.receipt?.sales).toMatchObject([
      { currency: 'CAD', amountMinor: 350 },
    ]);
    expect(await tally('inventory_stock_movements')).toBe(3);
    expect(await tally('historical_sales')).toBe(3);
    // Outside the first setup too, known columns come back already matched.
    const known = createSheet('Stock');
    write(known, [
      ['Product', 'Unit', 'On hand', 'Location'],
      ['Mugs', 'each', 4, 'Shop'],
    ]);
    const suggested = await ok('inspect', {
      bytes: await (await getSpreadsheets({ type: 'xlsx' })).write(
        createWorkbook([known]),
      ),
      filename: 'known.xlsx',
    });
    expect(
      (await ok('loadUpload', { uploadId: suggested.uploadId }))?.mappingHints,
    ).toContainEqual(
      expect.objectContaining({
        role: 'stock',
        sheet: 'Stock',
        fields: { product: 1, unit: 2, quantity: 3, location: 4 },
      }),
    );
  } finally {
    await app?.close();
    disableTenancy();
    await rm(root, { recursive: true, force: true });
  }
}, 90000);

it('reuses an opening SKU in a separate historical workbook and checks catalog identity and units', async () => {
  const root = await realpath(
    await mkdtemp(join(tmpdir(), 'smrt-workbook-catalog-')),
  );
  let app: App | undefined;
  try {
    const active = await application(join(root, 'owner'), fixtureData);
    app = active;
    await selectTemplate(active, templateId);
    const adapter = await getSpreadsheets({ type: 'xlsx' });
    async function upload(rows: (string | number | boolean)[][]) {
      const source = createSheet('Source');
      rows.forEach((values, row) => {
        values.forEach((value, index) => {
          source.cells.set(row + 1, index + 1, {
            value,
            type:
              typeof value === 'number'
                ? 'number'
                : typeof value === 'boolean'
                  ? 'boolean'
                  : 'text',
          });
        });
      });
      return ok('inspect', {
        bytes: await adapter.write(createWorkbook([source])),
        filename: 'workbook.xlsx',
      });
    }
    type WorkbookApi = NonNullable<Host['workbookImport']>;
    async function ok<Key extends keyof WorkbookApi>(
      key: Key,
      args: Omit<Parameters<WorkbookApi[Key]>[0], 'event'>,
    ) {
      const result = await active.workbook(key, args);
      expect(result.ok, await result.clone().text()).toBe(true);
      return result.json() as ReturnType<WorkbookApi[Key]>;
    }
    async function save(
      args: Omit<Parameters<WorkbookApi['preview']>[0], 'event'>,
    ) {
      const { digest } = await ok('preview', args);
      const { proposalId } = await ok('save', { ...args, digest });
      return { proposalId, digest };
    }

    const opening = await upload([
      ['Code', 'Name', 'Count'],
      ['MUG-100', 'Mugs', 10],
    ]);
    const first = await ok(
      'apply',
      await save({
        uploadId: opening.uploadId,
        openingOn: '2026-12-02',
        mapping: {
          stock: {
            sheet: 'Source',
            headerRow: 1,
            sku: 1,
            product: 2,
            quantity: 3,
            unit: { value: 'each' },
            location: { value: 'Shop' },
          },
        },
      }),
    );
    const header = [
      'Code',
      'Name',
      'Quantity',
      'Date',
      'Price',
      'Receipt',
      'Line ID',
      'Buyer',
    ];
    const line = [
      'MUG-100',
      'Mugs',
      2,
      '2026-12-01',
      2.05,
      'Receipt 1',
      'Line 1',
      'Cafe',
    ];
    const other = [
      'MUG-100',
      'Mugs',
      1,
      '2026-12-01',
      3.01,
      'Receipt 1',
      'Line 2',
      'Deli',
    ];
    const sales = {
      sheet: 'Source',
      headerRow: 1,
      sku: 1,
      product: 2,
      quantity: 3,
      date: 4,
      unitPrice: 5,
      transaction: { column: 6 },
      rowKey: 7,
      counterparty: 8,
      unit: { value: 'each' },
      currency: { value: 'CAD' },
    } as const;
    const conflicting = await upload([header, line, other]);
    const refused = await active.workbook('preview', {
      uploadId: conflicting.uploadId,
      mapping: { sales },
    });
    expect(refused.status).toBe(400);
    expect(await refused.json()).toMatchObject({
      message: expect.stringContaining('different counterparties'),
    });

    for (const value of ['x'.repeat(161), true]) {
      const invalid = await upload([
        header,
        line,
        [...other.slice(0, -1), value],
      ]);
      const response = await active.workbook('preview', {
        uploadId: invalid.uploadId,
        mapping: { sales },
      });
      expect(response.status).toBe(400);
      expect(await response.json()).toMatchObject({
        message: expect.stringContaining('readable counterparty'),
      });
    }

    const wrongName = await upload([
      header,
      [line[0], 'Bowls', ...line.slice(2)],
    ]);
    /** A product question holds the review: it cannot be saved unanswered. */
    async function asks(
      args: Omit<Parameters<WorkbookApi['preview']>[0], 'event'>,
      question: object,
    ) {
      const review = await ok('preview', args);
      expect(review).toMatchObject({
        canSave: false,
        questions: { products: [question] },
      });
      const refused = await active.workbook('save', {
        ...args,
        digest: review.digest,
      });
      expect(refused.status).toBe(409);
      expect(await refused.json()).toMatchObject({
        message: expect.stringContaining('Answer the questions'),
      });
    }
    await asks(
      { uploadId: wrongName.uploadId, mapping: { sales } },
      { reason: 'name', product: 'Bowls', options: [{ product: 'Mugs' }] },
    );

    const history = await upload([header, line, [...other.slice(0, -1), '']]);
    const wrongUnit = {
      reason: 'unit',
      unit: 'box',
      options: [{ product: 'Mugs', unit: 'each', stock: 10 }],
    };
    const inBoxes = { sales: { ...sales, unit: { value: 'box' } } };
    await asks({ uploadId: history.uploadId, mapping: inBoxes }, wrongUnit);

    assert(first.receipt);
    const db = await active.runtime().database();
    const firstProduct = first.receipt.products[0];
    const renamedSku = 'MUG-200';
    const linked = {
      productId: firstProduct.productId,
      skuId: firstProduct.skuId,
    };
    // This profile protects catalog edits. Model a code update made through Products elsewhere.
    await db.query(
      'UPDATE product_skus SET code = ? WHERE tenant_id = ? AND id = ?',
      renamedSku,
      active.owner.tenantId,
      firstProduct.skuId,
    );
    // The code of the earlier import still names the product.
    expect(
      await ok('preview', { uploadId: history.uploadId, mapping: { sales } }),
    ).toMatchObject({
      canSave: true,
      preview: {
        links: { 'sku:MUG-100': { ...linked, skuCode: renamedSku } },
      },
    });
    const renamedHistory = await upload([
      header,
      [renamedSku, ...line.slice(1)],
      [renamedSku, ...other.slice(1, -1), ''],
    ]);
    await asks(
      { uploadId: renamedHistory.uploadId, mapping: inBoxes },
      wrongUnit,
    );
    expect(
      (await ok('historyList', { from: '2026-12-01', to: '2026-12-02' })).sales,
    ).toEqual([]);
    const { rows: locations } = await db.query(
      'SELECT id FROM inventory_locations WHERE tenant_id = ?',
      active.owner.tenantId,
    );
    const binding = {
      locationId: String(locations[0].id),
      skuUnits: { [first.receipt.products[0].skuId]: 'each' },
    };
    const settings = Object.fromEntries(
      stockApprovalTargets.map(({ recipeId }) => [
        recipeId,
        { stock: binding },
      ]),
    );
    const approvalPath = '/api/recipes/approval';
    const approval = await active.dataOf<Review>(approvalPath, {
      action: 'preview',
      settings,
    });
    await active.dataOf(approvalPath, {
      action: 'approve',
      settings,
      revision: approval.revision,
      digest: approval.digest,
    });
    const before = await active.saved();
    await asks(
      { uploadId: renamedHistory.uploadId, mapping: inBoxes },
      wrongUnit,
    );

    const decision = await save({
      uploadId: renamedHistory.uploadId,
      mapping: { sales },
    });
    const applied = await ok('apply', decision);
    expect(applied.receipt?.products).toEqual([
      { ...firstProduct, skuCode: renamedSku, key: `sku:${renamedSku}` },
    ]);
    expect(applied.receipt?.openings).toEqual([]);
    expect(applied.receipt?.sales).toMatchObject([
      { currency: 'CAD', amountMinor: 711, rowCount: 2 },
    ]);
    expect((await ok('apply', decision)).receipt).toEqual(applied.receipt);
    assert(applied.receipt && first.receipt);
    const sale = await ok('historyGet', { id: applied.receipt.sales[0].id });
    expect(sale).toMatchObject({ counterparty: 'Cafe' });
    expect(sale?.lines.map(({ skuId }) => skuId)).toEqual([
      first.receipt.products[0].skuId,
      first.receipt.products[0].skuId,
    ]);
    expect(await active.saved()).toEqual(before);
    for (const table of [
      'products',
      'product_skus',
      'inventory_stock_movements',
      'historical_sales',
    ]) {
      const { rows } = await db.query(
        `SELECT COUNT(*) AS total FROM ${table} WHERE tenant_id = ?`,
        active.owner.tenantId,
      );
      expect(Number(rows[0].total), table).toBe(1);
    }
  } finally {
    await app?.close();
    disableTenancy();
    await rm(root, { recursive: true, force: true });
  }
}, 90000);

it('reaches an older applied workbook receipt after many newer saved reviews', async () => {
  const root = await realpath(
    await mkdtemp(join(tmpdir(), 'smrt-workbook-older-')),
  );
  let app: App | undefined;
  try {
    app = await application(join(root, 'owner'), fixtureData);
    const active = app;
    await selectTemplate(active, templateId);
    const adapter = await getSpreadsheets({ type: 'xlsx' });
    function opening(quantity: number) {
      const sheet = createSheet('Stock');
      [
        ['ID', 'Name', 'On hand', 'Location'],
        ['A', 'Mugs', quantity, 'Shop'],
      ].forEach((cells, row) => {
        cells.forEach((value, col) => {
          sheet.cells.set(row + 1, col + 1, {
            value,
            type: typeof value === 'number' ? 'number' : 'text',
          });
        });
      });
      return adapter.write(createWorkbook([sheet]));
    }
    const mapping = {
      stock: {
        sheet: 'Stock',
        headerRow: 1,
        productKey: 1,
        product: 2,
        quantity: 3,
        unit: { value: 'each' },
        location: { column: 4 },
      },
    };
    type WorkbookApi = NonNullable<Host['workbookImport']>;
    async function ok<Key extends keyof WorkbookApi>(
      key: Key,
      args: Omit<Parameters<WorkbookApi[Key]>[0], 'event'>,
    ) {
      const response = await active.workbook(key, args);
      expect(response.ok, await response.clone().text()).toBe(true);
      return response.json() as ReturnType<WorkbookApi[Key]>;
    }
    const upload = async (bytes: Uint8Array, filename: string) => ({
      uploadId: (await ok('inspect', { bytes, filename })).uploadId,
      mapping,
      openingOn: '2026-12-02',
    });
    // Kept, because a second write of the same cells has another time in it.
    const original = await opening(4);
    const first = await upload(original, 'first.xlsx');
    const review = await ok('preview', first);
    const saved = await ok('save', { ...first, digest: review.digest });
    const applied = await ok('apply', {
      proposalId: saved.proposalId,
      digest: saved.digest,
    });
    expect(applied.receipt).not.toBeNull();

    const db = await active.runtime().database();
    const { tenantId, userId } = active.owner;
    const table = '_smrt_cookbook_workbook_imports';
    for (let index = 0; index < 23; index++) {
      const key = `newer-${String(index).padStart(2, '0')}`;
      await db.query(
        `INSERT INTO ${table}
          (tenant_id, owner_id, id, source_key, source_digest, digest, authority, plan, created_at)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        tenantId,
        userId,
        key,
        key,
        key,
        key,
        'fixture',
        JSON.stringify({ filename: `${key}.xlsx`, preview: {} }),
        // Two rows share a timestamp to exercise the id tiebreak.
        `2999-01-01T00:00:${String(Math.floor(index / 2)).padStart(2, '0')}Z`,
      );
    }
    const walk = async () => {
      const seen: string[] = [];
      let before: string | undefined;
      let pages = 0;
      do {
        const page = (await ok('list', { before })) as unknown as {
          entries: { proposalId: string; filename: string }[];
          next: string | null;
        };
        expect(page.entries.length).toBeLessThanOrEqual(20);
        seen.push(...page.entries.map(({ proposalId }) => proposalId));
        before = page.next ?? undefined;
        pages++;
      } while (before);
      return { seen, pages };
    };
    const firstPage = (await ok('list', {})) as unknown as {
      entries: { proposalId: string }[];
      next: string | null;
    };
    expect(firstPage.entries.map(({ proposalId }) => proposalId)).not.toContain(
      saved.proposalId,
    );
    expect(firstPage.next).toEqual(expect.any(String));
    const traversal = await walk();
    expect(traversal.pages).toBe(2);
    expect(traversal.seen).toHaveLength(24);
    expect(new Set(traversal.seen).size).toBe(24);
    expect(traversal.seen.at(-1)).toBe(saved.proposalId);
    expect(await walk()).toEqual(traversal);
    expect((await active.workbook('list', { before: 'garbage' })).status).toBe(
      400,
    );

    const tally = async (name: string) =>
      Number(
        (
          await db.query(
            `SELECT COUNT(*) AS total FROM ${name} WHERE tenant_id = ?`,
            tenantId,
          )
        ).rows[0].total,
      );
    const ledger = async () => ({
      movements: await tally('inventory_stock_movements'),
      products: await tally('products'),
      receipt: (
        await db.query(
          `SELECT receipt, plan FROM ${table} WHERE tenant_id = ? AND id = ?`,
          tenantId,
          saved.proposalId,
        )
      ).rows[0],
    });
    const before = await ledger();

    // The original file still points at its receipt that paging no longer
    // shows. Another count of the same product is reviewed as a correction.
    const { priorAppliedProposalId } = await ok('inspect', {
      bytes: original,
      filename: 'again.xlsx',
    });
    expect(priorAppliedProposalId).toBe(saved.proposalId);
    const copy = await upload(await opening(9), 'copy.xlsx');
    expect(await ok('preview', copy)).toMatchObject({
      canSave: true,
      preview: { opening: [{ quantity: 9, onHand: 4 }] },
    });
    const receipt = await ok('load', { proposalId: saved.proposalId });
    expect(receipt?.receipt).toEqual(applied.receipt);
    expect(await ledger()).toEqual(before);

    // Another owner cannot open it or learn its id from a review.
    await db.query(
      `UPDATE ${table} SET owner_id = ? WHERE tenant_id = ? AND id = ?`,
      'different-owner',
      tenantId,
      saved.proposalId,
    );
    expect(JSON.stringify(await ok('preview', copy))).not.toContain(
      saved.proposalId,
    );
    expect(
      await (
        await active.workbook('load', { proposalId: saved.proposalId })
      ).json(),
    ).toBeNull();
    // Another tenant cannot open it either.
    await db.query(
      `UPDATE ${table} SET owner_id = ?, tenant_id = ? WHERE tenant_id = ? AND id = ?`,
      userId,
      'other-tenant',
      tenantId,
      saved.proposalId,
    );
    expect(
      await (
        await active.workbook('load', { proposalId: saved.proposalId })
      ).json(),
    ).toBeNull();
  } finally {
    await app?.close();
    disableTenancy();
    await rm(root, { recursive: true, force: true });
  }
}, 90000);

it('takes monthly sales, new counts and newer versions without counting twice', async () => {
  const root = await realpath(
    await mkdtemp(join(tmpdir(), 'smrt-workbook-months-')),
  );
  let app: App | undefined;
  try {
    const active = await application(join(root, 'owner'), fixtureData);
    app = active;
    await selectTemplate(active, templateId);
    const adapter = await getSpreadsheets({ type: 'xlsx' });
    type WorkbookApi = NonNullable<Host['workbookImport']>;
    async function ok<Key extends keyof WorkbookApi>(
      key: Key,
      args: Omit<Parameters<WorkbookApi[Key]>[0], 'event'>,
    ) {
      const result = await active.workbook(key, args);
      expect(result.ok, await result.clone().text()).toBe(true);
      return result.json() as ReturnType<WorkbookApi[Key]>;
    }
    type Rows = (string | number)[][];
    async function upload(sheets: Record<string, Rows>) {
      const { uploadId } = await ok('inspect', {
        bytes: await adapter.write(
          createWorkbook(
            Object.entries(sheets).map(([name, rows]) => {
              const sheet = createSheet(name === 'stock' ? 'Stock' : 'Sales');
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
        ),
        filename: 'workbook.xlsx',
      });
      return {
        uploadId,
        openingOn: '2026-12-01',
        mapping: {
          ...(sheets.stock && { stock: stockMapping }),
          ...(sheets.sales && { sales: salesMapping }),
        },
      };
    }
    const stockMapping = {
      sheet: 'Stock',
      headerRow: 1,
      sku: 1,
      product: 2,
      quantity: 3,
      unit: { value: 'each' },
      location: { value: 'Shop' },
    };
    const salesMapping = {
      sheet: 'Sales',
      headerRow: 1,
      date: 1,
      product: 2,
      quantity: 3,
      unitPrice: 4,
      unit: { value: 'each' },
      currency: { value: 'CAD' },
      transaction: { mode: 'row' },
    };
    const stock = (mugs: number, bowls: number): Rows => [
      ['Code', 'Item', 'On hand'],
      ['M1', 'Mugs', mugs],
      ['B1', 'Bowls', bowls],
    ];
    const month = (number: number): Rows => [
      ['Date', 'Item', 'Sold', 'Price'],
      [`2026-${number}-01`, 'Mugs', 1, 2],
      [`2026-${number}-02`, 'Bowls', 2, 3],
    ];
    async function run(
      args: Omit<Parameters<WorkbookApi['preview']>[0], 'event'>,
    ) {
      const { digest } = await ok('preview', args);
      const { proposalId } = await ok('save', { ...args, digest });
      return ok('apply', { proposalId, digest });
    }
    const db = await active.runtime().database();
    const { tenantId } = active.owner;
    async function totals() {
      const count = async (table: string) =>
        Number(
          (
            await db.query(
              `SELECT COUNT(*) AS total FROM ${table} WHERE tenant_id = ?`,
              tenantId,
            )
          ).rows[0].total,
        );
      const levels = await db.query(
        "SELECT qty FROM inventory_stock_levels WHERE tenant_id = ? AND state = 'available' ORDER BY qty",
        tenantId,
      );
      return {
        products: await count('products'),
        sales: await count('historical_sales'),
        movements: await count('inventory_stock_movements'),
        stock: levels.rows.map(({ qty }) => Number(qty)),
      };
    }

    // Codes on the stock sheet only: still two products.
    const first = await run(
      await upload({ stock: stock(10, 5), sales: month(10) }),
    );
    expect(first.receipt?.products).toHaveLength(2);
    expect(await totals()).toEqual({
      products: 2,
      sales: 2,
      movements: 2,
      stock: [5, 10],
    });

    // The next month has no line IDs and no codes.
    await run(await upload({ sales: month(11) }));
    expect(await totals()).toMatchObject({ products: 2, sales: 4 });

    // An overlapping export holds only the repeated rows.
    const overlap = await upload({
      sales: [...month(11), ...month(12).slice(1)],
    });
    expect(await ok('preview', overlap)).toMatchObject({
      canSave: false,
      questions: { repeats: [{ row: 2 }, { row: 3 }] },
    });
    await run({ ...overlap, decisions: { repeats: [] } });
    expect(await totals()).toMatchObject({ products: 2, sales: 6 });

    // A review made before another import is checked again, not applied.
    const count = await upload({ stock: stock(8, 5) });
    const early = await ok('preview', count);
    const waiting = await ok('save', { ...count, digest: early.digest });
    const newer = {
      ...(await upload({ stock: stock(7, 5) })),
      existingProposalId: first.proposalId,
    };
    const counted = await run(newer);
    expect(counted.receipt).toMatchObject({
      openings: [],
      corrections: [
        expect.objectContaining({ movementId: expect.any(String) }),
      ],
    });
    expect(counted.preview.opening).toMatchObject([
      { quantity: 7, onHand: 10 },
      { quantity: 5, onHand: 5 },
    ]);
    const after = { products: 2, sales: 6, movements: 3, stock: [5, 7] };
    expect(await totals()).toEqual(after);
    const { rows } = await db.query(
      "SELECT qty, from_state || '/' || reason_code AS correction FROM inventory_stock_movements WHERE tenant_id = ? AND source_type = 'WorkbookCount'",
      tenantId,
    );
    // Three taken off the shelf: the amount, and the state it left.
    expect(rows).toEqual([{ qty: 3, correction: 'available/stock-count' }]);
    expect(await ok('load', { proposalId: waiting.proposalId })).toMatchObject({
      canApply: false,
    });
    const stale = await active.workbook('apply', {
      proposalId: waiting.proposalId,
      digest: waiting.digest,
    });
    expect(stale.status).toBe(409);
    expect(await stale.json()).toMatchObject({
      message: expect.stringContaining('Check the rows again'),
    });

    // The same file again answers with its receipt and adds nothing.
    await run(newer);
    expect(await totals()).toEqual(after);

    // One file, its other sheet later.
    const both = await upload({
      stock: stock(7, 6),
      sales: [month(12)[0], ['2026-12-20', 'Mugs', 1, 2]],
    });
    await run({ ...both, mapping: { stock: stockMapping } });
    await run({ ...both, mapping: { sales: salesMapping } });
    expect(await totals()).toEqual({
      products: 2,
      sales: 7,
      movements: 4,
      stock: [6, 7],
    });
  } finally {
    await app?.close();
    disableTenancy();
    await rm(root, { recursive: true, force: true });
  }
}, 90000);
