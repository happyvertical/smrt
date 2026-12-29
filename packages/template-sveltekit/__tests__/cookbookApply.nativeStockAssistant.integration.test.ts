import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import {
  mkdir,
  mkdtemp,
  readFile,
  realpath,
  rm,
  writeFile,
} from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { readAssistantTurnStream } from '@happyvertical/smrt-chat/assistant-turn';
import { isRuntimeModelEnabled } from '@happyvertical/smrt-core/runtime-exposure';
import {
  type ChatGPTPlanConnection,
  createAgentCliService,
} from '@happyvertical/smrt-inference/server';
import {
  InventoryLocationCollection,
  StockRecipe,
} from '@happyvertical/smrt-inventory';
import type { OnboardingState } from '@happyvertical/smrt-svelte/onboarding';
import {
  disableTenancy,
  enableTenancy,
  withTenant,
} from '@happyvertical/smrt-tenancy';
import type { RequestEvent } from '@sveltejs/kit';
import { afterAll, beforeAll, expect, it, vi } from 'vitest';
import { testHomeEnvironment } from '../../vitest/src/test-home.js';
import { changeProblem } from '../host/approval-details.js';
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

const levelsPath = '/api/recipes/inventory/stock/levels';
const toolName = 'inventory_stock_levels';
const level = '@happyvertical/smrt-inventory:StockLevel';
const sku = '@happyvertical/smrt-products:Sku';
const location = '@happyvertical/smrt-inventory:InventoryLocation';
const heldPermissions = [
  'stocklevels.read',
  'skus.read',
  'inventorylocations.read',
];

let root: string;
let fixtureData: Fixture;

beforeAll(async () => {
  root = await realpath(await mkdtemp(join(tmpdir(), 'smrt-stock-assistant-')));
  fixtureData = await compileFixture(join(root, 'source'), (profile) => {
    generatedNativeProfile = profile;
  });
});

afterAll(async () => {
  disableTenancy();
  await rm(root, { recursive: true, force: true });
});

it('reviews a workbook-derived composition, rechecks the owner upload after restart, and imports only on a separate approval', async () => {
  const app = await application(join(root, 'workbook-first'), fixtureData);
  try {
    const bytes = await readFile(
      new URL(
        '../fixtures/native-stock-market/opening-stock.xlsx',
        import.meta.url,
      ),
    );
    const path = '/api/onboarding';
    const upload = async () => {
      const response = await app.workbook('inspect', {
        bytes,
        filename: 'opening-stock.xlsx',
      });
      expect(response.ok).toBe(true);
      return (await response.json()) as { uploadId: string };
    };
    const propose = async (uploadId: string) => {
      const state = await app.dataOf<OnboardingState>(path);
      return app.dataOf<OnboardingState>(path, {
        action: 'propose',
        revision: state.revision,
        uploadId,
      });
    };
    let start = await app.dataOf<OnboardingState>(path);
    start = await app.dataOf(path, {
      action: 'welcome',
      revision: start.revision,
    });
    await app.dataOf(path, { action: 'skip', revision: start.revision });
    const before = await app.saved();
    const first = await upload();
    let state = await propose(first.uploadId);
    expect(state.proposal?.recipes.map((recipe) => recipe.id)).toContain(
      'commerce.market-stock',
    );
    expect(
      state.proposal?.mappingHints.some((hint) => hint.role === 'stock'),
    ).toBe(true);
    expect(state.templates).toEqual([]);
    expect(await app.saved()).toEqual(before);
    const id = state.proposal!.id;
    expect(
      (
        await app.request(path, {
          action: 'edit',
          revision: state.revision,
          recipeIds: ['not.installed'],
        })
      ).status,
    ).toBe(400);
    expect(
      (
        await app.request(
          path,
          { action: 'preview', revision: state.revision, id },
          false,
        )
      ).ok,
    ).toBe(false);
    state = await app.dataOf(path, {
      action: 'preview',
      revision: state.revision,
      id,
    });
    expect(await app.saved()).toEqual(before);
    await app.reopen();
    state = await app.dataOf(path);
    expect(state.proposal?.sourceAvailable).toBe(false);
    expect(
      (await app.request(path, { action: 'apply', revision: state.revision }))
        .status,
    ).toBe(409);
    expect(await app.saved()).toEqual(before);
    const second = await upload();
    state = await propose(second.uploadId);
    expect(state.proposal?.id).not.toBe(id);
    await selectTemplate(app, state.proposal!.id);
    const applied = await app.saved();
    expect(applied.cookbook.recipes).toContain('commerce.market-stock');
    const input = {
      uploadId: second.uploadId,
      mapping: {
        stock: {
          sheet: 'Stock Snapshot',
          headerRow: 1,
          productKey: 1,
          product: 2,
          quantity: 3,
          unit: { value: 'each' },
          location: { value: 'Main' },
        },
      },
      openingOn: '2026-12-02',
    };
    const review = await app.workbook('preview', input);
    expect(review.ok).toBe(true);
    const { digest } = (await review.json()) as { digest: string };
    const saved = await app.workbook('save', { ...input, digest });
    expect(saved.ok).toBe(true);
    const receipt = (await saved.json()) as {
      proposalId: string;
      receipt: unknown;
    };
    expect(receipt.receipt).toBeNull();
    const imported = await app.workbook('apply', {
      proposalId: receipt.proposalId,
      digest,
    });
    expect(imported.ok, await imported.clone().text()).toBe(true);
    expect(
      ((await imported.json()) as { receipt: unknown }).receipt,
    ).toBeTruthy();
    await app.reopen();
    expect(await app.saved()).toEqual(applied);
    expect((await app.dataOf<OnboardingState>(path)).completed).toBe(true);

    // The wizard's app names no item model of its own, yet its stock rows are
    // named, sorted and found by product.
    expect(applied.cookbook.features).not.toContain(sku);
    const locals = localsFor(app, await ownerPermissions(app));
    const surface = app.surface();
    assert(surface);
    const levels = await surface.modelPage(level, locals, 1);
    expect(levels.rows.length).toBeGreaterThan(1);
    const items = await surface.modelRowsByIds(
      sku,
      locals,
      levels.rows.map((row) => String(row.skuId)),
    );
    expect(items).toHaveLength(levels.rows.length);
    const [wanted] = items;
    const found = await surface.modelPage(sku, locals, 1, String(wanted.name));
    expect(found.rows.map((row) => row.id)).toContain(wanted.id);
    const only = await surface.modelPage(level, locals, 1, '', {
      field: 'skuId',
      values: [wanted.id],
    });
    expect(only.rows.map((row) => row.skuId)).toEqual([wanted.id]);
    await expect(
      surface.modelPage(level, locals, 1, '', { field: 'qty', values: ['1'] }),
    ).rejects.toThrow('This record filter is unavailable.');
    // Naming rows needs the item permission and opens no item screen.
    expect(
      await surface.modelRowsByIds(sku, localsFor(app, ['stocklevels.read']), [
        wanted.id,
      ]),
    ).toEqual([]);
    expect(
      isRuntimeModelEnabled(sku, {
        surface: 'rest',
        tenantId: app.owner.tenantId,
      }),
    ).toBe(false);
  } finally {
    await app.close();
    disableTenancy();
  }
}, 120000);

