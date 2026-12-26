import {
  mkdirSync,
  mkdtempSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { createServer } from 'vite';
import { afterEach, beforeEach, expect, it } from 'vitest';
import {
  discoverInstalledPlaygrounds,
  discoverPlaygroundTargets,
  importPlaygroundModule,
} from '../discovery.js';
import {
  smrtPlaygroundVitePlugin,
  VIRTUAL_PLAYGROUND_MODULE_ID,
} from '../vite.js';

let root: string;

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'smrt-playground-consumer-'));
});

afterEach(() => {
  rmSync(root, { recursive: true, force: true });
});

function writeFixture(path: string, contents: string) {
  const fullPath = join(root, path);
  mkdirSync(dirname(fullPath), { recursive: true });
  writeFileSync(fullPath, contents);
}

function installFixture(
  name: string,
  exports: Record<string, unknown>,
  files: Record<string, string> = {},
  consumer = '.',
) {
  const modules = join(consumer, 'node_modules');
  const path = join(modules, name);
  const store = join(
    modules,
    '.pnpm',
    name.replace('/', '+'),
    'node_modules',
    name,
  );
  writeFixture(join(store, 'package.json'), JSON.stringify({ name, exports }));
  for (const [file, source] of Object.entries(files)) {
    writeFixture(join(store, file), source);
  }
  mkdirSync(join(root, dirname(path)), { recursive: true });
  symlinkSync(resolve(root, store), join(root, path), 'junction');
}

it('discovers exact opt-ins from installed direct dependencies once in name order', async () => {
  writeFixture(
    'package.json',
    JSON.stringify({
      dependencies: {
        'wildcard-ui': '*',
        '@vendor/ui': '*',
        'plain-ui': '*',
        unrelated: '*',
        '@happyvertical/smrt-playground': '*',
        'disabled-ui': '*',
        'types-only-ui': '*',
      },
      devDependencies: { '@happyvertical/smrt-legacy': '*', '@vendor/ui': '*' },
      optionalDependencies: { 'optional-ui': '*', 'missing-optional': '*' },
      peerDependencies: { 'missing-peer': '*', 'plain-ui': '*' },
    }),
  );
  const optIn = { './playground': './playground.mjs' };
  installFixture('@vendor/ui', {
    './playground': { browser: './browser.mjs' },
  });
  installFixture('plain-ui', optIn);
  installFixture('@happyvertical/smrt-legacy', optIn);
  installFixture('optional-ui', optIn);
  installFixture('@happyvertical/smrt-playground', optIn);
  installFixture('wildcard-ui', { './*': './*.mjs' });
  installFixture('disabled-ui', { './playground': null, './*': './*.mjs' });
  installFixture('types-only-ui', {
    './playground': {
      import: { types: './playground.d.ts' },
      'types@>=5': './index.d.ts',
    },
  });
  installFixture(
    'unrelated',
    { '.': './index.mjs', './playground/internal': './internal.mjs' },
    {
      'index.mjs':
        'throw new Error("Discovery must not load the package root");',
    },
  );
  installFixture('undeclared-ui', optIn);

  expect(await discoverInstalledPlaygrounds(root)).toEqual(
    ['@happyvertical/smrt-legacy', '@vendor/ui', 'optional-ui', 'plain-ui'].map(
      (packageName) => ({
        packageName,
        importSpecifier: `${packageName}/playground`,
      }),
    ),
  );
});

it('loads the consumer-specific ESM export through an array of export targets', async () => {
  const name = '@vendor/ui';
  const exports = {
    '.': './index.mjs',
    './playground': [
      { browser: './browser.mjs' },
      {
        require: './require.cjs',
        import: './node.mjs',
        default: './default.mjs',
      },
    ],
  };
  for (const consumer of ['first', 'second']) {
    writeFixture(
      join(consumer, 'package.json'),
      JSON.stringify({ dependencies: { [name]: '*' } }),
    );
    installFixture(
      name,
      exports,
      {
        'index.mjs': 'throw new Error("Must load the playground export");',
        'node.mjs': `export default {packageName: '${name}', entries: [{id: '${consumer}', title: 'Fixture'}]};`,
        'require.cjs': 'throw new Error("Must use ESM resolution conditions");',
      },
      consumer,
    );

    const projectRoot = join(root, consumer);
    expect(
      await importPlaygroundModule(`${name}/playground`, projectRoot),
    ).toMatchObject([{ packageName: name, entries: [{ id: consumer }] }]);
  }
});

it('keeps the Vite registry usable when a dependency has no export for an environment', async () => {
  writeFixture(
    'package.json',
    JSON.stringify({ dependencies: { 'browser-ui': '*', 'require-ui': '*' } }),
  );
  installFixture(
    'browser-ui',
    { './playground': { browser: './preview.mjs' } },
    {
      'preview.mjs': `export default { packageName: 'browser-ui', entries: [] };`,
    },
  );
  installFixture('require-ui', {
    './playground': { require: './preview.cjs' },
  });
  writeFixture(
    'src/playground.ts',
    `export default { packageName: 'local-app', entries: [] };`,
  );

  const server = await createServer({
    root,
    configFile: false,
    logLevel: 'silent',
    plugins: [smrtPlaygroundVitePlugin()],
    server: { middlewareMode: true, hmr: false },
    optimizeDeps: { noDiscovery: true },
  });
  try {
    const client = await server.transformRequest(VIRTUAL_PLAYGROUND_MODULE_ID);
    expect(client?.code).toContain('browser-ui');
    expect(client?.code).not.toContain('require-ui');
    const ssr = await server.ssrLoadModule(VIRTUAL_PLAYGROUND_MODULE_ID);
    expect(ssr.playgroundModules).toEqual([
      { packageName: 'local-app', entries: [] },
    ]);
  } finally {
    await server.close();
  }
});

it('keeps app-local source discovery and the SMRT workspace mode', async () => {
  writeFixture('src/playground.ts', 'export const modules = [];');
  expect(await discoverPlaygroundTargets(root)).toEqual([
    { source: 'app', sourcePath: join(root, 'src/playground.ts') },
  ]);

  writeFixture('pnpm-workspace.yaml', 'packages: ["packages/*"]');
  writeFixture('packages/smrt-playground/host/package.json', '{}');
  writeFixture(
    'packages/smrt-legacy/package.json',
    '{"name":"@happyvertical/smrt-legacy"}',
  );
  writeFixture(
    'packages/smrt-legacy/src/svelte/playground.ts',
    'export const modules = [];',
  );
  writeFixture(
    'packages/smrt-legacy/dist/playground.js',
    'export const modules = [];',
  );

  expect(await discoverPlaygroundTargets(root)).toEqual([
    {
      packageName: '@happyvertical/smrt-legacy',
      source: 'workspace',
      sourcePath: join(root, 'packages/smrt-legacy/src/svelte/playground.ts'),
      runtimePath: join(root, 'packages/smrt-legacy/dist/playground.js'),
    },
  ]);
});
