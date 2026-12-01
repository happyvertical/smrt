import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { loadConfigFromFile } from 'vite';

const workspace = fileURLToPath(new URL('../', import.meta.url));
const runtimeConfig = `import { writeFileSync } from 'node:fs';
writeFileSync(new URL('./runtime-vite-loaded', import.meta.url), 'loaded');
export default {};`;

const kitApps = new Set(['app-shell', 'assets', 'chat', 'content', 'images', 'planner']);

async function flattenPlugins(options) {
  const plugins = await Promise.all((options ?? []).map(async (option) => {
    const plugin = await option;
    return Array.isArray(plugin) ? flattenPlugins(plugin) : plugin ? [plugin] : [];
  }));
  return plugins.flat();
}

async function buildSvelteConfig(name) {
  if (!kitApps.has(name)) return (await import(`../packages/${name}/svelte.config.js`)).default;
  const root = join(workspace, 'packages', name);
  assert.equal(existsSync(join(root, 'svelte.config.js')), false);
  // Load the real public Vite config, without running config/configResolved hooks
  // that generate manifests. Kit exposes these options to Svelte tooling on api.
  const cwd = process.cwd();
  process.chdir(root);
  try {
    const loaded = await loadConfigFromFile({ command: 'serve', mode: 'development' }, join(root, 'vite.config.ts'), root);
    assert.ok(loaded, `${name} Vite config must load`);
    const plugins = await flattenPlugins(loaded.config.plugins);
    const kit = plugins.find((plugin) => plugin.name === 'vite-plugin-sveltekit-setup');
    assert.ok(kit?.api?.options, `${name} must expose canonical Kit 3 compiler options`);
    return kit.api.options;
  } finally {
    process.chdir(cwd);
  }
}

for (const name of [
  'app-shell',
  'assets',
  'chat',
  'commerce',
  'content',
  'events',
  'images',
  'ingestion',
  'planner',
  'projects',
  'smrt-playground',
  'smrt-svelte',
  'smrt-workbench',
]) {
  test(`${name} checks CSS without loading runtime Vite config`, async (t) => {
    const root = mkdtempSync(join(tmpdir(), 'smrt-svelte-typecheck-'));
    t.after(() => rmSync(root, { recursive: true, force: true }));
    const marker = join(root, 'runtime-vite-loaded');
    writeFileSync(join(root, 'vite.config.mjs'), runtimeConfig);
    const build = await buildSvelteConfig(name);
    const { default: check } = await import(`../packages/${name}/svelte.config.typecheck.js`);
    const input = {
      attributes: {},
      content: '.example { color: red; }',
      filename: join(root, 'Example.svelte'),
    };
    const cwd = process.cwd();
    process.chdir(root);
    try {
      const css = await check.preprocess.style(input);
      assert.match(css.code, /color: red/);
      assert.equal(existsSync(marker), false);
      assert.deepEqual(check.compilerOptions ?? {}, build.compilerOptions ?? {});
      if (kitApps.has(name)) {
        assert.equal(check.kit, undefined);
        assert.equal(check.adapter, undefined);
      } else assert.equal(check.kit, build.kit);
      // Kit 3 also adds its warning preprocessor. Exercise every style stage,
      // retaining the proof that runtime preprocessing loads the caller config.
      for (const preprocessor of [build.preprocess].flat()) {
        if (preprocessor?.style) await preprocessor.style(input);
      }
      assert.equal(existsSync(marker), true);
    } finally {
      process.chdir(cwd);
    }
  });
}

test('a workspace-scoped Svelte check skips a sibling Vite config', (t) => {
  const packageDir = join(workspace, 'packages/users');
  const stateDir = join(packageDir, '.smrt');
  mkdirSync(stateDir, { recursive: true });
  const root = mkdtempSync(join(stateDir, 'svelte-check-scope-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));

  const caller = join(root, 'consumer');
  const sibling = join(root, 'sibling');
  mkdirSync(caller);
  mkdirSync(sibling);
  writeFileSync(join(caller, 'tsconfig.json'), JSON.stringify({
    compilerOptions: { module: 'ESNext', moduleResolution: 'Bundler', types: ['node'] },
    include: ['Consumer.svelte', '../sibling/Widget.svelte'],
  }));
  writeFileSync(join(caller, 'Consumer.svelte'), '<script>import Widget from "../sibling/Widget.svelte";</script><Widget />');
  writeFileSync(join(sibling, 'Widget.svelte'), '<span>Sibling</span>');
  writeFileSync(join(sibling, 'vite.config.mjs'), runtimeConfig);

  const require = createRequire(import.meta.url);
  const manifest = require.resolve('svelte-check/package.json', { paths: [packageDir] });
  const args = [
    '--config', join(workspace, 'scripts/svelte.config.typecheck.mjs'),
    '--tsconfig', 'tsconfig.json',
  ];
  const run = (script) =>
    spawnSync(process.execPath, [script, ...args], {
      cwd: caller,
      encoding: 'utf8',
    });

  const marker = join(sibling, 'runtime-vite-loaded');
  const local = run(join(dirname(manifest), 'bin/svelte-check'));
  assert.equal(local.status, 1, local.stdout + local.stderr);
  assert.match(local.stdout + local.stderr, /No Svelte configuration found/);
  assert.equal(existsSync(marker), true);
  rmSync(marker);
  const scoped = run(join(workspace, 'scripts/svelte-check-workspace.mjs'));
  assert.equal(scoped.status, 0, scoped.stdout + scoped.stderr);
  assert.doesNotMatch(scoped.stdout + scoped.stderr, /Cannot find type definition file/);
  assert.equal(existsSync(marker), false);
});
