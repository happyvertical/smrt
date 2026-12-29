/**
 * Tests for the generated SvelteKit sync-apply batch route (#1759): target
 * collection from the manifest, template shape, and file emission — testing
 * the generator, not the generated output's runtime (which delegates to
 * `processSyncApplyBatch`, covered by the core sync tests).
 */

import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { build } from 'esbuild';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { apiPrincipalFromLocals, authorize } from '../generators/route-authz';
import type { SmartObjectManifest } from '../scanner/types';
import { RouteFilePlan } from './generated-route-files';
import { generateCollectionAccessImports } from './sveltekit-config-import';
import type { SvelteKitOptions } from './sveltekit-generator';
import {
  collectSyncApplyTargets,
  generateSyncApplyRoute as generateSyncApplyRouteInto,
  generateSyncApplyRouteTemplate,
  syncModelScope,
} from './sync-apply-route';

/** Plan, check and commit the route as the generator does; true if written. */
function generateSyncApplyRoute(
  projectRoot: string,
  manifest: SmartObjectManifest,
  options: SvelteKitOptions,
): boolean {
  const plan = new RouteFilePlan();
  generateSyncApplyRouteInto(projectRoot, manifest, options, plan);
  plan.preflight();
  return plan.commit().length > 0;
}

function manifestWith(
  objects: Record<string, Record<string, unknown>>,
): SmartObjectManifest {
  return {
    version: '1',
    timestamp: Date.now(),
    objects,
  } as unknown as SmartObjectManifest;
}

const productDef = {
  className: 'Product',
  collection: 'products',
  fields: {
    name: { type: 'text' },
    sku: { type: 'text', readonly: true },
  },
  methods: {},
  decoratorConfig: { api: true },
};

const ACCESS_IMPORTS = generateCollectionAccessImports(
  '/consumer',
  '/consumer/src/routes/api/sync/apply',
  {},
  ['getCollection'],
);

describe('collectSyncApplyTargets', () => {
  it('collects api-enabled objects with their mutating ops and policy data', () => {
    const targets = collectSyncApplyTargets(
      manifestWith({
        Product: productDef,
        Report: {
          className: 'Report',
          collection: 'reports',
          fields: {},
          methods: {},
          decoratorConfig: {
            api: {
              include: ['list', 'get', 'create'],
              public: true,
              writable: ['title'],
            },
            tenantScoped: { mode: 'optional' },
          },
        },
      }),
    );

    expect(targets).toHaveLength(2);
    const product = targets.find((t) => t.segment === 'products');
    expect(product).toMatchObject({
      registryKey: 'Product',
      ops: ['create', 'update', 'delete'],
      publicAccess: false,
    });
    // The write policy is read at run time by `prepareWriteInput`.
    expect(product).not.toHaveProperty('readonlyFields');
    expect(product).not.toHaveProperty('writableAllowlist');
    const report = targets.find((t) => t.segment === 'reports');
    expect(report).toMatchObject({
      registryKey: 'Report',
      ops: ['create'],
      publicAccess: true,
    });
    // Tenancy is resolved per item at request time (#5375), never from the
    // manifest.
    expect(product).not.toHaveProperty('tenantScoped');
    expect(report).not.toHaveProperty('tenantScoped');
  });

  it('skips api-disabled objects, collection classes, and read-only APIs', () => {
    const targets = collectSyncApplyTargets(
      manifestWith({
        Hidden: {
          className: 'Hidden',
          collection: 'hiddens',
          fields: {},
          methods: {},
          decoratorConfig: { api: false },
        },
        ReadOnly: {
          className: 'ReadOnly',
          collection: 'readonlys',
          fields: {},
          methods: {},
          decoratorConfig: { api: { include: ['list', 'get'] } },
        },
        ProductCollection: {
          className: 'ProductCollection',
          collection: 'products',
          fields: {},
          methods: {},
          decoratorConfig: { api: true },
          extends: 'SmrtCollection',
          extendsTypeArg: 'Product',
        },
        SpecialProductCollection: {
          className: 'SpecialProductCollection',
          collection: 'products',
          fields: {},
          methods: {},
          decoratorConfig: { api: true },
          extends: 'ProductCollection',
        },
      }),
    );
    expect(targets).toHaveLength(0);
  });

  it('keeps qualified manifest keys verbatim so getCollection() resolves unambiguously', () => {
    // Two loaded packages may declare the same simple class name; the
    // generated route must pass the registry key exactly as the generated
    // CRUD routes do (qualified keys stay qualified).
    const targets = collectSyncApplyTargets(
      manifestWith({
        '@happyvertical/smrt-products:Product': productDef,
      }),
    );
    expect(targets[0].registryKey).toBe('@happyvertical/smrt-products:Product');

    const content = generateSyncApplyRouteTemplate(targets, ACCESS_IMPORTS);
    expect(content).toContain(
      'registryKey: "@happyvertical/smrt-products:Product"',
    );
  });
});