it('interprets a workbook through the explicitly selected ChatGPT plan with no tools on the wire', async () => {
  const model = 'gpt-6-astra';
  const requests: Record<string, unknown>[] = [];
  let reply = '';
  const noNetwork = vi.fn(async () => {
    throw new Error('Unexpected network request');
  });
  vi.stubGlobal('fetch', noNetwork);
  const chatgpt: ChatGPTPlanConnection = {
    status: async () => ({
      signedIn: true,
      signingIn: false,
      account: { label: 'fixture' },
    }),
    models: async () => [{ id: model, label: 'Fixture model' }],
    defaultModel: async () => model,
    clientOptions: async (selection) => ({
      type: 'chatgpt-plan',
      clientId: 'fixture-client',
      defaultModel: selection?.model,
      sessionManager: { accessToken: async () => 'fixture-token' },
      fetch: async (input: RequestInfo | URL, init?: RequestInit) => {
        const request = new Request(input, init);
        expect(request.method).toBe('POST');
        expect(request.url).toBe('https://api.openai.com/v1/responses');
        requests.push(await request.json());
        const events = [
          { type: 'response.output_text.delta', delta: reply },
          { type: 'response.completed', response: { model } },
        ];
        return new Response(
          events.map((event) => `data: ${JSON.stringify(event)}\n\n`).join(''),
          {
            headers: { 'content-type': 'text/event-stream' },
          },
        );
      },
    }),
    start: async () => {
      throw new Error('Already signed in');
    },
    cancel: async () => {},
    signOut: async () => ({ remoteRevocationConfirmed: true }),
  };
  let app: App | undefined;
  try {
    app = await application(join(root, 'interpret-chatgpt'), fixtureData, {
      configuredAssistant: true,
      chatgpt,
    });
    const path = '/api/onboarding';
    const connect = '/api/connect-ai';
    const active = app;
    const status = await active.request(
      connect,
      undefined,
      true,
      active.host().connectAi.GET,
    );
    expect(await status.json()).toMatchObject({
      engine: null,
      configured: false,
      chatgpt: { signedIn: true },
    });
    expect(
      (
        await active.request(
          connect,
          { action: 'select', engine: 'chatgpt' },
          true,
          active.host().connectAi.POST,
        )
      ).ok,
    ).toBe(true);
    let state = await active.dataOf<OnboardingState>(path);
    state = await active.dataOf(path, {
      action: 'welcome',
      revision: state.revision,
    });
    state = await active.dataOf(path, {
      action: 'continue',
      revision: state.revision,
    });
    const bytes = await readFile(
      new URL(
        '../fixtures/native-stock-market/opening-stock.xlsx',
        import.meta.url,
      ),
    );
    const upload = await active.workbook('inspect', {
      bytes,
      filename: 'fixture.xlsx',
    });
    expect(upload.ok).toBe(true);
    const { uploadId } = await upload.json();
    state = await active.dataOf(path, {
      action: 'propose',
      uploadId,
      revision: state.revision,
    });
    const candidate = state.proposal!.recipes.find((entry) => !entry.selected)!;
    reply = JSON.stringify({
      status: 'revise',
      recipes: [{ id: candidate.id, selected: true }],
      mappings: [],
    });
    const prepared = await active.dataOf<OnboardingState>(path, {
      action: 'prepare_ai',
      operation: 'interpret',
      revision: state.revision,
    });
    expect(prepared.aiDisclosure?.destination).toMatchObject({
      provider: 'ChatGPT',
      model,
      offDevice: true,
    });
    expect(requests).toHaveLength(0);
    const next = await active.dataOf<OnboardingState>(path, {
      action: 'confirm_ai',
      operation: 'interpret',
      revision: state.revision,
      consentId: prepared.aiDisclosure!.consentId,
    });
    expect(
      next.proposal?.recipes.find((entry) => entry.id === candidate.id)
        ?.selected,
    ).toBe(true);
    expect(requests).toEqual([
      { model, stream: true, store: false, input: expect.any(Array) },
    ]);
    expect(JSON.stringify(requests)).not.toContain('Product A');
    state = await active.dataOf(path, {
      action: 'back',
      revision: next.revision,
    });
    state = await active.dataOf(path, {
      action: 'blank',
      revision: state.revision,
    });
    expect(state.proposal?.uploadId).toBeNull();
    expect(requests).toHaveLength(1);
    await selectTemplate(active, state.proposal!.id);
    await active.reopen();
    const retained = await active.request(
      connect,
      undefined,
      true,
      active.host().connectAi.GET,
    );
    expect(await retained.json()).toMatchObject({
      engine: 'chatgpt',
      configured: true,
    });
    const { thread } = await active.dataOf<{ thread: { id: string } }>(
      '/api/assistant/threads',
      { title: 'Blank app assistant' },
    );
    reply = 'Your blank app is ready.';
    const chat = await active.request(
      `/api/assistant/threads/${thread.id}/messages`,
      {
        content: 'Is my blank app ready?',
        clientRequestId: randomUUID(),
      },
    );
    expect(chat.ok, await chat.clone().text()).toBe(true);
    const turn = await readAssistantTurnStream<{ content?: string }>(
      chat,
      () => {},
    );
    expect(turn.done?.message?.content).toBe(reply);
    expect(requests).toHaveLength(2);
    expect(requests[1]).toMatchObject({ model });
    expect(noNetwork).not.toHaveBeenCalled();
  } finally {
    await app?.close();
    disableTenancy();
    vi.unstubAllGlobals();
  }
}, 120000);

