import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join, relative } from 'node:path';
import type { Plugin } from 'vite';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { smrtConsumer } from '../consumer-plugin/index.js';
import { smrtPlugin } from '../vite-plugin/index.js';
import type {
  SmrtHookContext,
  SmrtVitePlugin,
} from '../vite-plugin/plugin-contract.js';
import { SMRT_PRESET_DEFAULTS, smrt } from './index.js';

type AnyPlugin = Plugin & Record<string, any>;

function callHook(plugin: AnyPlugin, name: string, ...args: unknown[]) {
  const hook = plugin[name];
  if (!hook) return undefined;
  const fn = typeof hook === 'function' ? hook : hook.handler;
  return fn.call(
    {
      warn() {},
      error: (m: string) => {
        throw new Error(m);
      },
    },
    ...args,
  );
}

async function runBuild(plugins: AnyPlugin[], root: string) {
  for (const p of plugins) {
    await callHook(p, 'configResolved', { root, build: {}, plugins });
  }
  for (const p of plugins) await callHook(p, 'buildStart', {});
}

function snapshot(root: string): Record<string, string> {
  const out: Record<string, string> = {};
  const walk = (dir: string) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const full = join(dir, entry.name);
      if (entry.name === 'node_modules') continue;
      if (entry.isDirectory()) walk(full);
      else {
        out[relative(root, full)] = readFileSync(full, 'utf8')
          .split(root)
          .join('<root>');
      }
    }
  };
  walk(root);
  return out;
}

const OBJECT_SOURCE = `import { SmrtObject, smrt } from '@happyvertical/smrt-core';

@smrt({ api: { include: ['list', 'get'] } })
export class Item extends SmrtObject {
  title: string = '';
}
`;