describe('generateSyncApplyRouteTemplate', () => {
  const targets = collectSyncApplyTargets(
    manifestWith({
      Product: productDef,
      Report: {
        className: 'Report',
        collection: 'reports',
        fields: {},
        methods: {},
        decoratorConfig: {
          api: { include: ['list', 'create'], public: true },
          tenantScoped: { mode: 'optional' },
        },
      },
    }),
  );
  const content = generateSyncApplyRouteTemplate(targets, ACCESS_IMPORTS);

  it('marks the file as generated and exports a POST handler', () => {
    expect(
      content.startsWith('// Auto-generated by @smrt/core vite plugin'),
    ).toBe(true);
    expect(content).toContain('export const POST: RequestHandler');
  });

  it('delegates to the shared core engine and policy helper', () => {
    expect(content).toContain('processSyncApplyBatch');
    expect(content).toContain(
      'prepareWriteInput(target.registryKey, payload, stored, (!stored || readable === true) && getPublicJsonOptions(locals))',
    );
    expect(content).not.toContain('applySyncWritablePolicy');
    // One import: a second declaration fails to parse in the emitted route.
    expect(
      content.match(/\bprepareWriteInput,|\bprepareWriteInput \}/g),
    ).toHaveLength(1);
    expect(content).toContain("from '@happyvertical/smrt-core'");
    // #3416: collections resolve through the generated access prelude.
    expect(content).toContain(
      "import * as smrtApplication from '#lib/server/smrt.js';",
    );
    expect(content).toContain(
      'const { getCollection } = createGeneratedCollectionAccess(',
    );
  });

  it('embeds one target entry per syncable model with its policy data', () => {
    expect(content).toContain('"products": {');
    expect(content).toContain('registryKey: "Product"');
    expect(content).toContain('ops: ["create","update","delete"]');
    expect(content).not.toContain('readonlyFields');
    expect(content).toContain('"reports": {');
    expect(content).toContain('ops: ["create"]');
    expect(content).toContain('publicAccess: true');
    expect(content).toContain('getCollection(target.registryKey)');
  });

  it('is fail-closed: requires an authenticated principal unless public', () => {
    expect(content).toContain('permissionCollection: "products"');
    // The decision is the shared one (#5195), not an emitted copy of it.
    expect(content).toContain('decideItem(locals, target, op)');
    expect(content).toContain('target.publicAccess');
    expect(content).toContain("'auth_required'");
    expect(content).not.toContain('hasAuthenticatedPrincipal');
    expect(content).not.toContain('hasGrantedPermission');
    expect(content).not.toContain('hasOperationPermission');
  });

  it('runs every item inside the request tenancy its target has at request time', () => {
    // Per item, with that target's own principal requirement (#5375).
    expect(content).toContain('runInRequestTenancy(');
    expect(content).toContain(
      'operation: op, locals, requirePrincipal: target.principalContext',
    );
    // The manifest's tenancy flag selects nothing: the same route source is
    // emitted with or without tenant-scoped models.
    expect(content).not.toContain('@happyvertical/smrt-tenancy');
    expect(content).not.toContain('tenantScoped:');
    const withoutTenants = generateSyncApplyRouteTemplate(
      collectSyncApplyTargets(manifestWith({ Product: productDef })),
      ACCESS_IMPORTS,
    );
    expect(withoutTenants).toContain('runInRequestTenancy(');
  });

  it('scopes a singleton STI base, so a later subtype is not synced through it', () => {
    const base = {
      qualifiedName: '@fixture/app:Revision',
      className: 'Revision',
      packageName: '@fixture/app',
      collection: 'revisions',
      fields: {},
      methods: {},
      decoratorConfig: { tableStrategy: 'sti', api: { include: ['update'] } },
    };
    const single = manifestWith({
      '@fixture/app:Revision': base,
      Product: productDef,
    });
    const scope = syncModelScope(single);
    expect(scope).toEqual(['@fixture/app:Revision', 'Product']);
    const route = generateSyncApplyRouteTemplate(
      collectSyncApplyTargets(single),
      ACCESS_IMPORTS,
      scope,
    );
    expect(route).toContain('modelScope: SYNC_MODEL_SCOPE');
  });

  it('limits family members served through a base to the models the manifest generates', () => {
    const base = {
      qualifiedName: '@fixture/app:Revision',
      className: 'Revision',
      packageName: '@fixture/app',
      collection: 'revisions',
      fields: {},
      methods: {},
      decoratorConfig: { tableStrategy: 'sti', api: { include: ['update'] } },
    };
    const child = {
      qualifiedName: '@fixture/app:DraftRevision',
      className: 'DraftRevision',
      packageName: '@fixture/app',
      collection: 'revisions',
      extends: 'Revision',
      extendsQualified: '@fixture/app:Revision',
      fields: {},
      methods: {},
      decoratorConfig: { api: { include: ['update'] } },
    };
    const family = manifestWith({
      '@fixture/app:Revision': base,
      '@fixture/app:DraftRevision': child,
      Product: productDef,
    });
    const scope = syncModelScope(family);
    expect(scope).toEqual([
      '@fixture/app:DraftRevision',
      '@fixture/app:Revision',
      'Product',
    ]);
    const scoped = generateSyncApplyRouteTemplate(
      collectSyncApplyTargets(family),
      ACCESS_IMPORTS,
      scope,
    );
    expect(scoped).toContain(
      `const SYNC_MODEL_SCOPE: ReadonlySet<string> = new Set(${JSON.stringify(scope)});`,
    );
    expect(scoped).toContain('modelScope: SYNC_MODEL_SCOPE');
    // A manifest without a family carries no model list (unchanged source).
    expect(syncModelScope(manifestWith({ Product: productDef }))).toBe(
      undefined,
    );
    expect(content).not.toContain('SYNC_MODEL_SCOPE');
  });
});

describe('generateSyncApplyRoute (file emission)', () => {
  let projectRoot = '';
  const options = {
    enabled: true,
    routesDir: 'src/routes/api',
    objectsDir: 'src/lib/objects',
  };

  beforeEach(() => {
    projectRoot = mkdtempSync(join(tmpdir(), 'smrt-sync-apply-route-'));
  });

  afterEach(() => {
    rmSync(projectRoot, { force: true, recursive: true });
  });

  it('writes {routesDir}/sync/apply/+server.ts for syncable manifests', () => {
    const written = generateSyncApplyRoute(
      projectRoot,
      manifestWith({ Product: productDef }),
      options,
    );
    expect(written).toBe(true);
    const routePath = join(projectRoot, 'src/routes/api/sync/apply/+server.ts');
    expect(existsSync(routePath)).toBe(true);
    expect(readFileSync(routePath, 'utf-8')).toContain('processSyncApplyBatch');
  });

  it('writes nothing when no object is syncable', () => {
    const written = generateSyncApplyRoute(
      projectRoot,
      manifestWith({
        Hidden: {
          className: 'Hidden',
          collection: 'hiddens',
          fields: {},
          methods: {},
          decoratorConfig: { api: false },
        },
      }),
      options,
    );
    expect(written).toBe(false);
    expect(
      existsSync(join(projectRoot, 'src/routes/api/sync/apply/+server.ts')),
    ).toBe(false);
  });

  it('refuses to overwrite a user-authored file at the route path', () => {
    const routeDir = join(projectRoot, 'src/routes/api/sync/apply');
    mkdirSync(routeDir, { recursive: true });
    const routePath = join(routeDir, '+server.ts');
    writeFileSync(routePath, '// hand-written route\n', 'utf-8');

    const written = generateSyncApplyRoute(
      projectRoot,
      manifestWith({ Product: productDef }),
      options,
    );
    expect(written).toBe(false);
    expect(readFileSync(routePath, 'utf-8')).toBe('// hand-written route\n');
  });

  it('overwrites its own previously generated file', () => {
    generateSyncApplyRoute(
      projectRoot,
      manifestWith({ Product: productDef }),
      options,
    );
    const written = generateSyncApplyRoute(
      projectRoot,
      manifestWith({ Product: productDef }),
      options,
    );
    expect(written).toBe(true);
  });
});