it('keeps a consented API call on its exact configured provider, endpoint and model', async () => {
  const openai = {
    provider: 'openai',
    baseUrl: 'http://127.0.0.1:23230/v1',
    model: 'local-fixture',
  };
  const anthropic = {
    provider: 'anthropic',
    baseUrl: 'https://api.anthropic.invalid',
    model: 'claude-sonnet-4-6',
  };
  const calls: Array<{ url: string; body: Record<string, unknown> }> = [];
  let reply = '';
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const request = new Request(input, init);
      const body = (await request.json()) as Record<string, unknown>;
      calls.push({ url: request.url, body });
      if (request.url === `${openai.baseUrl}/chat/completions`) {
        return Response.json({
          id: 'fixture',
          object: 'chat.completion',
          created: 1,
          model: openai.model,
          choices: [
            {
              index: 0,
              message: { role: 'assistant', content: reply },
              // biome-ignore lint/style/useNamingConvention: OpenAI protocol field.
              finish_reason: 'stop',
            },
          ],
          usage: {
            // biome-ignore lint/style/useNamingConvention: OpenAI protocol field.
            prompt_tokens: 1,
            // biome-ignore lint/style/useNamingConvention: OpenAI protocol field.
            completion_tokens: 1,
            // biome-ignore lint/style/useNamingConvention: OpenAI protocol field.
            total_tokens: 2,
          },
        });
      }
      if (request.url === `${anthropic.baseUrl}/v1/messages`) {
        return Response.json({
          id: 'fixture',
          type: 'message',
          role: 'assistant',
          model: anthropic.model,
          content: [{ type: 'text', text: reply }],
          // biome-ignore lint/style/useNamingConvention: Anthropic protocol field.
          stop_reason: 'end_turn',
          usage: {
            // biome-ignore lint/style/useNamingConvention: Anthropic protocol field.
            input_tokens: 1,
            // biome-ignore lint/style/useNamingConvention: Anthropic protocol field.
            output_tokens: 1,
          },
        });
      }
      throw new Error('Unexpected API request');
    }),
  );
  let app: App | undefined;
  try {
    app = await application(join(root, 'revision-api'), fixtureData, {
      configuredAssistant: true,
    });
    const active = app;
    const { apiKeyServices, createInferenceSettingsPage } = await import(
      '../host/settings.js'
    );
    const configure = async ({ provider, baseUrl, model }: typeof openai) => {
      const response = await active.request(
        '/settings/inference',
        {},
        true,
        async (event) => {
          const { actions, load } = createInferenceSettingsPage(
            active.host().inferenceSettings,
          );
          const form = (payload: unknown) => {
            const request = new FormData();
            request.set('payload', JSON.stringify(payload));
            return {
              ...event,
              request: new Request(event.url, {
                method: 'POST',
                body: request,
              }),
            };
          };
          expect(
            await actions.saveDefaults(
              form({ mode: 'byo', provider, baseUrl, model }),
            ),
          ).toMatchObject({ ok: true });
          expect(
            await actions.saveKey(
              form({ provider, baseUrl, key: 'synthetic-api-key' }),
            ),
          ).toMatchObject({ ok: true });
          // The API key screen reopens on what was saved: OpenAI's API at
          // another address is its "Other" service.
          expect(
            apiKeyServices(
              (await load({ ...event, depends: () => {} } as never)) as never,
            ).defaults,
          ).toMatchObject({
            provider: provider === 'openai' ? 'other' : provider,
            baseUrl,
            keySet: true,
          });
          return new Response();
        },
      );
      expect(response.ok).toBe(true);
    };
    await configure(openai);
    const connect = '/api/connect-ai';
    expect(
      (
        await active.request(
          connect,
          { action: 'select', engine: 'api' },
          true,
          active.host().connectAi.POST,
        )
      ).ok,
    ).toBe(true);
    const path = '/api/onboarding';
    let state = await active.dataOf<OnboardingState>(path);
    state = await active.dataOf(path, {
      action: 'welcome',
      revision: state.revision,
    });
    state = await active.dataOf(path, {
      action: 'continue',
      revision: state.revision,
    });
    state = await active.dataOf(path, {
      action: 'blank',
      revision: state.revision,
    });
    const prepare = (note: string) =>
      active.dataOf<OnboardingState>(path, {
        action: 'prepare_ai',
        operation: 'revise',
        revision: state.revision,
        note,
      });
    const confirm = (note: string, receipt: OnboardingState) =>
      active.request(path, {
        action: 'confirm_ai',
        operation: 'revise',
        revision: state.revision,
        note,
        consentId: receipt.aiDisclosure!.consentId,
      });
    const candidate = state.proposal!.recipes.find((entry) => !entry.selected)!;
    const note = `Add ${candidate.label}`;
    reply = JSON.stringify({
      status: 'revise',
      recipes: [{ id: candidate.id, selected: true }],
      mappings: [],
    });
    const initial = await prepare(note);
    expect(initial.aiDisclosure?.destination).toMatchObject({
      provider: openai.provider,
      model: openai.model,
      route: 'http://127.0.0.1:23230',
    });
    expect(calls).toHaveLength(0);
    const accepted = await confirm(note, initial);
    expect(accepted.ok, await accepted.clone().text()).toBe(true);
    state = (await accepted.json()) as OnboardingState;
    expect(calls).toHaveLength(1);
    expect(calls[0]).toMatchObject({
      url: `${openai.baseUrl}/chat/completions`,
      body: { model: openai.model },
    });
    expect(calls[0]?.body).not.toHaveProperty('tools');

    const remove = `Remove ${candidate.label}`;
    const stale = await prepare(remove);
    await configure(anthropic);
    expect((await confirm(remove, stale)).status).toBe(409);
    expect(calls).toHaveLength(1);
    reply = JSON.stringify({
      status: 'revise',
      recipes: [{ id: candidate.id, selected: false }],
      mappings: [],
    });
    const next = await prepare(remove);
    expect(next.aiDisclosure?.destination).toEqual({
      provider: anthropic.provider,
      model: anthropic.model,
      route: anthropic.baseUrl,
      offDevice: true,
    });
    const done = await confirm(remove, next);
    expect(done.ok, await done.clone().text()).toBe(true);
    expect(calls).toHaveLength(2);
    expect(calls[1]).toMatchObject({
      url: `${anthropic.baseUrl}/v1/messages`,
      body: { model: anthropic.model },
    });
    expect(calls[1]?.body).not.toHaveProperty('tools');
  } finally {
    await app?.close();
    disableTenancy();
    vi.unstubAllGlobals();
  }
}, 120000);

it('offers the portable catalog alongside stock, activates a reviewed different cookbook, and persists it through restart', async () => {
  const app = await application(join(root, 'general-catalog'), fixtureData);
  try {
    const path = '/api/onboarding';
    let state = await app.dataOf<OnboardingState>(path);
    state = await app.dataOf(path, {
      action: 'welcome',
      revision: state.revision,
    });
    state = await app.dataOf(path, {
      action: 'skip',
      revision: state.revision,
    });
    expect(state.templates).toHaveLength(18);
    for (const id of [
      'fresh',
      'stock-market',
      'bakery',
      'mechanic',
      'welder',
      'yoga-studio',
    ]) {
      expect(
        state.templates.find((template) => template.id === id)?.missing,
      ).toEqual([]);
    }
    expect(
      state.templates.find((template) => template.id === 'agency')?.missing,
    ).toContain('projects.tracker');
    const before = await app.saved();
    expect(
      (
        await app.request(path, {
          action: 'preview',
          id: 'agency',
          revision: state.revision,
        })
      ).ok,
    ).toBe(false);
    expect(await app.saved()).toEqual(before);
    await selectTemplate(app, 'yoga-studio');
    const selected = await app.saved();
    expect(selected.cookbook.recipes).toContain('events.calendar');
    expect(app.host().workbookImport).toBeDefined();
    const layout = async () => {
      const response = await app.request('/', undefined, true, async (event) =>
        Response.json(await app.host().load(event)),
      );
      expect(response.ok).toBe(true);
      return (await response.json()) as { enabledModels: string[] };
    };
    expect((await layout()).enabledModels).toContain(
      '@happyvertical/smrt-events:Event',
    );
    await app.reopen();
    expect(await app.saved()).toEqual(selected);
    expect(app.host().workbookImport).toBeDefined();
    expect((await layout()).enabledModels).toContain(
      '@happyvertical/smrt-events:Event',
    );
    await selectTemplate(app, templateId);
    expect((await app.saved()).cookbook.recipes).toContain(
      'commerce.market-stock',
    );
    expect(app.surface()?.stockLevels).toBeTypeOf('function');
  } finally {
    await app.close();
    disableTenancy();
  }
}, 120000);

