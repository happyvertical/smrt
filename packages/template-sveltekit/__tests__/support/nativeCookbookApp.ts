import { withApprovalRevision } from './approvalRevision.js';
import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { mkdir, readFile, symlink, writeFile } from 'node:fs/promises';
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
import type { ChatGPTPlanConnection } from '@happyvertical/smrt-inference/server';
import type { RequestEvent } from '@sveltejs/kit';
import { build } from 'esbuild';
import { expect } from 'vitest';
import {
  readWorkspacePackages,
  workspaceClosure,
} from '../../../smrt-desktop/wrapper/scripts/build-desktop-app.mjs';
import { testHomeEnvironment } from '../../../vitest/src/test-home.js';
import { prepareCookbookHost } from '../../host/generate.js';
import { createCookbookApplication } from '../../host/server.js';

/**
 * A compiled, real cookbook host over the native stock-market fixture:
 * onboarding, owner approval, setup operations and package mounts all run for
 * real. Used by the native stock tests that need the whole host.
 */
export const origin = 'http://127.0.0.1:4999';
const fixture = new URL('../../fixtures/native-stock-market/', import.meta.url);
export const templateId = 'stock-market';
export const stockApprovalTargets = [
  'commerce.market-stock',
  'commerce.purchase-stock',
].map((recipeId) => ({ recipeId, bindingId: 'stock' }));
type Host = ReturnType<typeof createCookbookApplication>;
type Surface = NonNullable<Host['recipeSurfaces']>;
export type FixtureResponse = Record<string, unknown>;

export const sha256 = (value: Uint8Array | string) =>
  createHash('sha256').update(value).digest('hex');

export async function compileFixture(
  sourceRoot: string,
  publishProfile: (profile: unknown) => void,
) {
  const packageName = '@fixture/workbook-ingress';
  const workspace = readWorkspacePackages(
    resolve(import.meta.dirname, '../../../..'),
  );
  const project = JSON.parse(
    await readFile(new URL('../../package.json', import.meta.url), 'utf8'),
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
  publishProfile(
    (await compile('native-profile', prepared.nativeProfile))
      .nativeStockProfile,
  );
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
    '../../cookbook-template/src/lib/server/native-recipes.js'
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


export async function application(
  root: string,
  data: Fixture,
  options: {
    configuredAssistant?: boolean;
    chatgpt?: ChatGPTPlanConnection;
    /** Stand-ins for Claude Code and Codex. */
    cli?: Parameters<typeof createCookbookApplication>[0]['cli'];
    /**
     * Models a build does not know about, read on every open: an older build
     * booting a profile written by a newer one.
     */
    unknownModels?: () => readonly string[];
    /** The downloaded model's control, for a model answering in its place. */
    managedLocalModel?: Parameters<
      typeof createCookbookApplication
    >[0]['managedLocalModel'];
    /** Document intake seams: clock, extraction adapter, maintenance interval. */
    intake?: Parameters<typeof createCookbookApplication>[0]['intake'];
    /** The same app on another computer has the same id. */
    appId?: string;
  } = {},
) {
  const { sourceRoot, packageName, activationManifest, activationLoaders } =
    data;
  const appId = options.appId ?? `workbook-${randomUUID()}`;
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
  const lazyActivation = () => {
    const unknown = new Set(options.unknownModels?.() ?? []);
    const manifest = {
      ...activationManifest,
      models: Object.fromEntries(
        Object.entries(activationManifest.models).filter(
          ([id]) => !unknown.has(id),
        ),
      ),
    };
    return {
      manifest,
      loaders: activationLoaders,
      alwaysOn: [
        ...Object.keys(manifest.models).filter((id) =>
          /^@happyvertical\/smrt-(users|profiles|tenancy|chat|approvals|preferences|inference|secrets|jobs|languages):/.test(
            id,
          ),
        ),
        ...data.nativeStorageModels,
      ],
    };
  };
  async function open() {
    host = createCookbookApplication({
      lazyActivation: { ...lazyActivation(), scope: randomUUID() },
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
      ...(options.chatgpt ? { chatgpt: options.chatgpt } : {}),
      ...(options.cli ? { cli: options.cli } : {}),
      ...(options.managedLocalModel
        ? { managedLocalModel: options.managedLocalModel }
        : {}),
      nativeRecipes,
      workflowBudget: { steps: 3 },
      ...(options.intake ? { intake: options.intake } : {}),
      ...(options.configuredAssistant ? {} : { assistant: {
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
      } }),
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
  /** The assistant's tool names, as the signed-in owner's layout lists them. */
  async function assistantTools() {
    const response = await request('/', undefined, true, async (event) =>
      Response.json(await host.load(event)),
    );
    expect(response.ok, await response.clone().text()).toBe(true);
    return (
      (await response.json()) as {
        assistantToolCatalog: {
          definition: { name: string };
          annotations?: { readOnlyHint?: boolean };
        }[];
      }
    ).assistantToolCatalog;
  }
  return {
    request,
    assistantTools,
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
    host: () => host,
    owner,
  };
}

export type Fixture = Awaited<ReturnType<typeof compileFixture>>;
export type App = Awaited<ReturnType<typeof application>>;

export async function selectTemplate(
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

export interface Review {
  revision: number;
  digest: string;
  input: FixtureResponse;
}

export async function setup<T>(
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
