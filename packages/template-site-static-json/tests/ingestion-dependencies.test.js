import assert from 'node:assert/strict';
import { readFile, readdir } from 'node:fs/promises';
import { spawnSync } from 'node:child_process';
import { test } from 'node:test';
import config from '../template.config.js';
const template = new URL('../template/', import.meta.url);

test('reader composes release-aligned SMRT packages with the supported SvelteKit 3 toolchain', async () => {
  const packages = {
    '@happyvertical/smrt-core': 'core',
    '@happyvertical/smrt-config': 'config',
    '@happyvertical/smrt-ui': 'smrt-ui',
    '@happyvertical/smrt-content': 'content',
    '@happyvertical/smrt-events': 'events',
    '@happyvertical/smrt-places': 'places',
    '@happyvertical/smrt-profiles': 'profiles',
  };
  const templatePackage = JSON.parse(
    await readFile(new URL('../package.json', import.meta.url), 'utf8'),
  );
  const workspaceDependencies = {
    ...templatePackage.dependencies,
    ...templatePackage.devDependencies,
    ...templatePackage.peerDependencies,
  };
  assert.deepEqual(Object.keys(config.dependencies).sort(), Object.keys(packages).sort());
  for (const [name, directory] of Object.entries(packages)) {
    assert.match(workspaceDependencies[name] ?? '', /^workspace:/, name);
    const manifest = JSON.parse(await readFile(new URL(`../../${directory}/package.json`, import.meta.url), 'utf8'));
    assert.equal(config.dependencies[name], `^${manifest.version}`, name);
  }
  for (const [name, supportedMajor] of Object.entries({
    '@sveltejs/kit': 3, '@sveltejs/vite-plugin-svelte': 7, svelte: 5, vite: 8,
  })) {
    const major = config.devDependencies[name]?.match(/^\^(\d+)\./)?.[1];
    assert.equal(Number(major), supportedMajor, name);
  }
});

test('JSON reader scaffold does not require optional ingestion SDKs', async () => {
  for (const name of ['@happyvertical/caelus', '@happyvertical/praeco']) {
    assert.equal(config.dependencies[name], undefined);
    assert.equal(config.devDependencies[name], undefined);
  }
  async function inspect(directory) {
    for (const entry of await readdir(directory, { withFileTypes: true })) {
      const url = new URL(entry.name + (entry.isDirectory() ? '/' : ''), directory);
      if (entry.isDirectory()) await inspect(url);
      else if (/\.(ts|js|svelte)$/.test(entry.name)) {
        const source = await readFile(url, 'utf8');
        assert.doesNotMatch(source, /(?:from\s*|import\s*\(|require\s*\()\s*['"]@happyvertical\/(?:caelus|praeco)/);
      }
    }
  }
  await inspect(template);
});

test('optional workflow placeholders retain explicit non-success behavior without SDKs', async () => {
  const pkg = JSON.parse(await readFile(new URL('package.json', template), 'utf8'));
  for (const name of ['caelus', 'praeco']) {
    const script = pkg.scripts[`workflow:${name}`];
    assert.ok(script.startsWith('node -e '));
    const code = JSON.parse(script.slice('node -e '.length));
    const result = spawnSync(process.execPath, ['-e', code], { encoding: 'utf8' });
    assert.equal(result.status, 1);
    assert.ok(result.stderr.includes(`requires @happyvertical/${name} to ship a CLI bin`));
  }
});

test('generated install policy approves only the four existing supported lifecycle packages', async () => {
  const policy = await readFile(new URL('pnpm-workspace.yaml', template), 'utf8');
  const approvals = [...policy.matchAll(/^  ([\w.-]+): true$/gm)].map((m) => m[1]).sort();
  assert.deepEqual(approvals, ['esbuild', 'onnxruntime-node', 'protobufjs', 'tesseract.js']);
  assert.doesNotMatch(policy, /ignore|dangerously|false/);
});