interface Stocked {
  skus: Record<string, string>;
  locations: Record<string, string>;
}

/** Approve the market stock cookbook with the named products, then receive the quantities. */
async function stock(
  app: App,
  products: readonly { name: string; unit: string }[],
  receipts: readonly { product: string; location: string; qty: number }[],
  extraLocations: readonly string[] = [],
  approve = true,
): Promise<Stocked> {
  await selectTemplate(app, 'fresh');
  await selectTemplate(app, templateId);
  const skus: Record<string, string> = {};
  for (const { name } of products)
    skus[name] = (
      await setup<{ skuId: string }>(
        app,
        'products.simple',
        'setupStockProduct',
        {
          operationId: `product:${name}`,
          name,
        },
      )
    ).skuId;
  const { id: first } = await setup<{ id: string }>(
    app,
    StockRecipe.id,
    'setupLocation',
    {
      operationId: 'first-location',
      name: 'Shed',
    },
  );
  const locations: Record<string, string> = {};
  locations.Shed = first;
  enableTenancy();
  await withTenant({ tenantId: app.owner.tenantId }, async () => {
    const collection = await InventoryLocationCollection.create({
      db: await app.runtime().database(),
    });
    for (const name of extraLocations)
      locations[name] = (await collection.create({ code: `loc-${name}`, name }))
        .id!;
  });
  if (!approve) return { skus, locations };
  const settings = Object.fromEntries(
    stockApprovalTargets.map(({ recipeId }) => [
      recipeId,
      {
        stock: {
          locationId: first,
          skuUnits: Object.fromEntries(
            products.map(({ name, unit }) => [skus[name], unit]),
          ),
        },
      },
    ]),
  );
  const approvalPath = '/api/recipes/approval';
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
  let n = 0;
  for (const { product, location: where, qty } of receipts)
    await app.dataOf('/api/recipes/inventory/stock/receive', {
      operationId: `receipt:${++n}`,
      skuId: skus[product],
      locationId: locations[where],
      qty,
      sourceType: 'Harvest',
      sourceId: `harvest-${n}`,
      effectiveAt: '2026-12-14T15:00:00.000Z',
    });
  return { skus, locations };
}

const localsFor = (app: App, permissions: readonly string[]) => ({
  user: { id: app.owner.userId },
  tenantId: app.owner.tenantId,
  principalKind: 'human',
  permissions: [...permissions],
});

async function ownerPermissions(app: App) {
  // The owner session's real grants, as the signed-in layout carries them.
  const response = await app.request('/', undefined, true, async (event) =>
    Response.json({
      permissions: (event.locals as { permissions?: string[] }).permissions,
    }),
  );
  return ((await response.json()) as { permissions: string[] }).permissions;
}

async function lookup(app: App, query: Record<string, string>) {
  const response = await app.request(
    `${levelsPath}?${new URLSearchParams(query)}`,
  );
  return {
    status: response.status,
    body: (await response.json()) as Record<string, any>,
  };
}

async function snapshot(app: App) {
  const database = await app.runtime().database();
  const out: Record<string, unknown> = { state: await app.saved() };
  for (const table of [
    'inventory_stock_levels',
    'inventory_stock_movements',
    'inventory_stock_operation_receipts',
    '_smrt_cookbook_workbook_imports',
    'contracts',
  ])
    out[table] = (await database.tableExists?.(table))
      ? (await database.query(`SELECT * FROM ${table} ORDER BY id`)).rows
      : null;
  return JSON.stringify(out);
}