describe('generated sync-apply route runtime: operation permissions (#3011)', () => {
  let projectRoot = '';
  const createCalls: unknown[] = [];

  beforeEach(() => {
    projectRoot = mkdtempSync(join(tmpdir(), 'smrt-sync-apply-runtime-'));
    createCalls.length = 0;
    (globalThis as Record<string, unknown>).__smrtSyncCreateCalls = createCalls;
    (globalThis as Record<string, unknown>).__smrtSyncAuthz = {
      apiPrincipalFromLocals,
      authorize,
    };
  });

  afterEach(() => {
    rmSync(projectRoot, { force: true, recursive: true });
    delete (globalThis as Record<string, unknown>).__smrtSyncCreateCalls;
    delete (globalThis as Record<string, unknown>).__smrtSyncAuthz;
    delete (globalThis as Record<string, unknown>).__smrtSyncDeclaredFields;
    delete (globalThis as Record<string, unknown>).__smrtSyncWritePolicy;
    delete (globalThis as Record<string, unknown>).__smrtSyncStoredRow;
    delete (globalThis as Record<string, unknown>).__smrtSyncTenantContext;
    delete (globalThis as Record<string, unknown>).__smrtSyncSystemContext;
    delete (globalThis as Record<string, unknown>).__smrtSyncTenantPolicies;
  });

  async function importRoute(
    objects: Record<string, Record<string, unknown>>,
  ): Promise<{
    POST: (event: { locals: unknown; request: Request }) => Promise<Response>;
  }> {
    const targets = collectSyncApplyTargets(manifestWith(objects));
    // Each model's tenancy at request time (#5375), from its manifest entry.
    (globalThis as Record<string, unknown>).__smrtSyncTenantPolicies =
      Object.fromEntries(
        Object.entries(objects)
          .filter(
            ([, object]) =>
              !!(object.decoratorConfig as { tenantScoped?: unknown })
                ?.tenantScoped,
          )
          .map(([key, object]) => [
            key,
            (object.decoratorConfig as { tenantScoped?: unknown }).tenantScoped,
          ]),
      );
    const routePath = join(projectRoot, 'route.ts');
    writeFileSync(
      routePath,
      generateSyncApplyRouteTemplate(
        targets,
        "import { getCollection } from '#lib/server/smrt.js';",
      ),
    );
    const kitShim = join(projectRoot, 'kit-shim.ts');
    writeFileSync(
      kitShim,
      'export function json(body: unknown, init: ResponseInit = {}): Response {\n  return new Response(JSON.stringify(body), init);\n}\nexport function error(status: number, message: string): never {\n  throw Object.assign(new Error(message), { status });\n}\nexport const isHttpError = (e: unknown) => typeof e === "object" && e !== null && typeof (e as { status?: unknown }).status === "number";\n',
    );
    const smrtShim = join(projectRoot, 'smrt-shim.ts');
    writeFileSync(
      smrtShim,
      [
        'export async function getCollection() {',
        '  return {',
        '    // A stored row, when a test supplies one for an update.',
        '    async get() { return (globalThis as any).__smrtSyncStoredRow ?? null; },',
        '    async create(data: Record<string, unknown>) {',
        '      (globalThis as any).__smrtSyncCreateCalls.push(data);',
        "      return { id: data.id, updated_at: '2026-01-01T00:00:00.000Z', async save() {}, async delete() {} };",
        '    },',
        '    async withAuditMutation(row: unknown, _action: string, mutate: (bound: unknown) => Promise<void>) {',
        '      return mutate(row);',
        '    },',
        '  };',
        '}',
      ].join('\n'),
    );
    // Tenancy with enforcement on: the context a route enters is recorded,
    // and tests set an ambient or system context through `globalThis`.
    const tenancyShim = join(projectRoot, 'tenancy-shim.ts');
    writeFileSync(
      tenancyShim,
      [
        'const state = globalThis as any;',
        'export function getCurrentTenant() { return state.__smrtSyncTenantContext; }',
        'export function hasTenantContext() { return Boolean(state.__smrtSyncTenantContext); }',
        'export function isSystemContext() { return state.__smrtSyncSystemContext === true; }',
        'export function isTenancyEnabled() { return true; }',
        'export function enterTenantContext(context: unknown) { state.__smrtSyncTenantContext = context; }',
      ].join('\n'),
    );
    // The REAL core engine, so the generated authorize() closure is exercised
    // exactly as a consumer's bundle runs it.
    const coreEntry = join(projectRoot, 'core-entry.ts');
    writeFileSync(
      coreEntry,
      [
        `export * from ${JSON.stringify(fileURLToPath(new URL('../sync/apply.ts', import.meta.url)))}; export * from ${JSON.stringify(fileURLToPath(new URL('../runtime-exposure.ts', import.meta.url)))};`,
        // The route asks the registry which body keys never reach a model.
        // The real rule runs here over the field names a test declares
        // (none by default), standing in for the registry's field lookup.
        `import { isServiceOptionInput } from ${JSON.stringify(fileURLToPath(new URL('../service-options.ts', import.meta.url)))};`,
        // The real shared authorization decision (#5195).
        'export const authorize = (input: unknown) => { const r = (globalThis as any).__smrtSyncAuthz.authorize(input); return r; };',
        'export const apiPrincipalFromLocals = (locals: unknown, tenant?: string | null) => (globalThis as any).__smrtSyncAuthz.apiPrincipalFromLocals(locals, tenant);',
        // The real route limits (#5198); nothing is configured, so none apply.
        'export const meterRequest = () => {}; export const refusalOfStatus = () => null;',
        `export { enforceRouteLimits } from ${JSON.stringify(fileURLToPath(new URL('../generators/route-limits.ts', import.meta.url)))};`,
        // The fixture models are plain tables (no STI type selection).
        'export const ObjectRegistry = { getTableStrategy: () => undefined, isServiceOptionInput: (_name: string, key: string) => isServiceOptionInput(key, (field: string) => ((globalThis as any).__smrtSyncDeclaredFields ?? []).includes(field)) };',
        // The route assigns an update payload through `applyUpdateInput`. The
        // fixture rows are structural, so the real rule runs with nothing
        // registered about them.
        `import { assignUpdateInput, resolveUpdateInput, resolveWriteBody, STRUCTURAL_UPDATE_RULES } from ${JSON.stringify(fileURLToPath(new URL('../write-input.ts', import.meta.url)))};`,
        // The route builds a write body through `prepareWriteInput`. The real
        // rule runs over the read-only fields and allowlist a test declares
        // (none by default), standing in for the registry's field policy.
        "export const prepareWriteInput = (name: string, data: unknown, stored?: object) => { const policy = ((globalThis as any).__smrtSyncWritePolicy ?? {})[name] ?? {}; return resolveWriteBody(data, { isProtected: (key: string) => key.startsWith('_') || (policy.readonly ?? []).includes(key) || (Array.isArray(policy.writable) && !policy.writable.includes(key)), isSkipped: (key: string) => ObjectRegistry.isServiceOptionInput(name, key) || (policy.skipped ?? []).includes(key) }, stored); };",
        'export const applyUpdateInput = (row: object, data: Record<string, unknown>) => assignUpdateInput(row, data, STRUCTURAL_UPDATE_RULES);',
        'export const assertUpdateInput = (row: object, data: Record<string, unknown>) => { resolveUpdateInput(row, data, STRUCTURAL_UPDATE_RULES); };',
        // The fixture models are structural; nothing is registered to check create input against.
        'export const assertCreateInput = () => {};',
        // The fixture rows belong to no registered model: each is a row of the
        // target's own (`generators/sync-row-permission.test.ts` runs the rest).
        'export const admitSyncRow = () => {}; export const modelRoutePolicy = () => ({});',
        'export const mayUpdateMatchedRow = async () => false; export const writeForRequest = (_item: unknown, _decide: unknown, write: () => unknown) => write();',
        'export const maySyncReadRow = (_row: unknown, access: { model: string; mayRead(model: string): boolean }) => access.mayRead(access.model);',
        // Request tenancy (#5375): core's actor rule and write gate over the
        // tenancy shim's context, for the tenancy each model has at request
        // time (from its manifest entry, or a run-time registration a test
        // declares). The real rule runs in smrt-tenancy's effective-tenancy
        // suites.
        'export const getRequestTenantContext = () => (globalThis as any).__smrtSyncTenantContext;',
        'export const enterRequestTenantContext = (context: unknown) => { (globalThis as any).__smrtSyncTenantContext = context; };',
        'export async function runInRequestTenancy(input: any, fn: (t: unknown) => Promise<unknown>) {',
        '  const state = globalThis as any;',
        '  const refuse = (status: number) => { throw Object.assign(new Error(status === 401 ? "auth" : "forbidden"), { status, code: "TENANT_CONTEXT_REQUIRED" }); };',
        "  const record = (value: unknown) => (value && typeof value === 'object' ? value : undefined) as any;",
        "  const text = (value: unknown) => (typeof value === 'string' && value ? value : undefined);",
        '  const l = record(input.locals) ?? {};',
        '  const user = record(l.user); const session = record(l.session); const context = record(l.tenantContext);',
        '  const tenantId = text(l.tenantId ?? user?.tenantId ?? session?.tenantId ?? context?.tenantId);',
        '  const userId = text(l.userId ?? user?.id ?? user?.userId ?? session?.userId ?? context?.userId);',
        '  const raw = l.permissions ?? l.permissionSet ?? l.smrtPermissions ?? context?.permissions;',
        "  const permissions = raw instanceof Set ? raw : Array.isArray(raw) && raw.every((v: unknown) => typeof v === 'string') ? new Set(raw) : undefined;",
        '  const authenticated = !!user || !!session || l.smrtAuth === true;',
        '  if (input.requirePrincipal && (!tenantId || !userId || !permissions)) refuse(403);',
        '  const active = state.__smrtSyncTenantContext;',
        '  let actorTenant = tenantId;',
        '  if (active) {',
        '    const userMismatch = input.requirePrincipal ? active.userId !== userId : !!userId && !!active.userId && active.userId !== userId;',
        '    if ((tenantId && active.tenantId !== tenantId) || userMismatch) refuse(403);',
        '    actorTenant = active.tenantId;',
        '    if (input.requirePrincipal) state.__smrtSyncTenantContext = { ...active, tenantId, userId, permissions };',
        '  }',
        '  const policy = state.__smrtSyncTenantPolicies?.[input.model] ?? ((state.__smrtSyncRuntimeTenantModels ?? []).includes(input.model) ? { mode: "optional" } : undefined);',
        '  const system = state.__smrtSyncSystemContext === true;',
        '  const bypass = context?.superAdminBypass === true && policy?.allowSuperAdminBypass === true;',
        '  if (policy && !system && !actorTenant && !bypass) refuse(authenticated ? 403 : 401);',
        '  if (!active && actorTenant && (policy || input.requirePrincipal)) state.__smrtSyncTenantContext = input.requirePrincipal ? { tenantId, userId, permissions } : { tenantId };',
        '  return fn({ model: input.model });',
        '}',
      ].join('\n'),
    );
    const outFile = join(projectRoot, 'route.mjs');
    await build({
      bundle: true,
      entryPoints: [routePath],
      format: 'esm',
      outfile: outFile,
      platform: 'node',
      plugins: [
        {
          name: 'sync-apply-test-aliases',
          setup(b) {
            b.onResolve({ filter: /^@sveltejs\/kit$/ }, () => ({
              path: kitShim,
            }));
            b.onResolve({ filter: /^#lib\/server\/smrt\.js$/ }, () => ({
              path: smrtShim,
            }));
            b.onResolve({ filter: /^@happyvertical\/smrt-core$/ }, () => ({
              path: coreEntry,
            }));
            b.onResolve({ filter: /^@happyvertical\/smrt-tenancy$/ }, () => ({
              path: tenancyShim,
            }));
          },
        },
      ],
    });
    return await import(pathToFileURL(outFile).href);
  }

  function createBatch(object: string) {
    return new Request('http://localhost/api/sync/apply', {
      body: JSON.stringify({
        items: [
          {
            itemId: 'q-1',
            object,
            op: 'create',
            id: '0f8fad5b-d9cb-469f-a165-70867728950e',
            payload: { name: 'Widget' },
          },
        ],
      }),
      method: 'POST',
    });
  }

  async function firstResult(response: Response) {
    const body = (await response.json()) as {
      results: Array<{ status: string; reason?: string }>;
    };
    return body.results[0];
  }

  const widgetDef = {
    className: 'Widget',
    collection: 'widgets',
    fields: { name: { type: 'text' } },
    methods: {},
    decoratorConfig: { api: { include: ['list', 'get', 'create'] } },
  };

  describe('tenant and principal context (the CRUD route helper)', () => {
    const tenantDef = {
      className: 'TenantWidget',
      collection: 'tenantwidgets',
      fields: {
        name: { type: 'text' },
        code: { type: 'text', readonly: true },
        total: { type: 'integer', generated: { col: 'name' } },
      },
      methods: {},
      displayLabelProjection: { field: 'name' },
      decoratorConfig: {
        api: { include: ['list', 'get', 'create'] },
        tenantScoped: { mode: 'optional' },
      },
    };
    const principalDef = {
      ...tenantDef,
      className: 'PrincipalWidget',
      collection: 'principalwidgets',
      decoratorConfig: {
        api: { include: ['list', 'get', 'create'], principalContext: true },
        tenantScoped: { mode: 'optional' },
      },
    };
    const publicDef = {
      ...tenantDef,
      className: 'PublicWidget',
      collection: 'publicwidgets',
      decoratorConfig: {
        api: { include: ['list', 'get', 'create'], public: true },
        tenantScoped: { mode: 'optional' },
      },
    };
    const bypassDef = {
      ...tenantDef,
      className: 'BypassWidget',
      collection: 'bypasswidgets',
      decoratorConfig: {
        api: { include: ['list', 'get', 'create'] },
        tenantScoped: { mode: 'optional', allowSuperAdminBypass: true },
      },
    };
    const state = globalThis as Record<string, unknown>;
    // One route serving all the models, as a generated app has.
    const apply = async (
      object: string,
      locals: unknown,
      payload: Record<string, unknown> = { name: 'Widget' },
    ) => {
      const route = await importRoute({
        TenantWidget: tenantDef,
        PrincipalWidget: principalDef,
        PublicWidget: publicDef,
        BypassWidget: bypassDef,
      });
      return firstResult(
        await route.POST({
          locals,
          request: new Request('http://localhost/api/sync/apply', {
            body: JSON.stringify({
              items: [
                {
                  itemId: 'q-1',
                  object,
                  op: 'create',
                  id: '0f8fad5b-d9cb-469f-a165-70867728950e',
                  payload,
                },
              ],
            }),
            method: 'POST',
          }),
        }),
      );
    };

    const tenantWidgetPolicy = () => {
      // The registry's write policy for the fixture: read-only and calculated
      // fields, and the projected label the model only writes into output.
      (globalThis as Record<string, unknown>).__smrtSyncWritePolicy = {
        TenantWidget: {
          readonly: ['code', 'total'],
          skipped: ['displayLabel'],
        },
      };
    };

    it('refuses a create payload that sets a read-only field', async () => {
      tenantWidgetPolicy();
      const result = await apply(
        'tenantwidgets',
        {
          tenantId: 'tenant-a',
          permissions: ['tenantwidgets.create'],
          user: { id: 'user-1' },
        },
        { name: 'Widget', code: 'forged' },
      );
      expect(result).toMatchObject({
        status: 'rejected',
        reason: 'invalid_payload',
        details: { code: 'VALIDATION_FIELD_NOT_WRITABLE', field: 'code' },
      });
      expect(createCalls).toEqual([]);
    });

    it('ignores the tenant and projected label, and leaves out null read-only fields', async () => {
      tenantWidgetPolicy();
      const result = await apply(
        'tenantwidgets',
        {
          tenantId: 'tenant-a',
          permissions: ['tenantwidgets.create'],
          user: { id: 'user-1' },
        },
        {
          name: 'Widget',
          code: null,
          total: null,
          displayLabel: 'projected',
          tenantId: 'tenant-a',
        },
      );
      expect(result).toMatchObject({ status: 'applied' });
      expect(createCalls).toEqual([
        {
          name: 'Widget',
          id: '0f8fad5b-d9cb-469f-a165-70867728950e',
          _insertOnly: true,
          _mayReplaceRow: expect.any(Function),
        },
      ]);
    });

    it('refuses an item whose payload names another tenant (#5195)', async () => {
      tenantWidgetPolicy();
      const result = await apply(
        'tenantwidgets',
        {
          tenantId: 'tenant-a',
          permissions: ['tenantwidgets.create'],
          user: { id: 'user-1' },
        },
        { name: 'Widget', tenantId: 'tenant-b' },
      );
      expect(result).toMatchObject({ status: 'rejected', reason: 'forbidden' });
      expect(createCalls).toEqual([]);
    });

    it('reads the tenant from every place the CRUD route does', async () => {
      for (const locals of [
        { tenantId: 'tenant-a' },
        { user: { id: 'user-1', tenantId: 'tenant-a' } },
        { session: { tenantId: 'tenant-a' } },
        { tenantContext: { tenantId: 'tenant-a' } },
      ]) {
        delete state.__smrtSyncTenantContext;
        createCalls.length = 0;
        const result = await apply('tenantwidgets', {
          user: { id: 'user-1' },
          permissions: ['tenantwidgets.create'],
          ...locals,
        });
        expect(result).toMatchObject({ status: 'applied' });
        expect(state.__smrtSyncTenantContext).toMatchObject({
          tenantId: 'tenant-a',
        });
        expect(createCalls).toHaveLength(1);
      }
    });

    it('rejects a write by a signed-in caller with no tenant', async () => {
      const result = await apply('tenantwidgets', {
        user: { id: 'user-1' },
        permissions: ['tenantwidgets.create'],
      });
      expect(result).toMatchObject({ status: 'rejected', reason: 'forbidden' });
      expect(createCalls).toHaveLength(0);
    });

    it('rejects an anonymous write to a public model with no tenant', async () => {
      const result = await apply('publicwidgets', {});
      expect(result).toMatchObject({
        status: 'rejected',
        reason: 'auth_required',
      });
      expect(createCalls).toHaveLength(0);
    });

    it('rejects a super-admin bypass on a model that does not opt in', async () => {
      const result = await apply('tenantwidgets', {
        user: { id: 'operator' },
        tenantContext: { superAdminBypass: true },
      });
      expect(result).toMatchObject({ status: 'rejected', reason: 'forbidden' });
      expect(createCalls).toHaveLength(0);
    });

    it('applies a write for an explicitly cross-tenant principal or an active context', async () => {
      const superAdmin = await apply('bypasswidgets', {
        user: { id: 'operator' },
        tenantContext: { superAdminBypass: true },
      });
      expect(superAdmin).toMatchObject({ status: 'applied' });

      state.__smrtSyncSystemContext = true;
      const system = await apply('publicwidgets', {});
      expect(system).toMatchObject({ status: 'applied' });
      delete state.__smrtSyncSystemContext;

      state.__smrtSyncTenantContext = { tenantId: 'tenant-a' };
      const ambient = await apply('publicwidgets', {});
      expect(ambient).toMatchObject({ status: 'applied' });
      expect(createCalls).toHaveLength(3);
    });

    it('rejects a tenant that does not match the active context', async () => {
      state.__smrtSyncTenantContext = { tenantId: 'tenant-b' };
      const result = await apply('tenantwidgets', {
        tenantId: 'tenant-a',
        user: { id: 'user-1' },
        permissions: ['tenantwidgets.create'],
      });
      expect(result).toMatchObject({ status: 'rejected', reason: 'forbidden' });
      expect(createCalls).toHaveLength(0);
    });

    it('requires a complete principal for a principal-context model and enters it', async () => {
      const incomplete = await apply('principalwidgets', {
        smrtAuth: true,
        tenantContext: {
          tenantId: 'tenant-a',
          permissions: ['principalwidgets.create'],
        },
      });
      expect(incomplete).toMatchObject({
        status: 'rejected',
        reason: 'forbidden',
      });
      expect(createCalls).toHaveLength(0);

      const complete = await apply('principalwidgets', {
        user: { id: 'user-1' },
        tenantContext: {
          tenantId: 'tenant-a',
          userId: 'user-1',
          permissions: new Set(['principalwidgets.create']),
        },
      });
      expect(complete).toMatchObject({ status: 'applied' });
      expect(state.__smrtSyncTenantContext).toMatchObject({
        tenantId: 'tenant-a',
        userId: 'user-1',
      });
      expect(
        (state.__smrtSyncTenantContext as { permissions: Set<string> })
          .permissions,
      ).toEqual(new Set(['principalwidgets.create']));
    });
  });

  it('rejects a signed-in principal lacking <collection>.create as forbidden', async () => {
    const route = await importRoute({ Widget: widgetDef });
    for (const locals of [
      { user: { id: 'user-1' } },
      { permissions: [], user: { id: 'user-1' } },
      { permissions: ['widgets.read', 'widgets.update'], user: { id: 'u' } },
      { permissions: 'widgets.create', user: { id: 'user-1' } },
      { smrtAuth: true },
      {
        tenantContext: { permissions: new Set(['widgets.read']) },
        user: { id: 'user-1' },
      },
    ]) {
      const result = await firstResult(
        await route.POST({ locals, request: createBatch('widgets') }),
      );
      expect(result).toMatchObject({ status: 'rejected', reason: 'forbidden' });
    }
    expect(createCalls).toHaveLength(0);
  });

  it('still reports auth_required for anonymous callers', async () => {
    const route = await importRoute({ Widget: widgetDef });
    const result = await firstResult(
      await route.POST({ locals: {}, request: createBatch('widgets') }),
    );
    expect(result).toMatchObject({
      status: 'rejected',
      reason: 'auth_required',
    });
    expect(createCalls).toHaveLength(0);
  });

  it('applies the op for every supported permission snapshot and the super-admin bypass', async () => {
    const route = await importRoute({ Widget: widgetDef });
    const snapshots = [
      { permissions: ['widgets.create'], user: { id: 'u' } },
      { permissions: new Set(['widgets.create']), user: { id: 'u' } },
      { permissionSet: ['widgets.create'], session: { id: 's' } },
      { smrtPermissions: ['widgets.create'], smrtAuth: true },
      {
        tenantContext: { permissions: new Set(['widgets.create']) },
        user: { id: 'u' },
      },
    ];
    for (const locals of snapshots) {
      const result = await firstResult(
        await route.POST({ locals, request: createBatch('widgets') }),
      );
      expect(result).toMatchObject({ status: 'applied' });
    }
    expect(createCalls).toHaveLength(snapshots.length);
  });

  it('takes permissions from the first defined source only, never a union (#5195)', async () => {
    const route = await importRoute({ Widget: widgetDef });
    for (const locals of [
      {
        permissions: [],
        smrtPermissions: ['widgets.create'],
        user: { id: 'u' },
      },
      {
        permissionSet: ['widgets.read'],
        tenantContext: { permissions: ['widgets.create'] },
        user: { id: 'u' },
      },
    ]) {
      const result = await firstResult(
        await route.POST({ locals, request: createBatch('widgets') }),
      );
      expect(result).toMatchObject({ status: 'rejected', reason: 'forbidden' });
    }
    expect(createCalls).toHaveLength(0);
  });

  const bypassLocals = {
    tenantContext: { superAdminBypass: true },
    user: { id: 'u' },
  };

  it('refuses a super-admin bypass in place of the permission on a model that does not opt in', async () => {
    const route = await importRoute({ Widget: widgetDef });
    expect(
      await firstResult(
        await route.POST({
          locals: bypassLocals,
          request: createBatch('widgets'),
        }),
      ),
    ).toMatchObject({ status: 'rejected', reason: 'forbidden' });
  });

  it('lets a super-admin bypass stand in for the permission on a model that opts in', async () => {
    const route = await importRoute({
      Widget: {
        ...widgetDef,
        decoratorConfig: {
          ...widgetDef.decoratorConfig,
          tenantScoped: { mode: 'optional', allowSuperAdminBypass: true },
        },
      },
    });
    expect(
      await firstResult(
        await route.POST({
          locals: bypassLocals,
          request: createBatch('widgets'),
        }),
      ),
    ).toMatchObject({ status: 'applied' });
  });

  it('uses the decorator collection override as the permission prefix', async () => {
    const route = await importRoute({
      Widget: {
        ...widgetDef,
        decoratorConfig: {
          ...widgetDef.decoratorConfig,
          collection: 'gadgets',
        },
      },
    });
    const denied = await firstResult(
      await route.POST({
        locals: { permissions: ['widgets.create'], user: { id: 'u' } },
        request: createBatch('widgets'),
      }),
    );
    expect(denied).toMatchObject({ status: 'rejected', reason: 'forbidden' });
    const allowed = await firstResult(
      await route.POST({
        locals: { permissions: ['gadgets.create'], user: { id: 'u' } },
        request: createBatch('widgets'),
      }),
    );
    expect(allowed).toMatchObject({ status: 'applied' });
  });

  it('keeps public: true targets writable without a principal', async () => {
    const route = await importRoute({
      Widget: {
        ...widgetDef,
        decoratorConfig: {
          api: { include: ['create'], public: true },
        },
      },
    });
    const result = await firstResult(
      await route.POST({ locals: {}, request: createBatch('widgets') }),
    );
    expect(result).toMatchObject({ status: 'applied' });
  });

  describe('payloads set fields only', () => {
    const ITEM_ID = '0f8fad5b-d9cb-469f-a165-70867728950e';
    const SERVICE_KEYS = [
      'db',
      'persistence',
      'fs',
      'ai',
      'decisions',
      'inference',
      'usage',
      'logging',
      'metrics',
      'pubsub',
      'sanitization',
      'signals',
    ];
    const payload = () => ({
      name: 'Widget',
      ...Object.fromEntries(SERVICE_KEYS.map((key) => [key, { from: key }])),
      options: { db: 'file:/elsewhere.db' },
      ...(withControls ? { _skipLoad: false, _className: 'Other' } : {}),
    });
    let withControls = false;
    afterEach(() => {
      withControls = false;
    });
    const batch = (op: 'create' | 'update') =>
      new Request('http://localhost/api/sync/apply', {
        body: JSON.stringify({
          items: [
            {
              itemId: 'q-1',
              object: 'widgets',
              op,
              id: ITEM_ID,
              payload: payload(),
            },
          ],
        }),
        method: 'POST',
      });
    const writer = {
      permissions: ['widgets.create', 'widgets.update'],
      user: { id: 'u' },
    };
    const writableDef = {
      ...widgetDef,
      decoratorConfig: {
        api: { include: ['list', 'get', 'create', 'update'] },
      },
    };

    it('a create payload reaches the collection with field values only', async () => {
      const route = await importRoute({ Widget: writableDef });
      const result = await firstResult(
        await route.POST({ locals: writer, request: batch('create') }),
      );
      expect(result).toMatchObject({ status: 'applied' });
      expect(createCalls).toEqual([
        {
          name: 'Widget',
          id: ITEM_ID,
          _insertOnly: true,
          _mayReplaceRow: expect.any(Function),
        },
      ]);
    });

    it('a create payload keeps a service-named key the model declares as a field', async () => {
      (globalThis as Record<string, unknown>).__smrtSyncDeclaredFields = [
        'metrics',
      ];
      const route = await importRoute({ Widget: writableDef });
      await route.POST({ locals: writer, request: batch('create') });
      expect(createCalls).toEqual([
        {
          name: 'Widget',
          metrics: { from: 'metrics' },
          id: ITEM_ID,
          _insertOnly: true,
          _mayReplaceRow: expect.any(Function),
        },
      ]);
    });

    it('an update payload assigns field values only onto the stored row', async () => {
      const stored: Record<string, unknown> = {
        id: ITEM_ID,
        name: 'Before',
        updated_at: '2026-01-01T00:00:00.000Z',
        options: { db: 'collection-db' },
        save: async () => {},
      };
      (globalThis as Record<string, unknown>).__smrtSyncStoredRow = stored;
      const route = await importRoute({ Widget: writableDef });
      const result = await firstResult(
        await route.POST({ locals: writer, request: batch('update') }),
      );
      expect(result).toMatchObject({ status: 'applied' });
      expect(stored.name).toBe('Widget');
      expect(stored.options).toEqual({ db: 'collection-db' });
      expect(Object.keys(stored).sort()).toEqual(
        ['id', 'name', 'options', 'save', 'updated_at'].sort(),
      );
    });

    it('refuses underscore control keys in a create or update payload', async () => {
      withControls = true;
      const route = await importRoute({ Widget: writableDef });
      expect(
        await firstResult(
          await route.POST({ locals: writer, request: batch('create') }),
        ),
      ).toMatchObject({ status: 'rejected', reason: 'invalid_payload' });
      expect(createCalls).toEqual([]);

      const stored: Record<string, unknown> = {
        id: ITEM_ID,
        name: 'Before',
        updated_at: '2026-01-01T00:00:00.000Z',
        save: async () => {},
      };
      (globalThis as Record<string, unknown>).__smrtSyncStoredRow = stored;
      expect(
        await firstResult(
          await route.POST({ locals: writer, request: batch('update') }),
        ),
      ).toMatchObject({ status: 'rejected', reason: 'invalid_payload' });
      expect(stored.name).toBe('Before');
    });
  });

  // #2807: two models share the `records` segment. In either manifest
  // insertion order the same deterministic winner (first in qualified-identity
  // order: ArchivedRecord, which allows public create) owns the segment.
  for (const order of ['forward', 'reversed'] as const) {
    it(`routes a shared segment to one deterministic target (${order} insertion order, #2807)`, async () => {
      const entries = Object.entries(sharedRecordModels());
      const route = await importRoute(
        Object.fromEntries(order === 'forward' ? entries : entries.reverse()),
      );
      const result = await firstResult(
        await route.POST({ locals: {}, request: createBatch('records') }),
      );
      expect(result).toMatchObject({ status: 'applied' });
    });
  }
});

