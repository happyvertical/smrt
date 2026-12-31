/**
 * Tests for SvelteKit route generator
 */

import {
  existsSync,
  lstatSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { SmartObjectManifest } from '../scanner/types';
import { selectApiClientEntries } from './api-client-entries.js';
import { collectSyncApplyTargets } from './sync-apply-route.js';

// Writes are asserted by destination path.
vi.mock(
  '../consumer-plugin/artifact-publication.js',
  () => import('./__tests__/in-place-artifact-publication.js'),
);

// Mock node:fs module
vi.mock('node:fs', () => ({
  existsSync: vi.fn(),
  // Route ownership inspects planned paths with lstat; nothing exists here.
  lstatSync: vi.fn(() => {
    throw Object.assign(new Error('ENOENT'), { code: 'ENOENT' });
  }),
  mkdirSync: vi.fn(),
  writeFileSync: vi.fn(),
  readFileSync: vi.fn(),
  realpathSync: Object.assign(
    vi.fn((path: string) => path),
    {
      native: vi.fn((path: string) => path),
    },
  ),
  readdirSync: vi.fn(),
  statSync: vi.fn(() => ({ isFile: () => true, isDirectory: () => false })),
  unlinkSync: vi.fn(),
}));

// The users and application-runtime ESM probes have independent fixture
// controls. The separate CommonJS mock preserves unrelated dev-plane detection.
const mockSmrtUsersResolve =
  vi.fn<(specifier: string, parent?: string) => string>();
const mockSmrtAppRuntimeResolve =
  vi.fn<(specifier: string, parent: string) => string>();
vi.mock('import-meta-resolve', () => ({
  resolve: (specifier: string, parent: string) =>
    specifier === '@happyvertical/smrt-app-runtime/sveltekit'
      ? mockSmrtAppRuntimeResolve(specifier, parent)
      : mockSmrtUsersResolve(specifier, parent),
}));
vi.mock('node:module', () => ({
  createRequire: () => ({ resolve: mockSmrtUsersResolve }),
}));

// Import after mocking
import {
  findCliApiCoherenceViolations,
  generateSvelteKitRoutes as generateSvelteKitRoutesImpl,
  methodNameToKebab,
  resolveApiActionRouteConfig,
  resolveApiActionSet,
  validateCliIncludeAgainstApi,
} from './sveltekit-generator';

/**
 * The scanner supplies every real object with a qualified name. Older route
 * fixtures intentionally omit package metadata to test registration fallbacks;
 * retain that shape while supplying only the qualified identity now required by
 * the web-definition hash generated alongside each route.
 */
function withSyntheticQualifiedNames(
  manifest: SmartObjectManifest,
): SmartObjectManifest {
  return {
    ...manifest,
    objects: Object.fromEntries(
      Object.entries(manifest.objects).map(([key, objectDef]) => {
        if (
          objectDef.qualifiedName?.includes(':') ||
          key.includes(':') ||
          objectDef.packageName ||
          objectDef.extends === 'SmrtCollection' ||
          objectDef.extendsTypeArg
        ) {
          return [key, objectDef];
        }
        return [
          key,
          {
            ...objectDef,
            qualifiedName: `@test/sveltekit:${objectDef.className}`,
          },
        ];
      }),
    ),
  } as SmartObjectManifest;
}

async function generateSvelteKitRoutes(
  projectRoot: string,
  manifest: SmartObjectManifest,
  options: Parameters<typeof generateSvelteKitRoutesImpl>[2],
): Promise<void> {
  await generateSvelteKitRoutesImpl(
    projectRoot,
    withSyntheticQualifiedNames(manifest),
    options,
  );
}

describe('methodNameToKebab (#1305)', () => {
  it.each([
    ['discoverFromUrl', 'discover-from-url'],
    ['XMLExport', 'xml-export'],
    ['URL', 'url'],
    ['getById', 'get-by-id'],
    ['simple', 'simple'],
    ['Already', 'already'],
    ['aA', 'a-a'],
    ['IOError', 'io-error'],
    ['parseHTML5Data', 'parse-html5-data'],
  ])('%s → %s', (input, expected) => {
    expect(methodNameToKebab(input)).toBe(expected);
  });
});

describe('custom-action target resolution (#2182)', () => {
  it('keeps a non-static model action on its item receiver despite route scope', () => {
    expect(
      resolveApiActionRouteConfig(
        'apply',
        { isStatic: false },
        { routes: { apply: { scope: 'collection' } } },
      ).scope,
    ).toBe('item');
  });

  it('keeps static and collection-class actions on collection receivers', () => {
    expect(
      resolveApiActionRouteConfig(
        'rebalance',
        { isStatic: true },
        { routes: { rebalance: { scope: 'item' } } },
      ).scope,
    ).toBe('collection');
    expect(
      resolveApiActionRouteConfig(
        'fanout',
        { isStatic: false },
        { routes: { fanout: { scope: 'item' } } },
        {},
        'collection',
      ).scope,
    ).toBe('collection');
  });
});

function expectGetCollectionCall(
  content: string,
  objectName: string,
  typeName?: string,
): void {
  const escapedObjectName = objectName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const escapedTypeName = typeName?.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const genericPattern = escapedTypeName ? `<${escapedTypeName}>` : '<[^>]+>';
  expect(content).toMatch(
    new RegExp(
      `getCollection${genericPattern}\\(\\s*'${escapedObjectName}',?\\s*\\)`,
    ),
  );
}

/**
 * Generated routes resolve collections through the app runtime (#3416): the
 * generated registration, then `createGeneratedCollectionAccess()` over the
 * app's config module — never a hand-written `getCollection` import.
 */
function expectCollectionAccessImports(
  content: string,
  configImport = '#lib/server/smrt.js',
): void {
  const registerImport = `import '${configImport.replace(/[^/]+$/, configImport.startsWith('#lib/') ? 'smrt-register.js' : 'smrt-register')}';`;
  const appImport = `import * as smrtApplication from '${configImport}';`;
  expect(content).toContain(registerImport);
  expect(content).toContain(
    "import { createGeneratedCollectionAccess } from '@happyvertical/smrt-core';",
  );
  expect(content).toContain(appImport);
  expect(content.indexOf(registerImport)).toBeLessThan(
    content.indexOf(appImport),
  );
  expect(content).toContain(
    'const { getCollection } = createGeneratedCollectionAccess(',
  );
  expect(content).not.toMatch(/import \{ getCollection \} from/);
}

const ABSENT = () => {
  throw Object.assign(new Error('ENOENT'), { code: 'ENOENT' });
};

/**
 * Route ownership `lstat`s planned paths. Make `files` (and every directory
 * above them) exist as regular files and directories; everything else is
 * absent.
 */
function mockRouteTree(files: string[]): void {
  vi.mocked(lstatSync).mockImplementation(((path: string) => {
    const target = path.toString();
    const stats = (file: boolean) => ({
      isFile: () => file,
      isDirectory: () => !file,
      isSymbolicLink: () => false,
    });
    if (files.includes(target)) return stats(true);
    if (files.some((file) => file.startsWith(`${target}/`))) {
      return stats(false);
    }
    return ABSENT();
  }) as never);
}

describe('SvelteKit Route Generator', () => {
  const projectRoot = '/test/project';

  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(lstatSync).mockImplementation(ABSENT as never);
    // Default mock implementations
    vi.mocked(existsSync).mockReturnValue(false);
    vi.mocked(readFileSync).mockReturnValue('');
    vi.mocked(readdirSync).mockReturnValue([]);
    mockSmrtAppRuntimeResolve.mockImplementation((specifier) => {
      throw Object.assign(new Error(`Cannot find module '${specifier}'`), {
        code: 'ERR_MODULE_NOT_FOUND',
      });
    });
    // The default config stays the self-contained legacy shape while the
    // independently controlled users discovery endpoint remains available.
    mockSmrtUsersResolve.mockImplementation((specifier) => {
      if (specifier.startsWith('@happyvertical/smrt-app-runtime')) {
        throw Object.assign(new Error(`Cannot find module '${specifier}'`), {
          code: 'MODULE_NOT_FOUND',
        });
      }
      return `file:///fake/node_modules/${specifier}.js`;
    });
  });

  afterEach(() => {
    vi.clearAllMocks();
  });

  it('gates aliased actions and keeps action envelopes', async () => {
    const manifest: SmartObjectManifest = {
      version: '1',
      timestamp: 0,
      objects: {
        Report: {
          className: 'Report',
          name: 'Report',
          filePath: '',
          collection: 'reports',
          fields: {},
          methods: Object.fromEntries(
            ['run', 'archive', 'publish'].map((name) => [
              name,
              {
                name,
                async: true,
                isStatic: false,
                parameters: [],
                returnType: 'Promise<void>',
                isPublic: true,
              },
            ]),
          ),
          decoratorConfig: {
            operationPermissions: {
              run: { action: 'read' },
              archive: { action: 'create' },
            },
            api: {
              include: ['run', 'archive', 'publish'],
              routes: {
                run: { method: 'POST' },
                archive: { method: 'POST' },
                publish: { method: 'POST' },
              },
            },
          },
        },
      },
    };
    await generateSvelteKitRoutes(projectRoot, manifest, {
      enabled: true,
      routesDir: 'src/routes/api',
      objectsDir: 'src/lib/objects',
    });
    for (const [action, permission] of [
      ['run', 'read'],
      ['archive', 'create'],
      ['publish', 'publish'],
    ]) {
      const write = vi
        .mocked(writeFileSync)
        .mock.calls.find(([path]) =>
          String(path).includes(`reports/[id]/${action}/+server.ts`),
        );
      expect(write?.[1]).toContain(
        `requireRouteAccess(locals, "${action}", true, "${permission}");`,
      );
      expect(write?.[1]).toContain(`action: '${action}',`);
    }
  });

  describe('cors option (#5195)', () => {
    const reportManifest: SmartObjectManifest = {
      version: '1',
      timestamp: 0,
      objects: {
        Report: {
          className: 'Report',
          name: 'Report',
          filePath: '',
          collection: 'reports',
          fields: {},
          methods: {
            archive: {
              name: 'archive',
              async: true,
              parameters: [],
              returnType: 'Promise<void>',
              isStatic: false,
              isPublic: true,
            },
          },
          decoratorConfig: {
            api: { routes: { archive: { method: 'POST' } } },
          },
        },
      },
    };
    const baseOptions = {
      enabled: true,
      routesDir: 'src/routes/api',
      objectsDir: 'src/lib/objects',
    };
    const written = (needle: string) =>
      String(
        vi
          .mocked(writeFileSync)
          .mock.calls.find(([path]) => String(path).includes(needle))?.[1],
      );

    it('emits no CORS surface by default', async () => {
      await generateSvelteKitRoutes(projectRoot, reportManifest, baseOptions);
      for (const needle of [
        'reports/+server.ts',
        'reports/[id]/+server.ts',
        'reports/[id]/archive/+server.ts',
        'sync/apply/+server.ts',
      ]) {
        const source = written(needle);
        expect(source, needle).toContain('export const');
        expect(source, needle).not.toContain('ROUTE_CORS');
        expect(source, needle).not.toContain('OPTIONS');
      }
    });

    it('emits no CORS surface for an empty or wildcard allow-list', async () => {
      await generateSvelteKitRoutes(projectRoot, reportManifest, {
        ...baseOptions,
        cors: { allowedOrigins: ['*', ' '], allowCredentials: true },
      });
      expect(written('reports/+server.ts')).not.toContain('ROUTE_CORS');
    });

    it('wraps CRUD, action and sync/apply routes and adds OPTIONS', async () => {
      await generateSvelteKitRoutes(projectRoot, reportManifest, {
        ...baseOptions,
        cors: {
          allowedOrigins: ['https://app.example.com'],
          allowCredentials: true,
        },
      });
      for (const [needle, methods] of [
        ['reports/+server.ts', ['GET', 'POST']],
        ['reports/[id]/+server.ts', ['GET', 'PUT', 'DELETE']],
        ['reports/[id]/archive/+server.ts', ['POST']],
        ['sync/apply/+server.ts', ['POST']],
        ['_changes/+server.ts', ['GET']],
      ] as const) {
        const source = written(needle);
        expect(source, needle).toContain(
          '{"allowedOrigins":["https://app.example.com"],"allowCredentials":true}',
        );
        expect(source, needle).toContain('export const OPTIONS');
        expect(source, needle).toContain('corsPreflightResponse');
        for (const method of methods) {
          expect(source, `${needle} ${method}`).toContain(
            `export const ${method}: RequestHandler = withRouteCors(${method}Handler);`,
          );
          expect(source, `${needle} ${method}`).not.toContain(
            `export const ${method}: RequestHandler = async`,
          );
        }
        expect(source, needle).not.toContain("'*'");
      }
    });

    it('inherits the allow-list for _events unless eventsRoute sets its own', async () => {
      await generateSvelteKitRoutes(projectRoot, reportManifest, {
        ...baseOptions,
        cors: { allowedOrigins: ['https://app.example.com'] },
      });
      const inherited = written('_events/+server.ts');
      expect(inherited).toContain(
        'const ROUTE_CORS = {"allowedOrigins":["https://app.example.com"],"allowCredentials":false}',
      );

      vi.mocked(writeFileSync).mockClear();
      await generateSvelteKitRoutes(projectRoot, reportManifest, {
        ...baseOptions,
        cors: { allowedOrigins: ['https://app.example.com'] },
        eventsRoute: {
          allowedOrigins: ['https://events.example.com'],
          allowCredentials: true,
        },
      });
      const own = written('_events/+server.ts');
      expect(own).toContain(
        'const ROUTE_CORS = {"allowedOrigins":["https://events.example.com"],"allowCredentials":true}',
      );
      expect(own).not.toContain('https://app.example.com');
    });

    it('lets eventsRoute.allowedOrigins: [] keep _events same-origin whatever cors allows', async () => {
      await generateSvelteKitRoutes(projectRoot, reportManifest, {
        ...baseOptions,
        cors: { allowedOrigins: ['https://app.example.com'] },
        eventsRoute: { allowedOrigins: [] },
      });
      expect(written('_events/+server.ts')).not.toContain('ROUTE_CORS');
      // The other routes keep the shared allow-list.
      expect(written('_changes/+server.ts')).toContain('ROUTE_CORS');
    });
  });

  describe('Configuration File Generation', () => {
    it('should generate config file when it does not exist', async () => {
      vi.mocked(existsSync).mockReturnValue(false);

      const manifest: SmartObjectManifest = {
        version: '1',
        timestamp: 0,
        objects: {
          TestObject: {
            className: 'TestObject',
            name: 'TestObject',
            filePath: '',
            collection: 'testobjects',
            fields: {},
            methods: {},
            decoratorConfig: {
              api: true,
            },
          },
        },
      };

      await generateSvelteKitRoutes(projectRoot, manifest, {
        enabled: true,
        routesDir: 'src/routes/api',
        objectsDir: 'src/lib/objects',
        configPath: 'src/lib/server',
        configFileName: 'smrt.ts',
      });

      // Should check if config file exists
      expect(existsSync).toHaveBeenCalledWith(
        join(projectRoot, 'src/lib/server', 'smrt.ts'),
      );

      // Should create directory if needed
      expect(mkdirSync).toHaveBeenCalledWith(
        join(projectRoot, 'src/lib/server'),
        { recursive: true },
      );

      // Should write config file
      expect(writeFileSync).toHaveBeenCalledWith(
        join(projectRoot, 'src/lib/server', 'smrt.ts'),
        expect.stringContaining('objectOverrides'),
        'utf-8',
      );

      // Config should include key sections
      const configCall = vi
        .mocked(writeFileSync)
        .mock.calls.find((call) => call[0].toString().endsWith('smrt.ts'));
      expect(configCall).toBeDefined();
      const configContent = configCall?.[1] as string;

      expect(configContent).toContain('objectOverrides');
      expect(configContent).toContain('getDefaultConfig');
      expect(configContent).toContain('getRequestScopedDatabase');
      expect(configContent).toContain('getSmrtConfig');
      expect(configContent).toContain('getCollection');
      expect(configContent).toContain('import { ObjectRegistry }');
      expect(configContent).toContain(
        "T extends import('@happyvertical/smrt-core').SmrtObject",
      );
      expect(configContent).toContain(
        '{ ...(defaults.db as any), ...(override.db as any) }',
      );
      expect(configContent).toContain('requestScopedDb ?? config.db');
    });

    it('generates a runtime-shaped config when the app installs smrt-app-runtime (#3416)', async () => {
      vi.mocked(existsSync).mockReturnValue(false);
      mockSmrtAppRuntimeResolve.mockImplementation(
        (specifier) => `file:///fake/node_modules/${specifier}.js`,
      );

      await generateSvelteKitRoutes(
        projectRoot,
        {
          version: '1',
          timestamp: 0,
          objects: {
            TestObject: {
              className: 'TestObject',
              name: 'TestObject',
              filePath: '',
              collection: 'testobjects',
              fields: {},
              methods: {},
              decoratorConfig: { api: true },
            },
          },
        },
        {
          enabled: true,
          routesDir: 'src/routes/api',
          objectsDir: 'src/lib/objects',
          configPath: 'src/lib/server',
          configFileName: 'smrt.ts',
        },
      );

      const configContent = vi
        .mocked(writeFileSync)
        .mock.calls.find(
          (call) =>
            call[0].toString() === join(projectRoot, 'src/lib/server/smrt.ts'),
        )?.[1] as string;
      expect(configContent).toContain(
        'export const runtime = createSmrtSvelteKitRuntime({',
      );
      expect(configContent).toContain(
        'providerReadiness: createProviderReadinessProbe',
      );
      // App options only: no hand-written accessors, registration import, or
      // writer-lease wiring.
      expect(configContent).not.toMatch(/export (async )?function/);
      expect(configContent).not.toContain("import './smrt-register.js'");
      expect(configContent).not.toContain('acquireWriterLease(');
    });

    it('does not let transitive collection subclasses emit model CRUD routes', async () => {
      const manifest: SmartObjectManifest = {
        version: '1',
        timestamp: 0,
        objects: {
          Widget: {
            className: 'Widget',
            name: 'Widget',
            filePath: '',
            collection: 'widgets',
            extends: 'SmrtObject',
            fields: {},
            methods: {},
            decoratorConfig: { api: false },
          },
          WidgetCollection: {
            className: 'WidgetCollection',
            name: 'WidgetCollection',
            filePath: '',
            collection: 'widgets',
            extends: 'SmrtCollection',
            extendsTypeArg: 'Widget',
            fields: {},
            methods: {},
            decoratorConfig: { api: false },
          },
          SpecialWidget: {
            className: 'SpecialWidget',
            name: 'SpecialWidget',
            filePath: '',
            collection: 'specialWidgets',
            extends: 'SmrtObject',
            fields: {},
            methods: {},
            decoratorConfig: { api: false },
          },
          SpecialWidgetCollection: {
            className: 'SpecialWidgetCollection',
            name: 'SpecialWidgetCollection',
            filePath: '',
            collection: 'widgets',
            extends: 'WidgetCollection',
            fields: {},
            methods: {},
            decoratorConfig: {},
          },
        },
      };

      await generateSvelteKitRoutes(projectRoot, manifest, {
        enabled: true,
        routesDir: 'src/routes/api',
        objectsDir: 'src/lib/objects',
        configPath: 'src/lib/server',
      });

      const generatedWidgetRoutes = vi
        .mocked(writeFileSync)
        .mock.calls.filter(([filePath]) =>
          String(filePath).includes('/src/routes/api/widgets/'),
        );
      expect(generatedWidgetRoutes).toEqual([]);
    });

    it.each([
      'SmrtObject',
      'SmrtJunctionBase',
    ])('never generates routes for framework base %s but retains domain routes', async (baseName) => {
      const manifest: SmartObjectManifest = {
        version: '1',
        timestamp: 0,
        objects: {
          // A foundation package (e.g. `@happyvertical/smrt-core` itself)
          // declares its own framework base classes as real local classes,
          // so the scanner emits a manifest entry for them too — with
          // `decoratorConfig: {}`, indistinguishable in shape from a
          // genuine bare `@smrt()`. `ObjectRegistry.loadAllManifests()`
          // registers them like any genuine domain class, so route
          // generation must skip them by class identity, not by config.
          [baseName]: {
            className: baseName,
            name: baseName,
            filePath: '',
            qualifiedName: `@happyvertical/smrt-core:${baseName}`,
            packageName: '@happyvertical/smrt-core',
            collection: `${baseName.toLowerCase()}s`,
            fields: {},
            methods: {},
            decoratorConfig: {},
          },
          Widget: {
            className: 'Widget',
            name: 'Widget',
            filePath: '',
            collection: 'widgets',
            extends: 'SmrtObject',
            fields: {},
            methods: {},
            decoratorConfig: {},
          },
        },
      };

      await generateSvelteKitRoutes(projectRoot, manifest, {
        enabled: true,
        routesDir: 'src/routes/api',
        objectsDir: 'src/lib/objects',
        configPath: 'src/lib/server',
      });

      const generatedFrameworkBaseRoutes = vi
        .mocked(writeFileSync)
        .mock.calls.filter(([filePath]) =>
          String(filePath).includes(
            `/src/routes/api/${baseName.toLowerCase()}s/`,
          ),
        );
      expect(generatedFrameworkBaseRoutes).toEqual([]);

      const generatedWidgetRoutes = vi
        .mocked(writeFileSync)
        .mock.calls.filter(([filePath]) =>
          String(filePath).includes('/src/routes/api/widgets/'),
        );
      expect(generatedWidgetRoutes.length).toBeGreaterThan(0);
    });

    it('resolves an inherited collection item type for custom routes', async () => {
      const manifest: SmartObjectManifest = {
        version: '1',
        timestamp: 0,
        objects: {
          Widget: {
            className: 'Widget',
            name: 'Widget',
            filePath: '',
            collection: 'widgets',
            extends: 'SmrtObject',
            fields: {},
            methods: {},
            decoratorConfig: { api: false },
          },
          WidgetCollection: {
            className: 'WidgetCollection',
            name: 'WidgetCollection',
            filePath: '',
            collection: 'widgets',
            extends: 'SmrtCollection',
            extendsTypeArg: 'Widget',
            fields: {},
            methods: {},
            decoratorConfig: { api: false },
          },
          SpecialWidget: {
            className: 'SpecialWidget',
            name: 'SpecialWidget',
            filePath: '',
            collection: 'specialWidgets',
            extends: 'SmrtObject',
            fields: {},
            methods: {},
            decoratorConfig: { api: false },
          },
          SpecialWidgetCollection: {
            className: 'SpecialWidgetCollection',
            name: 'SpecialWidgetCollection',
            filePath: '',
            collection: 'widgets',
            extends: 'WidgetCollection',
            fields: {},
            methods: {
              restoreSpecial: {
                async: false,
                name: 'restoreSpecial',
                parameters: [],
                returnType: 'Promise<any>',
                isPublic: true,
                isStatic: false,
              },
            },
            decoratorConfig: {
              api: { include: ['restoreSpecial'] },
            },
          },
        },
      };

      await generateSvelteKitRoutes(projectRoot, manifest, {
        enabled: true,
        routesDir: 'src/routes/api',
        objectsDir: 'src/lib/objects',
        configPath: 'src/lib/server',
      });

      const route = vi
        .mocked(writeFileSync)
        .mock.calls.find(([filePath]) =>
          String(filePath).includes(
            '/src/routes/api/widgets/restoreSpecial/+server.ts',
          ),
        );
      expect(route).toBeDefined();
      const content = route?.[1] as string;
      expectGetCollectionCall(
        content,
        '@test/sveltekit:SpecialWidgetCollection',
        'Widget',
      );
      expect(content).not.toContain("getCollection('SpecialWidget')");
      // The inherited collection's write action is gated on the resolved
      // item's collection, matching the permission catalog (#2977).
      expect(content).toContain('const PERMISSION_COLLECTION = "widgets";');
      expect(content).toContain(
        'requireRouteAccess(locals, "restoreSpecial", true, "restoreSpecial");',
      );
    });

    it('gates collection-class write actions on the item collection permission (#2977)', async () => {
      const manifest: SmartObjectManifest = {
        version: '1',
        timestamp: 0,
        objects: {
          Widget: {
            className: 'Widget',
            name: 'Widget',
            filePath: '',
            collection: 'widgets',
            extends: 'SmrtObject',
            fields: {},
            methods: {},
            // Deliberate legacy config key: route ownership follows the object collection.
            decoratorConfig: {
              api: false,
              collection: 'gadgets',
            } as SmartObjectManifest['objects'][string]['decoratorConfig'],
          },
          WidgetCollection: {
            className: 'WidgetCollection',
            name: 'WidgetCollection',
            filePath: '',
            collection: 'widget_collections',
            extends: 'SmrtCollection',
            extendsTypeArg: 'Widget',
            fields: {},
            methods: {
              importBatch: {
                async: false,
                name: 'importBatch',
                parameters: [],
                returnType: 'Promise<any>',
                isPublic: true,
                isStatic: false,
              },
            },
            decoratorConfig: {
              api: {
                include: ['importBatch'],
                routes: { importBatch: { method: 'POST' } },
              },
            },
          },
        },
      };

      await generateSvelteKitRoutes(projectRoot, manifest, {
        enabled: true,
        routesDir: 'src/routes/api',
        objectsDir: 'src/lib/objects',
        configPath: 'src/lib/server',
      });

      const route = vi
        .mocked(writeFileSync)
        .mock.calls.find(([filePath]) =>
          String(filePath).includes('/importBatch/+server.ts'),
        );
      expect(route).toBeDefined();
      const content = route?.[1] as string;
      expect(content).toContain('const PERMISSION_COLLECTION = "gadgets";');
      expect(content).toContain(
        'requireRouteAccess(locals, "importBatch", true, "importBatch");',
      );
    });

    it.each([
      [true, 'const ALLOW_SUPER_ADMIN_BYPASS = true;'],
      [false, 'const ALLOW_SUPER_ADMIN_BYPASS = false;'],
    ])('derives the bypass opt-in of a collection-hosted action from the item model (opt-in %s)', async (optIn, expected) => {
      const manifest = {
        version: '1',
        timestamp: 0,
        objects: {
          Widget: {
            className: 'Widget',
            name: 'Widget',
            filePath: '',
            collection: 'widgets',
            extends: 'SmrtObject',
            fields: {},
            methods: {},
            decoratorConfig: {
              api: false,
              ...(optIn
                ? { tenantScoped: { allowSuperAdminBypass: true } }
                : {}),
            },
          },
          WidgetCollection: {
            className: 'WidgetCollection',
            name: 'WidgetCollection',
            filePath: '',
            collection: 'widget_collections',
            extends: 'SmrtCollection',
            extendsTypeArg: 'Widget',
            fields: {},
            methods: {
              importBatch: {
                async: false,
                name: 'importBatch',
                parameters: [],
                returnType: 'Promise<any>',
                isPublic: true,
                isStatic: false,
              },
            },
            decoratorConfig: {
              api: {
                include: ['importBatch'],
                routes: { importBatch: { method: 'POST' } },
              },
            },
          },
        },
      } as unknown as SmartObjectManifest;

      await generateSvelteKitRoutes(projectRoot, manifest, {
        enabled: true,
        routesDir: 'src/routes/api',
        objectsDir: 'src/lib/objects',
        configPath: 'src/lib/server',
      });
      const route = vi
        .mocked(writeFileSync)
        .mock.calls.find(([filePath]) =>
          String(filePath).includes('/importBatch/+server.ts'),
        );
      expect(route?.[1] as string).toContain(expected);
    });

    it('keeps an inherited item type name when a partial manifest omits the item', async () => {
      const manifest: SmartObjectManifest = {
        version: '1',
        timestamp: 0,
        objects: {
          WidgetCollection: {
            className: 'WidgetCollection',
            name: 'WidgetCollection',
            filePath: '',
            collection: 'widgets',
            extends: 'SmrtCollection',
            extendsTypeArg: 'Widget',
            fields: {},
            methods: {
              restoreSpecial: {
                async: false,
                name: 'restoreSpecial',
                parameters: [],
                returnType: 'Promise<any>',
                isPublic: true,
                isStatic: false,
              },
            },
            decoratorConfig: {
              api: { include: ['restoreSpecial'] },
            },
          },
        },
      };

      await generateSvelteKitRoutes(projectRoot, manifest, {
        enabled: true,
        routesDir: 'src/routes/api',
        objectsDir: 'src/lib/objects',
        configPath: 'src/lib/server',
      });

      const route = vi
        .mocked(writeFileSync)
        .mock.calls.find(([filePath]) =>
          String(filePath).includes(
            '/src/routes/api/widgets/restoreSpecial/+server.ts',
          ),
        );
      expect(route).toBeDefined();
      const content = route?.[1] as string;
      expectGetCollectionCall(content, 'WidgetCollection');
      expect(content).not.toContain("    'Widget',");
    });

    it('should skip config generation when file already exists', async () => {
      vi.mocked(existsSync).mockReturnValue(true);

      const consoleSpy = vi.spyOn(console, 'log').mockImplementation(() => {});

      const manifest: SmartObjectManifest = {
        version: '1',
        timestamp: 0,
        objects: {
          TestObject: {
            className: 'TestObject',
            name: 'TestObject',
            filePath: '',
            collection: 'testobjects',
            fields: {},
            methods: {},
            decoratorConfig: { api: true },
          },
        },
      };

      await generateSvelteKitRoutes(projectRoot, manifest, {
        enabled: true,
        routesDir: 'src/routes/api',
        objectsDir: 'src/lib/objects',
        configPath: 'src/lib/server',
        configFileName: 'smrt.ts',
      });

      // Should not write config file
      const configWrites = vi
        .mocked(writeFileSync)
        .mock.calls.filter((call) => call[0].toString().endsWith('smrt.ts'));
      expect(configWrites).toHaveLength(0);

      expect(consoleSpy).toHaveBeenCalledWith(
        expect.stringContaining('Config file already exists'),
      );

      consoleSpy.mockRestore();
    });

    it('should use custom config path and filename', async () => {
      vi.mocked(existsSync).mockReturnValue(false);

      const manifest: SmartObjectManifest = {
        version: '1',
        timestamp: 0,
        objects: {
          TestObject: {
            className: 'TestObject',
            name: 'TestObject',
            filePath: '',
            collection: 'testobjects',
            fields: {},
            methods: {},
            decoratorConfig: { api: true },
          },
        },
      };

      await generateSvelteKitRoutes(projectRoot, manifest, {
        enabled: true,
        routesDir: 'src/routes/api',
        objectsDir: 'src/lib/objects',
        configPath: 'src/lib/config',
        configFileName: 'smrt-config.ts',
      });

      // Should check custom path
      expect(existsSync).toHaveBeenCalledWith(
        join(projectRoot, 'src/lib/config', 'smrt-config.ts'),
      );

      // Should write to custom location
      expect(writeFileSync).toHaveBeenCalledWith(
        join(projectRoot, 'src/lib/config', 'smrt-config.ts'),
        expect.any(String),
        'utf-8',
      );

      const generatedRouteImports = vi
        .mocked(writeFileSync)
        .mock.calls.filter(
          (call) =>
            typeof call[0] === 'string' && call[0].endsWith('+server.ts'),
        )
        .map((call) => String(call[1]));
      expect(generatedRouteImports.length).toBeGreaterThan(0);
      expect(generatedRouteImports).toEqual(
        expect.arrayContaining([
          expect.stringContaining(
            "import * as smrtApplication from '#lib/config/smrt-config.js';",
          ),
        ]),
      );
      expect(generatedRouteImports.join('\n')).not.toContain(
        "from '#lib/server/smrt.js'",
      );
    });

    it('should generate smrt-register with explicit package registrations', async () => {
      vi.mocked(existsSync).mockReturnValue(false);

      const manifest: SmartObjectManifest = {
        version: '1',
        timestamp: 0,
        packageName: '@test/app',
        smrtDependencies: [
          '@happyvertical/smrt-core',
          '@happyvertical/smrt-fields',
        ],
        objects: {
          LocalThing: {
            className: 'LocalThing',
            name: 'LocalThing',
            collection: 'localthings',
            fields: {},
            methods: {},
            filePath: join(projectRoot, 'src/lib/objects/LocalThing.ts'),
            decoratorConfig: { api: true },
          },
          '@test/pkg:ExternalThing': {
            className: 'ExternalThing',
            name: 'ExternalThing',
            collection: 'externalthings',
            fields: {},
            methods: {},
            packageName: '@test/pkg',
            filePath: '/virtual/node_modules/@test/pkg/dist/ExternalThing.js',
            decoratorConfig: { api: true },
          },
        },
      };

      await generateSvelteKitRoutes(projectRoot, manifest, {
        enabled: true,
        routesDir: 'src/routes/api',
        objectsDir: 'src/lib/objects',
        configPath: 'src/lib/server',
      });

      const registrationCall = vi
        .mocked(writeFileSync)
        .mock.calls.find((call) =>
          call[0].toString().endsWith('src/lib/server/smrt-register.ts'),
        );

      expect(registrationCall).toBeDefined();
      const registrationContent = registrationCall?.[1] as string;

      expect(registrationContent).toContain(
        "import { ObjectRegistry } from '@happyvertical/smrt-core';",
      );
      expect(registrationContent).toContain(
        "import '../../../.smrt/register.js';",
      );
      // The app build's schema is imported first, before smrt-core (#4929).
      expect(
        registrationContent.indexOf("import '../../../.smrt/build-schema.js';"),
      ).toBeGreaterThanOrEqual(0);
      expect(
        registrationContent.indexOf("import '../../../.smrt/build-schema.js';"),
      ).toBeLessThan(
        registrationContent.indexOf(
          "import { ObjectRegistry } from '@happyvertical/smrt-core';",
        ),
      );
      expect(registrationContent).toMatch(
        /ObjectRegistry\.register\(LocalThing,\s*\{\s*name: 'LocalThing',\s*packageName: '@test\/app',\s*_manifest: smrtRegistrationManifests\['LocalThing'\],\s*_manifestKey: 'LocalThing',\s*\}\);/s,
      );
      expect(registrationContent).not.toContain("from '@test/pkg'");
      expect(registrationContent).not.toContain(
        'ObjectRegistry.register(ExternalThing',
      );
      expect(registrationContent).toContain(
        'const smrtRegistrationManifests = JSON.parse(',
      );

      // #2341: smrt-register.ts is tracked in consumer repositories, so the
      // embedded manifest must never carry the generating machine's absolute
      // paths — that made the file uncommittable and left every build dirty.
      expect(registrationContent).not.toContain(projectRoot);
      const embedded = JSON.parse(
        JSON.parse(
          registrationContent.match(
            /const smrtRegistrationManifests = JSON\.parse\((".*?")\);/s,
          )?.[1] as string,
        ),
      ) as Record<string, { objects: Record<string, { filePath?: string }> }>;
      expect(embedded.LocalThing.objects.LocalThing.filePath).toBe(
        'src/lib/objects/LocalThing.ts',
      );
      for (const entry of Object.values(embedded)) {
        for (const objectDef of Object.values(entry.objects)) {
          expect(objectDef.filePath).not.toMatch(/^([/\\]|[A-Za-z]:[/\\])/);
        }
      }
    });

    it('should fall back to object package metadata and skip empty re-registrations', async () => {
      vi.mocked(existsSync).mockReturnValue(false);

      const manifest: SmartObjectManifest = {
        version: '1',
        timestamp: 0,
        objects: {
          LocalThing: {
            className: 'LocalThing',
            name: 'LocalThing',
            collection: 'localthings',
            fields: {},
            methods: {},
            packageName: '@test/app',
            filePath: join(projectRoot, 'src/lib/objects/LocalThing.ts'),
            decoratorConfig: { api: true },
          },
          UnqualifiedThing: {
            className: 'UnqualifiedThing',
            name: 'UnqualifiedThing',
            collection: 'unqualifiedthings',
            fields: {},
            methods: {},
            filePath: join(projectRoot, 'src/lib/objects/UnqualifiedThing.ts'),
            decoratorConfig: { api: true },
          },
        },
      };

      await generateSvelteKitRoutes(projectRoot, manifest, {
        enabled: true,
        routesDir: 'src/routes/api',
        objectsDir: 'src/lib/objects',
        configPath: 'src/lib/server',
      });

      const registrationCall = vi
        .mocked(writeFileSync)
        .mock.calls.find((call) =>
          call[0].toString().endsWith('src/lib/server/smrt-register.ts'),
        );

      expect(registrationCall).toBeDefined();
      const registrationContent = registrationCall?.[1] as string;

      expect(registrationContent).toMatch(
        /ObjectRegistry\.register\(LocalThing,\s*\{\s*name: 'LocalThing',\s*packageName: '@test\/app',\s*_manifest: smrtRegistrationManifests\['LocalThing'\],\s*_manifestKey: 'LocalThing',\s*\}\);/s,
      );
      expect(registrationContent).not.toContain(
        'ObjectRegistry.register(UnqualifiedThing, {});',
      );
    });

    it('binds only named action hosts with collision-safe external constructor imports', async () => {
      vi.mocked(existsSync).mockReturnValue(false);
      const objects: SmartObjectManifest['objects'] = {};
      for (const [index, packageName] of ['@test/a', '@test/b'].entries()) {
        objects[`${packageName}:Actions`] = {
          name: 'Actions',
          className: 'Actions',
          packageName,
          qualifiedName: `${packageName}:Actions`,
          importPath: `${packageName}/collections`,
          exportName: 'ExportedActions',
          filePath: `/virtual/node_modules/${packageName}/dist/Actions.js`,
          collection: `actions${index}`,
          extends: 'SmrtCollection',
          fields: {},
          methods: {
            submit: {
              name: 'submit',
              async: false,
              isStatic: true,
              isPublic: true,
              parameters: [],
              returnType: 'void',
            },
          },
          decoratorConfig: {
            api: { include: ['submit'] },
            cli: { include: ['submit'] },
          },
        };
      }
      objects.Ordinary = {
        name: 'Ordinary',
        className: 'Ordinary',
        packageName: '@test/ordinary',
        filePath: '/virtual/node_modules/@test/ordinary/dist/Ordinary.js',
        collection: 'ordinary',
        extends: 'SmrtCollection',
        fields: {},
        methods: {},
        decoratorConfig: { api: false, cli: true },
      };
      await generateSvelteKitRoutes(
        projectRoot,
        { version: '1', timestamp: 0, objects },
        {
          enabled: true,
          routesDir: 'src/routes/api',
          objectsDir: 'src/lib/objects',
          configPath: 'src/lib/server',
        },
      );
      const content = String(
        vi
          .mocked(writeFileSync)
          .mock.calls.find((call) =>
            String(call[0]).endsWith('smrt-register.ts'),
          )?.[1],
      );
      expect(content).toContain(
        "import { ExportedActions as __smrt_Actions_1 } from '@test/a/collections';",
      );
      expect(content).toContain(
        "import { ExportedActions as __smrt_Actions_2 } from '@test/b/collections';",
      );
      expect(content).toContain(
        'ObjectRegistry.registerCollection("@test/a:Actions", __smrt_Actions_1);',
      );
      expect(content).toContain(
        'ObjectRegistry.registerCollection("@test/b:Actions", __smrt_Actions_2);',
      );
      expect(content).toContain("import '@test/ordinary';");
      expect(content).not.toContain(
        'ObjectRegistry.registerCollection("@test/ordinary:Ordinary"',
      );
    });

    it('isolates same-name package metadata in generated registrations', async () => {
      vi.mocked(existsSync).mockReturnValue(false);

      const manifest: SmartObjectManifest = {
        version: '1',
        timestamp: 0,
        objects: {
          '@test/a:SharedThing': {
            className: 'SharedThing',
            name: 'SharedThing',
            collection: 'sharedthings',
            fields: { alpha: { type: 'text' } },
            methods: {},
            packageName: '@test/a',
            filePath: '/virtual/node_modules/@test/a/dist/SharedThing.js',
            decoratorConfig: { tableName: 'a_shared_things' },
            schema: {
              tableName: 'a_shared_things',
              ddl: '',
              columns: {},
              indexes: [],
              version: 'test',
            },
          },
          '@test/b:SharedThing': {
            className: 'SharedThing',
            name: 'SharedThing',
            collection: 'sharedthings',
            fields: { beta: { type: 'decimal' } },
            methods: {},
            packageName: '@test/b',
            filePath: '/virtual/node_modules/@test/b/dist/SharedThing.js',
            decoratorConfig: { tableName: 'b_shared_things' },
            schema: {
              tableName: 'b_shared_things',
              ddl: '',
              columns: {},
              indexes: [],
              version: 'test',
            },
          },
          '@test/c:__smrt_SharedThing_1': {
            className: '__smrt_SharedThing_1',
            name: '__smrt_SharedThing_1',
            collection: 'reservedbindings',
            fields: {},
            methods: {},
            packageName: '@test/c',
            filePath:
              '/virtual/node_modules/@test/c/dist/__smrt_SharedThing_1.js',
            decoratorConfig: { tableName: 'reserved_bindings' },
            schema: {
              tableName: 'reserved_bindings',
              ddl: '',
              columns: {},
              indexes: [],
              version: 'test',
            },
          },
        },
      };

      await generateSvelteKitRoutes(projectRoot, manifest, {
        enabled: true,
        routesDir: 'src/routes/api',
        objectsDir: 'src/lib/objects',
        configPath: 'src/lib/server',
      });

      const registrationCall = vi
        .mocked(writeFileSync)
        .mock.calls.find((call) =>
          call[0].toString().endsWith('src/lib/server/smrt-register.ts'),
        );
      const registrationContent = registrationCall?.[1] as string;

      expect(registrationContent).toContain(
        "import { SharedThing as __smrt_SharedThing_2 } from '@test/a';",
      );
      expect(registrationContent).toContain(
        "import { SharedThing as __smrt_SharedThing_3 } from '@test/b';",
      );
      expect(registrationContent).toContain(
        'ObjectRegistry.register(__smrt_SharedThing_2, {',
      );
      expect(registrationContent).toContain(
        "_manifest: smrtRegistrationManifests['@test/a:SharedThing']",
      );
      expect(registrationContent).toContain(
        "_manifest: smrtRegistrationManifests['@test/b:SharedThing']",
      );

      const literal = registrationContent.match(
        /const smrtRegistrationManifests = JSON\.parse\((.+)\);/u,
      )?.[1];
      expect(literal).toBeDefined();
      const manifests = JSON.parse(JSON.parse(literal || '"{}"'));
      expect(Object.keys(manifests['@test/a:SharedThing'].objects)).toEqual([
        '@test/a:SharedThing',
      ]);
      expect(
        manifests['@test/a:SharedThing'].objects['@test/a:SharedThing'],
      ).toMatchObject({
        fields: { alpha: { type: 'text' } },
        schema: { tableName: 'a_shared_things' },
      });
      expect(
        manifests['@test/b:SharedThing'].objects['@test/b:SharedThing'],
      ).toMatchObject({
        fields: { beta: { type: 'decimal' } },
        schema: { tableName: 'b_shared_things' },
      });
    });

    it('should skip explicit re-registration for collection classes', async () => {
      vi.mocked(existsSync).mockReturnValue(false);

      const manifest: SmartObjectManifest = {
        version: '1',
        timestamp: 0,
        objects: {
          ImageCollection: {
            className: 'ImageCollection',
            name: 'ImageCollection',
            collection: 'imagecollections',
            extends: 'SmrtCollection',
            fields: {},
            methods: {},
            packageName: '@happyvertical/smrt-images',
            filePath: join(projectRoot, 'src/lib/objects/ImageCollection.ts'),
            decoratorConfig: { api: true },
          },
        },
      };

      await generateSvelteKitRoutes(projectRoot, manifest, {
        enabled: true,
        routesDir: 'src/routes/api',
        objectsDir: 'src/lib/objects',
        configPath: 'src/lib/server',
      });

      const registrationCall = vi
        .mocked(writeFileSync)
        .mock.calls.find((call) =>
          call[0].toString().endsWith('src/lib/server/smrt-register.ts'),
        );

      expect(registrationCall).toBeDefined();
      const registrationContent = registrationCall?.[1] as string;

      expect(registrationContent).toContain(
        "import '../objects/ImageCollection';",
      );
      expect(registrationContent).not.toContain(
        'ObjectRegistry.register(ImageCollection',
      );
    });
  });

  describe('Route Template Generation', () => {
    beforeEach(() => {
      vi.mocked(existsSync).mockReturnValue(false);
    });

    it('should generate collection route with list and create', async () => {
      const manifest: SmartObjectManifest = {
        version: '1',
        timestamp: 0,
        objects: {
          Product: {
            className: 'Product',
            name: 'Product',
            filePath: '',
            collection: 'products',
            fields: {},
            methods: {},
            decoratorConfig: {
              api: {
                include: ['list', 'create'],
              },
            },
          },
        },
      };

      await generateSvelteKitRoutes(projectRoot, manifest, {
        enabled: true,
        routesDir: 'src/routes/api',
        objectsDir: 'src/lib/objects',
      });

      // Should write collection route
      const collectionRoute = vi
        .mocked(writeFileSync)
        .mock.calls.find((call) =>
          call[0].toString().includes('products/+server.ts'),
        );

      expect(collectionRoute).toBeDefined();
      const content = collectionRoute?.[1] as string;

      // Should import from centralized config
      expectCollectionAccessImports(content);

      // Should include GET handler for list
      expect(content).toContain('export const GET: RequestHandler');
      expectGetCollectionCall(content, 'Product', 'Product');
      expect(content).toContain('await collection.list');

      // Should include POST handler for create
      expect(content).toContain('export const POST: RequestHandler');
      expect(content).toContain('await createForRequest(collection, data');
      expect(content).not.toContain('await item.save()');
      expect(content).toContain(
        "import { assertCreateInput, assertCreateTargetSurface, ObjectRegistry, normalizeTypedHttpError, prepareWriteInput, reportUnexpectedHttpError } from '@happyvertical/smrt-core';",
      );
      expect(content).toContain('function smrtRouteErrorResponse');
      expect(content).toContain(
        'return smrtRouteErrorResponse(cause, request);',
      );

      // Guest creates (#5196): the guest branch runs BEFORE the ordinary
      // guard, always returns from the guest pipeline (it never reaches
      // `collection.create`), and answers a failure without a typed message.
      const post = content.slice(content.indexOf('const POSTMetered'));
      const guestBranch = post.indexOf('guestCreateAdmission(locals');
      expect(guestBranch).toBeGreaterThan(-1);
      expect(guestBranch).toBeLessThan(post.indexOf('requireRouteAccess('));
      const branchEnd = post.indexOf('requireRouteAccess(');
      expect(post.slice(guestBranch, branchEnd)).toContain(
        'return await handleGuestCreate(',
      );
      expect(post.slice(guestBranch, branchEnd)).not.toContain(
        'collection.create',
      );
      expect(post.slice(guestBranch, branchEnd)).toContain(
        'reportUnexpectedHttpError(cause, request)',
      );
      // Reads charge a guest against the per-client and per-tenant limits.
      const get = content.slice(
        content.indexOf('const GETMetered'),
        content.indexOf('const POSTMetered'),
      );
      expect(get).toContain(
        'guestReadThrottle(locals, request, getClientAddress)',
      );
      expect(content).toContain(
        'return json(reportUnexpectedHttpError(cause, request), { status: 500 });',
      );

      // Should NOT include hardcoded config
      expect(content).not.toContain('process.env.DATABASE_URL');
      expect(content).not.toContain('process.env.OPENAI_API_KEY');
    });

    it('should generate item route with get, update, delete', async () => {
      const manifest: SmartObjectManifest = {
        version: '1',
        timestamp: 0,
        objects: {
          Product: {
            className: 'Product',
            name: 'Product',
            filePath: '',
            collection: 'products',
            fields: {},
            methods: {},
            decoratorConfig: {
              api: {
                include: ['get', 'update', 'delete'],
              },
            },
          },
        },
      };

      await generateSvelteKitRoutes(projectRoot, manifest, {
        enabled: true,
        routesDir: 'src/routes/api',
        objectsDir: 'src/lib/objects',
      });

      // Should write item route
      const itemRoute = vi
        .mocked(writeFileSync)
        .mock.calls.find((call) =>
          call[0].toString().includes('products/[id]/+server.ts'),
        );

      expect(itemRoute).toBeDefined();
      const content = itemRoute?.[1] as string;

      // Should use centralized config
      expectCollectionAccessImports(content);

      // Should use a concrete model type while keeping runtime lookup by name.
      expectGetCollectionCall(content, 'Product', 'Product');
      expect(content).toContain(
        "import type { Product } from '#lib/objects/Product.js';",
      );

      // Should include GET handler
      expect(content).toContain('export const GET: RequestHandler');
      expect(content).toContain('await collection.get(params.id)');

      // Should include PUT handler
      expect(content).toContain('export const PUT: RequestHandler');
      expect(content).toContain("collection.withAuditMutation(item, 'updated'");
      // The body is assigned through the shared update-input rule, for the
      // route's own model.
      expect(content).toMatch(
        /applyUpdateInput\(bound, data, "[^"]*Product"\);/,
      );
      expect(content).not.toContain('Object.assign(bound');
      expect(content).toContain('await bound.save()');
      expect(content).toContain(
        'return smrtRouteErrorResponse(cause, request);',
      );

      // Should include DELETE handler
      expect(content).toContain('export const DELETE: RequestHandler');
      expect(content).toContain('await collection.delete(params.id)');
    });

    it('should generate custom action routes', async () => {
      const manifest: SmartObjectManifest = {
        version: '1',
        timestamp: 0,
        objects: {
          Document: {
            className: 'Document',
            name: 'Document',
            filePath: '',
            collection: 'documents',
            fields: {},
            methods: {
              analyze: {
                async: false,
                isStatic: false,
                name: 'analyze',
                parameters: [{ name: 'options', type: 'any', optional: false }],
                returnType: 'Promise<any>',
                isPublic: true,
              },
              summarize: {
                async: false,
                isStatic: false,
                name: 'summarize',
                parameters: [{ name: 'options', type: 'any', optional: false }],
                returnType: 'Promise<any>',
                isPublic: true,
              },
            },
            decoratorConfig: {
              api: {
                include: ['get', 'analyze', 'summarize'],
              },
            },
          },
        },
      };

      await generateSvelteKitRoutes(projectRoot, manifest, {
        enabled: true,
        routesDir: 'src/routes/api',
        objectsDir: 'src/lib/objects',
      });

      // Should write analyze action route
      const analyzeRoute = vi
        .mocked(writeFileSync)
        .mock.calls.find((call) =>
          call[0].toString().includes('documents/[id]/analyze/+server.ts'),
        );

      expect(analyzeRoute).toBeDefined();
      const analyzeContent = analyzeRoute?.[1] as string;

      expectCollectionAccessImports(analyzeContent);

      // Should use a concrete model type while keeping runtime lookup by name.
      expectGetCollectionCall(analyzeContent, 'Document', 'Document');
      expect(analyzeContent).toContain(
        "import type { Document } from '#lib/objects/Document.js';",
      );

      expect(analyzeContent).toContain('export const POST: RequestHandler');
      expect(analyzeContent).toContain('await item.analyze');
      expect(analyzeContent).toContain("action: 'analyze'");
      expect(analyzeContent).toContain(
        "import { normalizeCustomActionFailure, normalizeTypedHttpError, reportUnexpectedHttpError } from '@happyvertical/smrt-core';",
      );
      expect(analyzeContent).toContain('let result: unknown;');
      expect(analyzeContent).toContain(
        'return smrtRouteErrorResponse(cause, request);',
      );
      expect(analyzeContent).toContain(
        'return json({ error: failure }, { status: failure.status });',
      );

      // Should write summarize action route
      const summarizeRoute = vi
        .mocked(writeFileSync)
        .mock.calls.find((call) =>
          call[0].toString().includes('documents/[id]/summarize/+server.ts'),
        );

      expect(summarizeRoute).toBeDefined();
    });

    it('should generate collection-scoped custom routes for static methods', async () => {
      const manifest: SmartObjectManifest = {
        version: '1',
        timestamp: 0,
        objects: {
          Document: {
            className: 'Document',
            name: 'Document',
            filePath: '',
            collection: 'documents',
            fields: {},
            methods: {
              browseFacts: {
                async: false,
                name: 'browseFacts',
                parameters: [{ name: 'options', type: 'any', optional: false }],
                returnType: 'Promise<any>',
                isStatic: true,
                isPublic: true,
              },
              searchFacts: {
                async: false,
                name: 'searchFacts',
                parameters: [
                  { name: 'query', type: 'string', optional: false },
                  { name: 'limit', type: 'number', optional: false },
                ],
                returnType: 'Promise<any>',
                isStatic: true,
                isPublic: true,
              },
              searchReserved: {
                async: false,
                name: 'searchReserved',
                parameters: [
                  { name: '__smrt_options', type: 'string', optional: false },
                  { name: 'query', type: 'string', optional: false },
                ],
                returnType: 'Promise<any>',
                isStatic: true,
                isPublic: true,
              },
            },
            decoratorConfig: {
              api: {
                include: ['browseFacts', 'searchFacts', 'searchReserved'],
                routes: {
                  browseFacts: {
                    scope: 'collection',
                    method: 'GET',
                    path: 'facts',
                  },
                  searchFacts: {
                    scope: 'collection',
                    method: 'GET',
                    path: 'search-facts',
                  },
                  searchReserved: {
                    scope: 'collection',
                    method: 'GET',
                    path: 'search-reserved',
                  },
                },
              },
            },
          },
        },
      };

      await generateSvelteKitRoutes(projectRoot, manifest, {
        enabled: true,
        routesDir: 'src/routes/api',
        objectsDir: 'src/lib/objects',
      });

      const browseFactsRoute = vi
        .mocked(writeFileSync)
        .mock.calls.find((call) =>
          call[0].toString().includes('documents/facts/+server.ts'),
        );

      expect(browseFactsRoute).toBeDefined();
      const content = browseFactsRoute?.[1] as string;

      expect(content).toContain(
        "import { ObjectRegistry } from '@happyvertical/smrt-core'",
      );
      expect(content).toContain("import '#lib/server/smrt.js';");
      expect(content).toContain('export const GET: RequestHandler');
      expect(content).toContain(
        "const optionsMarker = searchParams.get('__smrt_options');",
      );
      expect(content).toContain("optionsMarker === 'undefined'");
      expect(content).not.toMatch(
        /Object\.fromEntries\([\s\S]*\),\n\s*\) as ActionArgs\[0\];/,
      );
      expect(content).toContain("ObjectRegistry.getClass('Document')");
      // A GET action taking options receives the scope of the request's
      // tenancy, resolved at request time (nothing for a model that is not
      // tenant-scoped).
      expect(content).toContain(
        'const scopedOptions = scopeActionOptions(tenancy, options);',
      );
      expect(content).toContain('await ClassRef.browseFacts(scopedOptions)');
      expect(content).not.toContain('params.id');

      const searchFactsRoute = vi
        .mocked(writeFileSync)
        .mock.calls.find((call) =>
          call[0].toString().includes('documents/search-facts/+server.ts'),
        );
      expect(searchFactsRoute).toBeDefined();
      const searchContent = searchFactsRoute?.[1] as string;
      expect(searchContent).toContain(
        'new URL(request.url).searchParams.entries(),',
      );
      // `limit: number` on a GET route: `URLSearchParams` hands the handler
      // the string '2', so the generated call decodes it. `query: string`
      // needs no decoding and is passed straight through (#2686).
      expect(searchContent).toContain('ClassRef.searchFacts(');
      expect(searchContent).toContain(
        'toCustomActionNumber(scopedOptions.limit)',
      );
      // `query: string` needs no decoding and is passed straight through.
      expect(searchContent).toContain('scopedOptions.query');
      expect(searchContent).not.toContain(
        'toCustomActionNumber(scopedOptions.query)',
      );
      expect(searchContent).toContain(
        "import { normalizeCustomActionFailure, normalizeTypedHttpError, reportUnexpectedHttpError, scopeActionOptions, toCustomActionNumber } from '@happyvertical/smrt-core';",
      );

      const reservedRoute = vi
        .mocked(writeFileSync)
        .mock.calls.find((call) =>
          call[0].toString().includes('documents/search-reserved/+server.ts'),
        );
      expect(reservedRoute).toBeDefined();
      const reservedContent = reservedRoute?.[1] as string;
      expect(reservedContent).toContain(
        'new URL(request.url).searchParams.entries(),',
      );
      expect(reservedContent).toContain(
        'await ClassRef.searchReserved(scopedOptions.__smrt_options, scopedOptions.query)',
      );
    });

    it('emits generated route handlers without explicit any (#1656)', async () => {
      const manifest = {
        objects: {
          Widget: {
            className: 'Widget',
            name: 'Widget',
            filePath: '',
            collection: 'widgets',
            fields: {
              name: { type: 'text' },
            },
            methods: {
              analyze: {
                name: 'analyze',
                parameters: [{ name: 'options', type: 'any' }],
                returnType: 'Promise<any>',
                isPublic: true,
              },
            },
            decoratorConfig: {
              api: true,
              tenantScoped: { mode: 'optional' },
            },
          },
          WidgetCollection: {
            className: 'WidgetCollection',
            name: 'WidgetCollection',
            filePath: '',
            collection: 'widgets',
            fields: {},
            methods: {
              restoreByName: {
                name: 'restoreByName',
                parameters: [{ name: 'name', type: 'string' }],
                returnType: 'Promise<any>',
                isStatic: false,
                isPublic: true,
              },
            },
            decoratorConfig: { api: true },
            extends: 'SmrtCollection',
            extendsTypeArg: 'Widget',
          },
        },
      } as unknown as SmartObjectManifest;

      await generateSvelteKitRoutes(projectRoot, manifest, {
        enabled: true,
        routesDir: 'src/routes/api',
        objectsDir: 'src/lib/objects',
        knowledge: {
          api: { enabled: true },
        },
      });

      const routeContents = vi
        .mocked(writeFileSync)
        .mock.calls.filter((call) => call[0].toString().endsWith('+server.ts'))
        .map((call) => call[1] as string);

      expect(routeContents.length).toBeGreaterThan(0);
      for (const content of routeContents) {
        expect(content).not.toMatch(/\bany\b/);
      }

      const allRoutes = routeContents.join('\n');
      expect(allRoutes).toContain('getCollection<Widget>');
      expect(allRoutes).not.toContain('getCollection<any>');
      expect(allRoutes).toContain('if (seen.has(value)) return null;');
    });

    it('should pass dynamic path params into custom GET action options', async () => {
      const manifest: SmartObjectManifest = {
        version: '1',
        timestamp: 0,
        objects: {
          Document: {
            className: 'Document',
            name: 'Document',
            filePath: '',
            collection: 'documents',
            fields: {},
            methods: {
              evaluateReviewProfileAction: {
                async: false,
                isStatic: false,
                name: 'evaluateReviewProfileAction',
                parameters: [{ name: 'options', type: 'any', optional: false }],
                returnType: 'Promise<any>',
                isPublic: true,
              },
            },
            decoratorConfig: {
              api: {
                include: ['evaluateReviewProfileAction'],
                routes: {
                  evaluateReviewProfileAction: {
                    method: 'GET',
                    path: 'review-profiles/[profileKey]',
                  },
                },
              },
            },
          },
        },
      };

      await generateSvelteKitRoutes(projectRoot, manifest, {
        enabled: true,
        routesDir: 'src/routes/api',
        objectsDir: 'src/lib/objects',
      });

      const reviewProfileRoute = vi
        .mocked(writeFileSync)
        .mock.calls.find((call) =>
          call[0]
            .toString()
            .includes('documents/[id]/review-profiles/[profileKey]/+server.ts'),
        );

      expect(reviewProfileRoute).toBeDefined();
      const content = reviewProfileRoute?.[1] as string;

      expect(content).toContain(
        'const GETMetered: RequestHandler = async ({ locals, getClientAddress, params, request }) => {',
      );
      // Fail-closed auth guard (#1540): a read, gated on `documents.read`.
      expect(content).toMatch(
        /requireRouteAccess\(locals, "\w+", false, "read"\);/,
      );
      expect(content).toContain(
        "type ActionArgs = Parameters<Document['evaluateReviewProfileAction']>;",
      );
      expect(content).toContain('const pathParams = {');
      expect(content).toContain('profileKey: params.profileKey,');
      expect(content).toContain(
        '...Object.fromEntries(new URL(request.url).searchParams.entries()),',
      );
      expect(content).toContain('...pathParams,');
      expect(content).toContain(
        'await item.evaluateReviewProfileAction(scopedOptions)',
      );
    });

    it('should expand multi-parameter collection methods into positional args', async () => {
      const manifest: SmartObjectManifest = {
        version: '1',
        timestamp: 0,
        objects: {
          Document: {
            className: 'Document',
            name: 'Document',
            filePath: '',
            collection: 'documents',
            fields: {},
            methods: {},
            decoratorConfig: {
              api: true,
              tenantScoped: { mode: 'optional' },
            },
          },
          DocumentCollection: {
            className: 'DocumentCollection',
            name: 'DocumentCollection',
            filePath: '',
            collection: 'documents',
            fields: {},
            methods: {
              restoreIntoContent: {
                async: false,
                name: 'restoreIntoContent',
                parameters: [
                  { name: 'contentId', type: 'string', optional: false },
                  { name: 'versionNumber', type: 'number', optional: false },
                ],
                returnType: 'Promise<any>',
                isStatic: false,
                isPublic: true,
              },
            },
            decoratorConfig: { api: true },
            extends: 'SmrtCollection',
            extendsTypeArg: 'Document',
          },
        },
      };

      await generateSvelteKitRoutes(projectRoot, manifest, {
        enabled: true,
        routesDir: 'src/routes/api',
        objectsDir: 'src/lib/objects',
      });

      const restoreRoute = vi
        .mocked(writeFileSync)
        .mock.calls.find((call) =>
          call[0]
            .toString()
            .includes('documents/restoreIntoContent/+server.ts'),
        );

      expect(restoreRoute).toBeDefined();
      const content = restoreRoute?.[1] as string;

      expect(content).toContain('type ActionArgs = Parameters<');
      expect(content).not.toContain('@happyvertical/smrt-tenancy');
      expect(content).toContain("enterTenancy(locals, 'action', {");
      expect(content).toContain('const rawBody = await request.text();');
      expect(content).toContain(
        "const body: unknown = rawBody.trim() === '' ? undefined : JSON.parse(rawBody);",
      );
      expect(content).toContain(
        'const options = readJsonRecord(body) as ActionOptions;',
      );
      expect(content).toMatch(
        /await (?:typedCollection|collection)\.restoreIntoContent\(options(?:\["contentId"\]|\.contentId), options(?:\["versionNumber"\]|\.versionNumber)\)/,
      );
    });

    it('should merge custom handlers that share the same route path', async () => {
      const manifest: SmartObjectManifest = {
        version: '1',
        timestamp: 0,
        objects: {
          Document: {
            className: 'Document',
            name: 'Document',
            filePath: '',
            collection: 'documents',
            fields: {},
            methods: {
              getFactsState: {
                async: false,
                isStatic: false,
                name: 'getFactsState',
                parameters: [{ name: 'options', type: 'any', optional: false }],
                returnType: 'Promise<any>',
                isPublic: true,
              },
              syncFacts: {
                async: false,
                isStatic: false,
                name: 'syncFacts',
                parameters: [{ name: 'options', type: 'any', optional: false }],
                returnType: 'Promise<any>',
                isPublic: true,
              },
            },
            decoratorConfig: {
              api: {
                include: ['getFactsState', 'syncFacts'],
                routes: {
                  getFactsState: {
                    scope: 'item',
                    method: 'GET',
                    path: 'facts',
                  },
                  syncFacts: {
                    scope: 'item',
                    method: 'PUT',
                    path: 'facts',
                  },
                },
              },
            },
          },
        },
      };

      await generateSvelteKitRoutes(projectRoot, manifest, {
        enabled: true,
        routesDir: 'src/routes/api',
        objectsDir: 'src/lib/objects',
      });

      const factsRouteWrites = vi
        .mocked(writeFileSync)
        .mock.calls.filter((call) =>
          call[0].toString().includes('documents/[id]/facts/+server.ts'),
        );

      expect(factsRouteWrites).toHaveLength(1);
      const content = factsRouteWrites[0]?.[1] as string;

      expect(content).toContain('export const GET: RequestHandler');
      expect(content).toContain('export const PUT: RequestHandler');
      // GET item actions receive the request's tenant read scope.
      expect(content).toContain('await item.getFactsState(scopedOptions)');
      expect(content).toContain('await item.syncFacts(options)');
    });

    it('keeps non-static custom routes item-scoped despite a collection override', async () => {
      const consoleWarnSpy = vi
        .spyOn(console, 'warn')
        .mockImplementation(() => {});

      const manifest: SmartObjectManifest = {
        version: '1',
        timestamp: 0,
        objects: {
          Document: {
            className: 'Document',
            name: 'Document',
            filePath: '',
            collection: 'documents',
            fields: {},
            methods: {
              browseFacts: {
                async: false,
                name: 'browseFacts',
                parameters: [{ name: 'options', type: 'any', optional: false }],
                returnType: 'Promise<any>',
                isStatic: false,
                isPublic: true,
              },
            },
            decoratorConfig: {
              api: {
                include: ['browseFacts'],
                routes: {
                  browseFacts: {
                    scope: 'collection',
                    method: 'GET',
                    path: 'facts',
                  },
                },
              },
            },
          },
        },
      };

      await generateSvelteKitRoutes(projectRoot, manifest, {
        enabled: true,
        routesDir: 'src/routes/api',
        objectsDir: 'src/lib/objects',
      });

      const browseFactsRoute = vi
        .mocked(writeFileSync)
        .mock.calls.find((call) =>
          call[0].toString().includes('documents/[id]/facts/+server.ts'),
        );
      expect(browseFactsRoute).toBeDefined();
      const content = browseFactsRoute?.[1] as string;
      expect(content).toContain('await item.browseFacts(scopedOptions)');

      // The route stays exactly where the receiver puts it — under `[id]`, on
      // the instance. What changed in #2686 is that the contradiction is no
      // longer SILENT: an author who declared `scope: 'collection'` and got an
      // item route now learns why, instead of finding nothing at the URL they
      // expected and no explanation anywhere.
      expect(consoleWarnSpy).toHaveBeenCalledTimes(1);
      expect(String(consoleWarnSpy.mock.calls[0][0])).toContain(
        "Document.browseFacts declares scope 'collection'",
      );

      consoleWarnSpy.mockRestore();
    });

    it('should skip actions not in api config', async () => {
      const manifest: SmartObjectManifest = {
        version: '1',
        timestamp: 0,
        objects: {
          Document: {
            className: 'Document',
            name: 'Document',
            filePath: '',
            collection: 'documents',
            fields: {},
            methods: {
              publicAction: {
                async: false,
                isStatic: false,
                name: 'publicAction',
                parameters: [],
                returnType: 'Promise<any>',
                isPublic: true,
              },
              privateAction: {
                async: false,
                isStatic: false,
                name: 'privateAction',
                parameters: [],
                returnType: 'Promise<any>',
                isPublic: true,
              },
            },
            decoratorConfig: {
              api: {
                include: ['publicAction'],
                exclude: ['privateAction'],
              },
            },
          },
        },
      };

      await generateSvelteKitRoutes(projectRoot, manifest, {
        enabled: true,
        routesDir: 'src/routes/api',
        objectsDir: 'src/lib/objects',
      });

      // Should write publicAction route
      const publicRoute = vi
        .mocked(writeFileSync)
        .mock.calls.find((call) =>
          call[0].toString().includes('publicAction/+server.ts'),
        );
      expect(publicRoute).toBeDefined();

      // Should NOT write privateAction route
      const privateRoute = vi
        .mocked(writeFileSync)
        .mock.calls.find((call) =>
          call[0].toString().includes('privateAction/+server.ts'),
        );
      expect(privateRoute).toBeUndefined();
    });

    it('should import from package for external objects', async () => {
      const manifest: SmartObjectManifest = {
        version: '1',
        timestamp: 0,
        objects: {
          Meeting: {
            className: 'Meeting',
            name: 'Meeting',
            filePath: '',
            collection: 'meetings',
            packageName: '@happyvertical/praeco',
            fields: {},
            methods: {
              summarize: {
                async: false,
                isStatic: false,
                name: 'summarize',
                parameters: [],
                returnType: 'Promise<string>',
                isPublic: true,
              },
            },
            decoratorConfig: {
              api: {
                include: ['get', 'summarize'],
              },
            },
          },
        },
      };

      await generateSvelteKitRoutes(projectRoot, manifest, {
        enabled: true,
        routesDir: 'src/routes/api',
        objectsDir: 'src/lib/objects',
      });

      // Item route should import from package
      const itemRoute = vi
        .mocked(writeFileSync)
        .mock.calls.find((call) =>
          call[0].toString().includes('meetings/[id]/+server.ts'),
        );

      expect(itemRoute).toBeDefined();
      const itemContent = itemRoute?.[1] as string;
      expectGetCollectionCall(itemContent, 'Meeting', 'Meeting');
      expect(itemContent).toContain(
        "import type { Meeting } from '@happyvertical/praeco';",
      );

      // Action route should also import from package
      const actionRoute = vi
        .mocked(writeFileSync)
        .mock.calls.find((call) =>
          call[0].toString().includes('meetings/[id]/summarize/+server.ts'),
        );

      expect(actionRoute).toBeDefined();
      const actionContent = actionRoute?.[1] as string;
      expectGetCollectionCall(actionContent, 'Meeting', 'Meeting');
      expect(actionContent).toContain(
        "import type { Meeting } from '@happyvertical/praeco';",
      );
    });

    it('should use #lib path for local objects even when packageName is set', async () => {
      const manifest: SmartObjectManifest = {
        version: '1',
        timestamp: 0,
        objects: {
          '@myapp/dashboard:Invitation': {
            className: 'Invitation',
            name: 'Invitation',
            collection: 'invitations',
            packageName: '@myapp/dashboard',
            filePath: '/test/project/src/lib/models/Invitation.ts',
            fields: {},
            methods: {
              canBeRedeemed: {
                async: false,
                isStatic: false,
                name: 'canBeRedeemed',
                parameters: [],
                returnType: 'boolean',
                isPublic: true,
              },
            },
            decoratorConfig: {
              api: {
                include: ['get', 'canBeRedeemed'],
              },
            },
          },
        },
      };

      await generateSvelteKitRoutes(projectRoot, manifest, {
        enabled: true,
        routesDir: 'src/routes/api',
        objectsDir: 'src/lib/models',
      });

      // Action route should use #lib path, NOT the packageName
      const actionRoute = vi
        .mocked(writeFileSync)
        .mock.calls.find((call) =>
          call[0]
            .toString()
            .includes('invitations/[id]/canBeRedeemed/+server.ts'),
        );

      expect(actionRoute).toBeDefined();
      const content = actionRoute?.[1] as string;

      // Routes import the local type, not the package name, while retaining
      // the package-qualified runtime registry key.
      expect(content).toContain(
        "import type { Invitation } from '#lib/models/Invitation.js';",
      );
      expect(content).not.toContain("from '@myapp/dashboard'");

      expectGetCollectionCall(
        content,
        '@myapp/dashboard:Invitation',
        'Invitation',
      );
      expect(content).toContain(
        'const POSTMetered: RequestHandler = async ({ locals, getClientAddress, params, request }) => {',
      );
      // Fail-closed auth guard (#1540): POST is a mutating verb.
      expect(content).toMatch(
        /requireRouteAccess\(locals, "\w+", true, "\w+"\);/,
      );
      expect(content).not.toContain('{ params, request }');
    });

    it('should use route-relative type imports for local objects outside src/lib', async () => {
      const manifest: SmartObjectManifest = {
        version: '1',
        timestamp: 0,
        objects: {
          Product: {
            className: 'Product',
            name: 'Product',
            collection: 'products',
            filePath: '/test/project/src/models/Product.ts',
            fields: {},
            methods: {},
            decoratorConfig: {
              api: {
                include: ['list', 'get'],
              },
            },
          },
        },
      };

      await generateSvelteKitRoutes(projectRoot, manifest, {
        enabled: true,
        routesDir: 'src/routes/api',
        objectsDir: 'src/models',
      });

      const collectionRoute = vi
        .mocked(writeFileSync)
        .mock.calls.find((call) =>
          call[0].toString().includes('products/+server.ts'),
        );
      const itemRoute = vi
        .mocked(writeFileSync)
        .mock.calls.find((call) =>
          call[0].toString().includes('products/[id]/+server.ts'),
        );

      expect(collectionRoute).toBeDefined();
      expect(itemRoute).toBeDefined();
      expect(collectionRoute?.[1]).toContain(
        "import type { Product } from '../../../models/Product';",
      );
      expect(itemRoute?.[1]).toContain(
        "import type { Product } from '../../../../models/Product';",
      );
    });

    it('should extract simple class name from qualified names', async () => {
      const manifest: SmartObjectManifest = {
        version: '1',
        timestamp: 0,
        objects: {
          '@blindmanpress/dashboard:Invitation': {
            className: 'Invitation',
            name: 'Invitation',
            filePath: '',
            collection: 'invitations',
            fields: {},
            methods: {
              canBeRedeemed: {
                async: false,
                isStatic: false,
                name: 'canBeRedeemed',
                parameters: [],
                returnType: 'boolean',
                isPublic: true,
              },
            },
            decoratorConfig: {
              api: {
                include: ['get', 'canBeRedeemed'],
              },
            },
          },
        },
      };

      await generateSvelteKitRoutes(projectRoot, manifest, {
        enabled: true,
        routesDir: 'src/routes/api',
        objectsDir: 'src/lib/objects',
      });

      // Action route should use simple class name for import and generic
      const actionRoute = vi
        .mocked(writeFileSync)
        .mock.calls.find((call) =>
          call[0]
            .toString()
            .includes('invitations/[id]/canBeRedeemed/+server.ts'),
        );

      expect(actionRoute).toBeDefined();
      const content = actionRoute?.[1] as string;

      // Routes should import the simple model type without putting the
      // qualified registry key inside the import braces.
      expect(content).toContain(
        "import type { Invitation } from '#lib/objects/Invitation.js';",
      );
      expect(content).not.toContain('import type { @blindmanpress');

      // Should still use the full qualified name as the registry key
      expectGetCollectionCall(
        content,
        '@blindmanpress/dashboard:Invitation',
        'Invitation',
      );
    });

    it('should handle api config exclude list', async () => {
      const manifest: SmartObjectManifest = {
        version: '1',
        timestamp: 0,
        objects: {
          Product: {
            className: 'Product',
            name: 'Product',
            filePath: '',
            collection: 'products',
            fields: {},
            methods: {},
            decoratorConfig: {
              api: {
                exclude: ['delete'],
              },
            },
          },
        },
      };

      await generateSvelteKitRoutes(projectRoot, manifest, {
        enabled: true,
        routesDir: 'src/routes/api',
        objectsDir: 'src/lib/objects',
      });

      // Should write item route
      const itemRoute = vi
        .mocked(writeFileSync)
        .mock.calls.find((call) =>
          call[0].toString().includes('products/[id]/+server.ts'),
        );

      expect(itemRoute).toBeDefined();
      const content = itemRoute?.[1] as string;

      // Should include GET and PUT
      expect(content).toContain('export const GET: RequestHandler');
      expect(content).toContain('export const PUT: RequestHandler');

      // Should NOT include DELETE
      expect(content).not.toContain('export const DELETE: RequestHandler');
    });

    it('keeps separate STI child route directories and permission prefixes (#3456)', async () => {
      const manifest: SmartObjectManifest = {
        version: '1',
        timestamp: 0,
        objects: {
          Calendar3456: {
            className: 'Calendar3456',
            name: 'calendar3456',
            filePath: '',
            collection: 'calendars3456',
            fields: {},
            methods: {},
            decoratorConfig: {
              tableStrategy: 'sti',
              tableName: 'calendars_3456',
              api: true,
            },
          },
          Holiday3456: {
            className: 'Holiday3456',
            name: 'holiday3456',
            filePath: '',
            extends: 'Calendar3456',
            collection: 'holidays3456',
            fields: {},
            methods: {},
            decoratorConfig: {
              collection: 'holidays3456',
              tableName: 'calendars_3456',
              api: true,
            },
          },
          TimeOff3456: {
            className: 'TimeOff3456',
            name: 'timeoff3456',
            filePath: '',
            extends: 'Calendar3456',
            collection: 'timeoffs3456',
            fields: {},
            methods: {},
            decoratorConfig: {
              collection: 'timeoffs3456',
              tableName: 'calendars_3456',
              api: true,
            },
          },
        },
      };
      await generateSvelteKitRoutes(projectRoot, manifest, {
        enabled: true,
        routesDir: 'src/routes/api',
        objectsDir: 'src/lib/objects',
      });
      for (const collection of ['holidays3456', 'timeoffs3456']) {
        const list = vi
          .mocked(writeFileSync)
          .mock.calls.find((call) =>
            call[0].toString().endsWith(`${collection}/+server.ts`),
          );
        expect(list).toBeDefined();
        expect(list?.[1]).toContain(
          `const PERMISSION_COLLECTION = ${JSON.stringify(collection)};`,
        );
      }
      expect(manifest.objects.Holiday3456.decoratorConfig.tableName).toBe(
        manifest.objects.TimeOff3456.decoratorConfig.tableName,
      );
    });

    it('should skip route generation when api is disabled', async () => {
      const consoleSpy = vi.spyOn(console, 'log').mockImplementation(() => {});

      const manifest: SmartObjectManifest = {
        version: '1',
        timestamp: 0,
        objects: {
          InternalObject: {
            className: 'InternalObject',
            name: 'InternalObject',
            filePath: '',
            collection: 'internalobjects',
            fields: {},
            methods: {},
            decoratorConfig: {
              api: false,
            },
          },
        },
      };

      await generateSvelteKitRoutes(projectRoot, manifest, {
        enabled: true,
        routesDir: 'src/routes/api',
        objectsDir: 'src/lib/objects',
      });

      // Should log skip message
      expect(consoleSpy).toHaveBeenCalledWith(
        expect.stringContaining('Skipping InternalObject - API disabled'),
      );

      // Should not write any route files for this object
      const objectRoutes = vi
        .mocked(writeFileSync)
        .mock.calls.filter(
          (call) =>
            call[0].toString().includes('internalobjects') &&
            !call[0].toString().endsWith('smrt.ts'),
        );

      expect(objectRoutes).toHaveLength(0);

      consoleSpy.mockRestore();
    });

    it('should remove stale auto-generated route files before regenerating', async () => {
      vi.mocked(existsSync).mockReturnValue(true);
      vi.mocked(readdirSync).mockImplementation((path) => {
        if (path.toString() === join(projectRoot, 'src/routes/api')) {
          return [
            {
              name: '+server.ts',
              isDirectory: () => false,
              isFile: () => true,
            },
          ] as any;
        }

        return [];
      });
      vi.mocked(readFileSync).mockImplementation((path) => {
        if (
          path.toString() === join(projectRoot, 'src/routes/api', '+server.ts')
        ) {
          return '// Auto-generated by @smrt/core vite plugin\n';
        }

        return '';
      });
      mockRouteTree([join(projectRoot, 'src/routes/api', '+server.ts')]);

      const manifest: SmartObjectManifest = {
        version: '1',
        timestamp: 0,
        objects: {
          TestObject: {
            className: 'TestObject',
            name: 'TestObject',
            filePath: '',
            collection: 'testobjects',
            fields: {},
            methods: {},
            decoratorConfig: { api: true },
          },
        },
      };

      await generateSvelteKitRoutes(projectRoot, manifest, {
        enabled: true,
        routesDir: 'src/routes/api',
        objectsDir: 'src/lib/objects',
      });

      expect(unlinkSync).toHaveBeenCalledWith(
        join(projectRoot, 'src/routes/api', '+server.ts'),
      );
    });
  });

  describe('Shared-collection emission determinism (#2754)', () => {
    // Two models sharing one collection write the same route files; the
    // last writer of each file wins. Emission must visit models in the
    // deterministic qualified-identity order so the winning content — and
    // the CRUD surface mirrored into smrt-client.d.ts — cannot vary with
    // manifest scan order.
    const projectRoot = '/test/project';
    const options = {
      enabled: true,
      routesDir: 'src/routes/api',
      objectsDir: 'src/lib/objects',
    };

    const baseRecord = {
      className: 'BaseRecord',
      name: 'BaseRecord',
      filePath: '',
      collection: 'sharedRecords',
      extends: 'SmrtObject',
      fields: {},
      methods: {},
      decoratorConfig: { api: { include: ['list', 'get', 'create'] } },
    } as any;
    const childRevision = {
      className: 'ChildRevision',
      name: 'ChildRevision',
      filePath: '',
      collection: 'sharedRecords',
      extends: 'SmrtObject',
      fields: {},
      methods: {},
      decoratorConfig: { api: { include: ['get', 'update'] } },
    } as any;

    async function sharedCollectionRouteContents(
      manifest: SmartObjectManifest,
    ): Promise<{ collection: string; item: string }> {
      vi.clearAllMocks();
      vi.mocked(existsSync).mockReturnValue(false);
      vi.mocked(readFileSync).mockReturnValue('');
      vi.mocked(readdirSync).mockReturnValue([]);

      await generateSvelteKitRoutes(projectRoot, manifest, options);

      const calls = vi.mocked(writeFileSync).mock.calls;
      // Route files are overwritten per writer; the LAST write of each path
      // is the final file content, so resolve it from the tail of the call
      // log (a `.find()` would observe the first writer's intermediate
      // content and miss the deterministic winner entirely).
      const collectionCall = [...calls]
        .reverse()
        .find((call) =>
          call[0].toString().endsWith('sharedRecords/+server.ts'),
        );
      const itemCall = [...calls]
        .reverse()
        .find((call) =>
          call[0].toString().endsWith('sharedRecords/[id]/+server.ts'),
        );
      if (!collectionCall || !itemCall) {
        throw new Error('shared-collection route files were not both written');
      }
      return {
        collection: collectionCall[1] as string,
        item: itemCall[1] as string,
      };
    }

    it('emits the same shared-collection route files in both manifest orders', async () => {
      const baseFirstManifest: SmartObjectManifest = {
        version: '1.0.0',
        timestamp: 1,
        objects: { BaseRecord: baseRecord, ChildRevision: childRevision },
      };
      const childFirstManifest: SmartObjectManifest = {
        version: '1.0.0',
        timestamp: 1,
        objects: { ChildRevision: childRevision, BaseRecord: baseRecord },
      };
      const baseFirst = await sharedCollectionRouteContents(baseFirstManifest);
      const childFirst =
        await sharedCollectionRouteContents(childFirstManifest);

      // Byte-identical output across insertion orders.
      expect(childFirst.collection).toBe(baseFirst.collection);
      expect(childFirst.item).toBe(baseFirst.item);

      // Pin the deterministic winner: BaseRecord owns the collection file
      // (list/create; ChildRevision emits no collection handlers to replace
      // it), and ChildRevision — the later qualified identity — owns the
      // item file (get/update). Under insertion-order last-writer-wins the
      // child-first manifest wrote BaseRecord's get-only item file instead.
      expectGetCollectionCall(baseFirst.collection, 'BaseRecord', 'BaseRecord');
      expect(baseFirst.collection).toContain('export const GET');
      expect(baseFirst.collection).toContain('export const POST');
      expect(baseFirst.collection).not.toContain('export const PUT');
      expectGetCollectionCall(baseFirst.item, 'ChildRevision', 'ChildRevision');
      expect(baseFirst.item).toContain('export const GET');
      expect(baseFirst.item).toContain('export const PUT');
      expect(baseFirst.item).not.toContain('export const DELETE');
    });
  });

  describe('STI family sharing one route directory', () => {
    const model = (className: string, base: string, include: string[]) =>
      ({
        className,
        name: className,
        filePath: '',
        collection: 'sharedFamily',
        extends: base,
        fields: {},
        methods: {},
        decoratorConfig: {
          ...(base === 'SmrtObject' ? { tableStrategy: 'sti' } : {}),
          api: { include },
        },
      }) as any;

    async function familyRoutes(childInclude: string[]) {
      vi.mocked(existsSync).mockReturnValue(false);
      vi.mocked(readFileSync).mockReturnValue('');
      vi.mocked(readdirSync).mockReturnValue([]);
      await generateSvelteKitRoutes(
        '/test/project',
        {
          version: '1.0.0',
          timestamp: 1,
          objects: {
            Entry: model('Entry', 'SmrtObject', ['list', 'get', 'create']),
            Note: model('Note', 'Entry', childInclude),
          },
        },
        {
          enabled: true,
          routesDir: 'src/routes/api',
          objectsDir: 'src/lib/objects',
        },
      );
      const calls = [...vi.mocked(writeFileSync).mock.calls].reverse();
      const written = (suffix: string) =>
        calls.find((call) =>
          call[0].toString().endsWith(suffix),
        )?.[1] as string;
      return {
        collection: written('sharedFamily/+server.ts'),
        item: written('sharedFamily/[id]/+server.ts'),
      };
    }

    it('leaves the base its handlers when a subtype opens fewer', async () => {
      const { collection, item } = await familyRoutes(['list', 'get']);

      expectGetCollectionCall(collection, 'Entry', 'Entry');
      expect(collection).toContain('export const POST');
      expectGetCollectionCall(item, 'Entry', 'Entry');
    });

    it('advertises the handlers the base keeps to the typed client', () => {
      const methods = selectApiClientEntries({
        version: '1.0.0',
        timestamp: 1,
        objects: {
          Entry: model('Entry', 'SmrtObject', ['list', 'get', 'create']),
          Note: model('Note', 'Entry', ['list', 'get']),
        },
      }).find((entry) => entry.clientKey === 'sharedFamily')?.crudMethods;

      expect(methods).toContain('create');
    });

    it('still writes the file a subtype opens more of', async () => {
      const { collection, item } = await familyRoutes(['list', 'update']);

      expect(collection).toContain('export const POST');
      expect(item).toContain('export const PUT');
    });
  });

  describe('models extending a same-named model of another package (#6717)', () => {
    const item = (packageName: string, base: string, sti: boolean) =>
      ({
        className: 'Item',
        name: 'Item',
        qualifiedName: `${packageName}:Item`,
        packageName,
        filePath: '',
        collection: `${packageName.slice(1).replace('/', '-')}-items`,
        extends: base,
        fields: {},
        methods: {},
        decoratorConfig: {
          ...(sti ? { tableStrategy: 'sti' } : {}),
          api: { include: ['list'] },
        },
      }) as any;

    async function routes(objects: Record<string, any>) {
      vi.mocked(existsSync).mockReturnValue(false);
      vi.mocked(readFileSync).mockReturnValue('');
      vi.mocked(readdirSync).mockReturnValue([]);
      await generateSvelteKitRoutes(
        '/test/project',
        { version: '1.0.0', timestamp: 1, objects },
        {
          enabled: true,
          routesDir: 'src/routes/api',
          objectsDir: 'src/lib/objects',
        },
      );
      return [...vi.mocked(writeFileSync).mock.calls]
        .reverse()
        .find((call) =>
          call[0].toString().endsWith('app-lib-items/+server.ts'),
        )?.[1] as string;
    }

    it('takes the other package as the parent, not the model itself', async () => {
      const route = await routes({
        '@app/lib:Item': item('@app/lib', 'Item', false),
        '@base/pkg:Item': item('@base/pkg', 'SmrtObject', true),
      });

      expect(route).toContain('@app/lib:Item');
      expect(route).toContain('@base/pkg:Item');
    });

    it('refuses when the other package is not in the manifest', async () => {
      await expect(
        routes({ '@app/lib:Item': item('@app/lib', 'Item', false) }),
      ).rejects.toThrow(/no such model is in the manifest/);
    });

    it('hosts only the child when the complete manifest has its parent', async () => {
      const child = item('@app/lib', 'Item', false);
      const base = item('@base/pkg', 'SmrtObject', true);
      base.fields = {
        secret: { type: 'text', readPermission: 'secret.read' },
      };
      vi.mocked(existsSync).mockReturnValue(false);
      vi.mocked(readFileSync).mockReturnValue('');
      vi.mocked(readdirSync).mockReturnValue([]);
      const manifest = (objects: Record<string, any>) => ({
        version: '1.0.0',
        timestamp: 1,
        objects,
      });
      await generateSvelteKitRoutesImpl(
        '/test/project',
        manifest({ '@app/lib:Item': child }),
        {
          enabled: true,
          routesDir: 'src/routes/api',
          objectsDir: 'src/lib/objects',
        },
        manifest({ '@app/lib:Item': child, '@base/pkg:Item': base }),
      );
      const route = [...vi.mocked(writeFileSync).mock.calls]
        .reverse()
        .find((call) =>
          call[0].toString().endsWith('app-lib-items/+server.ts'),
        )?.[1] as string;

      expect(route).toContain('secret.read');
    });

    it('reads the sync route’s family from the complete manifest', async () => {
      const child = item('@app/lib', 'Item', false);
      child.decoratorConfig.api = { include: ['list', 'update'] };
      const leaf = {
        ...item('@app/lib', 'Item', false),
        className: 'Leaf',
        name: 'Leaf',
        qualifiedName: '@app/lib:Leaf',
        collection: 'leaves',
        decoratorConfig: { api: { include: ['list', 'update'] } },
      };
      const base = item('@base/pkg', 'SmrtObject', true);
      base.decoratorConfig.tenantScoped = {
        mode: 'required',
        field: 'tenantId',
      };
      base.fields = { tenantId: { type: 'text', required: true } };
      vi.mocked(existsSync).mockReturnValue(false);
      vi.mocked(readFileSync).mockReturnValue('');
      vi.mocked(readdirSync).mockReturnValue([]);
      const routed = {
        '@app/lib:Item': child,
        '@app/lib:Leaf': leaf,
      } as Record<string, any>;
      const manifest = (objects: Record<string, any>) => ({
        version: '1.0.0',
        timestamp: 1,
        objects,
      });
      await generateSvelteKitRoutesImpl(
        '/test/project',
        manifest(routed),
        {
          enabled: true,
          routesDir: 'src/routes/api',
          objectsDir: 'src/lib/objects',
        },
        manifest({ ...routed, '@base/pkg:Item': base }),
      );
      const route = [...vi.mocked(writeFileSync).mock.calls]
        .reverse()
        .find((call) =>
          call[0].toString().endsWith('sync/apply/+server.ts'),
        )?.[1] as string;

      expect(route).toContain('"leaves"');
      expect(route).toMatch(/family: .*"@base\/pkg:Item"/);
    });

    it('refuses to choose between two same-named parents', async () => {
      await expect(
        routes({
          '@wrong/pkg:Item': item('@wrong/pkg', 'SmrtObject', true),
          '@app/lib:Item': item('@app/lib', 'Item', false),
          '@base/pkg:Item': item('@base/pkg', 'SmrtObject', true),
        }),
      ).rejects.toThrow(/@wrong\/pkg:Item and @base\/pkg:Item both match/);
    });

    it('ends when bare names make two models each other’s parent', async () => {
      const route = await routes({
        '@app/lib:Item': item('@app/lib', 'Item', false),
        '@base/pkg:Item': item('@base/pkg', 'Item', false),
      });

      expect(route).toContain('export const GET');
    });

    it('keeps the parent’s read permission when entries carry no qualified name', async () => {
      const child = item('@app/lib', 'Item', false);
      child.extendsQualified = '@base/pkg:Item';
      const base = item('@base/pkg', 'SmrtObject', true);
      base.fields = {
        secret: { type: 'text', readPermission: 'secret.read' },
      };
      delete child.qualifiedName;
      delete base.qualifiedName;

      const route = await routes({
        '@app/lib:Item': child,
        '@base/pkg:Item': base,
      });

      expect(route).toContain('secret.read');
    });
  });

  describe('STI subtypes inherit the base ownership column', () => {
    const model = (
      className: string,
      collection: string,
      base: string,
      decoratorConfig: Record<string, unknown>,
    ) =>
      ({
        className,
        name: className,
        filePath: '',
        collection,
        extends: base,
        fields: {},
        methods: {},
        decoratorConfig: { api: true, ...decoratorConfig },
      }) as any;
    const manifest = (noteCollection: string): SmartObjectManifest => ({
      version: '1.0.0',
      timestamp: 1,
      objects: {
        Entry: model('Entry', 'entries', 'SmrtObject', {
          tableStrategy: 'sti',
          tenantScoped: { field: 'orgId' },
        }),
        Note: model('Note', noteCollection, 'Entry', {}),
      },
    });

    async function routeFile(noteCollection: string, suffix: string) {
      vi.mocked(existsSync).mockReturnValue(false);
      vi.mocked(readFileSync).mockReturnValue('');
      vi.mocked(readdirSync).mockReturnValue([]);
      await generateSvelteKitRoutes('/test/project', manifest(noteCollection), {
        enabled: true,
        routesDir: 'src/routes/api',
        objectsDir: 'src/lib/objects',
      });
      return [...vi.mocked(writeFileSync).mock.calls]
        .reverse()
        .find((call) => call[0].toString().endsWith(suffix))?.[1] as string;
    }

    it('in the family policy of a shared route', async () => {
      const item = await routeFile('entries', 'entries/[id]/+server.ts');
      const policy = JSON.parse(
        item.match(/const FAMILY_POLICY: [^\n]*? = (\{.*\});\n/)?.[1] ?? '{}',
      );

      expect(policy.Note.tenantColumns).toEqual(['org_id']);
    });

    it('in a route the subtype owns', async () => {
      const item = await routeFile('notes', 'notes/[id]/+server.ts');

      expect(item).toContain(
        'const TENANT_COLUMNS: ReadonlySet<string> = new Set(["org_id"]);',
      );
    });

    it('in the sync target of the subtype', () => {
      const target = collectSyncApplyTargets(manifest('notes')).find(
        (entry) => entry.segment === 'notes',
      );

      expect(target?.tenantColumns).toEqual(['org_id']);
    });
  });

  describe('.gitignore Updates', () => {
    it('should add exact generated route paths to .gitignore', async () => {
      vi.mocked(existsSync).mockReturnValue(true);
      vi.mocked(readFileSync).mockReturnValue('node_modules/\n.env\n');

      const manifest: SmartObjectManifest = {
        version: '1',
        timestamp: 0,
        objects: {
          TestObject: {
            className: 'TestObject',
            name: 'TestObject',
            filePath: '',
            collection: 'testobjects',
            fields: {},
            methods: {},
            decoratorConfig: { api: true },
          },
        },
      };

      await generateSvelteKitRoutes(projectRoot, manifest, {
        enabled: true,
        routesDir: 'src/routes/api',
        objectsDir: 'src/lib/objects',
      });

      // Should read existing .gitignore
      expect(readFileSync).toHaveBeenCalledWith(
        join(projectRoot, '.gitignore'),
        'utf-8',
      );

      // Should write updated .gitignore
      const gitignoreWrite = vi
        .mocked(writeFileSync)
        .mock.calls.find((call) => call[0].toString().endsWith('.gitignore'));

      expect(gitignoreWrite).toBeDefined();
      const content = gitignoreWrite?.[1] as string;

      expect(content).toContain(
        '# BEGIN SMRT auto-generated routes (Vite plugin)',
      );
      expect(content).toContain('src/routes/api/testobjects/+server.ts');
      expect(content).toContain(
        'src/routes/api/testobjects/\\[id\\]/+server.ts',
      );
      expect(content).not.toContain('src/routes/api/**/+server.ts');
      expect(content).toContain('node_modules/');
      expect(content).toContain('.env');
    });

    it('should migrate only the legacy SMRT broad route entry', async () => {
      vi.mocked(existsSync).mockReturnValue(true);
      vi.mocked(readFileSync).mockReturnValue(
        [
          'node_modules/',
          '# Application-owned broad rule',
          'src/routes/api/**/+server.ts',
          '# SMRT auto-generated routes (from Vite plugin)',
          'src/routes/api/**/+server.ts',
          '# Application-owned rule',
          'src/routes/api/_resources/+server.ts',
          '',
        ].join('\n'),
      );

      const consoleSpy = vi.spyOn(console, 'log').mockImplementation(() => {});

      const manifest: SmartObjectManifest = {
        version: '1',
        timestamp: 0,
        objects: {
          TestObject: {
            className: 'TestObject',
            name: 'TestObject',
            filePath: '',
            collection: 'testobjects',
            fields: {},
            methods: {},
            decoratorConfig: { api: true },
          },
        },
      };

      await generateSvelteKitRoutes(projectRoot, manifest, {
        enabled: true,
        routesDir: 'src/routes/api',
        objectsDir: 'src/lib/objects',
      });

      const gitignoreWrite = vi
        .mocked(writeFileSync)
        .mock.calls.find((call) => call[0].toString().endsWith('.gitignore'));
      const content = gitignoreWrite?.[1] as string;

      expect(gitignoreWrite).toBeDefined();
      expect(
        content
          .split('\n')
          .filter((line) => line === 'src/routes/api/**/+server.ts'),
      ).toHaveLength(1);
      expect(content).toContain('src/routes/api/testobjects/+server.ts');
      expect(content).toContain('# Application-owned broad rule');
      expect(content).toContain('# Application-owned rule');
      expect(content).toContain('src/routes/api/_resources/+server.ts');

      consoleSpy.mockRestore();
    });

    it('should create .gitignore if it does not exist', async () => {
      vi.mocked(existsSync).mockImplementation((path) => {
        // Config file exists, but .gitignore doesn't
        return path.toString().endsWith('smrt.ts');
      });

      const manifest: SmartObjectManifest = {
        version: '1',
        timestamp: 0,
        objects: {
          TestObject: {
            className: 'TestObject',
            name: 'TestObject',
            filePath: '',
            collection: 'testobjects',
            fields: {},
            methods: {},
            decoratorConfig: { api: true },
          },
        },
      };

      await generateSvelteKitRoutes(projectRoot, manifest, {
        enabled: true,
        routesDir: 'src/routes/api',
        objectsDir: 'src/lib/objects',
      });

      // Should write new .gitignore
      const gitignoreWrite = vi
        .mocked(writeFileSync)
        .mock.calls.find((call) => call[0].toString().endsWith('.gitignore'));

      expect(gitignoreWrite).toBeDefined();
      const content = gitignoreWrite?.[1] as string;

      expect(content).toContain(
        '# BEGIN SMRT auto-generated routes (Vite plugin)',
      );
      expect(content).toContain('src/routes/api/testobjects/+server.ts');
      expect(content).not.toContain('src/routes/api/**/+server.ts');
    });

    it('should migrate a legacy pair written under an earlier routesDir', async () => {
      // #2198: `@happyvertical/smrt-content` adopted the plugin at
      // `src/routes/api` and later moved to `src/routes/api/v1`, so the legacy
      // pair never matched a routesDir-derived pattern and survived every
      // regeneration.
      vi.mocked(existsSync).mockReturnValue(true);
      vi.mocked(readFileSync).mockReturnValue(
        [
          'node_modules/',
          '# SMRT auto-generated routes (from Vite plugin)',
          'src/routes/api/**/+server.ts',
          '!src/routes/api/v1/**/+server.ts',
          '',
        ].join('\n'),
      );

      const consoleSpy = vi.spyOn(console, 'log').mockImplementation(() => {});

      const manifest: SmartObjectManifest = {
        version: '1',
        timestamp: 0,
        objects: {
          TestObject: {
            className: 'TestObject',
            name: 'TestObject',
            filePath: '',
            collection: 'testobjects',
            fields: {},
            methods: {},
            decoratorConfig: { api: true },
          },
        },
      };

      await generateSvelteKitRoutes(projectRoot, manifest, {
        enabled: true,
        routesDir: 'src/routes/api/v1',
        objectsDir: 'src/lib/objects',
      });

      const gitignoreWrite = vi
        .mocked(writeFileSync)
        .mock.calls.find((call) => call[0].toString().endsWith('.gitignore'));
      const content = gitignoreWrite?.[1] as string;

      expect(gitignoreWrite).toBeDefined();
      expect(content).not.toContain(
        '# SMRT auto-generated routes (from Vite plugin)',
      );
      expect(content).not.toContain('src/routes/api/**/+server.ts');
      // The negation is generator-owned idiom directly under the generator's
      // own header, and leaving it re-includes whatever the bounded block
      // stops listing.
      expect(content).not.toContain('!src/routes/api/v1/**/+server.ts');
      expect(content).toContain('src/routes/api/v1/testobjects/+server.ts');
      expect(content).toContain('node_modules/');

      consoleSpy.mockRestore();
    });

    it('should migrate a surviving legacy pair alongside an existing bounded block', async () => {
      // #2198: the first #2185 release appended its bounded block without
      // migrating an unmatched legacy pair, leaving both shapes in the file.
      vi.mocked(existsSync).mockReturnValue(true);
      vi.mocked(readFileSync).mockReturnValue(
        [
          '# SMRT auto-generated routes (from Vite plugin)',
          'src/routes/api/**/+server.ts',
          '!src/routes/api/v1/**/+server.ts',
          '',
          '# BEGIN SMRT auto-generated routes (Vite plugin)',
          'src/routes/api/v1/stale/+server.ts',
          '# END SMRT auto-generated routes (Vite plugin)',
          '',
        ].join('\n'),
      );

      const consoleSpy = vi.spyOn(console, 'log').mockImplementation(() => {});

      const manifest: SmartObjectManifest = {
        version: '1',
        timestamp: 0,
        objects: {
          TestObject: {
            className: 'TestObject',
            name: 'TestObject',
            filePath: '',
            collection: 'testobjects',
            fields: {},
            methods: {},
            decoratorConfig: { api: true },
          },
        },
      };

      await generateSvelteKitRoutes(projectRoot, manifest, {
        enabled: true,
        routesDir: 'src/routes/api/v1',
        objectsDir: 'src/lib/objects',
      });

      const gitignoreWrite = vi
        .mocked(writeFileSync)
        .mock.calls.find((call) => call[0].toString().endsWith('.gitignore'));
      const content = gitignoreWrite?.[1] as string;

      expect(gitignoreWrite).toBeDefined();
      expect(content).not.toContain(
        '# SMRT auto-generated routes (from Vite plugin)',
      );
      expect(content).not.toContain('!src/routes/api/v1/**/+server.ts');
      expect(content).not.toContain('src/routes/api/v1/stale/+server.ts');
      expect(content).toContain('src/routes/api/v1/testobjects/+server.ts');
      expect(
        content
          .split('\n')
          .filter(
            (line) =>
              line === '# BEGIN SMRT auto-generated routes (Vite plugin)',
          ),
      ).toHaveLength(1);

      consoleSpy.mockRestore();
    });

    it('should leave a legacy header with no recognizable pattern beneath it', async () => {
      vi.mocked(existsSync).mockReturnValue(true);
      vi.mocked(readFileSync).mockReturnValue(
        [
          '# SMRT auto-generated routes (from Vite plugin)',
          '# the project rewrote this block by hand',
          'src/routes/api/legacy-handwritten/+server.ts',
          '',
        ].join('\n'),
      );

      const consoleSpy = vi.spyOn(console, 'log').mockImplementation(() => {});

      const manifest: SmartObjectManifest = {
        version: '1',
        timestamp: 0,
        objects: {
          TestObject: {
            className: 'TestObject',
            name: 'TestObject',
            filePath: '',
            collection: 'testobjects',
            fields: {},
            methods: {},
            decoratorConfig: { api: true },
          },
        },
      };

      await generateSvelteKitRoutes(projectRoot, manifest, {
        enabled: true,
        routesDir: 'src/routes/api',
        objectsDir: 'src/lib/objects',
      });

      const gitignoreWrite = vi
        .mocked(writeFileSync)
        .mock.calls.find((call) => call[0].toString().endsWith('.gitignore'));
      const content = gitignoreWrite?.[1] as string;

      expect(gitignoreWrite).toBeDefined();
      expect(content).toContain(
        '# SMRT auto-generated routes (from Vite plugin)',
      );
      expect(content).toContain('# the project rewrote this block by hand');
      expect(content).toContain('src/routes/api/legacy-handwritten/+server.ts');
      expect(content).toContain('src/routes/api/testobjects/+server.ts');

      consoleSpy.mockRestore();
    });
  });

  describe('Main Generation Flow', () => {
    beforeEach(() => {
      vi.mocked(existsSync).mockReturnValue(false);
    });

    it('should return early if svelteKit is not enabled', async () => {
      const manifest: SmartObjectManifest = {
        version: '1',
        timestamp: 0,
        objects: {
          TestObject: {
            className: 'TestObject',
            name: 'TestObject',
            filePath: '',
            collection: 'testobjects',
            fields: {},
            methods: {},
            decoratorConfig: { api: true },
          },
        },
      };

      await generateSvelteKitRoutes(projectRoot, manifest, {
        enabled: false,
        routesDir: 'src/routes/api',
        objectsDir: 'src/lib/objects',
      });

      // Should not write any files
      expect(writeFileSync).not.toHaveBeenCalled();
      expect(mkdirSync).not.toHaveBeenCalled();
    });

    it('should generate routes for multiple objects', async () => {
      const consoleSpy = vi.spyOn(console, 'log').mockImplementation(() => {});

      const manifest: SmartObjectManifest = {
        version: '1',
        timestamp: 0,
        objects: {
          Product: {
            className: 'Product',
            name: 'Product',
            filePath: '',
            collection: 'products',
            fields: {},
            methods: {},
            decoratorConfig: { api: true },
          },
          Category: {
            className: 'Category',
            name: 'Category',
            filePath: '',
            collection: 'categories',
            fields: {},
            methods: {},
            decoratorConfig: { api: true },
          },
          Order: {
            className: 'Order',
            name: 'Order',
            filePath: '',
            collection: 'orders',
            fields: {},
            methods: {},
            decoratorConfig: { api: true },
          },
        },
      };

      await generateSvelteKitRoutes(projectRoot, manifest, {
        enabled: true,
        routesDir: 'src/routes/api',
        objectsDir: 'src/lib/objects',
      });

      // Should log summary
      expect(consoleSpy).toHaveBeenCalledWith(
        expect.stringContaining('Generated routes for 3 SMRT objects'),
      );

      // Should generate routes for all objects
      const productRoutes = vi
        .mocked(writeFileSync)
        .mock.calls.filter((call) => call[0].toString().includes('products/'));
      const categoryRoutes = vi
        .mocked(writeFileSync)
        .mock.calls.filter((call) =>
          call[0].toString().includes('categories/'),
        );
      const orderRoutes = vi
        .mocked(writeFileSync)
        .mock.calls.filter((call) => call[0].toString().includes('orders/'));

      expect(productRoutes.length).toBeGreaterThan(0);
      expect(categoryRoutes.length).toBeGreaterThan(0);
      expect(orderRoutes.length).toBeGreaterThan(0);

      consoleSpy.mockRestore();
    });

    it('should create directories for routes', async () => {
      const manifest: SmartObjectManifest = {
        version: '1',
        timestamp: 0,
        objects: {
          Product: {
            className: 'Product',
            name: 'Product',
            filePath: '',
            collection: 'products',
            fields: {},
            methods: {
              analyze: {
                async: false,
                isStatic: false,
                name: 'analyze',
                parameters: [],
                returnType: 'Promise<any>',
                isPublic: true,
              },
            },
            decoratorConfig: { api: { include: ['get', 'analyze'] } },
          },
        },
      };

      await generateSvelteKitRoutes(projectRoot, manifest, {
        enabled: true,
        routesDir: 'src/routes/api',
        objectsDir: 'src/lib/objects',
      });

      // Should create directories
      const mkdirCalls = vi.mocked(mkdirSync).mock.calls;

      // Should create: config dir, products/[id]/, products/[id]/analyze/
      // (No collection route since 'get' is item-only and 'analyze' is a custom action)
      expect(mkdirCalls.length).toBeGreaterThanOrEqual(3);
      expect(
        mkdirCalls.some((call) => call[0].toString().includes('products')),
      ).toBe(true);
      expect(
        mkdirCalls.some((call) => call[0].toString().includes('products/[id]')),
      ).toBe(true);
    });

    it('should log generation progress', async () => {
      const consoleSpy = vi.spyOn(console, 'log').mockImplementation(() => {});

      const manifest: SmartObjectManifest = {
        version: '1',
        timestamp: 0,
        objects: {
          Product: {
            className: 'Product',
            name: 'Product',
            filePath: '',
            collection: 'products',
            fields: {},
            methods: {},
            decoratorConfig: { api: true },
          },
        },
      };

      await generateSvelteKitRoutes(projectRoot, manifest, {
        enabled: true,
        routesDir: 'src/routes/api',
        objectsDir: 'src/lib/objects',
      });

      expect(consoleSpy).toHaveBeenCalledWith(
        '[smrt] Generating SvelteKit routes...',
      );
      expect(consoleSpy).toHaveBeenCalledWith(
        expect.stringContaining('Generated configuration file'),
      );
      expect(consoleSpy).toHaveBeenCalledWith(
        expect.stringContaining('Generated routes for 1 SMRT objects'),
      );

      consoleSpy.mockRestore();
    });
  });

  describe('Collection Class Filtering', () => {
    it('withholds collection methods attached to an abstract item', () => {
      const abstractItem = {
        className: 'AbstractInvitation',
        name: 'abstractinvitation',
        collection: 'invitations',
        fields: {},
        methods: {},
        decoratorConfig: { abstract: true, api: { include: ['list', 'get'] } },
        filePath: '/test/project/AbstractInvitation.ts',
      };
      const collection = {
        className: 'AbstractInvitationCollection',
        name: 'abstractinvitationcollection',
        collection: 'invitations',
        fields: {},
        methods: {
          browse: {
            name: 'browse',
            isPublic: true,
            isStatic: false,
            async: true,
            returnType: 'void',
            parameters: [],
          },
        },
        decoratorConfig: { api: { include: ['browse'] } },
        extends: 'SmrtCollection',
        extendsTypeArg: 'AbstractInvitation',
        filePath: '/test/project/AbstractInvitationCollection.ts',
      };
      const manifest: SmartObjectManifest = {
        version: '1',
        timestamp: 0,
        objects: {
          AbstractInvitation: abstractItem,
          AbstractInvitationCollection: collection,
        },
      };

      expect(resolveApiActionSet(collection, manifest)).toEqual(new Set());
    });

    it('should generate collection class methods as collection-scoped routes', async () => {
      const consoleSpy = vi.spyOn(console, 'log').mockImplementation(() => {});

      const manifest: SmartObjectManifest = {
        version: '1',
        timestamp: 0,
        objects: {
          Invitation: {
            className: 'Invitation',
            name: 'Invitation',
            collection: 'invitations',
            fields: {},
            methods: {
              canBeRedeemed: {
                name: 'canBeRedeemed',
                async: false,
                returnType: 'void',
                isStatic: false,
                isPublic: true,
                parameters: [],
              },
            },
            decoratorConfig: { api: true },
            filePath: '/test/project/src/lib/models/Invitation.ts',
          },
          InvitationCollection: {
            className: 'InvitationCollection',
            name: 'InvitationCollection',
            collection: 'invitations', // Same as Invitation (inherited by manifest-generator)
            fields: {},
            methods: {
              findByToken: {
                name: 'findByToken',
                async: false,
                returnType: 'void',
                isStatic: false,
                isPublic: true,
                parameters: [
                  { name: 'token', type: 'string', optional: false },
                ],
              },
            },
            decoratorConfig: { api: true },
            extends: 'SmrtCollection',
            extendsTypeArg: 'Invitation',
            filePath: '/test/project/src/lib/models/InvitationCollection.ts',
          },
        },
      };

      await generateSvelteKitRoutes(projectRoot, manifest, {
        enabled: true,
        routesDir: 'src/routes/api',
        objectsDir: 'src/lib/objects',
      });

      // Should report both the item class and collection class route generation
      expect(consoleSpy).toHaveBeenCalledWith(
        '[smrt] Generated routes for 2 SMRT objects',
      );

      // Should generate routes for Invitation (item class)
      const writeFileCalls = vi
        .mocked(writeFileSync)
        .mock.calls.map(([path]) => path as string);
      const invitationRoutes = writeFileCalls.filter((p) =>
        p.includes('invitations'),
      );

      // Should have collection route, item route, item action route, and collection method route
      expect(invitationRoutes).toEqual(
        expect.arrayContaining([
          expect.stringContaining('invitations/+server.ts'),
          expect.stringContaining('invitations/[id]/+server.ts'),
          expect.stringContaining('invitations/[id]/canBeRedeemed/+server.ts'),
          expect.stringContaining('invitations/findByToken/+server.ts'),
        ]),
      );

      const findByTokenRoute = vi
        .mocked(writeFileSync)
        .mock.calls.find((call) =>
          call[0].toString().includes('invitations/findByToken/+server.ts'),
        );
      expect(findByTokenRoute).toBeDefined();
      const findByTokenContent = findByTokenRoute?.[1] as string;
      expectGetCollectionCall(
        findByTokenContent,
        'InvitationCollection',
        'Invitation',
      );
      expect(findByTokenContent).toMatch(
        /await (?:typedCollection|collection)\.findByToken\(options(?:\["token"\]|\.token)\)/,
      );

      consoleSpy.mockRestore();
    });

    it('should not skip non-collection classes that happen to have extends set', async () => {
      const manifest: SmartObjectManifest = {
        version: '1',
        timestamp: 0,
        objects: {
          Meeting: {
            className: 'Meeting',
            name: 'Meeting',
            collection: 'meetings',
            fields: {},
            methods: {},
            decoratorConfig: { api: true },
            extends: 'Event', // STI: extends Event, NOT SmrtCollection
            filePath: '/test/project/src/lib/models/Meeting.ts',
          },
        },
      };

      await generateSvelteKitRoutes(projectRoot, manifest, {
        enabled: true,
        routesDir: 'src/routes/api',
        objectsDir: 'src/lib/objects',
      });

      // Should generate routes for Meeting (it's an STI child, not a collection)
      const writeFileCalls = vi
        .mocked(writeFileSync)
        .mock.calls.map(([path]) => path as string);
      const meetingRoutes = writeFileCalls.filter((p) =>
        p.includes('meetings'),
      );
      expect(meetingRoutes.length).toBeGreaterThan(0);
    });
  });

  describe('Standard Response Serializers', () => {
    it('should apply the item serializer to standard item and list responses by default', async () => {
      const manifest: SmartObjectManifest = {
        version: '1',
        timestamp: 0,
        objects: {
          Content: {
            className: 'Content',
            name: 'Content',
            filePath: '',
            collection: 'contents',
            fields: {},
            methods: {},
            decoratorConfig: {
              api: {
                include: ['list', 'get', 'create', 'update'],
                serializers: {
                  item: {
                    importPath: '#lib/server/content-api-serializers.js',
                    exportName: 'serializeContent',
                  },
                },
              },
            },
          },
        },
      };

      await generateSvelteKitRoutes(projectRoot, manifest, {
        enabled: true,
        routesDir: 'src/routes/api',
        objectsDir: 'src/lib/objects',
      });

      const collectionRoute = vi
        .mocked(writeFileSync)
        .mock.calls.find((call) =>
          call[0].toString().includes('contents/+server.ts'),
        );
      expect(collectionRoute).toBeDefined();
      const collectionContent = collectionRoute?.[1] as string;

      expect(collectionContent).toContain(
        "import { serializeContent as serializeItemResponse } from '#lib/server/content-api-serializers.js';",
      );
      expect(collectionContent).toContain('await serializeItemResponse(item)');
      expect(collectionContent).toContain('applyReadPermissionRedaction(');
      // Content uses a custom serializer (serializeContent loads related tables),
      // so the route keeps the v1 body-hash ETag rather than the v2 per-table
      // version source, which cannot observe related-table changes (#1765).
      expect(collectionContent).toContain(
        'return conditionalJson(request, { items: serializedItems, count, limit, offset });',
      );
      // #2367: the page is bounded and ordered, including on the custom-serializer
      // (v1 ETag) branch — the ordering is a property of the query, not of the
      // caching strategy.
      expect(collectionContent).toContain(
        'const LIST_ORDER_BY = ["created_at DESC","id ASC"];',
      );
      expect(collectionContent).toContain(
        'function listBounds(url: URL, locals: unknown)',
      );
      expect(collectionContent).toContain(
        'const { limit, offset } = listBounds(url, locals);',
      );
      // The caller's filter and ordering are read once, through the checked
      // `listQuery`, before the bounds reach the collection.
      expect(collectionContent).toContain(
        'const query = listQuery(url, publicJsonOptions);',
      );
      expect(collectionContent).toContain(
        'const orderBy = query.orderBy || LIST_ORDER_BY;',
      );
      expect(collectionContent).toContain(
        'const count = await collection.count({ where }).catch(rejectListQuery);',
      );
      expect(collectionContent).not.toContain(
        "Number(url.searchParams.get('limit')) || 50",
      );
      expect(collectionContent).not.toContain('conditionalVersionedRead');
      expect(collectionContent).toContain(
        'const serializedItem = await serializeItemResponse(item);',
      );
      expect(collectionContent).toContain(
        'applyReadPermissionRedaction(serializedItem, publicJsonOptions)',
      );

      const itemRoute = vi
        .mocked(writeFileSync)
        .mock.calls.find((call) =>
          call[0].toString().includes('contents/[id]/+server.ts'),
        );
      expect(itemRoute).toBeDefined();
      const itemContent = itemRoute?.[1] as string;

      expect(itemContent).toContain(
        "import { serializeContent as serializeItemResponse } from '#lib/server/content-api-serializers.js';",
      );
      expect(itemContent).toContain(
        'const serializedItem = await serializeItemResponse(item);',
      );
      expect(itemContent).toContain(
        'return json(applyReadPermissionRedaction(serializedItem, publicJsonOptions));',
      );
    });

    it('should support a dedicated list item serializer', async () => {
      const manifest: SmartObjectManifest = {
        version: '1',
        timestamp: 0,
        objects: {
          Content: {
            className: 'Content',
            name: 'Content',
            filePath: '',
            collection: 'contents',
            fields: {},
            methods: {},
            decoratorConfig: {
              api: {
                include: ['list', 'get'],
                serializers: {
                  item: {
                    importPath: '#lib/server/content-api-serializers.js',
                    exportName: 'serializeContent',
                  },
                  listItem: {
                    importPath: '#lib/server/content-api-serializers.js',
                    exportName: 'serializeContentListItem',
                  },
                },
              },
            },
          },
        },
      };

      await generateSvelteKitRoutes(projectRoot, manifest, {
        enabled: true,
        routesDir: 'src/routes/api',
        objectsDir: 'src/lib/objects',
      });

      const collectionRoute = vi
        .mocked(writeFileSync)
        .mock.calls.find((call) =>
          call[0].toString().includes('contents/+server.ts'),
        );
      expect(collectionRoute).toBeDefined();
      const collectionContent = collectionRoute?.[1] as string;

      expect(collectionContent).toContain(
        "import { serializeContent as serializeItemResponse } from '#lib/server/content-api-serializers.js';",
      );
      expect(collectionContent).toContain(
        "import { serializeContentListItem as serializeListItemResponse } from '#lib/server/content-api-serializers.js';",
      );
      expect(collectionContent).toContain(
        'await serializeListItemResponse(item)',
      );
      expect(collectionContent).toContain('applyReadPermissionRedaction(');
    });
  });

  // Regression: api.exclude was silently ignored for custom methods when
  // api.include was also set. See smrt#1304.
  describe('Custom-method api.include + api.exclude (smrt#1304)', () => {
    it('should drop methods listed in both api.include and api.exclude', async () => {
      const manifest: SmartObjectManifest = {
        version: '1',
        timestamp: 0,
        objects: {
          Thing: {
            className: 'Thing',
            name: 'Thing',
            filePath: '',
            collection: 'things',
            fields: {},
            methods: {
              discover: {
                async: false,
                isStatic: false,
                name: 'discover',
                parameters: [{ name: 'options', type: 'any', optional: false }],
                returnType: 'Promise<any>',
                isPublic: true,
              },
              execute: {
                async: false,
                isStatic: false,
                name: 'execute',
                parameters: [{ name: 'options', type: 'any', optional: false }],
                returnType: 'Promise<any>',
                isPublic: true,
              },
            },
            decoratorConfig: {
              api: {
                include: ['discover', 'execute'],
                exclude: ['execute'],
              },
            },
          },
        },
      };

      await generateSvelteKitRoutes(projectRoot, manifest, {
        enabled: true,
        routesDir: 'src/routes/api',
        objectsDir: 'src/lib/objects',
      });

      const discoverWrite = vi
        .mocked(writeFileSync)
        .mock.calls.find((call) =>
          call[0].toString().includes('things/[id]/discover/+server.ts'),
        );
      const executeWrite = vi
        .mocked(writeFileSync)
        .mock.calls.find((call) =>
          call[0].toString().includes('things/[id]/execute/+server.ts'),
        );

      expect(discoverWrite).toBeDefined();
      expect(executeWrite).toBeUndefined();
    });
  });

  describe('Knowledge Route Generation', () => {
    it('generates the guarded knowledge route only when explicitly enabled', async () => {
      const manifest: SmartObjectManifest = {
        version: '1',
        timestamp: 0,
        objects: {
          Thing: {
            className: 'Thing',
            name: 'Thing',
            filePath: '',
            collection: 'things',
            fields: {},
            methods: {},
            decoratorConfig: { api: true },
          },
        },
      };

      await generateSvelteKitRoutes(projectRoot, manifest, {
        enabled: true,
        routesDir: 'src/routes/api',
        objectsDir: 'src/lib/objects',
        knowledge: {
          api: {
            enabled: false,
          },
        },
      });

      const disabledWrite = vi
        .mocked(writeFileSync)
        .mock.calls.find((call) =>
          call[0].toString().includes('__smrt/knowledge/+server.ts'),
        );
      expect(disabledWrite).toBeUndefined();

      vi.clearAllMocks();
      vi.mocked(existsSync).mockReturnValue(false);
      vi.mocked(readFileSync).mockReturnValue('');
      vi.mocked(readdirSync).mockReturnValue([]);

      await generateSvelteKitRoutes(projectRoot, manifest, {
        enabled: true,
        routesDir: 'src/routes/api',
        objectsDir: 'src/lib/objects',
        knowledge: {
          api: {
            enabled: true,
            basePath: '/__smrt/knowledge',
            requireAdmin: true,
            includeDocs: false,
            includePrompts: false,
          },
        },
      });

      const enabledWrite = vi
        .mocked(writeFileSync)
        .mock.calls.find((call) =>
          call[0].toString().includes('__smrt/knowledge/+server.ts'),
        );
      expect(enabledWrite).toBeDefined();
      expect(enabledWrite?.[1]).toContain('SMRT knowledge requires dev mode');
      expect(enabledWrite?.[1]).toContain('sanitizeKnowledgeArtifact');
      expect(enabledWrite?.[1]).toContain(
        "'cache-control': 'private, no-store'",
      );
      expect(enabledWrite?.[1]).toContain('queryBoolean');
      expect(enabledWrite?.[1]).not.toContain('process.cwd()');
    });
  });

  // Regression: custom-method URL paths used method-name casing instead of
  // kebab-case. See smrt#1305. Default off; opt-in via svelteKit.kebabRoutes.
  describe('kebabRoutes option (smrt#1305)', () => {
    function buildManifest(): SmartObjectManifest {
      return {
        version: '1',
        timestamp: 0,
        objects: {
          Praeco: {
            className: 'Praeco',
            name: 'Praeco',
            filePath: '',
            collection: 'praecos',
            fields: {},
            methods: {
              discoverFromUrl: {
                async: false,
                isStatic: false,
                name: 'discoverFromUrl',
                parameters: [{ name: 'options', type: 'any', optional: false }],
                returnType: 'Promise<any>',
                isPublic: true,
              },
              XMLExport: {
                async: false,
                isStatic: false,
                name: 'XMLExport',
                parameters: [{ name: 'options', type: 'any', optional: false }],
                returnType: 'Promise<any>',
                isPublic: true,
              },
            },
            decoratorConfig: {
              api: { include: ['discoverFromUrl', 'XMLExport'] },
            },
          },
        },
      };
    }

    it('should preserve source casing when kebabRoutes is off (default)', async () => {
      await generateSvelteKitRoutes(projectRoot, buildManifest(), {
        enabled: true,
        routesDir: 'src/routes/api',
        objectsDir: 'src/lib/objects',
      });

      const kebab = vi
        .mocked(writeFileSync)
        .mock.calls.find((call) =>
          call[0].toString().includes('praecos/[id]/discover-from-url/'),
        );
      const camel = vi
        .mocked(writeFileSync)
        .mock.calls.find((call) =>
          call[0].toString().includes('praecos/[id]/discoverFromUrl/'),
        );
      expect(kebab).toBeUndefined();
      expect(camel).toBeDefined();
    });

    it('should kebab-case custom-method segments when kebabRoutes is true', async () => {
      await generateSvelteKitRoutes(projectRoot, buildManifest(), {
        enabled: true,
        routesDir: 'src/routes/api',
        objectsDir: 'src/lib/objects',
        kebabRoutes: true,
      });

      const kebab = vi
        .mocked(writeFileSync)
        .mock.calls.find((call) =>
          call[0]
            .toString()
            .includes('praecos/[id]/discover-from-url/+server.ts'),
        );
      const acronymKebab = vi
        .mocked(writeFileSync)
        .mock.calls.find((call) =>
          call[0].toString().includes('praecos/[id]/xml-export/+server.ts'),
        );
      const camel = vi
        .mocked(writeFileSync)
        .mock.calls.find((call) =>
          call[0].toString().includes('praecos/[id]/discoverFromUrl/'),
        );
      expect(kebab).toBeDefined();
      expect(acronymKebab).toBeDefined();
      expect(camel).toBeUndefined();
    });

    it('should honor an explicit api.routes[name].path over kebabRoutes', async () => {
      const manifest: SmartObjectManifest = {
        version: '1',
        timestamp: 0,
        objects: {
          Praeco: {
            className: 'Praeco',
            name: 'Praeco',
            filePath: '',
            collection: 'praecos',
            fields: {},
            methods: {
              discoverFromUrl: {
                async: false,
                isStatic: false,
                name: 'discoverFromUrl',
                parameters: [{ name: 'options', type: 'any', optional: false }],
                returnType: 'Promise<any>',
                isPublic: true,
              },
            },
            decoratorConfig: {
              api: {
                include: ['discoverFromUrl'],
                routes: {
                  discoverFromUrl: { path: 'discoverFromUrl' },
                },
              },
            },
          },
        },
      };

      await generateSvelteKitRoutes(projectRoot, manifest, {
        enabled: true,
        routesDir: 'src/routes/api',
        objectsDir: 'src/lib/objects',
        kebabRoutes: true,
      });

      const camel = vi
        .mocked(writeFileSync)
        .mock.calls.find((call) =>
          call[0]
            .toString()
            .includes('praecos/[id]/discoverFromUrl/+server.ts'),
        );
      expect(camel).toBeDefined();
    });
  });

  // Feature: build-time lint that catches cli.include methods missing from
  // the resolved API set. See smrt#1306.
  describe('cli.include vs api.include coherence lint (smrt#1306)', () => {
    function buildManifest(decoratorConfig: any): SmartObjectManifest {
      return {
        version: '1',
        timestamp: 0,
        objects: {
          Praeco: {
            className: 'Praeco',
            name: 'Praeco',
            filePath: '',
            collection: 'praecos',
            fields: {},
            methods: {
              discover: {
                async: false,
                isStatic: false,
                name: 'discover',
                parameters: [],
                returnType: 'Promise<any>',
                isPublic: true,
              },
              audit: {
                async: false,
                isStatic: false,
                name: 'audit',
                parameters: [],
                returnType: 'Promise<any>',
                isPublic: true,
              },
            },
            decoratorConfig,
          },
        },
      };
    }

    it('resolveApiActionSet returns CRUD + included custom methods', () => {
      const manifest = buildManifest({
        api: { include: ['list', 'get', 'discover'] },
      });
      const set = resolveApiActionSet(manifest.objects.Praeco);
      expect(Array.from(set).sort()).toEqual(['discover', 'get', 'list']);
    });

    it('resolveApiActionSet defaults to full CRUD for a null api config instead of throwing', () => {
      // Drive-by regression (#2694 review): `typeof null === 'object'`, so a
      // manifest carrying a literal `api: null` (e.g. round-tripped through
      // JSON) previously fell into the object branch and threw reading
      // `.include` off `null`.
      const manifest = buildManifest({ api: null });
      const set = resolveApiActionSet(manifest.objects.Praeco);
      expect(Array.from(set).sort()).toEqual([
        'audit',
        'create',
        'delete',
        'discover',
        'get',
        'list',
        'update',
      ]);
    });

    it('resolveApiActionSet defaults to full CRUD when api.include is not an array', () => {
      const manifest = buildManifest({
        api: { include: 'list' as unknown as string[] },
      });
      const set = resolveApiActionSet(manifest.objects.Praeco);
      expect(Array.from(set).sort()).toEqual([
        'audit',
        'create',
        'delete',
        'discover',
        'get',
        'list',
        'update',
      ]);
    });

    it('findCliApiCoherenceViolations tolerates a null cli config instead of throwing', () => {
      // Same drive-by class as the api:null fix above: typeof null ===
      // 'object', so `cli: null` (e.g. round-tripped through JSON) must not
      // throw reading `.skipApiCheck`/`.include` off `null` anywhere along
      // this lint's cli-side branches (resolveCliActionSet,
      // findCliApiCoherenceViolations, validateCliIncludeAgainstApi).
      const manifest = buildManifest({ api: null, cli: null });
      expect(() => findCliApiCoherenceViolations(manifest)).not.toThrow();
      expect(findCliApiCoherenceViolations(manifest)).toEqual([]);
    });

    it('flags cli.include methods that are not in the resolved api set', () => {
      const manifest = buildManifest({
        api: { include: ['list', 'get', 'discover'] },
        cli: { include: ['list', 'discover', 'audit'] },
      });
      const violations = findCliApiCoherenceViolations(manifest);
      expect(violations).toEqual([
        { className: 'Praeco', unreachable: ['audit'] },
      ]);
    });

    it('flags a cli.include entry naming no real CRUD verb or scanned method (#2638 final review, F2)', () => {
      // A typo, a getter (never in the manifest's methods map), or a
      // private/protected method (the scanner drops these rather than
      // recording isPublic: false) must still surface as unreachable at
      // build time -- resolving purely through the manifest's real methods
      // would silently drop such an entry instead of flagging it.
      const manifest = buildManifest({
        api: { include: ['list', 'get', 'discover', 'audit'] },
        cli: { include: ['list', 'discover', 'audit', 'totallyNotAMethod'] },
      });
      const violations = findCliApiCoherenceViolations(manifest);
      expect(violations).toEqual([
        { className: 'Praeco', unreachable: ['totallyNotAMethod'] },
      ]);
    });

    it('throws with remediation guidance when invoked as a build-time gate', () => {
      const manifest = buildManifest({
        api: { include: ['list', 'get'] },
        cli: { include: ['list', 'discover', 'audit'] },
      });
      expect(() => validateCliIncludeAgainstApi(manifest)).toThrow(
        /Praeco\.discover is exposed as a CLI command but is not exposed via the api/,
      );
      expect(() => validateCliIncludeAgainstApi(manifest)).toThrow(/audit/);
      expect(() => validateCliIncludeAgainstApi(manifest)).toThrow(
        /cli: \{ skipApiCheck: true \}/,
      );
    });

    it('honors per-class cli.skipApiCheck opt-out', () => {
      const manifest = buildManifest({
        api: { include: [] },
        cli: { include: ['list'], skipApiCheck: true },
      });
      expect(findCliApiCoherenceViolations(manifest)).toEqual([]);
      expect(() => validateCliIncludeAgainstApi(manifest)).not.toThrow();
    });

    // smrt#2857: skipApiCheck's array form narrows the acknowledgment to
    // named methods instead of waiving the whole class.
    describe('array-form cli.skipApiCheck (smrt#2857)', () => {
      it('exempts only the named method, and still flags an unlisted one', () => {
        const manifest = buildManifest({
          api: { include: ['list', 'discover'] },
          cli: {
            include: ['list', 'discover', 'audit'],
            skipApiCheck: ['audit'],
          },
        });
        expect(findCliApiCoherenceViolations(manifest)).toEqual([]);

        // Drop the exemption for the still-unreachable method and the same
        // class now fails -- proving the array narrows rather than waiving.
        const stillChecked = buildManifest({
          api: { include: ['list', 'discover'] },
          cli: {
            include: ['list', 'discover', 'audit', 'totallyUnreachable'],
            skipApiCheck: ['audit'],
          },
        });
        expect(findCliApiCoherenceViolations(stillChecked)).toEqual([
          { className: 'Praeco', unreachable: ['totallyUnreachable'] },
        ]);
      });

      it('errors on an unrecognized name in the array instead of silently granting no exemption', () => {
        const manifest = buildManifest({
          api: { include: ['list'] },
          cli: {
            include: ['list', 'discover'],
            skipApiCheck: ['thisMethodDoesNotExist'],
          },
        });
        const violations = findCliApiCoherenceViolations(manifest);
        expect(violations).toEqual([
          {
            className: 'Praeco',
            unreachable: ['discover'],
            invalidSkipApiCheck: ['thisMethodDoesNotExist'],
          },
        ]);

        // The build-time gate always throws for this, independent of its
        // narrower explicit-cli.include filter for ordinary unreachable
        // entries -- an invalid skipApiCheck entry is a config bug on its
        // own, not pre-existing broad-surface over-exposure.
        expect(() => validateCliIncludeAgainstApi(manifest)).toThrow(
          /cli\.skipApiCheck names 'thisMethodDoesNotExist'/,
        );
      });

      it('motivating case: one non-wire-able method among several wire-able ones passes with the array, fails without it', () => {
        // Mirrors the real Ludis.reconcileGame shape: a genuine scanned
        // public method (unlike a cli.include typo) that legitimately has
        // no API route because it takes a non-serializable callback option.
        function buildLudisLikeManifest(
          cliConfig: SmartObjectManifest['objects'][string]['decoratorConfig']['cli'],
        ): SmartObjectManifest {
          return {
            version: '1',
            timestamp: 0,
            objects: {
              Praeco: {
                className: 'Praeco',
                name: 'Praeco',
                filePath: '',
                collection: 'praecos',
                fields: {},
                methods: {
                  discover: {
                    async: false,
                    isStatic: false,
                    name: 'discover',
                    parameters: [],
                    returnType: 'Promise<any>',
                    isPublic: true,
                  },
                  audit: {
                    async: false,
                    isStatic: false,
                    name: 'audit',
                    parameters: [],
                    returnType: 'Promise<any>',
                    isPublic: true,
                  },
                  reconcileGame: {
                    async: false,
                    isStatic: false,
                    name: 'reconcileGame',
                    parameters: [
                      {
                        name: 'options',
                        type: '{ reliabilityOf?: Function }',
                        optional: false,
                      },
                    ],
                    returnType: 'Promise<any>',
                    isPublic: true,
                  },
                },
                decoratorConfig: {
                  api: { include: ['list', 'discover', 'audit'] },
                  cli: cliConfig,
                },
              },
            },
          };
        }

        const withArray = buildLudisLikeManifest({
          include: ['list', 'discover', 'audit', 'reconcileGame'],
          // Only reconcileGame is in-process (e.g. a non-serializable
          // callback option); list/discover/audit are ordinary wire-able
          // commands that must stay coupled to the API surface.
          skipApiCheck: ['reconcileGame'],
        });
        expect(findCliApiCoherenceViolations(withArray)).toEqual([]);

        const withoutArray = buildLudisLikeManifest({
          include: ['list', 'discover', 'audit', 'reconcileGame'],
        });
        expect(findCliApiCoherenceViolations(withoutArray)).toEqual([
          { className: 'Praeco', unreachable: ['reconcileGame'] },
        ]);
      });

      it('still errors when the SAME typo is duplicated in cli.include and skipApiCheck (PR #2860 review, GitHub Copilot)', () => {
        // cli.include trusts its own entries verbatim (typos included --
        // that's `unreachable`'s job to catch, not this check's) so it must
        // not be used as the "known names" source for skipApiCheck
        // validity: doing so would let an identical typo in BOTH fields
        // silently "recognize" and exempt itself, producing neither
        // `unreachable` nor `invalidSkipApiCheck` -- full invisibility for
        // exactly the kind of mistake this array form exists to surface.
        const manifest = buildManifest({
          api: { include: ['list'] },
          cli: {
            include: ['list', 'reconclieGame'],
            skipApiCheck: ['reconclieGame'],
          },
        });
        const violations = findCliApiCoherenceViolations(manifest);
        expect(violations).toEqual([
          {
            className: 'Praeco',
            unreachable: [],
            invalidSkipApiCheck: ['reconclieGame'],
          },
        ]);
        expect(() => validateCliIncludeAgainstApi(manifest)).toThrow(
          /cli\.skipApiCheck names 'reconclieGame'/,
        );
      });

      it('flags a stale skipApiCheck entry once the named command is dropped from cli.include (PR #2860 review, second pass)', () => {
        // `audit` is a real scanned public method, so it passes the
        // typo check on its own -- but it is no longer part of THIS
        // class's effective CLI command set (only 'list' is included
        // below). A waiver naming it is dormant and stale, not merely
        // inert: if `audit` is later re-added to cli.include without an
        // API route, the untouched waiver would silently reactivate.
        const manifest = buildManifest({
          api: { include: ['list'] },
          cli: {
            include: ['list'],
            skipApiCheck: ['audit'],
          },
        });
        const violations = findCliApiCoherenceViolations(manifest);
        expect(violations).toEqual([
          {
            className: 'Praeco',
            unreachable: [],
            invalidSkipApiCheck: ['audit'],
          },
        ]);
        expect(() => validateCliIncludeAgainstApi(manifest)).toThrow(
          /cli\.skipApiCheck names 'audit'/,
        );
      });

      it('does not treat a CRUD verb as stale on a bare cli:true class even though CRUD is excluded from its effective set', () => {
        // Regression guard: the stale-entry check must not punish the
        // bare cli:true/{} branch's own deliberate exclusion of CRUD
        // verbs from `effectiveCliCommands` (resolveCliActionSet's doc
        // comment) by treating every CRUD-verb waiver as "stale".
        const manifest = buildManifest({
          api: { include: ['list', 'get'] },
          cli: { skipApiCheck: ['list'] },
        });
        const violations = findCliApiCoherenceViolations(manifest);
        expect(violations).toEqual([
          { className: 'Praeco', unreachable: ['audit', 'discover'] },
        ]);
        expect(violations[0].invalidSkipApiCheck).toBeUndefined();
      });

      it('does not treat a public lifecycle method override as stale on a bare cli:true class (recall finding, third pass)', () => {
        // Same carve-out as the CRUD case, for the same reason:
        // `resolveCliActionSet`'s bare-config branch also excludes
        // framework-lifecycle overrides (e.g. `save`) from
        // `effectiveCliCommands` (resolveCustomActionNames skips them via
        // isFrameworkLifecycleMethod) -- that's this lint's own narrower
        // check declining to look at lifecycle methods there, not a sign
        // that naming one in skipApiCheck is stale.
        const manifest: SmartObjectManifest = {
          version: '1',
          timestamp: 0,
          objects: {
            LifecycleOnly: {
              className: 'LifecycleOnly',
              name: 'LifecycleOnly',
              filePath: '',
              collection: 'lifecycleonlies',
              fields: {},
              methods: {
                save: {
                  async: false,
                  name: 'save',
                  parameters: [],
                  returnType: 'Promise<any>',
                  isPublic: true,
                  isStatic: false,
                },
                discover: {
                  async: false,
                  isStatic: false,
                  name: 'discover',
                  parameters: [],
                  returnType: 'Promise<any>',
                  isPublic: true,
                },
              },
              decoratorConfig: {
                api: { include: ['list', 'get'] },
                cli: { skipApiCheck: ['save'] },
              },
            },
          },
        };
        const violations = findCliApiCoherenceViolations(manifest);
        expect(violations).toEqual([
          { className: 'LifecycleOnly', unreachable: ['discover'] },
        ]);
        expect(violations[0].invalidSkipApiCheck).toBeUndefined();
      });
    });

    it('passes when cli.include is empty', () => {
      const manifest = buildManifest({
        api: { include: [] },
        cli: { include: [] },
      });
      expect(findCliApiCoherenceViolations(manifest)).toEqual([]);
    });

    it('passes when api.exclude removes a method from cli.include too', () => {
      // Combined with smrt#1304: api.include+exclude both apply, so excluded
      // methods must be flagged in cli.include even when listed in api.include.
      const manifest = buildManifest({
        api: { include: ['discover', 'audit'], exclude: ['audit'] },
        cli: { include: ['discover', 'audit'] },
      });
      const violations = findCliApiCoherenceViolations(manifest);
      expect(violations).toEqual([
        { className: 'Praeco', unreachable: ['audit'] },
      ]);
    });

    it('honors cli.exclude when checking effective CLI commands', () => {
      // Match the shipped local CLI's own rule for a custom method (this
      // fixture's `discover`/`audit` are scanned custom methods, not CRUD
      // verbs): packages/cli/src/cli-generator.ts's `shouldIncludeMethod()`
      // checks `excluded.includes(methodName)`, so a command in both
      // cli.include AND cli.exclude is not actually registered, and the
      // lint must not flag it as unreachable even if no API route exists.
      // (The pre-#2664 `generateCLIModule()` virtual-module emitter applied
      // the same rule; it was retired as unused public API, but the shipped
      // binary's rule is unchanged.)
      const manifest = buildManifest({
        api: { include: ['discover'] }, // no 'audit' in API
        cli: { include: ['discover', 'audit'], exclude: ['audit'] },
      });
      // 'audit' is in cli.include but also in cli.exclude → not a real
      // CLI command → must not be flagged as unreachable.
      expect(findCliApiCoherenceViolations(manifest)).toEqual([]);
      expect(() => validateCliIncludeAgainstApi(manifest)).not.toThrow();
    });

    it('does not require cli.skipApiCheck on closed-API domain models that omit cli (#6627)', () => {
      const manifest = buildManifest({
        api: { include: ['list', 'get', 'create', 'update'] },
        mcp: { include: ['list', 'get'] },
      });
      expect(findCliApiCoherenceViolations(manifest)).toEqual([]);
      expect(() => validateCliIncludeAgainstApi(manifest)).not.toThrow();
    });

    it('inspects a bare `cli: true` class, not only ones with cli.include (#2638)', () => {
      // Before #2638 this short-circuited on `typeof cliConfig !== 'object'`
      // and never ran, which is how an unreachable custom command (e.g.
      // `user:save`) shipped unnoticed for the common `cli: true` form.
      const manifest = buildManifest({
        api: { include: ['list', 'get'] },
        cli: true,
      });
      expect(findCliApiCoherenceViolations(manifest)).toEqual([
        { className: 'Praeco', unreachable: ['audit', 'discover'] },
      ]);
    });

    it('inspects a bare `cli: {}` class the same way as `cli: true` (#2638)', () => {
      // Before #2638 this short-circuited on an empty/absent cli.include.
      const manifest = buildManifest({
        api: { include: ['list', 'get', 'discover'] },
        cli: {},
      });
      expect(findCliApiCoherenceViolations(manifest)).toEqual([
        { className: 'Praeco', unreachable: ['audit'] },
      ]);
    });

    it('does not flag a real CRUD verb in skipApiCheck as an unrecognized name on a bare cli:true class (smrt#2857 review, F1)', () => {
      // `resolveCliActionSet`'s bare `cli: true`/`cli: {}` branch
      // deliberately excludes CRUD verbs from the set it checks (see that
      // function's own doc comment) -- but CRUD verbs are still part of
      // the class's real CLI surface. A `skipApiCheck` array entry naming
      // one (e.g. an operator waiving `list` specifically) must not be
      // reported as an unrecognized/typo name just because this lint's
      // own narrower resolution doesn't check it.
      const manifest = buildManifest({
        api: { include: ['list', 'get'] },
        cli: { skipApiCheck: ['list'] },
      });
      const violations = findCliApiCoherenceViolations(manifest);
      expect(violations).toEqual([
        { className: 'Praeco', unreachable: ['audit', 'discover'] },
      ]);
      expect(violations[0].invalidSkipApiCheck).toBeUndefined();
    });

    it('still flags a non-public method name in skipApiCheck on a bare cli:true class (recall finding)', () => {
      // A private/protected scanned method is not part of the real CLI
      // surface either (the CLI generator only exposes public methods), so
      // naming one in skipApiCheck is still a genuine mistake -- broadening
      // the known-name set to fix F1 must not also swallow this case.
      const manifest: SmartObjectManifest = {
        version: '1',
        timestamp: 0,
        objects: {
          Praeco: {
            className: 'Praeco',
            name: 'Praeco',
            filePath: '',
            collection: 'praecos',
            fields: {},
            methods: {
              discover: {
                async: false,
                isStatic: false,
                name: 'discover',
                parameters: [],
                returnType: 'Promise<any>',
                isPublic: true,
              },
              internalHelper: {
                async: false,
                isStatic: false,
                name: 'internalHelper',
                parameters: [],
                returnType: 'Promise<any>',
                isPublic: false,
              },
            },
            decoratorConfig: {
              api: { include: ['list', 'get'] },
              cli: { skipApiCheck: ['internalHelper'] },
            },
          },
        },
      };
      const violations = findCliApiCoherenceViolations(manifest);
      expect(violations).toEqual([
        {
          className: 'Praeco',
          unreachable: ['discover'],
          invalidSkipApiCheck: ['internalHelper'],
        },
      ]);
    });

    it('still flags a genuine typo in skipApiCheck on a bare cli:true class', () => {
      const manifest = buildManifest({
        api: { include: ['list', 'get'] },
        cli: { skipApiCheck: ['thisIsNotAnything'] },
      });
      const violations = findCliApiCoherenceViolations(manifest);
      expect(violations).toEqual([
        {
          className: 'Praeco',
          unreachable: ['audit', 'discover'],
          invalidSkipApiCheck: ['thisIsNotAnything'],
        },
      ]);
    });

    it('does not flag a framework lifecycle method override as unreachable (#2638)', () => {
      // A cli: true class whose only "custom" method is a lifecycle override
      // (e.g. User.save()) has an empty effective custom-action set for it --
      // nothing to be unreachable, unlike a genuine custom method with no API
      // route. Landing the #2638 policy fix and the lint fix separately would
      // make this fail: the lint alone would flag `save` as unreachable.
      const manifest: SmartObjectManifest = {
        version: '1',
        timestamp: 0,
        objects: {
          LifecycleOnly: {
            className: 'LifecycleOnly',
            name: 'LifecycleOnly',
            filePath: '',
            collection: 'lifecycleonlies',
            fields: {},
            methods: {
              save: {
                async: false,
                name: 'save',
                parameters: [],
                returnType: 'Promise<any>',
                isPublic: true,
                isStatic: false,
              },
            },
            decoratorConfig: {
              api: { include: ['list', 'get'] },
              cli: true,
            },
          },
        },
      };
      expect(findCliApiCoherenceViolations(manifest)).toEqual([]);
    });

    it('keeps config-only collection overrides item-scoped for non-static methods', () => {
      // A route declaration cannot turn an instance action into a ClassRef
      // call. REST discovery now agrees with MCP/WebMCP's item contract.
      const manifest: SmartObjectManifest = {
        version: '1',
        timestamp: 0,
        objects: {
          Doc: {
            className: 'Doc',
            name: 'Doc',
            filePath: '',
            collection: 'docs',
            fields: {},
            methods: {
              broken: {
                async: false,
                name: 'broken',
                parameters: [],
                returnType: 'Promise<any>',
                isPublic: true,
                isStatic: false,
              },
            },
            decoratorConfig: {
              api: {
                include: ['broken'],
                routes: { broken: { scope: 'collection' } },
              },
              cli: { include: ['broken'] },
            },
          },
        },
      };
      expect(Array.from(resolveApiActionSet(manifest.objects.Doc))).toEqual([
        'broken',
      ]);
      expect(findCliApiCoherenceViolations(manifest)).toEqual([]);
    });

    it('keeps recognized collection-class methods collection-scoped', () => {
      // A collection class has a collection receiver even when its action is
      // not static, so a route-only item override cannot remove it.
      const manifest: SmartObjectManifest = {
        version: '1',
        timestamp: 0,
        objects: {
          DocCollection: {
            className: 'DocCollection',
            name: 'DocCollection',
            filePath: '',
            collection: 'docs',
            fields: {},
            extends: 'SmrtCollection',
            extendsTypeArg: 'Doc',
            methods: {
              misconfigured: {
                async: false,
                name: 'misconfigured',
                parameters: [],
                returnType: 'Promise<any>',
                isPublic: true,
                isStatic: false,
              },
              listSpecial: {
                async: false,
                name: 'listSpecial',
                parameters: [],
                returnType: 'Promise<any>',
                isPublic: true,
                isStatic: true,
              },
            },
            decoratorConfig: {
              api: {
                include: ['misconfigured', 'listSpecial'],
                routes: { misconfigured: { scope: 'item' } },
              },
              cli: { include: ['misconfigured', 'listSpecial'] },
            },
          },
        },
      };
      expect(
        Array.from(resolveApiActionSet(manifest.objects.DocCollection)).sort(),
      ).toEqual(['listSpecial', 'misconfigured']);
      expect(findCliApiCoherenceViolations(manifest)).toEqual([]);
    });

    it('does not claim CRUD routes for collection classes', () => {
      const manifest: SmartObjectManifest = {
        version: '1',
        timestamp: 0,
        objects: {
          DocCollection: {
            className: 'DocCollection',
            name: 'DocCollection',
            filePath: '',
            collection: 'docs',
            fields: {},
            extends: 'SmrtCollection',
            extendsTypeArg: 'Doc',
            methods: {},
            decoratorConfig: {
              api: true,
              cli: { include: ['list'] },
            },
          },
        },
      };

      expect(
        Array.from(
          resolveApiActionSet(manifest.objects.DocCollection, manifest),
        ),
      ).toEqual([]);
      expect(findCliApiCoherenceViolations(manifest)).toEqual([
        { className: 'DocCollection', unreachable: ['list'] },
      ]);
    });

    it('uses manifest ancestry for transitive collection CLI/API coherence', () => {
      const manifest: SmartObjectManifest = {
        version: '1',
        timestamp: 0,
        objects: {
          Doc: {
            className: 'Doc',
            name: 'Doc',
            filePath: '',
            collection: 'docs',
            fields: {},
            methods: {},
            decoratorConfig: { api: false },
          },
          DocCollection: {
            className: 'DocCollection',
            name: 'DocCollection',
            filePath: '',
            collection: 'docs',
            fields: {},
            extends: 'SmrtCollection',
            extendsTypeArg: 'Doc',
            methods: {},
            decoratorConfig: { api: false },
          },
          SpecialDocCollection: {
            className: 'SpecialDocCollection',
            name: 'SpecialDocCollection',
            filePath: '',
            collection: 'docs',
            fields: {},
            extends: 'DocCollection',
            methods: {
              collectionAction: {
                async: false,
                name: 'collectionAction',
                parameters: [],
                returnType: 'Promise<any>',
                isPublic: true,
                isStatic: false,
              },
              itemAction: {
                async: false,
                name: 'itemAction',
                parameters: [],
                returnType: 'Promise<any>',
                isPublic: true,
                isStatic: false,
              },
            },
            decoratorConfig: {
              api: {
                include: ['collectionAction', 'itemAction'],
                routes: {
                  collectionAction: { scope: 'collection' },
                  itemAction: { scope: 'item' },
                },
              },
              cli: { include: ['collectionAction', 'itemAction'] },
            },
          },
        },
      };

      expect(
        Array.from(
          resolveApiActionSet(manifest.objects.SpecialDocCollection, manifest),
        ),
      ).toEqual(['collectionAction', 'itemAction']);
      expect(findCliApiCoherenceViolations(manifest)).toEqual([]);
    });
  });

  // Proves the `_events` opt-out (#1763) threads end-to-end: the option reaches
  // generateEventsRoute through generateSvelteKitRoutes (regression guard — it
  // was added to the internal options but not forwarded from the public plugin
  // config, so the documented opt-out was dead).
  describe('_events route generation (#1763)', () => {
    const eventsManifest: SmartObjectManifest = {
      version: '1',
      timestamp: 0,
      objects: {
        Widget: {
          className: 'Widget',
          name: 'Widget',
          filePath: '',
          collection: 'widgets',
          fields: {},
          methods: {},
          decoratorConfig: { api: true },
        },
      },
    };

    const eventsServerPath = join(
      projectRoot,
      'src/routes/api',
      '_events',
      '+server.ts',
    );

    it('generates the _events route by default', async () => {
      await generateSvelteKitRoutes(projectRoot, eventsManifest, {
        enabled: true,
        routesDir: 'src/routes/api',
        objectsDir: 'src/lib/objects',
      });

      const eventsWrite = vi
        .mocked(writeFileSync)
        .mock.calls.find((call) => call[0].toString() === eventsServerPath);
      expect(eventsWrite).toBeDefined();
      // The emitted route delegates to core's stream builder.
      expect(String(eventsWrite?.[1])).toContain('buildChangeEventStream');
      expect(String(eventsWrite?.[1])).toMatch(
        /const MANIFEST_HASH = "[A-Za-z0-9_-]{16}";/,
      );
    });

    it('skips the _events route when eventsRoute.enabled is false', async () => {
      await generateSvelteKitRoutes(projectRoot, eventsManifest, {
        enabled: true,
        routesDir: 'src/routes/api',
        objectsDir: 'src/lib/objects',
        eventsRoute: { enabled: false },
      });

      const eventsWrite = vi
        .mocked(writeFileSync)
        .mock.calls.find((call) => call[0].toString() === eventsServerPath);
      expect(eventsWrite).toBeUndefined();
    });

    it('forwards eventsRoute.maxSubscribers into the generated _events route', async () => {
      await generateSvelteKitRoutes(projectRoot, eventsManifest, {
        enabled: true,
        routesDir: 'src/routes/api',
        objectsDir: 'src/lib/objects',
        eventsRoute: { maxSubscribers: 12 },
      });

      const eventsWrite = vi
        .mocked(writeFileSync)
        .mock.calls.find((call) => call[0].toString() === eventsServerPath);
      expect(String(eventsWrite?.[1])).toContain(
        'tryReserveChangeEventSubscriberSlot(db, 12)',
      );
    });
  });

  // Proves the `_resources` CLI discovery route (#2663) threads end-to-end
  // through generateSvelteKitRoutes: emitted only when smrt-users is
  // resolvable, never emitted (and never clobbers) when a hand-written route
  // already exists, and never emitted when smrt-users is absent — an
  // unresolvable import must never reach a consumer's build.
  describe('_resources route generation (#2663)', () => {
    const resourcesManifest: SmartObjectManifest = {
      version: '1',
      timestamp: 0,
      objects: {
        Widget: {
          className: 'Widget',
          name: 'Widget',
          filePath: '',
          collection: 'widgets',
          fields: {},
          methods: {},
          decoratorConfig: { api: true },
        },
      },
    };

    const resourcesServerPath = join(
      projectRoot,
      'src/routes/api',
      '_resources',
      '+server.ts',
    );

    function resolveSmrtUsers(): void {
      mockSmrtUsersResolve.mockImplementation((specifier) => {
        if (specifier === '@happyvertical/smrt-users/sveltekit') {
          return 'file:///fake/node_modules/@happyvertical/smrt-users/dist/sveltekit.js';
        }
        throw Object.assign(new Error(`Cannot find module '${specifier}'`), {
          code: 'MODULE_NOT_FOUND',
        });
      });
    }

    function doNotResolveSmrtUsers(): void {
      mockSmrtUsersResolve.mockImplementation((specifier) => {
        throw Object.assign(new Error(`Cannot find module '${specifier}'`), {
          code: 'MODULE_NOT_FOUND',
        });
      });
    }

    it('generates the _resources route when smrt-users is resolvable', async () => {
      resolveSmrtUsers();
      vi.mocked(existsSync).mockReturnValue(false);

      await generateSvelteKitRoutes(projectRoot, resourcesManifest, {
        enabled: true,
        routesDir: 'src/routes/api',
        objectsDir: 'src/lib/objects',
      });

      const resourcesWrite = vi
        .mocked(writeFileSync)
        .mock.calls.find((call) => call[0].toString() === resourcesServerPath);
      expect(resourcesWrite).toBeDefined();
      expect(String(resourcesWrite?.[1])).toContain(
        "import { createResourceListHandler } from '@happyvertical/smrt-users/sveltekit';",
      );
      expect(String(resourcesWrite?.[1])).toContain(
        "import '#lib/server/smrt.js';",
      );
    });

    it('does not generate the _resources route when smrt-users is not resolvable', async () => {
      doNotResolveSmrtUsers();
      vi.mocked(existsSync).mockReturnValue(false);

      await generateSvelteKitRoutes(projectRoot, resourcesManifest, {
        enabled: true,
        routesDir: 'src/routes/api',
        objectsDir: 'src/lib/objects',
      });

      const resourcesWrite = vi
        .mocked(writeFileSync)
        .mock.calls.find((call) => call[0].toString() === resourcesServerPath);
      expect(resourcesWrite).toBeUndefined();
    });

    it('preserves an existing hand-written _resources route', async () => {
      resolveSmrtUsers();
      vi.mocked(existsSync).mockImplementation(
        (path) => path.toString() === resourcesServerPath,
      );
      mockRouteTree([resourcesServerPath]);
      // A hand-written handler has content; an empty file would read as an
      // interrupted generated write, which a yield route refuses.
      vi.mocked(readFileSync).mockImplementation((path) =>
        path.toString() === resourcesServerPath
          ? 'export const GET = () => new Response();\n'
          : '',
      );

      await generateSvelteKitRoutes(projectRoot, resourcesManifest, {
        enabled: true,
        routesDir: 'src/routes/api',
        objectsDir: 'src/lib/objects',
      });

      const resourcesWrite = vi
        .mocked(writeFileSync)
        .mock.calls.find((call) => call[0].toString() === resourcesServerPath);
      expect(resourcesWrite).toBeUndefined();
    });

    it('skips the _resources route when resourcesRoute.enabled is false, even if smrt-users is resolvable', async () => {
      resolveSmrtUsers();
      vi.mocked(existsSync).mockReturnValue(false);

      await generateSvelteKitRoutes(projectRoot, resourcesManifest, {
        enabled: true,
        routesDir: 'src/routes/api',
        objectsDir: 'src/lib/objects',
        resourcesRoute: { enabled: false },
      });

      const resourcesWrite = vi
        .mocked(writeFileSync)
        .mock.calls.find((call) => call[0].toString() === resourcesServerPath);
      expect(resourcesWrite).toBeUndefined();
    });
  });
});

