import { execFile } from 'node:child_process';
import {
  existsSync,
  mkdirSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { promisify } from 'node:util';
import { afterEach, describe, expect, it } from 'vitest';
import {
  buildWorkerRegistration,
  createWorkerRegistrationExternal,
  projectImportAliases,
  projectSourceAliases,
  WORKER_REGISTRATION_PATH,
} from './worker-registration.js';

const execFileAsync = promisify(execFile);

describe('worker registration externals (#3117)', () => {
  const root = '/app';

  it('keeps only aliases that point into the project sources', () => {
    const aliases = projectSourceAliases(root, [
      { find: '#lib', replacement: '/app/src/lib' },
      {
        find: '@happyvertical/smrt-core',
        replacement: '/repo/core/src/index.ts',
      },
      { find: 'dep', replacement: '/app/node_modules/dep/index.js' },
      { find: /^virtual:x$/, replacement: 'virtual:y' },
    ]);
    expect(aliases.map((alias) => alias.find)).toEqual(['#lib']);
  });

  it('bundles only local import-map targets and leaves unsupported or external targets alone', () => {
    const aliases = projectImportAliases(root, {
      '#lib/*': './src/lib/*',
      '#entry': './src/entry.ts',
      '#outside/*': './../outside/*',
      '#installed': './node_modules/pkg/index.js',
      '#package': '@happyvertical/smrt-core',
      '#conditional': { node: './src/node.ts' },
      '#malformed': null,
      '#partial/*': './src/lib.ts',
    });
    const external = createWorkerRegistrationExternal(aliases);
    expect(external('#lib/objects/retention.js')).toBe(false);
    expect(external('#entry')).toBe(false);
    for (const name of [
      '#entry/extra',
      '#outside/file',
      '#installed',
      '#package',
      '#conditional',
      '#malformed',
      '#partial/file',
    ]) {
      expect(external(name)).toBe(true);
    }
    expect(projectImportAliases(root, null)).toEqual([]);
    expect(projectImportAliases(root, [])).toEqual([]);
  });

  it('bundles project code and Oxc decorator helpers; externalizes packages', () => {
    const external = createWorkerRegistrationExternal([
      { find: '#lib', replacement: '/app/src/lib' },
    ]);
    expect(external('./objects/task')).toBe(false);
    expect(external('../../.smrt/register.js')).toBe(false);
    expect(external('/app/src/lib/objects/task.ts')).toBe(false);
    expect(external('\0virtual')).toBe(false);
    expect(external('#lib/objects/helpers.js')).toBe(false);
    expect(external('#libx')).toBe(true);
    expect(external('@oxc-project/runtime')).toBe(false);
    expect(external('@oxc-project/runtime/helpers/esm/decorate')).toBe(false);
    expect(external('@happyvertical/smrt-core')).toBe(true);
    expect(external('@happyvertical/smrt-jobs/runner')).toBe(true);
    expect(external('node:fs')).toBe(true);
  });
});

describe('SvelteKit build compiles the app registration for workers (#3117)', () => {
  const projectRoot = resolve(
    import.meta.dirname,
    `__test-worker-registration-${process.pid}`,
  );

  afterEach(() => {
    rmSync(projectRoot, { recursive: true, force: true });
  });

  it('a plain node process resolves the app’s own objects from .smrt/runtime/register.js', async () => {
    mkdirSync(join(projectRoot, 'src/routes'), { recursive: true });
    mkdirSync(join(projectRoot, 'src/lib/objects'), { recursive: true });
    mkdirSync(join(projectRoot, 'node_modules/@happyvertical'), {
      recursive: true,
    });
    // The worker resolves smrt-core the way a deployed app does: from its own
    // node_modules (the built package), never from the Vite alias below.
    symlinkSync(
      resolve(import.meta.dirname, '../..'),
      join(projectRoot, 'node_modules/@happyvertical/smrt-core'),
      'dir',
    );
    writeFileSync(
      join(projectRoot, 'package.json'),
      JSON.stringify({
        name: '@test/worker-app',
        private: true,
        type: 'module',
        imports: { '#lib/*': './src/lib/*' },
      }),
    );
    writeFileSync(
      join(projectRoot, 'tsconfig.json'),
      JSON.stringify({ extends: '$app/tsconfig' }),
    );
    writeFileSync(
      join(projectRoot, 'src/app.html'),
      '<!doctype html><html><head>%sveltekit.head%</head><body><div style="display: contents">%sveltekit.body%</div></body></html>',
    );
    writeFileSync(
      join(projectRoot, 'src/routes/+page.svelte'),
      '<h1>app</h1>\n',
    );
    writeFileSync(
      join(projectRoot, 'src/lib/objects/retention.ts'),
      'export const RETENTION_DAYS = 30;\n',
    );
    writeFileSync(
      join(projectRoot, 'src/lib/objects/ShopScheduledTask.ts'),
      [
        "import { SmrtObject, smrt } from '@happyvertical/smrt-core';",
        "import { RETENTION_DAYS } from '#lib/objects/retention.js';",
        "@smrt({ api: { include: ['list', 'get'] } })",
        'export class ShopScheduledTask extends SmrtObject {',
        "  label = '';",
        '  sweep(): number {',
        '    return RETENTION_DAYS;',
        '  }',
        '}',
      ].join('\n'),
    );

    const coreSourceUrl = pathToFileURL(
      resolve(import.meta.dirname, '../index.ts'),
    ).href;
    const producerPluginUrl = pathToFileURL(
      resolve(import.meta.dirname, 'index.ts'),
    ).href;
    writeFileSync(
      join(projectRoot, 'vite.config.ts'),
      `import { sveltekit } from '@sveltejs/kit/vite';
import { smrtPlugin } from ${JSON.stringify(producerPluginUrl)};
import { defineConfig } from 'vite';

export default defineConfig({
  oxc: { decorator: { legacy: true, emitDecoratorMetadata: true } },
  resolve: { alias: { '@happyvertical/smrt-core': ${JSON.stringify(coreSourceUrl)} } },
  plugins: [
    sveltekit(),
    smrtPlugin({
      projectRoot: ${JSON.stringify(projectRoot)},
      include: ['src/lib/objects/**/*.ts'],
      generateTypes: false,
      svelteKit: {
        enabled: true,
        routesDir: 'src/routes/api',
        objectsDir: 'src/lib/objects',
        configPath: 'src/lib/server',
        configFileName: 'smrt.ts',
      },
    }),
  ],
});
`,
    );

    const viteCli = resolve(
      import.meta.dirname,
      '../../../../node_modules/vite/bin/vite.js',
    );
    await execFileAsync(
      process.execPath,
      [viteCli, 'build', '--config', join(projectRoot, 'vite.config.ts')],
      { cwd: projectRoot, maxBuffer: 32 * 1024 * 1024, timeout: 110_000 },
    );

    const output = join(projectRoot, WORKER_REGISTRATION_PATH);
    expect(existsSync(output)).toBe(true);
    const compiled = readFileSync(output, 'utf8');

    // The issue's repro: runtime + generated registration, no app source.
    const probe = join(projectRoot, 'probe.mjs');
    const noOxcRuntimeLoader = join(projectRoot, 'no-oxc-runtime-loader.mjs');
    writeFileSync(
      noOxcRuntimeLoader,
      [
        'export async function resolve(specifier, context, nextResolve) {',
        "  if ((specifier === '@oxc-project/runtime' || specifier.startsWith('@oxc-project/runtime/')) && context.parentURL.includes('/.smrt/runtime/')) {",
        "    throw new Error('consumer does not provide @oxc-project/runtime');",
        '  }',
        '  return nextResolve(specifier, context);',
        '}',
      ].join('\n'),
    );
    writeFileSync(
      probe,
      [
        "const { ObjectRegistry } = await import('@happyvertical/smrt-core');",
        `await import(${JSON.stringify(pathToFileURL(output).href)});`,
        "const entry = ObjectRegistry.getClass('@test/worker-app:ShopScheduledTask');",
        'const instance = entry && new entry.constructor({});',
        'console.log(JSON.stringify({',
        '  found: Boolean(entry),',
        '  qualifiedName: entry?.qualifiedName,',
        '  sweep: instance?.sweep(),',
        '}));',
      ].join('\n'),
    );
    const { stdout } = await execFileAsync(
      process.execPath,
      ['--experimental-loader', noOxcRuntimeLoader, probe],
      { cwd: projectRoot, timeout: 30_000 },
    );
    expect(JSON.parse(stdout.trim().split('\n').at(-1) ?? '{}')).toEqual({
      found: true,
      qualifiedName: '@test/worker-app:ShopScheduledTask',
      sweep: 30,
    });
    // Package imports stay external so the worker shares the installed core.
    expect(compiled).toMatch(/from ["']@happyvertical\/smrt-core["']/);
    expect(compiled).not.toContain('class SmrtObject');
    // The app has no direct Oxc runtime dependency. Vite injects this helper
    // while lowering decorators, so it must be inside the worker artifact.
    expect(compiled).not.toContain('@oxc-project/runtime');
  }, 150_000);

  it('compiles direct TypeScript-source providers into .smrt/runtime/register.js so plain Node workers load their constructors (#6628)', async () => {
    mkdirSync(join(projectRoot, 'src/routes'), { recursive: true });
    mkdirSync(join(projectRoot, 'src/lib/objects'), { recursive: true });
    mkdirSync(join(projectRoot, 'node_modules/@happyvertical'), {
      recursive: true,
    });
    symlinkSync(
      resolve(import.meta.dirname, '../..'),
      join(projectRoot, 'node_modules/@happyvertical/smrt-core'),
      'dir',
    );

    // Linked workspace-style TypeScript-source provider (`"import": "./src/index.ts"`)
    // using `@smrt()` decorators AND a `.js` relative import to a `.ts` sibling.
    const tsProviderDir = join(projectRoot, 'node_modules/@test/ts-provider');
    const nestedJsDepDir = join(
      tsProviderDir,
      'node_modules/@nested/js-helper',
    );
    mkdirSync(join(tsProviderDir, 'src'), { recursive: true });
    mkdirSync(join(tsProviderDir, 'dist'), { recursive: true });
    mkdirSync(nestedJsDepDir, { recursive: true });
    writeFileSync(
      join(nestedJsDepDir, 'package.json'),
      JSON.stringify({
        name: '@nested/js-helper',
        version: '1.0.0',
        type: 'module',
        exports: { '.': './index.js' },
      }),
    );
    writeFileSync(
      join(nestedJsDepDir, 'index.js'),
      "export const NESTED_SUFFIX = 'isolated-js';\n",
    );
    writeFileSync(
      join(tsProviderDir, 'package.json'),
      JSON.stringify({
        name: '@test/ts-provider',
        version: '0.1.0',
        type: 'module',
        dependencies: {
          '@happyvertical/smrt-core': '0.81.0',
        },
        exports: {
          '.': { import: './src/index.ts' },
          './manifest': './dist/manifest.json',
          './manifest.json': './dist/manifest.json',
        },
      }),
    );
    writeFileSync(
      join(tsProviderDir, 'src/constants.ts'),
      "export const PROVIDER_TAG = 'from-ts-provider';\n",
    );
    writeFileSync(
      join(tsProviderDir, 'src/index.ts'),
      [
        "import { SmrtCollection, SmrtObject, smrt } from '@happyvertical/smrt-core';",
        "import { NESTED_SUFFIX } from '@nested/js-helper';",
        "import { PROVIDER_TAG } from './constants.js';",
        '@smrt()',
        'export class ProviderJob extends SmrtObject {',
        "  title: string = '';",
        '  describeJob(): string {',
        '    return PROVIDER_TAG + ":" + this.title + ":" + NESTED_SUFFIX;',
        '  }',
        '}',
        'export class ProviderJobCollection extends SmrtCollection<ProviderJob> {',
        '  static readonly _itemClass = ProviderJob;',
        '}',
      ].join('\n'),
    );
    writeFileSync(
      join(tsProviderDir, 'dist/manifest.json'),
      JSON.stringify({
        version: '1.0.0',
        timestamp: 0,
        moduleType: 'smrt',
        packageName: '@test/ts-provider',
        objects: {
          '@test/ts-provider:ProviderJob': {
            name: 'providerjob',
            className: 'ProviderJob',
            collection: 'provider_jobs',
            packageName: '@test/ts-provider',
            importPath: '@test/ts-provider',
            exportName: 'ProviderJob',
            collectionExportName: 'ProviderJobCollection',
            hasCollection: true,
            fields: {
              title: { type: 'text', required: false, default: '' },
            },
            methods: {},
            decoratorConfig: {},
          },
        },
      }),
    );

    writeFileSync(
      join(projectRoot, 'package.json'),
      JSON.stringify({
        name: '@test/worker-ts-consumer',
        private: true,
        type: 'module',
        imports: { '#lib/*': './src/lib/*' },
        dependencies: {
          '@test/ts-provider': '0.1.0',
        },
      }),
    );
    writeFileSync(
      join(projectRoot, 'tsconfig.json'),
      JSON.stringify({ extends: '$app/tsconfig' }),
    );
    writeFileSync(
      join(projectRoot, 'src/app.html'),
      '<!doctype html><html><head>%sveltekit.head%</head><body><div style="display: contents">%sveltekit.body%</div></body></html>',
    );
    writeFileSync(
      join(projectRoot, 'src/routes/+page.svelte'),
      '<h1>app</h1>\n',
    );
    writeFileSync(
      join(projectRoot, 'src/lib/objects/LocalJob.ts'),
      [
        "import { SmrtObject, smrt } from '@happyvertical/smrt-core';",
        '@smrt()',
        'export class LocalJob extends SmrtObject {',
        "  name: string = '';",
        '}',
      ].join('\n'),
    );

    const coreSourceUrl = pathToFileURL(
      resolve(import.meta.dirname, '../index.ts'),
    ).href;
    const producerPluginUrl = pathToFileURL(
      resolve(import.meta.dirname, 'index.ts'),
    ).href;
    const consumerPluginUrl = pathToFileURL(
      resolve(import.meta.dirname, '../consumer-plugin/index.ts'),
    ).href;

    writeFileSync(
      join(projectRoot, 'vite.config.ts'),
      `import { sveltekit } from '@sveltejs/kit/vite';
import { smrtPlugin } from ${JSON.stringify(producerPluginUrl)};
import { smrtConsumer } from ${JSON.stringify(consumerPluginUrl)};
import { defineConfig } from 'vite';

export default defineConfig({
  oxc: { decorator: { legacy: true, emitDecoratorMetadata: true } },
  resolve: { alias: { '@happyvertical/smrt-core': ${JSON.stringify(coreSourceUrl)} } },
  plugins: [
    sveltekit(),
    smrtPlugin({
      projectRoot: ${JSON.stringify(projectRoot)},
      include: ['src/lib/objects/**/*.ts'],
      generateTypes: false,
      svelteKit: {
        enabled: true,
        routesDir: 'src/routes/api',
        objectsDir: 'src/lib/objects',
        configPath: 'src/lib/server',
        configFileName: 'smrt.ts',
      },
    }),
    smrtConsumer({
      projectRoot: ${JSON.stringify(projectRoot)},
      packages: ['@test/ts-provider'],
      generateTypes: false,
      disableScanning: true,
    }),
  ],
});
`,
    );

    const viteCli = resolve(
      import.meta.dirname,
      '../../../../node_modules/vite/bin/vite.js',
    );
    await execFileAsync(
      process.execPath,
      [viteCli, 'build', '--config', join(projectRoot, 'vite.config.ts')],
      { cwd: projectRoot, maxBuffer: 32 * 1024 * 1024, timeout: 110_000 },
    );

    const output = join(projectRoot, WORKER_REGISTRATION_PATH);
    expect(existsSync(output)).toBe(true);

    const probe = join(projectRoot, 'probe-ts-provider.mjs');
    writeFileSync(
      probe,
      [
        "const { ObjectRegistry } = await import('@happyvertical/smrt-core');",
        `await import(${JSON.stringify(pathToFileURL(output).href)});`,
        "const providerEntry = ObjectRegistry.getClass('@test/ts-provider:ProviderJob');",
        "const localEntry = ObjectRegistry.getClass('@test/worker-ts-consumer:LocalJob');",
        "const instance = providerEntry && new providerEntry.constructor({ title: 'nightly' });",
        'console.log(JSON.stringify({',
        '  hasProvider: Boolean(providerEntry),',
        '  hasProviderCollection: Boolean(providerEntry?.collectionConstructor),',
        '  hasLocal: Boolean(localEntry),',
        '  described: instance?.describeJob(),',
        '}));',
      ].join('\n'),
    );

    const { stdout } = await execFileAsync(process.execPath, [probe], {
      cwd: projectRoot,
      timeout: 30_000,
    });
    expect(JSON.parse(stdout.trim().split('\n').at(-1) ?? '{}')).toEqual({
      hasProvider: true,
      hasProviderCollection: true,
      hasLocal: true,
      described: 'from-ts-provider:nightly:isolated-js',
    });
  }, 150_000);

  it('fails fast with an actionable error when a transitive-only importSmrtDependency target resolves to TypeScript source (#6628)', async () => {
    const providerDir = join(projectRoot, 'node_modules/@test/js-host');
    const nestedTsDir = join(providerDir, 'node_modules/@nested/ts-only-model');
    mkdirSync(join(nestedTsDir, 'src'), { recursive: true });
    mkdirSync(join(projectRoot, '.smrt'), { recursive: true });
    writeFileSync(
      join(providerDir, 'package.json'),
      JSON.stringify({
        name: '@test/js-host',
        version: '1.0.0',
        type: 'module',
        exports: { '.': './index.js' },
      }),
    );
    writeFileSync(join(providerDir, 'index.js'), 'export {};\n');
    writeFileSync(
      join(nestedTsDir, 'package.json'),
      JSON.stringify({
        name: '@nested/ts-only-model',
        version: '1.0.0',
        type: 'module',
        exports: { '.': { import: './src/index.ts' } },
      }),
    );
    writeFileSync(
      join(nestedTsDir, 'src/index.ts'),
      'export class NestedTsModel {}\n',
    );
    writeFileSync(
      join(projectRoot, '.smrt/register.js'),
      'const m = await importSmrtDependency("@nested/ts-only-model", "@test/js-host");\nexport default m;\n',
    );
    const entry = join(projectRoot, 'smrt-register.ts');
    writeFileSync(entry, "import './.smrt/register.js';\n");

    await expect(
      buildWorkerRegistration({
        projectRoot,
        registrationFile: entry,
        resolvedConfig: { mode: 'production', resolve: { alias: [] } },
      }),
    ).rejects.toThrow(
      /Cannot compile worker registration.*@nested\/ts-only-model.*@test\/js-host/,
    );
  });
});

describe('Node import-map selection matches bundled workers', () => {
  const projectRoot = resolve(
    import.meta.dirname,
    `__test-worker-import-map-${process.pid}`,
  );
  afterEach(() => rmSync(projectRoot, { recursive: true, force: true }));

  async function fixture(
    imports: Record<string, unknown>,
    specifier = '#lib/task.js',
  ) {
    mkdirSync(projectRoot, { recursive: true });
    writeFileSync(
      join(projectRoot, 'package.json'),
      JSON.stringify({ type: 'module', imports }),
    );
    const files = {
      'general/task.js': 'broad',
      'general/special/task.js': 'broad',
      'general/private/task.js': 'broad',
      'general/task.txt': 'broad',
      'general/node_modules/task.js': 'unsafe',
      'exact/task.js': 'exact',
      'special/task.js': 'specific',
      'suffix/task.js': 'suffix',
      'conditional/task.js': 'conditional',
      'fixed.js': 'fixed',
      'task.js': 'unsafe',
    };
    for (const [name, value] of Object.entries(files)) {
      const path = join(projectRoot, name);
      mkdirSync(resolve(path, '..'), { recursive: true });
      writeFileSync(path, `export const value = ${JSON.stringify(value)};`);
    }
    const externalRoot = join(projectRoot, 'node_modules/worker-external');
    mkdirSync(externalRoot, { recursive: true });
    writeFileSync(
      join(externalRoot, 'package.json'),
      JSON.stringify({
        name: 'worker-external',
        type: 'module',
        exports: './index.js',
      }),
    );
    writeFileSync(
      join(externalRoot, 'index.js'),
      "export const value = 'package';",
    );
    const entry = join(projectRoot, 'entry.js');
    writeFileSync(
      entry,
      `import { value } from ${JSON.stringify(specifier)}; export default value;`,
    );
    return entry;
  }

  async function run(entry: string) {
    const { stdout } = await execFileAsync(
      process.execPath,
      [
        '--input-type=module',
        '-e',
        `try { console.log(JSON.stringify({ value: (await import(${JSON.stringify(pathToFileURL(entry).href)})).default })); } catch (error) { console.log(JSON.stringify({ code: error.code })); }`,
      ],
      { cwd: projectRoot },
    );
    return JSON.parse(stdout.trim());
  }

  const cases: {
    name: string;
    imports: Record<string, unknown>;
    specifier?: string;
    expected: object;
    removeSources?: string;
  }[] = [
    {
      name: 'exact beats an earlier broad pattern',
      imports: { '#lib/*': './general/*', '#lib/task.js': './exact/task.js' },
      expected: { value: 'exact' },
      removeSources: 'exact',
    },
    {
      name: 'longest prefix beats an earlier broad pattern',
      imports: { '#lib/*': './general/*', '#lib/special/*': './special/*' },
      specifier: '#lib/special/task.js',
      expected: { value: 'specific' },
      removeSources: 'special',
    },
    {
      name: 'longest suffix shadows broad even when its pattern shape is delegated',
      imports: { '#lib/*': './general/*', '#lib/*.js': './suffix/*.js' },
      expected: { value: 'suffix' },
    },
    {
      name: 'null exact excludes the broad source',
      imports: { '#lib/*': './general/*', '#lib/task.js': null },
      expected: { code: 'ERR_PACKAGE_IMPORT_NOT_DEFINED' },
    },
    {
      name: 'null specific pattern excludes the broad source',
      imports: { '#lib/*': './general/*', '#lib/private/*': null },
      specifier: '#lib/private/task.js',
      expected: { code: 'ERR_PACKAGE_IMPORT_NOT_DEFINED' },
    },
    {
      name: 'conditional exact remains native instead of broad fallback',
      imports: {
        '#lib/*': './general/*',
        '#lib/task.js': { node: './conditional/task.js' },
      },
      expected: { value: 'conditional' },
    },
    {
      name: 'conditional specific pattern remains native',
      imports: {
        '#lib/*': './general/*',
        '#lib/private/*': { node: './conditional/*' },
      },
      specifier: '#lib/private/task.js',
      expected: { value: 'conditional' },
    },
    {
      name: 'fixed target on a more-specific pattern remains native',
      imports: { '#lib/*': './general/*', '#lib/special/*': './fixed.js' },
      specifier: '#lib/special/task.js',
      expected: { value: 'fixed' },
    },
    {
      name: 'bare package target shadows broad local sources without bundling the package',
      imports: { '#lib/*': './general/*', '#lib/task.js': 'worker-external' },
      expected: { value: 'package' },
    },
    {
      name: 'array selection shadows broad local sources and remains native',
      imports: {
        '#lib/*': './general/*',
        '#lib/task.js': ['./conditional/task.js'],
      },
      expected: { value: 'conditional' },
    },
    {
      name: 'dynamic node_modules subpath remains a native refusal',
      imports: { '#lib/*': './general/*' },
      specifier: '#lib/node_modules/task.js',
      expected: { code: 'ERR_INVALID_MODULE_SPECIFIER' },
    },
    {
      name: 'invalid exact target cannot expose broad source',
      imports: { '#lib/*': './general/*', '#lib/task.js': 42 },
      expected: { code: 'ERR_INVALID_PACKAGE_TARGET' },
    },
    {
      name: 'outside-project exact target cannot expose broad source',
      imports: { '#lib/*': './general/*', '#lib/task.js': './../outside.js' },
      expected: { code: 'ERR_INVALID_PACKAGE_TARGET' },
    },
    {
      name: 'node_modules exact target cannot expose broad source',
      imports: {
        '#lib/*': './general/*',
        '#lib/task.js': './node_modules/fake/task.js',
      },
      expected: { code: 'ERR_INVALID_PACKAGE_TARGET' },
    },
    {
      name: 'invalid dynamic traversal remains a native refusal',
      imports: { '#lib/*': './general/*' },
      specifier: '#lib/../task.js',
      expected: { code: 'ERR_INVALID_MODULE_SPECIFIER' },
    },
  ];

  it.each(cases)('$name', async ({
    imports,
    specifier,
    expected,
    removeSources,
  }) => {
    const entry = await fixture(imports, specifier);
    const native = await run(entry);
    expect(native).toEqual(expected);
    const output = await buildWorkerRegistration({
      projectRoot,
      registrationFile: entry,
      resolvedConfig: { mode: 'test', resolve: { alias: [] } },
    });
    if (removeSources) {
      const directory = join(projectRoot, removeSources);
      expect(existsSync(join(directory, 'task.js'))).toBe(true);
      rmSync(directory, { recursive: true });
      expect(existsSync(directory)).toBe(false);
      expect(existsSync(join(directory, 'task.js'))).toBe(false);
    }
    const worker = await run(output);
    expect(worker).toEqual(native);
    if (removeSources) {
      const selectedFile = join(projectRoot, removeSources, 'task.js');
      expect(existsSync(selectedFile)).toBe(false);
      console.log(
        'SOURCE_REMOVAL_PROOF',
        JSON.stringify({
          directory: removeSources,
          selectedFileExists: existsSync(selectedFile),
          worker,
        }),
      );
    }
  });

  it('preserves an explicit local Vite alias over a package-map exclusion', async () => {
    const entry = await fixture({ '#lib/task.js': null });
    expect(await run(entry)).toEqual({
      code: 'ERR_PACKAGE_IMPORT_NOT_DEFINED',
    });
    const output = await buildWorkerRegistration({
      projectRoot,
      registrationFile: entry,
      resolvedConfig: {
        mode: 'test',
        resolve: {
          alias: [
            {
              find: '#lib/task.js',
              replacement: join(projectRoot, 'exact/task.js'),
            },
          ],
        },
      },
    });
    expect(await run(output)).toEqual({ value: 'exact' });
  });
});
