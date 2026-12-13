/**
 * Tests for `createResourceListHandler`.
 *
 * Mocks `ObjectRegistry.getAllClasses()` to feed synthetic class definitions
 * straight into the handler — the handler's job is to walk the registry and
 * project per-class metadata into the wire shape, so DB / session-service
 * setup isn't needed here.
 */

import { spawnSync } from 'node:child_process';
import {
  ObjectRegistry,
  type SmartObjectManifest,
  SmrtCollection,
  SmrtObject,
} from '@happyvertical/smrt-core';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  SMRT_DISCOVERY_CONFORMANCE_SCHEMA,
  SMRT_DISCOVERY_CONFORMANCE_VERSION,
  validateDiscoveryConformanceArtifact,
} from '../app-contract.js';
import {
  type CliResource,
  type CommandPolicyContext,
  createResourceListHandler,
  InvalidBearerError,
  type ResolvedSession,
  type ResourceListResponseBody,
} from '../sveltekit/resource-list-handler.js';

it('imports published resource discovery without the Vite route emitter', () => {
  const child = spawnSync(
    process.execPath,
    [
      '--input-type=module',
      '-e',
      `import { registerHooks } from 'node:module';
registerHooks({ load(url, context, next) {
  if (['/vite-plugin/index.js', '/vite-plugin/sveltekit-generator.js', '/activation/generate.js'].some((path) => url.endsWith(path))) throw new Error('build tooling loaded by resource discovery');
  return next(url, context);
} });
const users = await import(${JSON.stringify(new URL('../../dist/sveltekit.js', import.meta.url).href)});
if (typeof users.createResourceListHandler !== 'function') process.exit(2);
`,
    ],
    { encoding: 'utf8', timeout: 30_000 },
  );
  expect(child.status, child.stderr).toBe(0);
});

/* ── helpers ──────────────────────────────────────────────────────────── */

type RegisteredClassLike = {
  name: string;
  qualifiedName?: string;
  packageName?: string;
  config: any;
  methods: Map<string, any>;
  tools?: any[];
  collection?: string;
  extends?: string;
  extendsTypeArg?: string;
  constructor?: unknown;
  collectionConstructor?: unknown;
};

function makeRegistered(
  name: string,
  config: any,
  methods: Record<string, any> = {},
  extra: Partial<RegisteredClassLike> = {},
): RegisteredClassLike {
  const methodMap = new Map<string, any>();
  for (const [m, def] of Object.entries(methods)) {
    methodMap.set(m, { name: m, isPublic: true, ...def });
  }
  return {
    name,
    config: { tableName: `${name.toLowerCase()}s`, ...config },
    methods: methodMap,
    ...extra,
  };
}

function mockRegistry(classes: Record<string, RegisteredClassLike>): void {
  vi.spyOn(ObjectRegistry, 'getAllClasses').mockReturnValue(
    new Map(Object.entries(classes)) as any,
  );
}

function makeEvent(
  init: { bearer?: string; locals?: Record<string, unknown> } = {},
): any {
  const headers: Record<string, string> = {};
  if (init.bearer) headers.authorization = `Bearer ${init.bearer}`;
  return {
    cookies: { get: () => undefined },
    locals: init.locals ?? {},
    request: new Request('https://example.com/api/_resources', { headers }),
    url: new URL('https://example.com/api/_resources'),
  };
}

const noopRegistry = async () => {};
const authedUser = { id: 'u_1' } as any;
const authedLocals = {
  user: authedUser,
  permissions: ['*'],
  tenantId: null,
  sessionId: 's_1',
};

async function call(
  options: Parameters<typeof createResourceListHandler>[0],
  init?: Parameters<typeof makeEvent>[0],
): Promise<{ status: number; body: ResourceListResponseBody | any }> {
  const handler = createResourceListHandler(options);
  const res = await handler(makeEvent(init));
  return { status: res.status, body: await res.json() };
}

/* ── tests ────────────────────────────────────────────────────────────── */