it('answers authorized stock-level reads exactly as the Stock levels view shows them', async () => {
  let app: App | undefined;
  try {
    app = await application(join(root, 'owner'), fixtureData);
    // Before approval nothing is offered, and nothing leaks.
    await selectTemplate(app, 'fresh');
    expect(
      (await app.assistantTools()).map((t) => t.definition.name),
    ).not.toContain(toolName);
    expect((await lookup(app, { product: 'Carrots' })).status).toBe(404);
    await app.close();
    app = await application(join(root, 'owner2'), fixtureData);

    // Every read the profile names is a permission this app's owner holds.
    const recipes = await fixtureData.createNativeRecipes(async () => null);
    const granted = await ownerPermissions(app);
    const named = Object.values(recipes?.references ?? {});
    expect(named.length).toBeGreaterThan(0);
    for (const { permission } of named) expect(granted).toContain(permission);

    const { skus, locations } = await stock(
      app,
      [
        { name: 'Carrots', unit: 'kg' },
        { name: 'Carrots (bunched)', unit: 'bunch' },
        { name: 'Kale', unit: 'kg' },
      ],
      [
        { product: 'Carrots', location: 'Shed', qty: 12.5 },
        { product: 'Carrots (bunched)', location: 'Shed', qty: 4 },
        { product: 'Kale', location: 'Shed', qty: 3.25 },
        { product: 'Kale', location: 'Shed 2', qty: 1.75 },
      ],
      ['Shed 2'],
    );
    // Labour is sold, never counted: no unit, no stock (#6503).
    await setup(app, 'products.simple', 'setupStockProduct', {
      operationId: 'product:Sharpening',
      name: 'Sharpening',
      stock: 'not_counted',
    });
    const before = await snapshot(app);

    // The tool is in the assistant's catalog, read-only.
    const tool = (await app.assistantTools()).find(
      (t) => t.definition.name === toolName,
    );
    expect(tool?.annotations?.readOnlyHint).toBe(true);

    // Exact quantity and unit equal the Stock levels view (same reads, same units).
    const owner = await ownerPermissions(app);
    const locals = localsFor(app, owner);
    const surface = app.surface();
    assert(surface);
    const view = await surface.modelPage(level, locals, 1, '');
    const skuLabels = new Map(
      (
        await surface.modelRowsByIds(
          sku,
          locals,
          view.rows.map((r) => String(r.skuId)),
        )
      ).map((r) => [r.id, String(r.name)]),
    );
    const placeLabels = new Map(
      (
        await surface.modelRowsByIds(
          location,
          locals,
          view.rows.map((r) => String(r.locationId)),
        )
      ).map((r) => [r.id, String(r.name)]),
    );
    const units = await surface.stockUnits(
      locals,
      view.rows.map((r) => String(r.skuId)),
    );
    const shown = view.rows.map((r) => ({
      product: skuLabels.get(String(r.skuId)),
      location: placeLabels.get(String(r.locationId)),
      state: r.state,
      qty: Number(r.qty),
      unit: units.get(String(r.skuId)),
    }));
    expect(shown).toHaveLength(4);
    const kale = await lookup(app, { product: 'kale' });
    expect(kale.status).toBe(200);
    expect(kale.body).toMatchObject({
      status: 'ok',
      unit: 'kg',
      totals: { available: 5 },
    });
    expect(
      kale.body.levels.map((l: any) => ({
        product: kale.body.product.label,
        location: l.location.label,
        state: l.state,
        qty: l.qty,
        unit: kale.body.unit,
      })),
    ).toEqual(
      expect.arrayContaining(shown.filter((row) => row.product === 'Kale')),
    );
    expect(kale.body.levels).toHaveLength(2);
    const exact = await lookup(app, { product: 'carrots', location: 'shed' });
    expect(exact.body).toMatchObject({
      status: 'ok',
      matched: 'exact',
      unit: 'kg',
      totals: { available: 12.5 },
      levels: [{ location: { label: 'Shed' }, state: 'available', qty: 12.5 }],
    });
    expect(shown).toContainEqual({
      product: 'Carrots',
      location: 'Shed',
      state: 'available',
      qty: 12.5,
      unit: 'kg',
    });

    // Ambiguity is returned for the user to resolve, never guessed.
    const product = await lookup(app, { product: 'carr' });
    expect(product.body).toMatchObject({
      status: 'ambiguous',
      field: 'product',
      more: false,
    });
    expect(product.body.alternatives.map((a: any) => a.id).sort()).toEqual(
      [skus.Carrots, skus['Carrots (bunched)']].sort(),
    );
    const place = await lookup(app, { product: 'kale', location: 'she' });
    expect(place.body).toMatchObject({
      status: 'ambiguous',
      field: 'location',
    });
    expect(place.body.alternatives.map((a: any) => a.id).sort()).toEqual(
      [locations.Shed, locations['Shed 2']].sort(),
    );
    expect((await lookup(app, { product: 'leek' })).body).toEqual({
      status: 'not_found',
      field: 'product',
    });
    // A product whose stock is not counted says so, and shows no zero.
    expect((await lookup(app, { product: 'sharpening' })).body).toEqual({
      status: 'not_counted',
      product: { id: expect.any(String), label: 'Sharpening' },
    });
    expect((await lookup(app, { product: 'kale', unknown: '1' })).status).toBe(
      400,
    );
    // With no product it lists what the view lists, no more and no less.
    const everything = await lookup(app, {});
    expect(everything.body).toMatchObject({ status: 'ok', more: false });
    expect(everything.body.stock).toHaveLength(shown.length);
    expect(everything.body.stock).toEqual(
      expect.arrayContaining(
        shown.map((row) =>
          expect.objectContaining({
            ...row,
            skuId: skus[row.product as keyof typeof skus],
            locationId: locations[row.location as keyof typeof locations],
          }),
        ),
      ),
    );
    expect((await lookup(app, { unknown: '1' })).status).toBe(400);

    // A change naming a record this app does not have never reaches the owner.
    const mayLook = localsFor(app, owner);
    const problem = (args: Record<string, unknown>) =>
      changeProblem(args, surface.referenceModels(), (model, ids) =>
        surface.findRecords(model, ids, mayLook),
      );
    const receipt = {
      skuId: skus.Kale,
      locationId: locations.Shed,
      sourceId: 'DELIVERY-1',
      effectiveAt: '2026-12-22T10:00:00Z',
    };
    expect(await problem(receipt)).toBeNull();
    expect(await problem({ ...receipt, skuId: 'KALE-1' })).toMatch(/^skuId/);
    expect(await problem({ ...receipt, locationId: 'SHED' })).toMatch(
      /^locationId/,
    );
    // A real record of the wrong kind is no better than a made-up one.
    expect(await problem({ ...receipt, skuId: locations.Shed })).toMatch(
      /^skuId/,
    );
    expect(await problem({ customerId: 'made-up' })).toMatch(/^customerId/);
    expect(await problem({ contractId: 'made-up' })).toMatch(/^contractId/);
    // Kinds the app cannot look up, or this person may not, are left alone.
    expect(await problem({ ...receipt, lotId: 'any' })).toBeNull();
    const cannotLook = localsFor(app, []);
    expect(
      await changeProblem(
        { skuId: 'made-up' },
        surface.referenceModels(),
        (model, ids) => surface.findRecords(model, ids, cannotLook),
      ),
    ).toBeNull();

    // A role missing any of the three grants is neither offered nor served.
    for (const missing of heldPermissions) {
      const permissions = owner.filter((slug) => slug !== missing);
      expect(
        await surface.stockLevels({
          tenantId: app.owner.tenantId,
          actor: { type: 'user', id: app.owner.userId },
          permissions,
        }),
      ).toBeNull();
      for (const query of ['?product=kale', '']) {
        const url = new URL(`${levelsPath}${query}`, 'http://127.0.0.1:4999');
        const denied = await surface.rest({
          url,
          request: new Request(url),
          params: { path: 'inventory/stock/levels' },
          locals: localsFor(app, permissions),
          cookies: { get: () => undefined, getAll: () => [] },
        } as unknown as RequestEvent);
        expect(denied.status).toBe(403);
        expect(JSON.stringify(await denied.json())).not.toMatch(
          new RegExp(`${skus.Kale}|Kale`),
        );
      }
    }
    // The listed tool is read-only and runs under the held principal.
    const held = await surface.stockLevels({
      tenantId: app.owner.tenantId,
      actor: { type: 'user', id: app.owner.userId },
      permissions: owner,
    });
    assert(held);
    expect(held.slug).toBe('stocklevels.read');
    expect(held.tool.effect).toBe('read');
    expect(
      await held.tool.handler({
        principal: { tenantId: app.owner.tenantId },
        arguments: { product: 'kale' },
      }),
    ).toMatchObject({ status: 'ok' });
    // Another tenant id cannot be borrowed.
    expect(
      await surface.stockLevels({
        tenantId: '00000000-0000-4000-8000-0000000000aa',
        actor: { type: 'user', id: app.owner.userId },
        permissions: owner,
      }),
    ).toBeNull();

    // No request above wrote anything.
    expect(await snapshot(app)).toBe(before);
    // A write method is never served here.
    expect(
      (await app.request(levelsPath, { product: 'kale' })).status,
    ).not.toBe(200);
    expect(await snapshot(app)).toBe(before);

    // Plugin Mode MCP (app.plugin token) exposes and executes inventory_stock_levels.
    const host = app.host();
    const connect = await app.request(
      '/api/plugin-mode',
      { action: 'connect', client: 'codex' },
      true,
      host.pluginMode,
    );
    expect(connect.status, await connect.clone().text()).toBe(200);
    const { readFile } = await import('node:fs/promises');
    const pluginConfig = JSON.parse(
      await readFile(
        join(app.runtime().applicationStateRoot(), 'plugin-mode/codex.json'),
        'utf8',
      ),
    ) as { token: string };
    const beforeMcp = await snapshot(app);
    const mcpRpc = async (body: {
      method: string;
      params?: { name?: string; [key: string]: unknown };
      [key: string]: unknown;
    }) => {
      const mcpUrl = new URL('/mcp', 'http://127.0.0.1:4999');
      const res = await host.mcp({
        url: mcpUrl,
        request: new Request(mcpUrl, {
          method: 'POST',
          headers: {
            authorization: `Bearer ${pluginConfig.token}`,
            'content-type': 'application/json',
            accept: 'application/json, text/event-stream',
            'mcp-protocol-version': '2026-07-28',
            'mcp-method': body.method,
            ...(body.params?.name ? { 'mcp-name': body.params.name } : {}),
          },
          body: JSON.stringify(body),
        }),
        params: {},
        locals: {},
        cookies: { get: () => undefined, getAll: () => [] },
        getClientAddress: () => '127.0.0.1',
        route: { id: null },
      } as unknown as RequestEvent);
      expect(res.status, await res.clone().text()).toBe(200);
      const text = await res.text();
      const line = text.split('\n').find((entry) => entry.startsWith('data: '));
      return JSON.parse(line ? line.slice('data: '.length) : text);
    };
    const mcpMeta = {
      'io.modelcontextprotocol/protocolVersion': '2026-07-28',
      'io.modelcontextprotocol/clientCapabilities': {},
    };
    const listedMcp = await mcpRpc({
      jsonrpc: '2.0',
      id: 1,
      method: 'tools/list',
      params: { _meta: mcpMeta },
    });
    expect(
      listedMcp.result.tools.map((t: { name: string }) => t.name),
    ).toContain(toolName);
    const calledMcp = await mcpRpc({
      jsonrpc: '2.0',
      id: 2,
      method: 'tools/call',
      params: {
        name: toolName,
        arguments: { product: 'kale' },
        _meta: mcpMeta,
      },
    });
    expect(calledMcp.result.isError).not.toBe(true);
    expect(calledMcp.result.structuredContent).toMatchObject({
      status: 'ok',
      unit: 'kg',
      totals: { available: 5 },
    });
    expect(await snapshot(app)).toBe(beforeMcp);

    // Every other list its pages show can be looked up and totalled too.
    const callMcp = async (
      id: number,
      name: string,
      args: Record<string, unknown>,
    ) =>
      (
        await mcpRpc({
          jsonrpc: '2.0',
          id,
          method: 'tools/call',
          params: { name, arguments: args, _meta: mcpMeta },
        })
      ).result;
    const found = await callMcp(3, 'records_find', {
      list: 'Stock levels',
      filters: [{ field: 'product', value: 'kale' }],
    });
    expect(found.structuredContent).toMatchObject({ found: 2 });
    expect(found.structuredContent.records[0]).toMatchObject({
      product: 'Kale',
      skuId: skus.Kale,
      unit: 'kg',
    });
    // Kilograms and bunches are never added together.
    const totals = await callMcp(4, 'records_report', {
      list: 'Stock levels',
      calculate: [{ what: 'sum', field: 'qty' }],
    });
    expect(totals.structuredContent.rows).toEqual([
      { unit: 'kg', 'sum qty': '17.5 kg' },
      { unit: 'bunch', 'sum qty': '4 bunch' },
    ]);
    // Days are asked of the database; the opening stock is dated 14 December.
    const moved = async (id: number, from: string, to: string) =>
      (
        await callMcp(id, 'records_report', {
          list: 'Stock movements',
          from,
          to,
        })
      ).structuredContent;
    expect((await moved(7, '2026-12-14', '2026-12-14')).rows).toEqual([
      { count: 4 },
    ]);
    expect(await moved(8, '2026-11-01', '2026-12-10')).toMatchObject({
      nothingMatched: true,
    });
    const located = async (id: number, from: string) =>
      (
        await callMcp(id, 'records_find', {
          list: 'Locations',
          from,
          to: '2099-12-31',
        })
      ).structuredContent;
    expect((await located(9, '2020-01-01')).found).toBeGreaterThan(0);
    expect(await located(10, '2099-01-01')).toMatchObject({ found: 0 });
    expect(await snapshot(app)).toBe(beforeMcp);

    // Adding a product waits for the owner, then runs once.
    const productCount = async () =>
      (await callMcp(5, 'records_report', { list: 'Products' }))
        .structuredContent.rows[0].count as number;
    const products = await productCount();
    const proposed = await callMcp(6, 'products_simple_setup_stock_product', {
      operationId: 'assistant-beets',
      name: 'Beets',
    });
    expect(proposed.structuredContent, JSON.stringify(proposed)).toMatchObject({
      status: 'approval_required',
    });
    expect(await productCount()).toBe(products);
    const { approvalId } = proposed.structuredContent as { approvalId: string };
    const { approvals } = await app.dataOf<{
      approvals: {
        id: string;
        presentation?: { details?: { label: string; value: string }[] };
      }[];
    }>('/api/assistant/approvals');
    const waiting = approvals.find(({ id }) => id === approvalId);
    expect(waiting?.presentation?.details).toContainEqual({
      label: 'Name',
      value: 'Beets',
    });
    const decided = await app.request(
      `/api/assistant/approvals/${approvalId}/decide`,
      { approve: true },
    );
    expect(decided.ok, await decided.clone().text()).toBe(true);
    expect(await productCount()).toBe(products + 1);

    // A caller without a list's permission is not told the list exists.
    const labels = async (permissions: readonly string[]) =>
      (await surface.readableLists(localsFor(app as App, permissions))).map(
        ({ lookup }) => lookup.label,
      );
    expect(await labels(owner)).toEqual(
      expect.arrayContaining(['Products', 'Stock levels', 'Stock movements']),
    );
    expect(await labels(['skus.read'])).toEqual(['Stock items']);
    expect(await labels([])).toEqual([]);
  } finally {
    await app?.close();
    disableTenancy();
  }
}, 180000);