/** Two non-collection models sharing one segment with different api configs. */
function sharedRecordModels(): Record<string, Record<string, unknown>> {
  return {
    '@fixture/app:Record': {
      qualifiedName: '@fixture/app:Record',
      className: 'Record',
      packageName: '@fixture/app',
      collection: 'records',
      fields: { name: { type: 'text' } },
      methods: {},
      decoratorConfig: { api: { include: ['update', 'delete'] } },
    },
    '@fixture/app:ArchivedRecord': {
      qualifiedName: '@fixture/app:ArchivedRecord',
      className: 'ArchivedRecord',
      packageName: '@fixture/app',
      collection: 'records',
      fields: { name: { type: 'text' }, sku: { type: 'text', readonly: true } },
      methods: {},
      decoratorConfig: { api: { include: ['create'], public: true } },
    },
  };
}

describe('one sync target per shared segment (#2807)', () => {
  let projectRoot = '';
  const options = {
    enabled: true,
    routesDir: 'src/routes/api',
    objectsDir: 'src/lib/objects',
  };

  beforeEach(() => {
    projectRoot = mkdtempSync(join(tmpdir(), 'smrt-sync-apply-2807-'));
  });

  afterEach(() => {
    rmSync(projectRoot, { force: true, recursive: true });
  });

  function generatedRoute(objects: Record<string, Record<string, unknown>>) {
    generateSyncApplyRoute(projectRoot, manifestWith(objects), options);
    return readFileSync(
      join(projectRoot, 'src/routes/api/sync/apply/+server.ts'),
      'utf-8',
    );
  }

  it('emits exactly one SYNC_TARGETS entry per segment, from the first model in qualified-identity order', () => {
    const targets = collectSyncApplyTargets(manifestWith(sharedRecordModels()));
    expect(targets).toHaveLength(1);
    expect(targets[0]).toMatchObject({
      segment: 'records',
      registryKey: '@fixture/app:ArchivedRecord',
      ops: ['create'],
      publicAccess: true,
    });
    const route = generatedRoute(sharedRecordModels());
    expect(route.match(/^ {2}"records": \{/gm)).toHaveLength(1);
  });

  it('is byte-identical across reversed manifest insertion order', () => {
    const forward = generatedRoute(sharedRecordModels());
    const reversed = generatedRoute(
      Object.fromEntries(Object.entries(sharedRecordModels()).reverse()),
    );
    expect(reversed).toBe(forward);
  });

  it('lets the STI base own a segment shared with its child, in either order', () => {
    const base = {
      qualifiedName: '@fixture/app:Revision',
      className: 'Revision',
      packageName: '@fixture/app',
      collection: 'revisions',
      fields: {},
      methods: {},
      decoratorConfig: { api: { include: ['create', 'update'] } },
    };
    // The child sorts first by qualified name, yet the base owns the table.
    const child = {
      qualifiedName: '@fixture/app:DraftRevision',
      className: 'DraftRevision',
      packageName: '@fixture/app',
      collection: 'revisions',
      extends: 'Revision',
      extendsQualified: '@fixture/app:Revision',
      fields: {},
      methods: {},
      decoratorConfig: { api: { include: ['create'] } },
    };
    for (const objects of [
      { '@fixture/app:Revision': base, '@fixture/app:DraftRevision': child },
      { '@fixture/app:DraftRevision': child, '@fixture/app:Revision': base },
    ]) {
      expect(collectSyncApplyTargets(manifestWith(objects))).toEqual([
        expect.objectContaining({
          segment: 'revisions',
          registryKey: '@fixture/app:Revision',
          ops: ['create', 'update'],
        }),
      ]);
    }
  });

  it('fails closed when the STI base exposes no mutating op, even if a child does', () => {
    const base = {
      qualifiedName: '@fixture/app:Revision',
      className: 'Revision',
      packageName: '@fixture/app',
      collection: 'revisions',
      fields: {},
      methods: {},
      decoratorConfig: { api: { include: ['list', 'get'] } },
    };
    const child = {
      qualifiedName: '@fixture/app:DraftRevision',
      className: 'DraftRevision',
      packageName: '@fixture/app',
      collection: 'revisions',
      extends: 'Revision',
      extendsQualified: '@fixture/app:Revision',
      fields: {},
      methods: {},
      decoratorConfig: { api: { include: ['create'], public: true } },
    };
    expect(
      collectSyncApplyTargets(
        manifestWith({
          '@fixture/app:DraftRevision': child,
          '@fixture/app:Revision': base,
        }),
      ),
    ).toEqual([]);
    // With the base's API disabled, the child is the segment's only model.
    expect(
      collectSyncApplyTargets(
        manifestWith({
          '@fixture/app:DraftRevision': child,
          '@fixture/app:Revision': {
            ...base,
            decoratorConfig: { api: false },
          },
        }),
      ),
    ).toEqual([
      expect.objectContaining({ registryKey: '@fixture/app:DraftRevision' }),
    ]);
  });

  it('takes the first MUTATING-capable unrelated model; a list-only model is not a sync candidate', () => {
    const listOnly = {
      qualifiedName: '@fixture/app:AuditRecord',
      className: 'AuditRecord',
      packageName: '@fixture/app',
      collection: 'records',
      fields: {},
      methods: {},
      decoratorConfig: { api: { include: ['list', 'get'] } },
    };
    expect(
      collectSyncApplyTargets(
        manifestWith({
          ...sharedRecordModels(),
          '@fixture/app:AuditRecord': listOnly,
        }),
      ),
    ).toEqual([
      expect.objectContaining({ registryKey: '@fixture/app:ArchivedRecord' }),
    ]);
  });
});
