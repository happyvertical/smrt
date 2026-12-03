import assert from 'node:assert/strict';
import { readFile, readdir } from 'node:fs/promises';
import { spawnSync } from 'node:child_process';
import { test } from 'node:test';
import config from '../template.config.js';
const template = new URL('../template/', import.meta.url);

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