it('runs Claude Code and Codex on stock through the app’s own checked tools only', async () => {
  const home = join(root, 'terminal-home');
  const bin = join(home, 'bin');
  await mkdir(bin, { recursive: true });
  const stub = (
    await readFile(
      new URL(
        '../../inference/src/agent-cli/test-fixtures/stub-cli.mjs',
        import.meta.url,
      ),
      'utf8',
    )
  ).replace(
    '#!/usr/bin/env node',
    `#!${process.execPath}
const asked = process.argv.slice(2).join(' ');
if (asked === '--version') { console.log('1.2.3'); process.exit(0); }
if (asked === 'auth status') { console.log('{"loggedIn":true}'); process.exit(0); }
if (asked === 'login status') { console.log('Logged in using ChatGPT'); process.exit(0); }`,
  );
  for (const binary of ['claude', 'codex'])
    await writeFile(join(bin, binary), stub, { mode: 0o700 });
  const app = await application(join(root, 'terminal'), fixtureData, {
    configuredAssistant: true,
    cli: createAgentCliService({
      env: Object.fromEntries([
        ...Object.entries(testHomeEnvironment()),
        ['HOME', home],
        ['PATH', `${bin}:${dirname(process.execPath)}:/usr/bin:/bin`],
      ]),
      platform: process.platform,
      home,
      loginShell: false,
      systemDirs: [],
    }),
  });
  const replies: string[] = [];
  const http = createServer(async (incoming, outgoing) => {
    const chunks: Buffer[] = [];
    for await (const chunk of incoming) chunks.push(Buffer.from(chunk));
    const url = new URL('/mcp', 'http://127.0.0.1:4999');
    const response = await app.host().mcp({
      url,
      request: new Request(url, {
        method: 'POST',
        headers: Object.entries(incoming.headers).filter(
          (entry): entry is [string, string] => typeof entry[1] === 'string',
        ),
        body: Buffer.concat(chunks),
      }),
      params: {},
      locals: {},
      cookies: { get: () => undefined, getAll: () => [] },
      getClientAddress: () => '127.0.0.1',
      route: { id: null },
    } as unknown as RequestEvent);
    outgoing.writeHead(response.status, Object.fromEntries(response.headers));
    const sent = await response.text();
    replies.push(sent);
    outgoing.end(sent);
  });
  try {
    await new Promise<void>((done) => http.listen(4999, '127.0.0.1', done));
    await stock(
      app,
      [{ name: 'Carrots', unit: 'kg' }],
      [{ product: 'Carrots', location: 'Shed', qty: 12.5 }],
    );
    const before = await snapshot(app);
    for (const engine of ['claude-code', 'codex']) {
      const connection = async (body?: object) => {
        const response = await app.request(
          '/api/connect-ai',
          body,
          true,
          async (event) =>
            body
              ? app.host().connectAi.POST(event)
              : app.host().connectAi.GET(event),
        );
        expect(response.status, await response.clone().text()).toBe(200);
        return response.json();
      };
      expect(
        (await connection()).tools.find(
          ({ tool }: { tool: string }) => tool === engine,
        ),
      ).toMatchObject({ installed: true, signedIn: true, ready: true });
      await connection({ action: 'select', engine });
      const { thread } = await app.dataOf<{ thread: { id: string } }>(
        '/api/assistant/threads',
        { title: engine },
      );
      const ask = async (content: string) => {
        const response = await app.request(
          `/api/assistant/threads/${thread.id}/messages`,
          { content, clientRequestId: randomUUID() },
        );
        expect(response.status, await response.clone().text()).toBe(200);
        const seen: unknown[] = [];
        await readAssistantTurnStream(response, (event) => {
          seen.push(event);
        });
        return JSON.stringify(seen);
      };
      const answer = await ask(`tool ${toolName} {"product":"Carrots"}`);
      expect(replies.pop()).toContain('"available":12.5');
      expect(answer).toContain('All done.');
      expect(answer).not.toContain('"error"');
      // A stock level is only ever changed by its own operations.
      await expect(ask('tool stock_levels_create {}')).rejects.toThrow(
        'Could not complete this request',
      );
      expect(await snapshot(app)).toBe(before);
    }
  } finally {
    http.close();
    await app.close();
  }
});