describe('smrt() Vite preset', () => {
  let root: string;
  let cwd: string;
  it('passes one snapshot to both producer and consumer plugins', async () => {
    const generationSnapshot = {
      path: 'missing.json',
      provenance: 'host-test',
      sha256: 'invalid',
      sourceRoot: root,
    };
    const plugins = (await smrt({
      projectRoot: root,
      packages: ['@test/pkg'],
      expose: [],
      generationSnapshot,
    })) as AnyPlugin[];
    const producer = plugins.find(
      (plugin) => plugin.name === 'smrt-auto-service',
    )!;
    expect(producer.api.options.generationSnapshot).toBe(generationSnapshot);
    const consumer = plugins.find((plugin) => plugin.name === 'smrt-consumer')!;
    await callHook(consumer, 'configResolved', { root, build: {}, plugins });
    await expect(callHook(consumer, 'buildStart', {})).rejects.toThrow(
      /sha256/,
    );
  });

  const writeProvider = (name = '@test/pkg', manifest = true) => {
    const dir = join(root, 'node_modules', ...name.split('/'));
    mkdirSync(join(dir, 'dist'), { recursive: true });
    writeFileSync(
      join(dir, 'package.json'),
      JSON.stringify({
        name,
        version: '1.0.0',
        exports: { '.': './dist/index.js' },
      }),
    );
    if (manifest) {
      writeFileSync(
        join(dir, 'dist', 'manifest.json'),
        JSON.stringify({
          moduleType: 'smrt',
          packageName: name,
          objects: {
            Widget: {
              className: 'Widget',
              collection: 'widgets',
              fields: {},
              methods: {},
              decoratorConfig: {},
            },
          },
        }),
      );
    }
  };

  const writeConfig = (packages: unknown) =>
    writeFileSync(
      join(root, 'smrt.config.json'),
      JSON.stringify(packages === undefined ? {} : { consumer: { packages } }),
    );

  beforeEach(() => {
    cwd = process.cwd();
    root = mkdtempSync(join(tmpdir(), 'smrt-preset-'));
    writeFileSync(
      join(root, 'package.json'),
      '{"name":"@fixture/app","version":"1.0.0"}',
    );
    mkdirSync(join(root, 'src/lib/objects'), { recursive: true });
    mkdirSync(join(root, 'src/lib/server'), { recursive: true });
    writeFileSync(join(root, 'src/lib/objects/item.ts'), OBJECT_SOURCE);
    writeFileSync(
      join(root, 'src/lib/server/smrt.ts'),
      'export async function getCollection() { return {}; }\n',
    );
    writeProvider();
  });

  afterEach(() => {
    process.chdir(cwd);
    vi.restoreAllMocks();
    rmSync(root, { recursive: true, force: true });
  });

  describe('defaults', () => {
    it('composes decorators, consumer, then producer, in template order', async () => {
      const plugins = await smrt({
        projectRoot: root,
        packages: ['@test/pkg'],
      });
      expect(plugins.map((p) => p.name)).toEqual([
        'smrt:decorators',
        'smrt:shared-runtime',
        smrtConsumer({ packages: ['@test/pkg'] }).name,
        smrtPlugin().name,
      ]);
    });

    it('exposes the template conventions as defaults', () => {
      expect(SMRT_PRESET_DEFAULTS).toMatchObject({
        objectsDir: 'src/lib/objects',
        typesDir: 'src/lib/types/smrt-generated',
        routesDir: 'src/routes/api',
        configPath: 'src/lib/server',
        configFileName: 'smrt.ts',
      });
    });

    it('applies the Oxc legacy decorator config', async () => {
      const [decorators] = (await smrt({ packages: [] })) as AnyPlugin[];
      expect(callHook(decorators, 'config', {})).toEqual({
        oxc: { decorator: { legacy: true, emitDecoratorMetadata: true } },
      });
    });

    it('never overwrites decorator values the app set itself', async () => {
      const [decorators] = (await smrt({ packages: [] })) as AnyPlugin[];
      expect(
        callHook(decorators, 'config', {
          oxc: { decorator: { legacy: true, emitDecoratorMetadata: false } },
        }),
      ).toBeUndefined();
      expect(
        callHook(decorators, 'config', {
          oxc: { decorator: { legacy: false } },
        }),
      ).toEqual({ oxc: { decorator: { emitDecoratorMetadata: true } } });
    });

    it('bundles the runtime and dedupes Kit so production control flow shares identity', async () => {
      const plugins = (await smrt({ packages: [] })) as AnyPlugin[];
      const shared = plugins.find((p) => p.name === 'smrt:shared-runtime');
      expect(shared).toBeDefined();
      expect(shared?.config).toMatchObject({ order: 'post' });
      expect(
        callHook(shared as AnyPlugin, 'config', {}, { command: 'build' }),
      ).toEqual({
        resolve: { dedupe: ['@sveltejs/kit'] },
        ssr: {
          noExternal: ['@happyvertical/smrt-app-runtime'],
          external: ['@happyvertical/smrt-app-runtime/sveltekit-runtime'],
        },
      });
    });

    it('externalizes only the exact server root without overriding browser resolution', async () => {
      const shared = (await smrt({ packages: [] })).find(
        (p) => p.name === 'smrt:shared-runtime',
      ) as AnyPlugin;
      callHook(shared, 'config', {}, { command: 'build' });
      expect(
        callHook(
          shared,
          'resolveId',
          '@happyvertical/smrt-app-runtime',
          undefined,
          { ssr: true },
        ),
      ).toEqual({ id: '@happyvertical/smrt-app-runtime', external: true });
      expect(
        callHook(
          shared,
          'resolveId',
          '@happyvertical/smrt-app-runtime/sveltekit',
          undefined,
          { ssr: true },
        ),
      ).toBeUndefined();
      expect(
        callHook(
          shared,
          'resolveId',
          '@happyvertical/smrt-app-runtime',
          undefined,
          { ssr: false },
        ),
      ).toBeUndefined();
    });

    it('removes only the broad runtime root added by dependency crawling', async () => {
      const shared = (await smrt({ packages: [] })).find(
        (plugin) => plugin.name === 'smrt:shared-runtime',
      ) as AnyPlugin;
      const user = {
        ssr: {
          external: [
            '@test/native',
            '@happyvertical/smrt-app-runtime',
            '@happyvertical/smrt-app-runtime/sveltekit-runtime',
            '@happyvertical/smrt-app-runtime-extra',
            '@test/other',
          ],
        },
      };
      callHook(shared, 'config', user, { command: 'serve' });
      expect(user.ssr.external).toEqual([
        '@test/native',
        '@happyvertical/smrt-app-runtime/sveltekit-runtime',
        '@happyvertical/smrt-app-runtime-extra',
        '@test/other',
      ]);
      expect(() =>
        callHook(
          shared,
          'config',
          { ssr: { external: true } },
          { command: 'serve' },
        ),
      ).toThrow('Use an explicit external package list');
    });

    it('compiles development wrappers while retaining the native backend', async () => {
      const shared = (await smrt({ packages: [] })).find(
        (p) => p.name === 'smrt:shared-runtime',
      ) as AnyPlugin;
      expect(callHook(shared, 'config', {}, { command: 'serve' })).toEqual({
        resolve: { dedupe: ['@sveltejs/kit'] },
        ssr: {
          noExternal: ['@happyvertical/smrt-app-runtime'],
          external: ['@happyvertical/smrt-app-runtime/sveltekit-runtime'],
        },
      });
      const resolve = vi
        .fn()
        .mockResolvedValue({ id: '/app/runtime/dist/index.js' });
      const context = { resolve } as unknown as SmrtHookContext;
      const hook = shared.resolveId as SmrtVitePlugin['resolveId'];
      if (!hook) throw new Error('Missing shared runtime resolver');
      const resolveId = typeof hook === 'function' ? hook : hook.handler;
      expect(
        await resolveId.call(
          context,
          '@happyvertical/smrt-app-runtime',
          '/app/entry.js',
          { ssr: true },
        ),
      ).toEqual({ id: '/app/runtime/dist/index.js' });
      expect(resolve).toHaveBeenCalledWith(
        '@happyvertical/smrt-app-runtime',
        '/app/entry.js',
        { ssr: true, skipSelf: true },
      );
      expect(
        await resolveId.call(
          context,
          '@happyvertical/smrt-app-runtime/sveltekit',
          undefined,
          { ssr: true },
        ),
      ).toBeUndefined();
      expect(
        await resolveId.call(
          context,
          '@happyvertical/smrt-app-runtime',
          undefined,
          { ssr: false },
        ),
      ).toBeUndefined();
      expect(resolve).toHaveBeenCalledTimes(1);
    });

    it('omits the decorator plugin when decorators is false', async () => {
      const plugins = await smrt({ packages: [], decorators: false });
      expect(plugins.map((p) => p.name)).not.toContain('smrt:decorators');
    });
  });

  describe('package list source', () => {
    it('reads consumer.packages from smrt.config', async () => {
      writeConfig(['@test/pkg']);
      const plugins = await smrt({ projectRoot: root });
      await runBuild(plugins as AnyPlugin[], root);
      expect(readFileSync(join(root, '.smrt/register.js'), 'utf8')).toContain(
        "from '@test/pkg'",
      );
    });

    it('prefers the direct option over smrt.config', async () => {
      writeConfig(['@test/other']);
      writeProvider('@test/direct');
      const plugins = await smrt({
        projectRoot: root,
        packages: ['@test/direct'],
      });
      await runBuild(plugins as AnyPlugin[], root);
      const register = readFileSync(join(root, '.smrt/register.js'), 'utf8');
      expect(register).toContain('@test/direct');
      expect(register).not.toContain('@test/other');
    });

    it('searches smrt.config from the cwd when projectRoot is omitted', async () => {
      writeConfig(['@test/pkg']);
      process.chdir(root);
      const plugins = await smrt();
      expect(plugins.map((p) => p.name)).toContain(
        smrtConsumer({ packages: ['@test/pkg'] }).name,
      );
      expect(plugins).toHaveLength(4);
    });

    it('does not sniff package.json dependencies', async () => {
      writeFileSync(
        join(root, 'package.json'),
        JSON.stringify({
          name: '@fixture/app',
          dependencies: { '@test/pkg': '1.0.0' },
        }),
      );
      writeConfig(undefined);
      await expect(smrt({ projectRoot: root })).rejects.toThrow(
        /No consumer package list declared/,
      );
    });

    it('fails clearly when no list is declared anywhere', async () => {
      await expect(smrt({ projectRoot: root })).rejects.toThrow(
        /consumer: \{ packages/,
      );
    });

    it.each([
      ['not an array', 'nope'],
      ['non-string entry', ['@test/pkg', 3]],
      ['blank entry', ['  ']],
      ['null', null],
    ])('rejects a malformed config list (%s)', async (_n, value) => {
      writeConfig(value);
      await expect(smrt({ projectRoot: root })).rejects.toThrow(
        /must be an array of non-empty package names/,
      );
    });

    it('rejects a malformed direct option', async () => {
      await expect(
        smrt({ packages: 'x' as unknown as string[] }),
      ).rejects.toThrow(/smrt\(\{ packages \}\)/);
    });

    it('wraps a config that cannot be loaded', async () => {
      writeFileSync(join(root, 'smrt.config.json'), '{ not json');
      await expect(smrt({ projectRoot: root })).rejects.toThrow(
        /Could not read smrt\.config/,
      );
    });

    it('treats an empty list as "consumes nothing" and skips the consumer plugin', async () => {
      writeConfig([]);
      const names = (await smrt({ projectRoot: root })).map((p) => p.name);
      expect(names).toEqual([
        'smrt:decorators',
        'smrt:shared-runtime',
        smrtPlugin().name,
      ]);
    });

    it('fails closed when an empty list contradicts an installed provider', async () => {
      const plugins = await smrt({ projectRoot: root, packages: [] });
      await expect(runBuild(plugins as AnyPlugin[], root)).rejects.toThrow(
        /missing smrtConsumer\(\)/,
      );
    });

    it('deduplicates and trims listed packages', async () => {
      const plugins = await smrt({
        projectRoot: root,
        packages: ['@test/pkg', ' @test/pkg '],
      });
      await runBuild(plugins as AnyPlugin[], root);
      const register = readFileSync(join(root, '.smrt/register.js'), 'utf8');
      expect(register.match(/__smrt_provider_\d+ from/g)).toHaveLength(1);
    });

    it('fails the build for a listed package that provides no manifest', async () => {
      writeProvider('@test/nomanifest', false);
      const plugins = await smrt({
        projectRoot: root,
        packages: ['@test/nomanifest'],
      });
      await expect(runBuild(plugins as AnyPlugin[], root)).rejects.toThrow(
        /nomanifest/,
      );
    });
  });

  describe('overrides', () => {
    it('honors every path override end to end', async () => {
      mkdirSync(join(root, 'app/models'), { recursive: true });
      mkdirSync(join(root, 'app/runtime'), { recursive: true });
      writeFileSync(join(root, 'app/models/item.ts'), OBJECT_SOURCE);
      writeFileSync(
        join(root, 'app/runtime/registry.ts'),
        'export async function getCollection() { return {}; }\n',
      );
      const plugins = await smrt({
        projectRoot: root,
        packages: ['@test/pkg'],
        objectsDir: 'app/models',
        typesDir: 'app/types',
        routesDir: 'app/api',
        configPath: 'app/runtime',
        configFileName: 'registry.ts',
      });
      await runBuild(plugins as AnyPlugin[], root);
      expect(existsSync(join(root, 'app/api/items/[id]/+server.ts'))).toBe(
        true,
      );
      expect(existsSync(join(root, 'app/types'))).toBe(true);
      expect(existsSync(join(root, 'src/routes/api'))).toBe(false);
      expect(existsSync(join(root, 'src/lib/types'))).toBe(false);
    });

    it('lets include/exclude replace the objectsDir-derived scan globs', async () => {
      rmSync(join(root, 'node_modules'), { recursive: true, force: true });
      writeFileSync(join(root, 'src/lib/objects/item.test.ts'), OBJECT_SOURCE);
      const plugins = await smrt({
        projectRoot: root,
        packages: [],
        include: ['nothing/**/*.ts'],
      });
      await runBuild(plugins as AnyPlugin[], root);
      expect(existsSync(join(root, 'src/routes/api/items'))).toBe(false);
    });
  });

  describe('hostToolNames forwarding (#4520)', () => {
    const decl = (
      name: string,
      surface: 'workflow' | 'bespoke' | 'mcp',
      declaredBy: string,
    ) => ({ name, surface, declaredBy });

    it('fails construction on duplicates across surfaces, like smrtPlugin', async () => {
      const hostToolNames = [
        decl('dup_tool', 'workflow', 'A.op'),
        decl('dup_tool', 'mcp', 'B.op'),
      ];
      let direct: unknown;
      try {
        smrtPlugin({ hostToolNames });
      } catch (e) {
        direct = e;
      }
      expect(direct).toBeInstanceOf(Error);
      await expect(
        smrt({ projectRoot: root, packages: [], hostToolNames }),
      ).rejects.toThrow((direct as Error).message);
    });

    it('accepts clean names and one operation on several surfaces', async () => {
      await expect(
        smrt({
          projectRoot: root,
          packages: [],
          hostToolNames: [
            decl('a_tool', 'workflow', 'A.op'),
            decl('b_tool', 'bespoke', 'B.op'),
            decl('c_tool', 'workflow', 'C.op'),
            decl('c_tool', 'mcp', 'C.op'),
          ],
        }),
      ).resolves.toBeInstanceOf(Array);
    });

    it('is unchanged without the option', async () => {
      const plugins = await smrt({ projectRoot: root, packages: [] });
      const withEmpty = await smrt({
        projectRoot: root,
        packages: [],
        hostToolNames: [],
      });
      expect(withEmpty.map((p) => p.name)).toEqual(plugins.map((p) => p.name));
    });
  });

  describe('equivalence with the two-plugin form', () => {
    it('generates identical output for the same inputs', async () => {
      const manual = [
        smrtConsumer({
          projectRoot: root,
          packages: ['@test/pkg'],
          generateTypes: true,
          typesDir: 'src/lib/types/smrt-generated',
          svelteKit: true,
        }),
        smrtPlugin({
          projectRoot: root,
          include: ['src/lib/objects/**/*.ts'],
          exclude: ['**/*.test.ts', '**/*.spec.ts'],
          generateTypes: true,
          typeDeclarationsPath: 'src/lib/types/smrt-generated',
          svelteKit: {
            enabled: true,
            routesDir: 'src/routes/api',
            objectsDir: 'src/lib/objects',
            configPath: 'src/lib/server',
            configFileName: 'smrt.ts',
          },
        }),
      ] as AnyPlugin[];
      await runBuild(manual, root);
      const expected = snapshot(root);
      expect(Object.keys(expected)).toContain(
        'src/routes/api/items/[id]/+server.ts',
      );
      expect(Object.keys(expected)).toContain('.smrt/register.js');
      expect(
        Object.keys(expected).some((k) =>
          k.startsWith('src/lib/types/smrt-generated/'),
        ),
      ).toBe(true);

      rmSync(join(root, '.smrt'), { recursive: true, force: true });
      rmSync(join(root, 'src/routes'), { recursive: true, force: true });
      rmSync(join(root, 'src/lib/types'), { recursive: true, force: true });

      const preset = await smrt({ projectRoot: root, packages: ['@test/pkg'] });
      await runBuild(preset as AnyPlugin[], root);
      const actual = snapshot(root);

      const strip = (s: Record<string, string>) =>
        Object.fromEntries(
          Object.entries(s).map(([k, v]) => [
            k,
            v
              .replace(
                /("(?:timestamp|generatedAt)":\s*)("[^"]*"|\d+)/g,
                '$1"<t>"',
              )
              .replace(/Generated at: .*/g, 'Generated at: <t>'),
          ]),
        );
      expect(strip(actual)).toEqual(strip(expected));
    });
  });

  describe('virtual-module declarations without a dev server (#3409)', () => {
    const declarations = (dir: string) =>
      join(root, dir, 'virtual-modules.d.ts');

    it('emits them during a build so typecheck needs no dev server or shim', async () => {
      const plugins = await smrt({
        projectRoot: root,
        packages: ['@test/pkg'],
      });
      await runBuild(plugins as AnyPlugin[], root);
      const file = declarations('src/lib/types/smrt-generated');
      expect(existsSync(file)).toBe(true);
      const text = readFileSync(file, 'utf8');
      expect(text).toContain("declare module '@happyvertical/smrt-virt-web'");
      expect(text).toContain('ItemData');
    });

    it('emits when only the Vite config is resolved, as `svelte-kit sync` does', async () => {
      // SvelteKit's sync CLI calls vite.resolveConfig(...) and never builds, so
      // a clean clone must get the declarations from config resolution alone.
      const { resolveConfig } = await import('vite');
      const plugins = await smrt({
        projectRoot: root,
        packages: ['@test/pkg'],
      });
      await resolveConfig(
        { configFile: false, root, logLevel: 'silent', plugins },
        'build',
      );
      const file = declarations('src/lib/types/smrt-generated');
      expect(existsSync(file)).toBe(true);
      expect(readFileSync(file, 'utf8')).toContain(
        "declare module '@happyvertical/smrt-virt-web'",
      );
    });

    it('emits at the overridden typesDir', async () => {
      const plugins = await smrt({
        projectRoot: root,
        packages: ['@test/pkg'],
        typesDir: 'app/types',
      });
      await runBuild(plugins as AnyPlugin[], root);
      expect(existsSync(declarations('app/types'))).toBe(true);
    });

    it('is deterministic and does not rewrite an unchanged file', async () => {
      const file = declarations('src/lib/types/smrt-generated');
      const first = await smrt({ projectRoot: root, packages: ['@test/pkg'] });
      await runBuild(first as AnyPlugin[], root);
      const before = readFileSync(file, 'utf8');
      const mtime = statSync(file).mtimeMs;
      await new Promise((r) => setTimeout(r, 20));
      const second = await smrt({ projectRoot: root, packages: ['@test/pkg'] });
      await runBuild(second as AnyPlugin[], root);
      expect(readFileSync(file, 'utf8')).toBe(before);
      expect(statSync(file).mtimeMs).toBe(mtime);
    });
  });

  describe('code-first cookbook isolation (#6623)', () => {
    it('refuses obsolete Cookbook mode before honoring configured routes', async () => {
      writeFileSync(
        join(root, 'smrt.config.ts'),
        "export default { consumer: { packages: ['@test/pkg'], routes: ['@test/pkg:Widget'] } };\n",
      );
      const legacyOptions = { projectRoot: root, cookbookExposure: true };
      await expect(smrt(legacyOptions)).rejects.toThrow(
        'cookbookExposure has been retired',
      );
      expect(existsSync(join(root, 'src/routes/api/widgets'))).toBe(false);
    });

    it('builds local routes identically with or without smrt.cookbook.json on disk', async () => {
      const withoutCookbook = await smrt({
        projectRoot: root,
        packages: ['@test/pkg'],
      });
      await runBuild(withoutCookbook as AnyPlugin[], root);
      expect(
        existsSync(join(root, 'src/routes/api/items/[id]/+server.ts')),
      ).toBe(true);
      expect(existsSync(join(root, 'src/routes/api/widgets'))).toBe(false);

      rmSync(join(root, '.smrt'), { recursive: true, force: true });
      rmSync(join(root, 'src/routes'), { recursive: true, force: true });
      writeFileSync(
        join(root, 'smrt.cookbook.json'),
        JSON.stringify({
          $schema: 'https://smrt.happyvertical.com/schemas/cookbook/v1.json',
          version: 1,
          recipes: [],
          features: ['@test/pkg:Widget'],
          policies: [],
        }),
      );
      await expect(
        smrt({
          projectRoot: root,
          packages: ['@test/pkg'],
          requireExposure: true,
        }),
      ).rejects.toThrow('No hosted model exposure configured');
      const withCookbook = await smrt({
        projectRoot: root,
        packages: ['@test/pkg'],
      });
      await runBuild(withCookbook as AnyPlugin[], root);
      expect(
        existsSync(join(root, 'src/routes/api/items/[id]/+server.ts')),
      ).toBe(true);
      expect(existsSync(join(root, 'src/routes/api/widgets'))).toBe(false);
    });
  });

  describe('consumer.routes and stale manifest pruning (ADR 0003 / #6625)', () => {
    it('reads consumer.routes from smrt.config.ts and prunes removed packages from .smrt/manifest.json', async () => {
      const { resolveConfig } = await import('vite');
      // Give @test/pkg Widget an enabled API route and add a sibling @test/keep package
      const writeApiProvider = (
        name: string,
        className: string,
        collection: string,
      ) => {
        const dir = join(root, 'node_modules', ...name.split('/'));
        mkdirSync(join(dir, 'dist'), { recursive: true });
        writeFileSync(
          join(dir, 'package.json'),
          JSON.stringify({
            name,
            version: '1.0.0',
            exports: { '.': './dist/index.js' },
          }),
        );
        writeFileSync(join(dir, 'dist', 'index.js'), 'export {};\n');
        writeFileSync(
          join(dir, 'dist', 'manifest.json'),
          JSON.stringify({
            moduleType: 'smrt',
            packageName: name,
            objects: {
              [`${name}:${className}`]: {
                className,
                qualifiedName: `${name}:${className}`,
                packageName: name,
                collection,
                fields: {},
                methods: {},
                decoratorConfig: { api: { include: ['list'] } },
              },
            },
          }),
        );
      };
      writeApiProvider('@test/pkg', 'Widget', 'widgets');
      writeApiProvider('@test/keep', 'Keeper', 'keepers');

      writeFileSync(
        join(root, 'smrt.config.ts'),
        `export default {\n  consumer: {\n    packages: ['@test/pkg', '@test/keep'],\n    routes: ['@test/pkg:Widget'],\n  },\n};\n`,
      );
      const addedPlugins = (await smrt({ projectRoot: root })) as AnyPlugin[];
      await resolveConfig(
        { configFile: false, root, logLevel: 'silent', plugins: addedPlugins },
        'build',
      );
      for (const p of addedPlugins) await callHook(p, 'buildStart', {});

      expect(existsSync(join(root, 'src/routes/api/widgets/+server.ts'))).toBe(
        true,
      );
      const manifestWithPkg = JSON.parse(
        readFileSync(join(root, '.smrt/manifest.json'), 'utf8'),
      );
      expect(
        Object.keys(manifestWithPkg.objects).some((k) => k.includes('Widget')),
      ).toBe(true);
      expect(
        Object.keys(manifestWithPkg.objects).some((k) => k.includes('Keeper')),
      ).toBe(true);

      // Remove `@test/pkg` from `consumer.packages` while keeping it installed in `node_modules`
      writeFileSync(
        join(root, 'smrt.config.ts'),
        `export default {\n  consumer: {\n    packages: ['@test/keep'],\n  },\n};\n`,
      );
      const narrowedPlugins = (await smrt({
        projectRoot: root,
      })) as AnyPlugin[];
      await resolveConfig(
        {
          configFile: false,
          root,
          logLevel: 'silent',
          plugins: narrowedPlugins,
        },
        'build',
      );
      for (const p of narrowedPlugins) await callHook(p, 'buildStart', {});

      const manifestAfterNarrow = JSON.parse(
        readFileSync(join(root, '.smrt/manifest.json'), 'utf8'),
      );
      expect(
        Object.keys(manifestAfterNarrow.objects).some((k) =>
          k.includes('Widget'),
        ),
      ).toBe(false);
      expect(
        Object.keys(manifestAfterNarrow.objects).some((k) =>
          k.includes('Keeper'),
        ),
      ).toBe(true);
      expect(existsSync(join(root, 'src/routes/api/widgets/+server.ts'))).toBe(
        false,
      );

      // Finally remove all external packages (`packages: []` + uninstalled `node_modules`)
      rmSync(join(root, 'node_modules'), { recursive: true, force: true });
      writeFileSync(
        join(root, 'smrt.config.ts'),
        `export default {\n  consumer: {\n    packages: [],\n  },\n};\n`,
      );
      const emptyPlugins = (await smrt({ projectRoot: root })) as AnyPlugin[];
      await runBuild(emptyPlugins, root);
      const manifestAfterEmpty = JSON.parse(
        readFileSync(join(root, '.smrt/manifest.json'), 'utf8'),
      );
      expect(
        Object.keys(manifestAfterEmpty.objects).some((k) =>
          k.includes('Keeper'),
        ),
      ).toBe(false);
      expect(existsSync(join(root, '.smrt/register.js'))).toBe(false);
    });

    it('preserves transitive smrtDependencies entries while consumed and prunes them on removal', async () => {
      const writeProviderWithDeps = (
        name: string,
        className: string,
        collection: string,
        smrtDependencies: string[] = [],
      ) => {
        const dir = join(root, 'node_modules', ...name.split('/'));
        mkdirSync(join(dir, 'dist'), { recursive: true });
        writeFileSync(
          join(dir, 'package.json'),
          JSON.stringify({
            name,
            version: '1.0.0',
            exports: { '.': './dist/index.js' },
          }),
        );
        writeFileSync(join(dir, 'dist', 'index.js'), 'export {};\n');
        writeFileSync(
          join(dir, 'dist', 'manifest.json'),
          JSON.stringify({
            moduleType: 'smrt',
            packageName: name,
            packageVersion: '1.0.0',
            ...(smrtDependencies.length > 0 ? { smrtDependencies } : {}),
            objects: {
              [`${name}:${className}`]: {
                className,
                qualifiedName: `${name}:${className}`,
                packageName: name,
                packageVersion: '1.0.0',
                collection,
                fields: {},
                methods: {},
              },
            },
          }),
        );
      };

      writeProviderWithDeps('@test/transitive', 'TransitiveDep', 'transitives');
      // `@test/pkg`'s manifest declares `smrtDependencies: ['@test/transitive']`
      // and carries `@test/transitive:TransitiveDep` alongside its own `Widget`
      // (as app-shell / composite manifests do), while `@test/keep` is unrelated.
      const pkgManifestPath = join(
        root,
        'node_modules/@test/pkg/dist/manifest.json',
      );
      writeProviderWithDeps('@test/pkg', 'Widget', 'widgets', [
        '@test/transitive',
      ]);
      const pkgManifest = JSON.parse(readFileSync(pkgManifestPath, 'utf8'));
      pkgManifest.objects['@test/transitive:TransitiveDep'] = {
        className: 'TransitiveDep',
        qualifiedName: '@test/transitive:TransitiveDep',
        packageName: '@test/transitive',
        packageVersion: '1.0.0',
        collection: 'transitives',
        fields: {},
        methods: {},
      };
      writeFileSync(pkgManifestPath, JSON.stringify(pkgManifest, null, 2));
      writeProviderWithDeps('@test/keep', 'Keeper', 'keepers');

      // Seed `.smrt/manifest.json` with transitive `smrtDependencies` and an
      // entry without `providerPackageName` as well, then run a full preset build
      // (smrtConsumer followed by smrtPlugin).
      mkdirSync(join(root, '.smrt'), { recursive: true });
      writeFileSync(
        join(root, '.smrt/manifest.json'),
        JSON.stringify({
          version: '1.0.0',
          moduleType: 'smrt',
          packageName: 'fixture-app',
          smrtDependencies: ['@test/pkg', '@test/transitive', '@test/keep'],
          objects: {
            '@test/transitive:TransitiveDep': {
              className: 'TransitiveDep',
              qualifiedName: '@test/transitive:TransitiveDep',
              packageName: '@test/transitive',
              packageVersion: '1.0.0',
              collection: 'transitives',
              fields: {},
              methods: {},
            },
          },
        }),
      );

      writeConfig(['@test/pkg', '@test/keep']);
      const withParent = (await smrt({ projectRoot: root })) as AnyPlugin[];
      await runBuild(withParent, root);

      const preservedManifest = JSON.parse(
        readFileSync(join(root, '.smrt/manifest.json'), 'utf8'),
      );
      expect(
        Object.keys(preservedManifest.objects).some((k) =>
          k.includes('TransitiveDep'),
        ),
      ).toBe(true);
      expect(
        Object.keys(preservedManifest.objects).some((k) =>
          k.includes('Widget'),
        ),
      ).toBe(true);
      expect(preservedManifest.smrtDependencies).toContain('@test/transitive');

      // Also verify `smrtPlugin` preserves transitive entries lacking `providerPackageName`
      delete preservedManifest.objects['@test/transitive:TransitiveDep']
        .providerPackageName;
      writeFileSync(
        join(root, '.smrt/manifest.json'),
        JSON.stringify(preservedManifest, null, 2),
      );
      const producerOnly = withParent.find(
        (p) => p.name === 'smrt-auto-service',
      );
      if (producerOnly) await callHook(producerOnly, 'buildStart', {});
      const afterProducer = JSON.parse(
        readFileSync(join(root, '.smrt/manifest.json'), 'utf8'),
      );
      expect(
        Object.keys(afterProducer.objects).some((k) =>
          k.includes('TransitiveDep'),
        ),
      ).toBe(true);
      expect(afterProducer.smrtDependencies).toContain('@test/transitive');

      // Now remove `@test/pkg` from `consumer.packages`: `@test/transitive` is no longer reachable
      writeConfig(['@test/keep']);
      const withoutParent = (await smrt({ projectRoot: root })) as AnyPlugin[];
      await runBuild(withoutParent, root);

      const prunedManifest = JSON.parse(
        readFileSync(join(root, '.smrt/manifest.json'), 'utf8'),
      );
      expect(
        Object.keys(prunedManifest.objects).some((k) =>
          k.includes('TransitiveDep'),
        ),
      ).toBe(false);
      expect(
        Object.keys(prunedManifest.objects).some((k) => k.includes('Widget')),
      ).toBe(false);
      expect(
        Object.keys(prunedManifest.objects).some((k) => k.includes('Keeper')),
      ).toBe(true);
    });

    it('handles nested pnpm virtual-store resolution, version shadowing, and subpath manifest entries', async () => {
      const writeCustomProvider = (
        baseDir: string,
        name: string,
        version: string,
        className: string,
        smrtDependencies: string[] = [],
      ) => {
        const dir = join(baseDir, 'node_modules', ...name.split('/'));
        mkdirSync(join(dir, 'dist'), { recursive: true });
        writeFileSync(
          join(dir, 'package.json'),
          JSON.stringify({
            name,
            version,
            exports: { '.': './dist/index.js' },
          }),
        );
        writeFileSync(join(dir, 'dist', 'index.js'), 'export {};\n');
        writeFileSync(
          join(dir, 'dist', 'manifest.json'),
          JSON.stringify({
            moduleType: 'smrt',
            packageName: name,
            packageVersion: version,
            ...(smrtDependencies.length > 0 ? { smrtDependencies } : {}),
            objects: {
              [`${name}:${className}`]: {
                className,
                qualifiedName: `${name}:${className}`,
                packageName: name,
                packageVersion: version,
                collection: `${className.toLowerCase()}s`,
                fields: {},
                methods: {},
              },
            },
          }),
        );
        return dir;
      };

      // Root has `@test/deep@1.0.0`, while `@test/parent` lists `[@test/mid, @test/hidden]`
      // and `@test/hidden` (only installed inside `@test/mid`) depends on `@test/deep@2.0.0`.
      writeCustomProvider(root, '@test/deep', '1.0.0', 'Deep');
      writeCustomProvider(root, '@test/parent', '1.0.0', 'Parent', [
        '@test/mid',
        '@test/hidden',
      ]);
      const midDir = writeCustomProvider(root, '@test/mid', '1.0.0', 'Mid', [
        '@test/hidden',
      ]);
      const hiddenDir = writeCustomProvider(
        midDir,
        '@test/hidden',
        '1.0.0',
        'Hidden',
        ['@test/deep'],
      );
      writeCustomProvider(hiddenDir, '@test/deep', '2.0.0', 'Deep');

      // Subpath package `@test/multi/lite` whose root manifest lists `@test/rootonly`
      // while `./lite/manifest.json` lists `@test/liteonly`.
      writeCustomProvider(root, '@test/rootonly', '1.0.0', 'RootOnly');
      writeCustomProvider(root, '@test/liteonly', '1.0.0', 'LiteOnly');
      const multiDir = join(root, 'node_modules/@test/multi');
      mkdirSync(join(multiDir, 'dist/lite'), { recursive: true });
      writeFileSync(
        join(multiDir, 'package.json'),
        JSON.stringify({
          name: '@test/multi',
          version: '1.0.0',
          exports: {
            '.': './dist/index.js',
            './manifest.json': './dist/manifest.json',
            './lite': './dist/lite/index.js',
            './lite/manifest.json': './dist/lite/manifest.json',
          },
        }),
      );
      writeFileSync(join(multiDir, 'dist/index.js'), 'export {};\n');
      writeFileSync(join(multiDir, 'dist/lite/index.js'), 'export {};\n');
      writeFileSync(
        join(multiDir, 'dist/manifest.json'),
        JSON.stringify({
          moduleType: 'smrt',
          packageName: '@test/multi',
          packageVersion: '1.0.0',
          smrtDependencies: ['@test/rootonly'],
          objects: {},
        }),
      );
      writeFileSync(
        join(multiDir, 'dist/lite/manifest.json'),
        JSON.stringify({
          moduleType: 'smrt',
          packageName: '@test/multi',
          packageVersion: '1.0.0',
          smrtDependencies: ['@test/liteonly'],
          objects: {
            '@test/multi:LiteItem': {
              className: 'LiteItem',
              qualifiedName: '@test/multi:LiteItem',
              packageName: '@test/multi',
              packageVersion: '1.0.0',
              collection: 'lite_items',
              fields: {},
              methods: {},
            },
          },
        }),
      );

      mkdirSync(join(root, '.smrt'), { recursive: true });
      writeFileSync(
        join(root, '.smrt/manifest.json'),
        JSON.stringify({
          version: '1.0.0',
          moduleType: 'smrt',
          packageName: 'fixture-app',
          smrtDependencies: [
            '@test/parent',
            '@test/deep',
            '@test/rootonly',
            '@test/liteonly',
          ],
          objects: {
            '@test/deep:Deep': {
              className: 'Deep',
              qualifiedName: '@test/deep:Deep',
              packageName: '@test/deep',
              packageVersion: '2.0.0',
              collection: 'deeps',
              fields: {},
              methods: {},
            },
            '@test/rootonly:RootOnly': {
              className: 'RootOnly',
              qualifiedName: '@test/rootonly:RootOnly',
              packageName: '@test/rootonly',
              packageVersion: '1.0.0',
              collection: 'rootonlys',
              fields: {},
              methods: {},
            },
            '@test/liteonly:LiteOnly': {
              className: 'LiteOnly',
              qualifiedName: '@test/liteonly:LiteOnly',
              packageName: '@test/liteonly',
              packageVersion: '1.0.0',
              collection: 'liteonlys',
              fields: {},
              methods: {},
            },
          },
        }),
      );

      writeConfig(['@test/parent', '@test/multi/lite']);
      const plugins = (await smrt({ projectRoot: root })) as AnyPlugin[];
      for (const p of plugins) {
        await callHook(p, 'configResolved', { root, build: {}, plugins });
      }
      const producer = plugins.find((p) => p.name === 'smrt-auto-service');
      if (producer) await callHook(producer, 'buildStart', {});

      const result = JSON.parse(
        readFileSync(join(root, '.smrt/manifest.json'), 'utf8'),
      );
      // `@test/deep@2.0.0` survived despite `@test/deep@1.0.0` at root and `@test/hidden` nested under `@test/mid`
      expect(result.objects['@test/deep:Deep']?.packageVersion).toBe('2.0.0');
      // `@test/liteonly` from `./lite/manifest.json` survived, while `@test/rootonly` from unselected root manifest was pruned
      expect(result.objects['@test/liteonly:LiteOnly']).toBeDefined();
      expect(result.objects['@test/rootonly:RootOnly']).toBeUndefined();
    });
  });

  describe('existing call sites', () => {
    it('keeps smrtConsumer and smrtPlugin working on their own subpaths', async () => {
      const consumer = await import('../consumer-plugin.js');
      const producer = await import('../vite-plugin.js');
      expect(consumer.smrtConsumer).toBe(smrtConsumer);
      expect(producer.smrtPlugin).toBe(smrtPlugin);
      expect(typeof smrtConsumer({ packages: [] }).name).toBe('string');
      expect(typeof smrtPlugin().name).toBe('string');
    });
  });
});
