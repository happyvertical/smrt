import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

const root = resolve(import.meta.dirname, '..');
const scratch = mkdtempSync(join(tmpdir(), 'smrt-kit-peer-'));
const pnpmScript = process.env.npm_execpath;
function run(args, cwd) {
  return spawnSync(pnpmScript ? process.execPath : 'pnpm', pnpmScript ? [pnpmScript, ...args] : args, { cwd, encoding: 'utf8' });
}
try {
  const packed = run(['pack', '--pack-destination', scratch], root);
  assert.equal(packed.status, 0, packed.stdout + packed.stderr);
  const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));
  const tarball = join(scratch, `happyvertical-smrt-app-runtime-${pkg.version}.tgz`);
  for (const [kit, accepted] of [['3.4.1', true], ['2.70.3', false]]) {
    const consumer = join(scratch, `kit-${kit}`);
    mkdirSync(consumer);
    writeFileSync(join(consumer, 'package.json'), JSON.stringify({
      private: true,
      dependencies: { '@happyvertical/smrt-app-runtime': `file:${tarball}`, '@sveltejs/kit': kit,
        '@sveltejs/vite-plugin-svelte': '7.3.0', vite: '8.1.6', svelte: '5.57.1', typescript: '6.0.3', '@opentelemetry/api': '1.9.1' },
    }));
    writeFileSync(join(consumer, 'pnpm-workspace.yaml'), 'strictPeerDependencies: true\nautoInstallPeers: false\n');
    const installed = run(['install', '--ignore-scripts'], consumer);
    console.log(`Kit ${kit}: exit ${installed.status}`);
    if (accepted) assert.equal(installed.status, 0, installed.stdout + installed.stderr);
    else {
      assert.notEqual(installed.status, 0, 'Kit 2 unexpectedly satisfied the packed peer');
      assert.match(installed.stdout + installed.stderr, /@sveltejs\/kit[\s\S]*3\.4\.1|3\.4\.1[\s\S]*@sveltejs\/kit/);
    }
  }
} finally { rmSync(scratch, { recursive: true, force: true }); }