it('keeps each tenant to its own stock', async () => {
  let first: App | undefined;
  let second: App | undefined;
  try {
    first = await application(join(root, 'tenant-a'), fixtureData);
    const a = await stock(
      first,
      [{ name: 'Carrots', unit: 'kg' }],
      [{ product: 'Carrots', location: 'Shed', qty: 5 }],
    );
    const aLookup = (await lookup(first, { product: 'carrots' })).body;
    expect(aLookup).toMatchObject({ unit: 'kg', totals: { available: 5 } });
    // One live host per process: close the first tenant before opening the next.
    await first.close();
    first = undefined;
    second = await application(join(root, 'tenant-b'), fixtureData);
    await stock(
      second,
      [{ name: 'Carrots', unit: 'each' }],
      [{ product: 'Carrots', location: 'Shed', qty: 99 }],
    );
    expect((await lookup(second, { product: 'carrots' })).body).toMatchObject({
      unit: 'each',
      totals: { available: 99 },
    });
    expect((await lookup(second, { skuId: a.skus.Carrots })).body).toEqual({
      status: 'not_found',
      field: 'product',
    });
    expect(
      JSON.stringify((await lookup(second, { product: 'carrots' })).body),
    ).not.toContain(a.skus.Carrots);
  } finally {
    await first?.close();
    await second?.close();
    disableTenancy();
  }
}, 180000);

it('offers nothing before approval', async () => {
  let app: App | undefined;
  try {
    app = await application(join(root, 'unapproved'), fixtureData);
    await stock(app, [{ name: 'Kale', unit: 'kg' }], [], [], false);
    expect(
      (await app.assistantTools()).map((t) => t.definition.name),
    ).not.toContain(toolName);
    expect((await lookup(app, { product: 'kale' })).status).toBe(404);
    expect(
      await app.surface()?.stockLevels({
        tenantId: app.owner.tenantId,
        actor: { type: 'user', id: app.owner.userId },
        permissions: heldPermissions,
      }),
    ).toBeNull();
  } finally {
    await app?.close();
    disableTenancy();
  }
}, 180000);

