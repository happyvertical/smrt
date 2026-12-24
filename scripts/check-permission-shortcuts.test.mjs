import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const script = fileURLToPath(new URL('./check-permission-shortcuts.mjs', import.meta.url));
const BASELINE = 'scripts/permission-shortcuts-baseline.json';
const SOURCE = 'packages/p/src/auth.ts';
const BAD = "if (adminCount > 1) throw new Error('no');\n";

function repo(t, files) {
  const root = mkdtempSync(join(tmpdir(), 'permission-shortcuts-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const write = (path, text) => {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), text);
  };
  write('scripts/.keep', '');
  for (const [path, text] of Object.entries(files)) write(path, text);
  return { root, write, baseline: () => JSON.parse(readFileSync(join(root, BASELINE), 'utf8')).findings };
}
const run = (root, ...args) =>
  spawnSync(process.execPath, [script, '--root', root, ...args], { encoding: 'utf8' });

test('a new finding warns and names the call to use', (t) => {
  const { root } = repo(t, { [SOURCE]: BAD });
  const result = run(root);
  assert.equal(result.status, 0);
  assert.match(result.stderr, /packages\/p\/src\/auth\.ts:1 \[owner-count\].*isInstallationOwner\(person/);
});

test('the baseline shrinks and never grows', (t) => {
  const { root, write, baseline } = repo(t, { [SOURCE]: BAD });
  assert.equal(run(root, '--init').status, 0);
  assert.equal(Object.keys(baseline()).length, 1);
  assert.notEqual(run(root, '--init').status, 0);

  write(SOURCE, BAD + BAD);
  assert.match(run(root, '--prune').stderr, /auth\.ts:2/);
  assert.deepEqual(Object.values(baseline()), [1]);

  write(SOURCE, 'export {};\n');
  assert.match(run(root).stderr, /fixed, still in the baseline/);
  run(root, '--prune');
  assert.deepEqual(baseline(), {});
});

test('--against fails when the baseline grew', (t) => {
  const { root, write } = repo(t, { [BASELINE]: '{"findings":{"a":1}}' });
  const git = (...args) =>
    assert.equal(
      spawnSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.com', '-c', 'commit.gpgsign=false', ...args], { cwd: root }).status,
      0,
    );
  git('init', '-q');
  git('add', BASELINE);
  git('commit', '-qm', 'base');
  assert.equal(run(root, '--against', 'HEAD').status, 0);
  write(BASELINE, '{"findings":{"a":1,"b":1}}');
  const grown = run(root, '--against', 'HEAD');
  assert.equal(grown.status, 1);
  assert.match(grown.stderr, /Baseline grew: b/);
  write(BASELINE, '{"findings":{}}');
  assert.equal(run(root, '--against', 'HEAD').status, 0);
});
