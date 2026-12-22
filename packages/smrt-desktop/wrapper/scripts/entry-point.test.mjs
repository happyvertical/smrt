// pnpm installs this package behind symlinks. A release check that does
// nothing there and exits 0 looks like a pass (smrt#6422).
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, symlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { after, test } from 'node:test';
import { fileURLToPath } from 'node:url';

const scripts = dirname(fileURLToPath(import.meta.url));
const root = mkdtempSync(join(tmpdir(), 'smrt-entry-'));
after(() => rmSync(root, { recursive: true, force: true }));
// What pnpm does: a link to the directory. A junction needs no Windows privilege.
symlinkSync(scripts, join(root, 'linked'), 'junction');

// Each refuses to run without arguments, in its own words.
const refusals = {
  'release-preflight.mjs': /release preflight/,
  'release-feed.mjs': /release feed/,
  'release-environment.mjs': /release environment/,
  'launch-smoke.mjs': /^launch-smoke: /m,
};

for (const [script, refusal] of Object.entries(refusals)) {
  const refuses = (path) => {
    const { status, stdout, stderr } = spawnSync(process.execPath, [path], { encoding: 'utf8' });
    assert.match(`${stdout}${stderr}`, refusal);
    assert.notEqual(status, 0);
  };
  test(`${script} runs when called directly`, () => refuses(join(scripts, script)));
  test(`${script} runs through a symlinked package directory`, () => refuses(join(root, 'linked', script)));
  test(`${script} runs through a symlink to the file`, { skip: process.platform === 'win32' }, () => {
    symlinkSync(join(scripts, script), join(root, script));
    refuses(join(root, script));
  });
  test(`${script} does nothing when imported`, () => {
    const { status, stdout } = spawnSync(
      process.execPath,
      ['--input-type=module', '-e', `await import(${JSON.stringify(new URL(script, import.meta.url).href)}); console.log('imported')`, 'not-a-file'],
      { encoding: 'utf8' },
    );
    assert.deepEqual([status, stdout], [0, 'imported\n']);
  });
}
