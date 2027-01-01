// A report worker ships its own JavaScript and needs only Node and LICENSE.
// Run this file from a consumer with the three public packages installed.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtemp, readdir, readFile, realpath, rm } from 'node:fs/promises';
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
const sha256 = async (path) =>
  createHash('sha256').update(await readFile(path)).digest('hex');
const linuxSources = new Map();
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

      const options = { target, version, outDir, cacheDir: resolve(cache) };
      const runtime = await acquireNodeRuntime({
        ...options,
        offline: mode === '--offline',
      });
      const executable = platform === windows ? 'node.exe' : 'node';
      assert.equal(runtime.executable, join(outDir, executable));
      assert.equal(runtime.license, join(outDir, 'LICENSE'));
      assert.deepEqual((await readdir(outDir)).sort(), ['LICENSE', executable]);
      const { pin, distFile, archiveSha256, binarySha256, licenseSource } =
        runtime.provenance;
      assert.equal(pin.verification, 'gpg-verified');
      assert.equal(
        pin.source,
        `https://nodejs.org/dist/v${version}/SHASUMS256.txt`,
      );
      assert.match(pin.shasumsSha256, /^[a-f0-9]{64}$/);
      assert.ok(pin.signerFingerprints.length);
      const arch = target.startsWith('aarch64-') ? 'arm64' : 'x64';
      const os = platform === linux ? 'linux' : 'darwin';
      assert.equal(
        distFile,
        platform === windows
          ? `win-${arch}/node.exe`
          : `node-v${version}-${os}-${arch}.tar.gz`,
      );
      assert.equal(
        archiveSha256,
        await sha256(join(options.cacheDir, version, distFile.replace('/', '-'))),
      );
      assert.equal(binarySha256, await sha256(runtime.executable));
      const source = { distFile, archiveSha256 };
      if (platform === linux) linuxSources.set(arch, source);
      assert.deepEqual(
        licenseSource,
        platform === windows ? linuxSources.get(arch) : source,
      );
      const license = await readFile(runtime.license, 'utf8');
      assert.match(license, /Node\.js/);
      referenceLicense ??= license;
      assert.equal(license, referenceLicense);
      if (mode !== '--offline') {
        await rm(outDir, { recursive: true });
        const cached = await acquireNodeRuntime({ ...options, offline: true });
        assert.deepEqual(cached.provenance, runtime.provenance);
      }
      console.log(
        `Verified Node ${runtime.version} and LICENSE provenance for ${runtime.target}`,
      );
      await rm(outDir, { recursive: true });
    }
  }
} finally {
  await rm(directory, { recursive: true, force: true });
}