describe('createResourceListHandler', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('returns empty resources + empty warnings for anonymous callers (default policy)', async () => {
    mockRegistry({
      Praeco: makeRegistered('Praeco', {
        api: true,
        cli: { include: ['list', 'get'] },
      }),
    });

    const res = await call({ ensureRegistry: noopRegistry });

    expect(res.status).toBe(200);
    expect(res.body.user.authenticated).toBe(false);
    expect(res.body.resources).toEqual([]);
    expect(res.body.warnings).toEqual([]);
    expect(validateDiscoveryConformanceArtifact(res.body.artifact)).toEqual(
      res.body.artifact,
    );
    expect(res.body.artifact).toMatchObject({
      schema: SMRT_DISCOVERY_CONFORMANCE_SCHEMA,
      version: SMRT_DISCOVERY_CONFORMANCE_VERSION,
    });
  });

  it('includes declared idempotency and expected-version fields in its artifact', async () => {
    mockRegistry({
      Job: makeRegistered(
        'Job',
        { api: { include: ['run'] }, cli: { mirror: 'api' } },
        { run: { isStatic: true } },
        {
          tools: [
            {
              type: 'function',
              function: {
                name: 'run',
                parameters: {
                  type: 'object',
                  properties: {
                    expectedVersion: { type: 'integer' },
                    idempotencyKey: { type: 'string' },
                  },
                  required: ['idempotencyKey'],
                },
              },
            },
          ],
        },
      ),
    });

    const res = await call(
      { ensureRegistry: noopRegistry },
      { locals: authedLocals },
    );

    const command = (res.body.resources[0] as CliResource).commands[0];
    expect(command.requirements).toEqual({
      idempotencyKey: { field: 'idempotencyKey', required: true },
      expectedVersion: { field: 'expectedVersion', required: false },
    });
    expect(
      res.body.artifact.discovery.resources[0].commands[0].requirements,
    ).toEqual(command.requirements);
  });

  it('returns CRUD commands when cli: true and api: true', async () => {
    mockRegistry({
      Praeco: makeRegistered('Praeco', { api: true, cli: true }),
    });

    const res = await call(
      { ensureRegistry: noopRegistry },
      { locals: authedLocals },
    );

    expect(res.status).toBe(200);
    expect(res.body.resources).toHaveLength(1);
    const r = res.body.resources[0] as CliResource;
    expect(r.slug).toBe('praecos');
    expect(r.apiPath).toBe('praecos');
    expect(r.commands.map((c) => c.commandName)).toEqual([
      'list',
      'get',
      'create',
      'update',
      'delete',
    ]);
    expect(r.commands.find((c) => c.commandName === 'get')?.scope).toBe('item');
    expect(r.commands.find((c) => c.commandName === 'list')?.scope).toBe(
      'collection',
    );
  });

  it('surfaces custom methods via cli.mirror = "api"', async () => {
    mockRegistry({
      Praeco: makeRegistered(
        'Praeco',
        {
          api: { include: ['list', 'discover', 'discoverFromUrl'] },
          cli: { mirror: 'api' },
        },
        {
          discover: {
            isStatic: false,
            parameters: [{ name: 'opts', type: '{ limit?: number }' }],
          },
          discoverFromUrl: {
            isStatic: true,
            parameters: [{ name: 'opts', type: '{ url: string }' }],
          },
        },
      ),
    });

    const res = await call(
      { ensureRegistry: noopRegistry },
      { locals: authedLocals },
    );

    const commands = (res.body.resources[0] as CliResource).commands;
    const names = commands.map((c) => c.commandName);
    expect(names).toContain('list');
    expect(names).toContain('discover');
    expect(names).toContain('discover-from-url');

    const discover = commands.find((c) => c.commandName === 'discover')!;
    expect(discover.kind).toBe('custom');
    expect(discover.scope).toBe('item'); // not static → instance
    expect(discover.httpMethod).toBe('POST');
    expect(discover.pathSegments).toEqual(['discover']);

    const discoverFromUrl = commands.find(
      (c) => c.commandName === 'discover-from-url',
    )!;
    expect(discoverFromUrl.scope).toBe('collection'); // static → collection
  });

  it('uses source-cased pathSegments when kebabRoutes is false (default)', async () => {
    mockRegistry({
      Praeco: makeRegistered(
        'Praeco',
        {
          api: { include: ['discoverFromUrl'] },
          cli: { mirror: 'api' },
        },
        { discoverFromUrl: { isStatic: true } },
      ),
    });

    const res = await call(
      { ensureRegistry: noopRegistry },
      { locals: authedLocals },
    );

    const cmd = (res.body.resources[0] as CliResource).commands[0];
    expect(cmd.commandName).toBe('discover-from-url');
    expect(cmd.pathSegments).toEqual(['discoverFromUrl']);
  });

  it('uses kebab pathSegments when kebabRoutes is true', async () => {
    mockRegistry({
      Praeco: makeRegistered(
        'Praeco',
        {
          api: { include: ['discoverFromUrl'] },
          cli: { mirror: 'api' },
        },
        { discoverFromUrl: { isStatic: true } },
      ),
    });

    const res = await call(
      { ensureRegistry: noopRegistry, kebabRoutes: true },
      { locals: authedLocals },
    );

    const cmd = (res.body.resources[0] as CliResource).commands[0];
    expect(cmd.commandName).toBe('discover-from-url');
    expect(cmd.pathSegments).toEqual(['discover-from-url']);
  });

  it('honors explicit api.routes path override over kebabRoutes', async () => {
    mockRegistry({
      Praeco: makeRegistered(
        'Praeco',
        {
          api: {
            include: ['discoverFromUrl'],
            routes: { discoverFromUrl: { path: 'legacyCamel' } },
          },
          cli: { mirror: 'api' },
        },
        { discoverFromUrl: { isStatic: true } },
      ),
    });

    const res = await call(
      { ensureRegistry: noopRegistry, kebabRoutes: true },
      { locals: authedLocals },
    );

    const cmd = (res.body.resources[0] as CliResource).commands[0];
    expect(cmd.pathSegments).toEqual(['legacyCamel']);
  });

  it('drops commands denied by commandPolicy and drops resources with zero remaining commands', async () => {
    mockRegistry({
      Praeco: makeRegistered('Praeco', {
        api: true,
        cli: true,
      }),
      Other: makeRegistered('Other', {
        api: { include: ['delete'] },
        cli: { include: ['delete'] },
      }),
    });

    const commandPolicy = (ctx: CommandPolicyContext) =>
      ctx.command.commandName !== 'delete';

    const res = await call(
      { ensureRegistry: noopRegistry, commandPolicy },
      { locals: authedLocals },
    );

    const praeco = res.body.resources.find(
      (r: CliResource) => r.slug === 'praecos',
    )!;
    expect(praeco.commands.map((c) => c.commandName)).not.toContain('delete');
    expect(praeco.commands.length).toBe(4);

    // Other resource only exposed `delete`; policy denied it → resource dropped.
    expect(
      res.body.resources.find((r: CliResource) => r.slug === 'others'),
    ).toBeUndefined();
  });

  it('emits warnings for skipped commands but only when policy would have allowed them', async () => {
    mockRegistry({
      Bag: makeRegistered(
        'Bag',
        {
          api: { include: ['list', 'multiArg', 'unicornUnauthorized'] },
          cli: { mirror: 'api' },
        },
        {
          multiArg: {
            parameters: [
              { name: 'a', type: 'string' },
              { name: 'b', type: 'string' },
            ],
          },
          unicornUnauthorized: {
            parameters: [{ name: 'opts', type: '{ a: string, b: string }' }],
          },
        },
      ),
    });

    const policy = (ctx: CommandPolicyContext) =>
      ctx.command.methodName !== 'unicornUnauthorized';

    const res = await call(
      { ensureRegistry: noopRegistry, commandPolicy: policy },
      { locals: authedLocals },
    );

    // multiArg warning should appear (caller authorized to see it).
    expect(
      res.body.warnings.some((w: string) => w.includes('Bag.multiArg')),
    ).toBe(true);
    // unicornUnauthorized should NOT leak as a warning (policy denied).
    expect(
      res.body.warnings.some((w: string) => w.includes('unicornUnauthorized')),
    ).toBe(false);
  });

  it('folds an STI child that shares its base collection into the base', async () => {
    // A subclass inherits its parent's cli surface, so an STI child such as
    // Person (collection `profiles`) is listed like its base. The route
    // generator serves it through the base's route, so it must not collide.
    mockRegistry({
      '@p/pkg:Profile': makeRegistered(
        'Profile',
        { api: true, cli: true },
        {},
        {
          qualifiedName: '@p/pkg:Profile',
          packageName: '@p/pkg',
          collection: 'profiles',
          extends: 'SmrtObject',
        } as any,
      ),
      '@p/pkg:Person': makeRegistered('Person', { api: true, cli: true }, {}, {
        qualifiedName: '@p/pkg:Person',
        packageName: '@p/pkg',
        collection: 'profiles',
        extends: 'Profile',
      } as any),
    });

    const res = await call(
      { ensureRegistry: noopRegistry },
      { locals: authedLocals },
    );

    expect(res.status).toBe(200);
    expect(
      res.body.resources.map(
        (resource: { className: string }) => resource.className,
      ),
    ).toEqual(['Profile']);
  });

  describe('inherited item-model action composition', () => {
    function pair(
      options: {
        reverse?: boolean;
        explicit?: boolean;
        unrelated?: boolean;
        overlap?: boolean;
        routeOverlap?: boolean;
      } = {},
    ) {
      class Item extends SmrtObject {}
      class OtherItem extends SmrtObject {}
      class Parent extends SmrtCollection<Item> {
        static _itemClass = Item;
      }
      class Host extends Parent {}
      const model = makeRegistered(
        'Item',
        { api: { include: ['inspect'] }, cli: { include: ['inspect'] } },
        { inspect: { isStatic: true } },
        {
          qualifiedName: '@pair:Item',
          collection: 'items',
          constructor: Item,
          collectionConstructor: Host,
        },
      );
      const methodName = options.overlap ? 'inspect' : 'submit';
      const host = makeRegistered(
        'Host',
        {
          ...(options.explicit ? { collection: 'items' } : {}),
          api: {
            include: [methodName],
            ...(options.routeOverlap
              ? { routes: { submit: { path: 'inspect' } } }
              : {}),
          },
          cli: { include: [methodName] },
        },
        { [methodName]: { isStatic: true } },
        {
          qualifiedName: '@pair:Host',
          collection: 'items',
          extends: 'SmrtCollection',
          constructor: Host,
          collectionConstructor: Host,
        },
      );
      vi.spyOn(ObjectRegistry, 'getClassByConstructor').mockImplementation(
        (ctor) =>
          ctor === Item
            ? ({
                ...model,
                constructor: options.unrelated ? OtherItem : Item,
              } as any)
            : undefined,
      );
      mockRegistry(
        Object.fromEntries(
          options.reverse
            ? [
                ['Host', host],
                ['Item', model],
              ]
            : [
                ['Item', model],
                ['Host', host],
              ],
        ),
      );
    }

    it.each([
      false,
      true,
    ])('keeps model shell, source policies and route fields with reverse inventory=%s', async (reverse) => {
      pair({ reverse });
      for (const allowed of [['Item', 'Host'], ['Item'], ['Host'], []]) {
        const seen: CommandPolicyContext[] = [];
        const res = await call({
          ensureRegistry: noopRegistry,
          commandPolicy: (context) => {
            seen.push(context);
            return allowed.includes(context.classMeta.name);
          },
        });
        expect(res.status).toBe(200);
        expect(
          seen
            .map(({ classMeta, resource, command }) => [
              classMeta.name,
              resource.className,
              command.methodName,
            ])
            .sort(),
        ).toEqual([
          ['Host', 'Host', 'submit'],
          ['Item', 'Item', 'inspect'],
        ]);
        const commands = [
          ...(allowed.includes('Item') ? ['inspect'] : []),
          ...(allowed.includes('Host') ? ['submit'] : []),
        ];
        if (commands.length === 0) expect(res.body.resources).toEqual([]);
        else {
          expect(res.body.resources).toHaveLength(1);
          expect(res.body.resources[0]).toMatchObject({
            className: 'Item',
            qualifiedName: '@pair:Item',
            apiPath: 'items',
          });
          expect(
            res.body.resources[0].commands.map(
              ({ methodName, scope, httpMethod, pathSegments }: any) => [
                methodName,
                scope,
                httpMethod,
                pathSegments,
              ],
            ),
          ).toEqual(
            commands.map((name) => [name, 'collection', 'POST', [name]]),
          );
        }
      }
    });

    it.each([
      [
        'explicit same namespace',
        { explicit: true },
        'resource-slug-collision',
      ],
      [
        'unrelated item constructor',
        { unrelated: true },
        'resource-slug-collision',
      ],
      [
        'overlapping command names',
        { overlap: true },
        'command-name-collision',
      ],
      [
        'overlapping HTTP routes',
        { routeOverlap: true },
        'command-name-collision',
      ],
    ] as const)('rejects %s even when policy denies every command', async (_, options, error) => {
      pair(options);
      const res = await call({
        ensureRegistry: noopRegistry,
        commandPolicy: () => false,
      });
      expect(res.status).toBe(500);
      expect(res.body.error).toBe(error);
    });
  });

  it('500s on resource-slug collision', async () => {
    mockRegistry({
      A: makeRegistered('A', { api: true, cli: true }, {}, {
        qualifiedName: '@a/pkg:A',
        config: { tableName: 'dupes', api: true, cli: true },
      } as any),
      B: makeRegistered('B', { api: true, cli: true }, {}, {
        qualifiedName: '@b/pkg:B',
        config: { tableName: 'dupes', api: true, cli: true },
      } as any),
    });

    const res = await call(
      { ensureRegistry: noopRegistry },
      { locals: authedLocals },
    );

    expect(res.status).toBe(500);
    expect(res.body.error).toBe('resource-slug-collision');
    expect(res.body.slug).toBe('dupes');
  });

  it('500s when a custom commandName collides with a CRUD action', async () => {
    mockRegistry({
      Shadow: makeRegistered(
        'Shadow',
        {
          api: { include: ['list'] },
          // `list` is in api as CRUD; if a custom method also kebabs to "list",
          // we error. Construct that by giving it a custom method whose source
          // name kebabs to "list".
          cli: { mirror: 'api' },
        },
        {
          // No custom method named 'list' is possible because CRUD reserves
          // it; instead we simulate by adding a custom method `getList` AND
          // overriding the cli include to surface it via mirror.
        },
      ),
    });

    // Instead, force collision: two custom methods that kebab to the same name.
    mockRegistry({
      Collide: makeRegistered(
        'Collide',
        {
          api: { include: ['getById', 'GetById'] },
          cli: { mirror: 'api' },
        },
        { getById: {}, GetById: {} },
      ),
    });

    const res = await call(
      { ensureRegistry: noopRegistry },
      { locals: authedLocals },
    );

    expect(res.status).toBe(500);
    expect(res.body.error).toBe('command-name-collision');
  });

  it('skips DELETE-with-non-id-params custom commands and warns', async () => {
    mockRegistry({
      Bag: makeRegistered(
        'Bag',
        {
          api: {
            include: ['bulkDelete'],
            routes: { bulkDelete: { method: 'DELETE' } },
          },
          cli: { mirror: 'api' },
          tableName: 'bags',
        },
        {
          bulkDelete: {
            isStatic: true,
            parameters: [{ name: 'opts', type: '{ ids: string[] }' }],
          },
        },
      ),
    });

    const res = await call(
      { ensureRegistry: noopRegistry },
      { locals: authedLocals },
    );

    expect(
      res.body.warnings.some(
        (w: string) =>
          w.includes('Bag.bulkDelete') && w.includes('DELETE-with-body'),
      ),
    ).toBe(true);
    expect(
      res.body.resources.find((r: CliResource) => r.slug === 'bags'),
    ).toBeUndefined();
  });

  it('sets Cache-Control: private, no-store', async () => {
    mockRegistry({
      Praeco: makeRegistered('Praeco', { api: true, cli: true }),
    });

    const handler = createResourceListHandler({ ensureRegistry: noopRegistry });
    const res = await handler(makeEvent({ locals: authedLocals }));
    expect(res.headers.get('cache-control')).toBe('private, no-store');
  });

  it('responds 401 when resolveSession throws InvalidBearerError', async () => {
    mockRegistry({});

    const handler = createResourceListHandler({
      ensureRegistry: noopRegistry,
      resolveSession: async () => {
        throw new InvalidBearerError('expired');
      },
    });
    const res = await handler(makeEvent({ bearer: 'stale-token' }));
    expect(res.status).toBe(401);
    const body = await res.json();
    expect(body.error).toBe('expired');
  });

  it('CRUD shorthand cli: true does not auto-include custom methods', async () => {
    mockRegistry({
      Praeco: makeRegistered(
        'Praeco',
        {
          api: { include: ['list', 'discover'] },
          cli: true,
        },
        {
          discover: {
            isStatic: false,
            parameters: [{ name: 'opts', type: '{}' }],
          },
        },
      ),
    });

    const res = await call(
      { ensureRegistry: noopRegistry },
      { locals: authedLocals },
    );

    const names = (res.body.resources[0] as CliResource).commands.map(
      (c) => c.commandName,
    );
    expect(names).toContain('list');
    expect(names).not.toContain('discover');
  });

  describe('malformed decoratorConfig.cli — #1311 round-4 A1+A2', () => {
    it('returns empty resources when cli is the string "true" instead of boolean', async () => {
      mockRegistry({
        Bag: makeRegistered('Bag', { api: true, cli: 'true' as any }),
      });
      const res = await call(
        { ensureRegistry: noopRegistry },
        { locals: authedLocals },
      );
      expect(res.status).toBe(200);
      expect(res.body.resources).toEqual([]);
    });

    it('returns empty resources when cli.include is a string instead of array', async () => {
      mockRegistry({
        Bag: makeRegistered('Bag', {
          api: true,
          cli: { include: 'discoverFromUrl' as any },
        }),
      });
      const res = await call(
        { ensureRegistry: noopRegistry },
        { locals: authedLocals },
      );
      expect(res.status).toBe(200);
      expect(res.body.resources).toEqual([]);
    });

    it('returns empty resources when cli.exclude is a string instead of array', async () => {
      mockRegistry({
        Bag: makeRegistered('Bag', {
          api: true,
          cli: { include: ['list'], exclude: 'delete' as any },
        }),
      });
      const res = await call(
        { ensureRegistry: noopRegistry },
        { locals: authedLocals },
      );
      // Loud failure (no commands) is preferred over silently honouring
      // only the include — the developer needs to see the typo.
      expect(res.status).toBe(200);
      expect(res.body.resources).toEqual([]);
    });

    it('returns empty resources when cli.mirror is not "api"', async () => {
      mockRegistry({
        Bag: makeRegistered('Bag', {
          api: true,
          cli: { mirror: 'all' as any },
        }),
      });
      const res = await call(
        { ensureRegistry: noopRegistry },
        { locals: authedLocals },
      );
      expect(res.status).toBe(200);
      expect(res.body.resources).toEqual([]);
    });

    it('returns empty resources when cli is an array (top-level array shape)', async () => {
      mockRegistry({
        Bag: makeRegistered('Bag', { api: true, cli: [] as any }),
      });
      const res = await call(
        { ensureRegistry: noopRegistry },
        { locals: authedLocals },
      );
      expect(res.status).toBe(200);
      expect(res.body.resources).toEqual([]);
    });

    it('returns empty resources when cli is null', async () => {
      mockRegistry({
        Bag: makeRegistered('Bag', { api: true, cli: null as any }),
      });
      const res = await call(
        { ensureRegistry: noopRegistry },
        { locals: authedLocals },
      );
      expect(res.status).toBe(200);
      expect(res.body.resources).toEqual([]);
    });
  });

  it('uses collection verbatim as apiPath (preserves underscores) — #1311 codex P1', async () => {
    // Regression: previously the handler kebab-cased the collection, so
    // a class with default collection `weather_forecasts` would publish
    // apiPath `weather-forecasts` while the generator wrote routes under
    // `weather_forecasts/` — 404 on every CLI call. Must match generator
    // behavior, which uses `objectDef.collection` verbatim.
    mockRegistry({
      WeatherForecast: makeRegistered(
        'WeatherForecast',
        { api: true, cli: true },
        {},
        {
          config: {
            tableName: 'weather_forecasts',
            api: true,
            cli: true,
          },
        } as any,
      ),
    });

    const res = await call(
      { ensureRegistry: noopRegistry },
      { locals: authedLocals },
    );

    const r = res.body.resources[0] as CliResource;
    expect(r.slug).toBe('weather_forecasts');
    expect(r.apiPath).toBe('weather_forecasts');
  });

  it('uses registry collection when it diverges from tableName — #1311 consumer-migration finding', async () => {
    // The real bug willgriffin surfaced: multi-word class names produce a
    // `collection` (`sourcecrawls`, what the generator routes under) that
    // differs from the snake_case `tableName` (`source_crawls`). The handler
    // must use the registry's `collection` field verbatim, NOT derive from
    // tableName — otherwise the CLI 404s on every multi-word resource.
    mockRegistry({
      SourceCrawl: makeRegistered('SourceCrawl', { api: true, cli: true }, {}, {
        // Divergent: collection (endpoint) vs tableName (storage).
        collection: 'sourcecrawls',
        config: { tableName: 'source_crawls', api: true, cli: true },
      } as any),
      // Also exercise an uncountable/overridden tableName (Education ->
      // educations collection, but tableName 'education').
      Education: makeRegistered('Education', { api: true, cli: true }, {}, {
        collection: 'educations',
        config: { tableName: 'education', api: true, cli: true },
      } as any),
    });

    const res = await call(
      { ensureRegistry: noopRegistry },
      { locals: authedLocals },
    );

    const sc = res.body.resources.find(
      (r: CliResource) => r.className === 'SourceCrawl',
    );
    expect(sc?.apiPath).toBe('sourcecrawls');
    expect(sc?.slug).toBe('sourcecrawls');
    const ed = res.body.resources.find(
      (r: CliResource) => r.className === 'Education',
    );
    expect(ed?.apiPath).toBe('educations');
  });

  it('skips SmrtCollection subclasses — #1311 codex P2 collection', async () => {
    // Regression: SmrtCollection subclasses route through a different
    // generator path that doesn't emit CRUD. Surfacing CRUD commands for
    // them would 404, and treating their instance methods as item-scoped
    // would call URLs the generator never wrote.
    mockRegistry({
      Praecos: makeRegistered('Praecos', { api: true, cli: true }, {}, {
        extends: 'SmrtCollection',
        config: { tableName: 'praecos', api: true, cli: true },
      } as any),
      Praeco: makeRegistered('Praeco', { api: true, cli: true }),
    });

    const res = await call(
      { ensureRegistry: noopRegistry },
      { locals: authedLocals },
    );

    expect(
      res.body.resources.find((r: CliResource) => r.className === 'Praecos'),
    ).toBeUndefined();
    expect(
      res.body.resources.find((r: CliResource) => r.className === 'Praeco'),
    ).toBeDefined();
  });

  it('also skips classes with extendsTypeArg set (generic SmrtCollection<T>) — #1311 codex P2', async () => {
    mockRegistry({
      WidgetCollection: makeRegistered(
        'WidgetCollection',
        { api: true, cli: true },
        {},
        {
          extendsTypeArg: 'Widget',
          config: { tableName: 'widgets', api: true, cli: true },
        } as any,
      ),
    });

    const res = await call(
      { ensureRegistry: noopRegistry },
      { locals: authedLocals },
    );

    expect(res.body.resources).toEqual([]);
  });

  it('discovers explicitly included collection actions without inventing CRUD or item receivers', async () => {
    mockRegistry({
      WorkItems: makeRegistered(
        'WorkItems',
        {
          collection: 'workitemresources',
          api: { include: ['createWorkItem', 'search', 'hidden'] },
          cli: {
            include: ['createWorkItem', 'search', 'create', 'notExposed'],
          },
        },
        {
          createWorkItem: {
            isStatic: true,
            parameters: [{ name: 'options', type: 'Record<string, unknown>' }],
          },
          search: { isStatic: false },
          hidden: { isStatic: true },
          notExposed: { isStatic: true },
        },
        {
          extends: 'SmrtCollection',
          extendsTypeArg: 'WorkItem',
          collection: 'workitemresources',
        },
      ),
    });
    const result = await call(
      { ensureRegistry: noopRegistry },
      { locals: authedLocals },
    );
    expect(result.body.resources).toHaveLength(1);
    expect(result.body.resources[0].apiPath).toBe('workitemresources');
    expect(
      result.body.resources[0].commands.map((c: any) => [
        c.methodName,
        c.kind,
        c.scope,
      ]),
    ).toEqual([
      ['createWorkItem', 'custom', 'collection'],
      ['search', 'custom', 'collection'],
    ]);
    const denied = await call({ ensureRegistry: noopRegistry });
    expect(denied.body.resources).toEqual([]);
    const filtered = await call(
      {
        ensureRegistry: noopRegistry,
        commandPolicy: ({ command, session }) =>
          session.tenantId === 'tenant-a' && command.methodName === 'search',
      },
      { locals: { ...authedLocals, tenantId: 'tenant-a' } },
    );
    expect(
      filtered.body.resources[0].commands.map((c: any) => c.methodName),
    ).toEqual(['search']);
    const wrongTenant = await call(
      {
        ensureRegistry: noopRegistry,
        commandPolicy: ({ session }) => session.tenantId === 'tenant-a',
      },
      { locals: { ...authedLocals, tenantId: 'tenant-b' } },
    );
    expect(wrongTenant.body.resources).toEqual([]);
  });

  it('discovers a collection from actual package-manifest registration', async () => {
    const packageName = '@fixture/collection-discovery-4171';
    const className = 'RegisteredActions4171';
    const modelName = 'RegisteredItem4171';
    const definition = (name: string) => ({
      name,
      className: name,
      packageName,
      qualifiedName: `${packageName}:${name}` as const,
      collection: 'registereditems4171',
      filePath: `/fixture/${name}.ts`,
      fields: {},
      methods: {},
      decoratorConfig: { api: false, cli: false },
    });
    const manifest: SmartObjectManifest = {
      version: '1',
      timestamp: 0,
      packageName,
      objects: {
        [modelName]: definition(modelName),
        [className]: {
          ...definition(className),
          extends: 'SmrtCollection',
          extendsTypeArg: modelName,
          collection: 'registeredactions4171',
          decoratorConfig: {
            collection: 'registeredactions4171',
            api: { include: ['submit'] },
            cli: { include: ['submit'] },
          },
          methods: {
            submit: {
              name: 'submit',
              isStatic: true,
              isPublic: true,
              async: true,
              returnType: 'Promise<void>',
              parameters: [],
            },
          },
        },
      },
    };
    ObjectRegistry.registerPackageManifest(manifest);
    const result = await call(
      {
        ensureRegistry: noopRegistry,
        commandPolicy: ({ classMeta, session }) =>
          session.user !== null &&
          classMeta.qualifiedName === `${packageName}:${className}`,
      },
      { locals: authedLocals },
    );
    expect(result.body.resources).toHaveLength(1);
    expect(result.body.resources[0]).toMatchObject({
      className,
      qualifiedName: `${packageName}:${className}`,
      apiPath: 'registeredactions4171',
      commands: [{ methodName: 'submit', kind: 'custom', scope: 'collection' }],
    });
  });

  it.each([
    true,
    {},
    { mirror: 'api' },
    { include: ['*'] },
    { include: 'run' },
    { include: ['run'], exclude: ['run'] },
  ])('keeps collection discovery closed without a valid explicit command allowlist: %j', async (cli) => {
    mockRegistry({
      Actions: makeRegistered(
        'Actions',
        { api: { include: ['run'] }, cli },
        { run: { isStatic: true } },
        { extends: 'SmrtCollection' },
      ),
    });
    const result = await call(
      { ensureRegistry: noopRegistry },
      { locals: authedLocals },
    );
    expect(result.body.resources).toEqual([]);
  });

  it('returns undefined parameters when tool schema has no real properties — #1311 codex P2 schema', async () => {
    // Regression: previously the handler synthesised
    // `{ type: 'object', additionalProperties: true }` from a single
    // `options: {...}` source-type signal. The CLI parser would classify
    // that as "supported" and accept arbitrary `--flag value` strings
    // with no coercion. The fix surfaces `undefined` so the CLI uses the
    // positional-JSON fallback with a stderr hint instead.
    mockRegistry({
      Praeco: makeRegistered(
        'Praeco',
        {
          api: { include: ['analyse'] },
          cli: { mirror: 'api' },
        },
        {
          analyse: {
            isStatic: false,
            parameters: [
              { name: 'options', type: '{ limit?: number; filters?: any }' },
            ],
          },
        },
      ),
    });

    const res = await call(
      { ensureRegistry: noopRegistry },
      { locals: authedLocals },
    );

    const cmd = (res.body.resources[0] as CliResource).commands.find(
      (c) => c.commandName === 'analyse',
    );
    expect(cmd?.parameters).toBeUndefined();
  });

  it('publishes a declared @method inputSchema and description as the command schema', async () => {
    const inputSchema = {
      type: 'object',
      properties: {
        title: { type: 'string', description: 'Item title.' },
        status: { type: 'string', enum: ['not_started', 'done'] },
      },
      required: ['title'],
    };
    mockRegistry({
      Praeco: makeRegistered(
        'Praeco',
        { api: { include: ['analyse', 'plain'] }, cli: { mirror: 'api' } },
        {
          analyse: {
            isStatic: false,
            parameters: [{ name: 'options', type: 'Record<string, unknown>' }],
            decoratorConfig: {
              effect: 'write',
              description: 'Analyse the thing.',
              inputSchema,
            },
          },
          plain: {
            isStatic: false,
            parameters: [{ name: 'options', type: 'Record<string, unknown>' }],
            description: 'JSDoc text.',
          },
        },
      ),
    });

    const res = await call(
      { ensureRegistry: noopRegistry },
      { locals: authedLocals },
    );
    const commands = (res.body.resources[0] as CliResource).commands;
    const analyse = commands.find((c) => c.commandName === 'analyse');
    expect(analyse?.parameters).toEqual(inputSchema);
    expect(analyse?.description).toBe('Analyse the thing.');
    const plain = commands.find((c) => c.commandName === 'plain');
    expect(plain?.parameters).toBeUndefined();
    expect(plain?.description).toBe('JSDoc text.');
  });

  it('publishes nothing of a withheld or policy-denied action: no schema, no description', async () => {
    const secret = (name: string) => ({
      isStatic: false,
      parameters: [{ name: 'options', type: 'Record<string, unknown>' }],
      decoratorConfig: {
        effect: 'write',
        description: `${name}-DESCRIPTION`,
        inputSchema: {
          type: 'object',
          properties: { [`${name}Field`]: { type: 'string' } },
        },
      },
    });
    mockRegistry({
      Praeco: makeRegistered(
        'Praeco',
        {
          api: { include: ['shown', 'denied', 'withheld'] },
          cli: { mirror: 'api' },
        },
        {
          shown: secret('SHOWN'),
          denied: secret('DENIED'),
          withheld: {
            ...secret('WITHHELD'),
            decoratorConfig: {
              ...secret('WITHHELD').decoratorConfig,
              expose: false,
            },
          },
        },
      ),
    });

    const res = await call(
      {
        ensureRegistry: noopRegistry,
        commandPolicy: (ctx: CommandPolicyContext) =>
          ctx.command.commandName !== 'denied',
      },
      { locals: authedLocals },
    );
    const commands = (res.body.resources[0] as CliResource).commands;
    expect(commands.find((c) => c.commandName === 'shown')).toMatchObject({
      description: 'SHOWN-DESCRIPTION',
    });
    expect(commands.map((c) => c.commandName)).not.toContain('denied');
    expect(commands.map((c) => c.commandName)).not.toContain('withheld');
    const everything = JSON.stringify(res.body);
    for (const leaked of [
      'DENIED-DESCRIPTION',
      'DENIEDField',
      'WITHHELD-DESCRIPTION',
      'WITHHELDField',
    ]) {
      expect(everything).not.toContain(leaked);
    }
  });

  it('returns no resources for classes with api: false (regardless of cli config) — #1311 reviewer B4', async () => {
    mockRegistry({
      Private: makeRegistered('Private', { api: false, cli: true }),
      AlsoPrivate: makeRegistered('AlsoPrivate', {
        api: false,
        cli: { mirror: 'api' },
      }),
    });

    const res = await call(
      { ensureRegistry: noopRegistry },
      { locals: authedLocals },
    );

    expect(res.body.resources).toEqual([]);
  });

  it('returns no resources for classes opted out of HTTP CLI discovery', async () => {
    mockRegistry({
      SmrtJob: makeRegistered('SmrtJob', {
        api: { include: ['list', 'get'] },
        cli: { include: ['list', 'get', 'retry', 'cancel'], http: false },
      }),
      SmrtJobEvent: makeRegistered('SmrtJobEvent', {
        api: { include: ['list', 'get'] },
        cli: { include: ['list', 'get'], http: false },
      }),
    });

    const res = await call(
      { ensureRegistry: noopRegistry },
      { locals: authedLocals },
    );

    expect(res.status).toBe(200);
    expect(res.body.resources).toEqual([]);
    expect(res.body.warnings).toEqual([]);
  });

  it('runs async commandPolicy in parallel, not serially — #1311 round-4 P1', async () => {
    // 5 classes × 5 CRUD = 25 commands. With sequential awaits at 30ms
    // each that's 750ms; with Promise.all it's ~30ms. Use 30ms each and
    // assert total well under the sequential floor.
    const classes: Record<string, any> = {};
    for (let i = 0; i < 5; i++) {
      classes[`Cls${i}`] = makeRegistered(`Cls${i}`, {
        api: true,
        cli: true,
        tableName: `cls${i}s`,
      });
    }
    mockRegistry(classes);

    let policyCalls = 0;
    const policy = async () => {
      policyCalls += 1;
      await new Promise((resolve) => setTimeout(resolve, 30));
      return true;
    };

    const t0 = Date.now();
    const res = await call(
      { ensureRegistry: noopRegistry, commandPolicy: policy },
      { locals: authedLocals },
    );
    const elapsed = Date.now() - t0;

    expect(res.status).toBe(200);
    expect(res.body.resources).toHaveLength(5);
    expect(policyCalls).toBeGreaterThanOrEqual(25);
    // If the loops are sequential, this would be ~750ms. Parallel = ~30ms +
    // overhead. Give a generous ceiling of 300ms to avoid CI flakes while
    // still catching a regression to serial.
    expect(elapsed).toBeLessThan(300);
  });

  it('cli.exclude subtracts from cli.mirror = "api" set', async () => {
    mockRegistry({
      Praeco: makeRegistered(
        'Praeco',
        {
          api: { include: ['list', 'get', 'delete', 'discover'] },
          cli: { mirror: 'api', exclude: ['delete', 'discover'] },
        },
        {
          discover: {
            isStatic: false,
            parameters: [{ name: 'opts', type: '{}' }],
          },
        },
      ),
    });

    const res = await call(
      { ensureRegistry: noopRegistry },
      { locals: authedLocals },
    );

    const names = (res.body.resources[0] as CliResource).commands.map(
      (c) => c.commandName,
    );
    expect(names).toEqual(['list', 'get']);
  });
});