describe('consumer external import and reserved resource routes (#2852)', () => {
  const projectRoot = '/test/project-review';
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(lstatSync).mockImplementation(ABSENT as never);
    vi.mocked(readdirSync).mockReturnValue([] as never);
  });

  it('uses canonical external importPath and exportName for route types and registration', async () => {
    vi.mocked(existsSync).mockReturnValue(false);
    const manifest: SmartObjectManifest = {
      version: '1',
      timestamp: 0,
      packageName: '@test/app',
      objects: {
        '@acme/widgets:Widget': {
          className: 'Widget',
          name: 'Widget',
          filePath: '',
          qualifiedName: '@acme/widgets:Widget',
          packageName: '@acme/widgets',
          importPath: '@acme/widgets/objects',
          exportName: 'PublishedWidget',
          collection: 'widgets',
          fields: {},
          methods: {},
          decoratorConfig: { api: { include: ['get'] } },
        },
      },
    };

    await generateSvelteKitRoutes(projectRoot, manifest, {
      enabled: true,
      routesDir: 'src/routes/api',
      objectsDir: 'src/lib/objects',
      configPath: 'src/lib/server',
    });

    const allWrites = vi.mocked(writeFileSync).mock.calls;
    const itemRoute = allWrites.find((call) =>
      call[0].toString().endsWith('widgets/[id]/+server.ts'),
    );
    const registration = allWrites.find((call) =>
      call[0].toString().endsWith('src/lib/server/smrt-register.ts'),
    );
    expect(String(itemRoute?.[1])).toContain(
      "import type { PublishedWidget as Widget } from '@acme/widgets/objects';",
    );
    expect(String(registration?.[1])).toContain(
      "import { PublishedWidget as Widget } from '@acme/widgets/objects';",
    );
  });

  it('rejects a selected _resources collection before cleanup when a handwritten server module is reserved', async () => {
    const manualRoute = join(
      projectRoot,
      'src/routes/api/_resources/+server.ts',
    );
    vi.mocked(existsSync).mockImplementation(
      (path) => path.toString() === manualRoute,
    );
    vi.mocked(readFileSync).mockImplementation((path) =>
      path.toString() === manualRoute
        ? 'export const GET = () => new Response();'
        : '',
    );
    mockRouteTree([manualRoute]);
    mockSmrtUsersResolve.mockImplementation(() => 'file:///fake/sveltekit.js');
    const manifest: SmartObjectManifest = {
      version: '1',
      timestamp: 0,
      objects: {
        Reserved: {
          className: 'Reserved',
          name: 'Reserved',
          filePath: '',
          collection: '_resources',
          fields: {},
          methods: {},
          decoratorConfig: { api: { include: ['list'] } },
        },
      },
    };

    await expect(
      generateSvelteKitRoutes(projectRoot, manifest, {
        enabled: true,
        routesDir: 'src/routes/api',
        objectsDir: 'src/lib/objects',
        rejectRouteCollisions: true,
        resourcesRoute: { enabled: false },
      }),
    ).rejects.toThrow('Conflicting SvelteKit route');
    expect(unlinkSync).not.toHaveBeenCalled();
    expect(writeFileSync).not.toHaveBeenCalledWith(
      manualRoute,
      expect.anything(),
      'utf-8',
    );
  });
});
