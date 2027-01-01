// A report worker ships its own JavaScript and needs only Node and LICENSE.
// Run this file from a consumer with the three public packages installed.
import assert from 'node:assert/strict';
import {
  mkdtemp,
  readdir,
  readFile,
  realpath,
  rm,
  stat,
} from 'node:fs/promises';
import { join, resolve } from 'node:path';
import * as linux from '@happyvertical/smrt-linux';
import * as macos from '@happyvertical/smrt-macos';
import * as windows from '@happyvertical/smrt-windows';

const [cache, mode] = process.argv.slice(2);
const checkOnly = cache === '--check-only';
if (!cache || (mode !== undefined && mode !== '--offline')) {
  throw new Error(
    'Use --check-only or pass a cache directory and optionally --offline',
  );
}
const directory = await mkdtemp(join(await realpath('.'), 'report-worker-'));
const platforms = [linux, macos, windows];
const version = '26.12.1';
let referenceLicense;
try {
  for (const platform of platforms) {
    const { acquireNodeRuntime, supportedTargets } = platform;
    const foreign = platform === linux ? windows : linux;
    assert.ok(supportedTargets.length > 0);
    for (const target of supportedTargets) {
      const outDir = join(directory, target);
      const input = {
        version,
        target,
        outDir,
        cacheDir: join(directory, 'empty-cache'),
        offline: true,
      };
      await assert.rejects(foreign.acquireNodeRuntime(input), {
        code: 'unsupported_target',
      });
      await assert.rejects(acquireNodeRuntime({ ...input, version: '0.0.0' }), {
        code: 'unpinned_version',
      });
      await assert.rejects(
        acquireNodeRuntime({ ...input, version: '26.8.1' }),
        { code: 'node_pin_unverified' },
      );
      await assert.rejects(acquireNodeRuntime(input), {
        code: 'offline_cache_miss',
      });
      assert.deepEqual(await readdir(directory), []);
      if (checkOnly) continue;

      const runtime = await acquireNodeRuntime({
        target,
        version,
        outDir,
        cacheDir: resolve(cache),
        offline: mode === '--offline',
      });
      const executable = platform === windows ? 'node.exe' : 'node';
      assert.equal(runtime.executable, join(outDir, executable));
      assert.equal(runtime.license, join(outDir, 'LICENSE'));
      assert.deepEqual((await readdir(outDir)).sort(), ['LICENSE', executable]);
      assert.ok((await stat(runtime.executable)).size > 0);
      const license = await readFile(runtime.license, 'utf8');
      assert.match(license, /Node\.js/);
      referenceLicense ??= license;
      assert.equal(license, referenceLicense);
      console.log(
        `Verified Node ${runtime.version} and LICENSE for ${runtime.target}`,
      );
      await rm(outDir, { recursive: true });
    }
  }
} finally {
  await rm(directory, { recursive: true, force: true });
}
