import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import {
  cpSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';

function createFixture(t) {
  const root = mkdtempSync(join(tmpdir(), 'smrt-template-versions-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  cpSync(
    fileURLToPath(new URL('../node_modules/yaml', import.meta.url)),
    join(root, 'node_modules/yaml'),
    { recursive: true, dereference: true },
  );
  mkdirSync(join(root, 'scripts'));
  mkdirSync(join(root, 'packages/core'), { recursive: true });
  mkdirSync(join(root, 'packages/template-sveltekit/template'), { recursive: true });
  mkdirSync(join(root, 'packages/template-sveltekit/mcp-apps-template'));

  const script = join(root, 'scripts/sync-template-versions.mjs');
  cpSync(new URL('./sync-template-versions.mjs', import.meta.url), script);
  const version = '0.80.12';
  writeFileSync(join(root, 'packages/core/package.json'), JSON.stringify({ version }));

  const template = join(root, 'packages/template-sveltekit');
  return {
    script,
    version,
    manifest: join(template, 'template/package.json'),
    config: join(template, 'template.config.js'),
    optional: join(template, 'mcp-apps-template/package.dependencies.json'),
    setSqlRange(range) {
      writeFileSync(
        join(root, 'pnpm-workspace.yaml'),
        `catalog:
  '@happyvertical/sql': "${range}" # Workspace SDK range
`,
      );
    },
  };
}

test('release sync covers optional MCP Apps pins, future releases, check and idempotence', (t) => {
  const { script, version, manifest, optional, setSqlRange } = createFixture(t);
  setSqlRange('^0.126.5');
  writeFileSync(manifest, JSON.stringify({ dependencies: { '@happyvertical/smrt-core': `^${version}` } }));
  writeFileSync(optional, JSON.stringify({ '@happyvertical/smrt-app-mcp': '^0.0.1', '@happyvertical/smrt-mcp-openai': '^0.0.1' }));
  assert.equal(spawnSync(process.execPath, [script, '--check']).status, 1);
  for (const next of [version, '999.1.2']) {
    execFileSync(process.execPath, [script, next]);
    assert.deepEqual(JSON.parse(readFileSync(optional, 'utf8')), { '@happyvertical/smrt-app-mcp': `^${next}`, '@happyvertical/smrt-mcp-openai': `^${next}` });
    const bytes = readFileSync(optional, 'utf8');
    execFileSync(process.execPath, [script, next, '--check']);
    execFileSync(process.execPath, [script, next]);
    assert.equal(readFileSync(optional, 'utf8'), bytes);
    assert.equal(JSON.parse(readFileSync(manifest, 'utf8')).dependencies['@happyvertical/smrt-core'], `^${next}`);
  }
});

test('release sync checks and writes both SQL pins from the workspace catalog', (t) => {
  const { script, version, manifest, config, setSqlRange } = createFixture(t);
  const staleRange = '0.124.3';
  const originalManifest = JSON.stringify({
    dependencies: {
      '@happyvertical/smrt-core': `^${version}`,
      '@happyvertical/sql': staleRange,
      '@happyvertical/files': '^0.5.0',
    },
  });
  const originalConfig = `export default { dependencies: {
    '@happyvertical/smrt-core': '^${version}',
    "@happyvertical/sql": "${staleRange}",
    '@happyvertical/files': '^0.5.0',
  } };`;
  writeFileSync(manifest, originalManifest);
  writeFileSync(config, originalConfig);
  setSqlRange('^0.126.5');

  const check = spawnSync(process.execPath, [script, '--check'], { encoding: 'utf8' });
  assert.equal(check.status, 1, check.stdout);
  assert.match(check.stderr, /template[\\/]package\.json: .*@happyvertical\/sql/);
  assert.match(check.stderr, /template\.config\.js: .*@happyvertical\/sql/);
  assert.equal(readFileSync(manifest, 'utf8'), originalManifest);
  assert.equal(readFileSync(config, 'utf8'), originalConfig);

  const release = '999.1.2';
  setSqlRange('^0.127.4');
  execFileSync(process.execPath, [script, release]);
  assert.deepEqual(JSON.parse(readFileSync(manifest, 'utf8')).dependencies, {
    '@happyvertical/smrt-core': `^${release}`,
    '@happyvertical/sql': '^0.127.4',
    '@happyvertical/files': '^0.5.0',
  });
  assert.equal(
    readFileSync(config, 'utf8'),
    originalConfig.replace(`^${version}`, `^${release}`).replace(staleRange, '^0.127.4'),
  );
  execFileSync(process.execPath, [script, release, '--check']);
});

test('checked-in template pins match the current release and workspace catalog', () => {
  execFileSync(process.execPath, [
    fileURLToPath(new URL('./sync-template-versions.mjs', import.meta.url)),
    '--check',
  ]);
});