it('revises an owner proposal through the explicitly connected local Ollama protocol', async () => {
  // Exercise the actual SDK and native local-engine fence. Only synthetic
  // localhost HTTP responses are intercepted, so no local daemon is needed.
  const requests: Record<string, unknown>[] = [];
  let reply = '';
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
      const url = new URL(
        typeof input === 'string'
          ? input
          : input instanceof URL
            ? input.href
            : input.url,
      );
      if (url.origin !== 'http://127.0.0.1:11434')
        throw new Error('Unexpected network request');
      if (url.pathname === '/api/version')
        return Response.json({ version: '0.40.22' });
      if (url.pathname === '/api/show')
        return Response.json({
          // biome-ignore lint/style/useNamingConvention: Ollama protocol field.
          model_info: {
            'general.architecture': 'fixture',
            'fixture.context_length': 32768,
          },
        });
      if (url.pathname === '/api/chat') {
        expect(init?.redirect).toBe('error');
        requests.push(JSON.parse(String(init?.body)));
        return Response.json({
          model: 'fixture:latest:local',
          done: true,
          // biome-ignore lint/style/useNamingConvention: Ollama protocol field.
          done_reason: 'stop',
          message: { role: 'assistant', content: reply },
          // biome-ignore lint/style/useNamingConvention: Ollama protocol field.
          prompt_eval_count: 20,
          // biome-ignore lint/style/useNamingConvention: Ollama protocol field.
          eval_count: 10,
        });
      }
      throw new Error('Unexpected Ollama request');
    }),
  );
  let app: App | undefined;
  try {
    app = await application(join(root, 'revision-local'), fixtureData, {
      configuredAssistant: true,
    });
    const active = app;
    const path = '/api/onboarding';
    const connect = '/api/connect-ai';
    let state = await app.dataOf<OnboardingState>(path);
    state = await app.dataOf(path, {
      action: 'welcome',
      revision: state.revision,
    });
    const { createInferenceSettingsPage } = await import('../host/settings.js');
    const defaults = async (model: string) =>
      active.request('/settings/inference', {}, true, async (event) => {
        const { actions } = createInferenceSettingsPage(
          active.host().inferenceSettings,
        );
        const form = new FormData();
        form.set(
          'payload',
          JSON.stringify({
            mode: 'local',
            provider: 'ollama',
            baseUrl: 'http://127.0.0.1:11434',
            model,
          }),
        );
        expect(
          await actions.saveDefaults({
            ...event,
            request: new Request(event.url, { method: 'POST', body: form }),
          }),
        ).toMatchObject({ ok: true });
        return new Response();
      });
    const status = async () =>
      (
        await active.request(
          connect,
          undefined,
          true,
          active.host().connectAi.GET,
        )
      ).json();
    const post = (body: unknown, authenticated = true) =>
      active.request(
        connect,
        body,
        authenticated,
        active.host().connectAi.POST,
      );
    let inventory: string[] = [];
    const stubDiscovery = () =>
      vi
        .spyOn(active.host().inferenceSettings, 'discoverModels')
        .mockImplementation(async () => ({
          discovered: [
            {
              service: 'ollama',
              baseUrl: 'http://127.0.0.1:11434',
              models: inventory,
            },
          ],
        }));
    let discovery = stubDiscovery();
    const list = async () => (await post({ action: 'local-servers' })).json();
    const choose = async () =>
      post({ action: 'use-local-server', id: 'ollama' });
    const { thread } = await active.dataOf<{ thread: { id: string } }>(
      '/api/assistant/threads',
      { title: 'AI selection' },
    );
    const send = () =>
      active.request(`/api/assistant/threads/${thread.id}/messages`, {
        content: 'Describe the app',
        clientRequestId: randomUUID(),
      });
    await defaults('fixture');
    const unselected = await send();
    expect(unselected.status).toBe(503);
    expect(await unselected.json()).toMatchObject({ code: 'ai_unavailable' });
    expect(requests).toHaveLength(0);
    expect((await post({ action: 'local-servers' }, false)).status).toBe(403);
    expect(
      (
        await post({
          action: 'use-local-server',
          id: 'ollama',
          baseUrl: 'https://example.test',
        })
      ).status,
    ).toBe(400);
    expect(
      (await post({ action: 'use-local-server', id: 'unknown' })).status,
    ).toBe(400);
    expect(discovery).not.toHaveBeenCalled();
    expect(await list()).toEqual({
      servers: [
        {
          id: 'ollama',
          label: 'Ollama',
          address: 'http://127.0.0.1:11434',
          available: false,
        },
      ],
      active: null,
    });
    expect((await choose()).status).toBe(409);
    state = await app.dataOf(path, {
      action: 'skip',
      revision: state.revision,
    });
    expect((await status()).engine).toBeNull();
    expect(requests).toHaveLength(0);
    state = await app.dataOf(path, {
      action: 'back',
      revision: state.revision,
    });
    inventory = ['fixture', 'other-model'];
    expect((await list()).servers[0].available).toBe(true);
    expect((await choose()).status).toBe(200);
    expect(await status()).toMatchObject({
      apiLocalProvider: 'ollama',
      apiReady: true,
      configured: true,
      engine: 'api',
    });
    expect((await list()).active).toBe('ollama');
    inventory = ['other-model'];
    expect((await choose()).status).toBe(409);
    expect(requests).toHaveLength(0);
    inventory = ['other-model', 'fixture'];
    discovery.mockRestore();
    await active.reopen();
    discovery = stubDiscovery();
    expect((await list()).active).toBe('ollama');
    expect(await status()).toMatchObject({ engine: 'api', configured: true });
    expect((await choose()).status).toBe(200);
    // The saved fixture model wins even when it is now listed second.
    expect(requests).toHaveLength(0);
    state = await app.dataOf<OnboardingState>(path);
    discovery.mockRestore();
    const before = (await app.saved()).cookbook;
    state = await app.dataOf(path, {
      action: 'continue',
      revision: state.revision,
    });
    const bytes = await readFile(
      new URL(
        '../fixtures/native-stock-market/opening-stock.xlsx',
        import.meta.url,
      ),
    );
    const upload = await app.workbook('inspect', {
      bytes,
      filename: 'fixture.xlsx',
    });
    expect(upload.ok).toBe(true);
    const { uploadId } = await upload.json();
    state = await app.dataOf(path, {
      action: 'propose',
      uploadId,
      revision: state.revision,
    });
    expect(state.revisionAvailable).toBe(true);
    expect(requests).toHaveLength(0);
    const candidate = state.proposal!.recipes.find(
      (recipe) => !recipe.selected,
    )!;
    expect(candidate).toBeDefined();
    state = await app.dataOf(path, {
      action: 'preview',
      id: state.proposal!.id,
      revision: state.revision,
    });
    expect(state.preview).toBeTruthy();
    const old = state;
    reply = JSON.stringify({
      status: 'revise',
      recipes: [{ id: candidate.id, selected: true }],
      mappings: [],
    });
    const prepare = (revision: string, note: string) =>
      active.dataOf<OnboardingState>(path, {
        action: 'prepare_ai',
        operation: 'revise',
        revision,
        note,
      });
    const confirm = (revision: string, note: string, consentId: string) =>
      active.request(path, {
        action: 'confirm_ai',
        operation: 'revise',
        revision,
        consentId,
        note,
      });
    const revisionNote = `Add ${candidate.label}`;
    const prepared = await prepare(state.revision, revisionNote);
    expect(prepared.aiDisclosure?.destination).toEqual({
      provider: 'ollama',
      model: 'fixture',
      route: 'http://127.0.0.1:11434',
      offDevice: false,
    });
    expect(prepared.aiDisclosure?.messages).toHaveLength(2);
    expect(requests).toHaveLength(0);
    const accepted = await confirm(
      state.revision,
      revisionNote,
      prepared.aiDisclosure!.consentId,
    );
    expect(accepted.ok, await accepted.clone().text()).toBe(true);
    state = (await accepted.json()) as OnboardingState;
    expect(
      state.proposal?.recipes.find(({ id }) => id === candidate.id)?.selected,
    ).toBe(true);
    expect(state.proposal?.id).not.toBe(old.proposal?.id);
    expect(state.preview).toBeNull();
    expect((await app.saved()).cookbook).toEqual(before);
    expect(requests).toHaveLength(1);
    expect(requests[0]).toMatchObject({
      model: 'fixture:latest:local',
      format: { type: 'object' },
      truncate: false,
      shift: false,
    });
    expect(requests[0]).not.toHaveProperty('tools');
    expect(JSON.stringify(requests[0])).not.toContain('Product A');
    expect(requests[0]?.messages).toEqual(prepared.aiDisclosure?.messages);
    reply = '{malformed';
    const invalidNote = 'Try another revision';
    const invalid = await prepare(state.revision, invalidNote);
    expect(
      (
        await confirm(
          state.revision,
          invalidNote,
          invalid.aiDisclosure!.consentId,
        )
      ).status,
    ).toBe(400);
    expect((await app.dataOf<OnboardingState>(path)).proposal).toEqual(
      state.proposal,
    );
    const staleNote = 'Remove it';
    const stale = await prepare(state.revision, staleNote);
    await defaults('different-fixture');
    expect(
      (await confirm(state.revision, staleNote, stale.aiDisclosure!.consentId))
        .status,
    ).toBe(409);
    expect(await status()).toMatchObject({ engine: null, configured: false });
    expect(requests).toHaveLength(2);
    expect((await app.dataOf<OnboardingState>(path)).proposal).toEqual(
      state.proposal,
    );
    await app.reopen();
    const reopened = await app.dataOf<OnboardingState>(path);
    expect(reopened.proposal?.id).toBe(state.proposal?.id);
    expect(reopened.proposal?.sourceAvailable).toBe(false);
    expect(reopened.revisionAvailable).toBe(false);
    expect((await app.saved()).cookbook).toEqual(before);
  } finally {
    await app?.close();
    disableTenancy();
    vi.unstubAllGlobals();
  }
}, 120000);
