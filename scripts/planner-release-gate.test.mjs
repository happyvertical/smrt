import assert from 'node:assert/strict';
import test from 'node:test';
import { cookbookApplyArgs, parseArgs, runChecks, withOverrides } from './planner-release-gate.mjs';

const tarballs = new Map([
  ['@happyvertical/smrt-ui', 'file:/packs/happyvertical-smrt-ui-1.0.0.tgz'],
  ['@happyvertical/smrt-core', 'file:/packs/happyvertical-smrt-core-1.0.0.tgz'],
]);

test('appends sorted tarball overrides to a workspace file', () => {
  assert.equal(
    withOverrides('allowBuilds:\n  esbuild: true', tarballs),
    "allowBuilds:\n  esbuild: true\noverrides:\n  '@happyvertical/smrt-core': 'file:/packs/happyvertical-smrt-core-1.0.0.tgz'\n  '@happyvertical/smrt-ui': 'file:/packs/happyvertical-smrt-ui-1.0.0.tgz'\n",
  );
});

test('extends an existing overrides block instead of adding a second key', () => {
  const out = withOverrides("overrides:\n  left-pad: 1.3.0\n", tarballs);
  assert.equal(out.match(/^overrides:/gm).length, 1);
  assert.match(out, /left-pad: 1\.3\.0/);
  assert.match(out, /'@happyvertical\/smrt-ui': 'file:/);
});

test('retries a failing check once and reports a pass on retry as flaky', () => {
  let calls = 0;
  const flakyCheck = { owner: 'planner', name: 'flaky', run: () => { calls += 1; if (calls === 1) throw new Error('boom'); } };
  const broken = { owner: 'framework', name: 'broken', run: () => { throw new Error('always'); } };
  const lines = [];
  const result = runChecks([flakyCheck, broken], { log: (line) => lines.push(line) });
  assert.equal(calls, 2);
  assert.deepEqual(result.flaky.map((c) => c.name), ['flaky']);
  assert.deepEqual(result.failed.map((c) => c.name), ['broken']);
  assert.ok(lines.some((line) => line.includes('[FRAMEWORK] broken (attempt 2/2)')));
});

test('requires a packs directory and a known owner filter', () => {
  assert.throws(() => parseArgs([]), /--packs/);
  assert.throws(() => parseArgs(['--packs', 'x', '--only', 'docs']), /--only/);
  assert.deepEqual(parseArgs(['--packs=x', '--cookbook', 'roaster']), {
    packs: 'x',
    cookbook: 'roaster',
    template: undefined,
    only: undefined,
  });
});

test('a failing check may re-attribute itself after its control run', () => {
  const app = { owner: 'framework', name: 'app', run: () => { throw new Error('build failed'); }, classify: () => 'upstream' };
  const result = runChecks([app], { log: () => {} });
  assert.equal(result.failed[0].owner, 'upstream');
  assert.equal(result.failed[0].name, 'app');
});


test('default release and published-control applies use their own CLI canonical template', () => {
  const base = { file: '/tmp/bakery.json', dir: '/tmp/app-bakery' };
  assert.deepEqual(cookbookApplyArgs(base), [
    'cookbook', 'apply', base.file, base.dir, '--no-install',
  ]);
  assert.deepEqual(cookbookApplyArgs({ ...base, manifests: '/release/packages' }), [
    'cookbook', 'apply', base.file, base.dir,
    '--manifests', '/release/packages', '--no-registry', '--no-install',
  ]);
});

test('explicit custom template overrides pass through unchanged for release and control', () => {
  for (const template of ['/tmp/custom template', 'https://github.com/happyvertical/smrt-start', 'github:owner/repo#ref']) {
    for (const manifests of [undefined, '/release/packages']) {
      const options = parseArgs(['--packs', '/packs', '--template', template]);
      const args = cookbookApplyArgs({ file: 'bakery.json', dir: 'app', manifests, template: options.template });
      assert.deepEqual(args.slice(-2), ['--template', template]);
      assert.equal(args.filter((arg) => arg === '--template').length, 1);
    }
  }
});
