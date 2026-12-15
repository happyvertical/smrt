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
import { loadVerifiedSmrtGenerationSnapshot } from '@happyvertical/smrt-core/vite-plugin';
import { StockRecipe } from '@happyvertical/smrt-inventory';
import { disableTenancy } from '@happyvertical/smrt-tenancy';
import { getSpreadsheets, profileWorkbook } from '@happyvertical/spreadsheets';
import type { RequestEvent } from '@sveltejs/kit';
import { build } from 'esbuild';
import { expect, it, vi } from 'vitest';
import {
  readWorkspacePackages,
  workspaceClosure,
} from '../../smrt-desktop/wrapper/scripts/build-desktop-app.mjs';
import { testHomeEnvironment } from '../../vitest/src/test-home.js';
import { prepareCookbookHost } from '../host/generate.js';
import { createCookbookApplication } from '../host/server.js';

const origin = 'http://127.0.0.1:4999';
const fixture = new URL('../fixtures/native-stock-market/', import.meta.url);
const templateId = 'stock-market';
const productRecipeId = 'products.simple';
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
  session = owner.sessionId;

  async function request(path: string, body?: unknown, authenticated = true) {
    const url = new URL(path, origin);
    const native = host.recipeSurfaces;
    assert(native);
    const effective = path.startsWith('/api/assistant/')
      ? host.assistant.handle
      : path === '/api/onboarding'
        ? host.onboarding
        : path === '/api/recipes/setup'
          ? native.setup
          : path === '/api/recipes/approval'
            ? native.approval
            : native.rest;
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
  return {
    request,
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

it('selects the same installed cookbook and applies one approved workbook opening receipt', async () => {
  const root = await realpath(
    await mkdtemp(join(tmpdir(), 'smrt-workbook-ingress-')),
  );
  let app: App | undefined;
  try {
    const fixtureData = await compileFixture(join(root, 'source'));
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
    const stockRows = async () => {
      const database = await workbookApp.runtime().database();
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
    };
    const workbookSelectionHash = await selectTemplate(
      app,
      opening.templateId,
      async () => {
        expect((await workbookApp.request(receiptRoute, {})).status).toBe(404);
        expect(await stockRows()).toEqual({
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

    const settings = Object.fromEntries(
      ['commerce.market-stock', 'commerce.purchase-stock'].map((recipeId) => [
        recipeId,
        { stock: { locationId, skuUnits: { [skuId]: 'each' } } },
      ]),
    );
    const approvalPath = '/api/recipes/approval';
    const preview = await app.dataOf<Review>(approvalPath, {
      action: 'preview',
      settings,
    });
    const approve = { ...preview, action: 'approve', settings };
    expect(
      (await app.request(approvalPath, { ...approve, digest: 'wrong' })).status,
    ).toBe(409);
    expect((await app.request(approvalPath, approve, false)).status).toBe(403);
    expect((await app.request(receiptRoute, {})).status).toBe(404);
    expect(await stockRows()).toEqual({
      movements: [],
      receipts: [],
      levels: [],
    });
    await app.dataOf(approvalPath, approve);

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
    const rows = await stockRows();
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
