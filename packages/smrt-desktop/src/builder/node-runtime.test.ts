import { createHash } from 'node:crypto';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { installers as linux } from '../../../smrt-linux/src/installers.js';
import { installers as macos } from '../../../smrt-macos/src/installers.js';
import { installers as windows } from '../../../smrt-windows/src/installers.js';
import {
  elf,
  machoThin,
  pe,
} from '../bundler/native/testing/native-fixtures.js';
import * as pins from '../bundler/node-pins.js';
import { nodeTreeFs } from '../bundler/paths.js';
import { nodeTarGz, tarGz } from '../testing/tar-fixtures.js';
import { createDesktopPlatform } from './platform.js';

const version = '26.12.1';
const linuxTarget = 'x86_64-unknown-linux-gnu';
const winTarget = 'x86_64-pc-windows-gnu';
const macTarget = 'aarch64-apple-darwin';
const linuxFile = `node-v${version}-linux-x64.tar.gz`;
const macFile = `node-v${version}-darwin-arm64.tar.gz`;
const winFile = 'win-x64/node.exe';
const nodeElf = elf({ type: 2, needed: ['libc.so.6'] });
const license = 'The Node.js license\n';
const { acquireNodeRuntime } = createDesktopPlatform(linux);
const acquireWindows = createDesktopPlatform(windows).acquireNodeRuntime;
const lookupPin = pins.lookupPin;

let root: string;
let cacheDir: string;
let outDir: string;
let hashes: Record<string, string>;

function cache(file: string, data: Buffer) {
  hashes[file] = createHash('sha256').update(data).digest('hex');
  const path = join(cacheDir, version, file.replace('/', '-'));
  writeFileSync(path, data);
  return path;
}

function request(target = linuxTarget) {
  return { version, target, cacheDir, outDir, offline: true };
}

beforeEach(() => {
  root = realpathSync(mkdtempSync(join(tmpdir(), 'worker-runtime-')));
  cacheDir = join(root, 'cache');
  outDir = join(root, 'worker');
  mkdirSync(join(cacheDir, version), { recursive: true });
  hashes = {};
  // Only substitute archive hashes. Real provenance, acquisition, binary
  // checks and publication run against tiny in-memory fixture distributions.
  vi.spyOn(pins, 'lookupPin').mockImplementation((v, file, table) =>
    lookupPin(
      v,
      file,
      table && table !== pins.NODE_PINS ? table : { [version]: hashes },
    ),
  );
  vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('no network')));
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  rmSync(root, { recursive: true, force: true });
});

describe('platform-scoped verified Node runtime', () => {
  it.each([
    { target: 'unsupported', release: version, code: 'unsupported_target' },
    { target: winTarget, release: version, code: 'unsupported_target' },
    { target: linuxTarget, release: '26.8.1', code: 'node_pin_unverified' },
    { target: linuxTarget, release: '1.0.0', code: 'unpinned_version' },
    { target: linuxTarget, release: 'latest', code: 'invalid_node_version' },
  ])('rejects $target / $release before acquisition', async ({
    target,
    release,
    code,
  }) => {
    const staging = vi.spyOn(nodeTreeFs, 'mkdtemp');
    const options = {
      ...request(target),
      version: release,
      offline: false,
      requireVerifiedPins: false,
      nodePinProvenance: () => pins.lookupPinProvenance(version),
    };
    await expect(acquireNodeRuntime(options)).rejects.toMatchObject({
      code,
      stage: 'node',
    });
    expect(staging).not.toHaveBeenCalled();
    expect(fetch).not.toHaveBeenCalled();
  });

  it('requires both Windows distribution pins before staging', async () => {
    cache(winFile, pe());
    const staging = vi.spyOn(nodeTreeFs, 'mkdtemp');
    await expect(acquireWindows(request(winTarget))).rejects.toMatchObject({
      code: 'unpinned_file',
    });
    expect(staging).not.toHaveBeenCalled();
    expect(fetch).not.toHaveBeenCalled();
  });

  it.each([
    {
      installers: linux,
      target: linuxTarget,
      file: linuxFile,
      platform: 'linux',
      arch: 'x64',
      binary: nodeElf,
    },
    {
      installers: macos,
      target: macTarget,
      file: macFile,
      platform: 'darwin',
      arch: 'arm64',
      binary: machoThin({ cpu: 'arm64', filetype: 2 }),
    },
    {
      installers: windows,
      target: winTarget,
      file: winFile,
      platform: 'win32',
      arch: 'x64',
      binary: pe(),
    },
    {
      installers: windows,
      target: 'aarch64-pc-windows-gnullvm',
      file: 'win-arm64/node.exe',
      platform: 'win32',
      arch: 'arm64',
      binary: pe({ machine: 'arm64' }),
    },
  ])('reports the same verified sources for fresh and cached $platform $arch', async ({
    installers,
    target,
    file,
    platform,
    arch,
    binary,
  }) => {
    const win = platform === 'win32';
    const licenseFile = win ? `node-v${version}-linux-${arch}.tar.gz` : file;
    const downloads = new Map<string, Buffer>();
    function provide(distFile: string, bytes: Buffer) {
      hashes[distFile] = createHash('sha256').update(bytes).digest('hex');
      downloads.set(`https://nodejs.org/dist/v${version}/${distFile}`, bytes);
    }
    provide(
      file,
      win ? binary : nodeTarGz(version, platform, arch, { binary, license }),
    );
    if (win) {
      provide(
        licenseFile,
        nodeTarGz(version, 'linux', arch, { binary: nodeElf, license }),
      );
    }
    vi.mocked(fetch).mockImplementation(async (url) => {
      const data = downloads.get(String(url));
      if (!data) throw new Error('unexpected Node distribution');
      return new Response(new Uint8Array(data));
    });
    const acquire = createDesktopPlatform(installers).acquireNodeRuntime;
    const fresh = await acquire({ ...request(target), offline: false });
    expect(fetch).toHaveBeenCalledTimes(downloads.size);
    // A consumer cannot change the shared release record for a later check.
    const { pin } = fresh.provenance;
    expect(Reflect.set(pin, 'verification', 'unverified')).toBe(false);
    expect(Reflect.set(pin.signerFingerprints, 0, 'tampered')).toBe(false);
    vi.mocked(fetch).mockClear();
    const offlineDir = join(root, 'offline-worker');
    const runtime = await acquire({ ...request(target), outDir: offlineDir });
    expect(runtime.provenance).toEqual(fresh.provenance);
    const name = win ? 'node.exe' : 'node';
    expect(runtime).toEqual({
      version,
      target,
      executable: join(offlineDir, name),
      license: join(offlineDir, 'LICENSE'),
      provenance: {
        pin: pins.lookupPinProvenance(version),
        distFile: file,
        archiveSha256: hashes[file],
        binarySha256: createHash('sha256').update(binary).digest('hex'),
        licenseSource: {
          distFile: licenseFile,
          archiveSha256: hashes[licenseFile],
        },
      },
    });
    for (const dir of [outDir, offlineDir]) {
      expect(readdirSync(dir).sort()).toEqual(['LICENSE', name]);
    }
    expect(readFileSync(runtime.executable)).toEqual(binary);
    expect(readFileSync(runtime.license, 'utf8')).toBe(license);
    expect(fetch).not.toHaveBeenCalled();
  });

  it.each([
    ['wrong format', pe()],
    ['wrong CPU', elf({ type: 2, machine: 'aarch64', needed: ['libc.so.6'] })],
    ['non-native file', Buffer.from('text')],
  ] as const)('rejects a digest-matching archive with %s', async (_, binary) => {
    cache(linuxFile, nodeTarGz(version, 'linux', 'x64', { binary }));
    const input = { ...request(), verifyBinary: vi.fn() };
    await expect(acquireNodeRuntime(input)).rejects.toMatchObject({
      code: 'binary_rejected',
    });
    expect(input.verifyBinary).not.toHaveBeenCalled();
    expect(readdirSync(root)).toEqual(['cache']);
  });

  it('rejects a corrupt cache hit without accepting caller pins or fetching', async () => {
    const file = cache(linuxFile, Buffer.from('pinned'));
    const corrupt = nodeTarGz(version, 'linux', 'x64', { binary: nodeElf });
    writeFileSync(file, corrupt);
    const input = {
      ...request(),
      offline: false,
      pins: {
        [version]: {
          [linuxFile]: createHash('sha256').update(corrupt).digest('hex'),
        },
      },
    };
    await expect(acquireNodeRuntime(input)).rejects.toMatchObject({
      code: 'cache_tampered',
    });
    expect(existsSync(file)).toBe(false);
    expect(fetch).not.toHaveBeenCalled();
    expect(readdirSync(root)).toEqual(['cache']);
  });

  it.each([
    'offline_cache_miss',
    'cache_tampered',
    'member_missing',
    'fetch_failed',
  ])('removes the staged Windows binary on license failure (%s)', async (code) => {
    cache(winFile, pe());
    const file = cache(linuxFile, tarGz([{ name: 'unrelated', data: 'foo' }]));
    if (code === 'cache_tampered') writeFileSync(file, 'corrupt');
    else if (code !== 'member_missing') rmSync(file);
    await expect(
      acquireWindows({
        ...request(winTarget),
        offline: code !== 'fetch_failed',
      }),
    ).rejects.toMatchObject({ code });
    expect(fetch).toHaveBeenCalledTimes(code === 'fetch_failed' ? 1 : 0);
    expect(readdirSync(root)).toEqual(['cache']);
  });

  it('preserves existing files if publication fails', async () => {
    cache(linuxFile, nodeTarGz(version, 'linux', 'x64', { binary: nodeElf }));
    mkdirSync(outDir);
    writeFileSync(join(outDir, 'node'), 'previous worker');
    await expect(acquireNodeRuntime(request())).rejects.toMatchObject({
      code: 'out_dir_not_empty',
    });
    expect(readFileSync(join(outDir, 'node'), 'utf8')).toBe('previous worker');
    expect(readdirSync(outDir)).toEqual(['node']);
    expect(readdirSync(root).sort()).toEqual(['cache', 'worker']);
  });

  it('refuses the cache inside the output before an online miss can create it', async () => {
    cache(linuxFile, nodeTarGz(version, 'linux', 'x64', { binary: nodeElf }));
    await expect(
      acquireNodeRuntime({
        ...request(),
        cacheDir: join(outDir, 'cache'),
        offline: false,
      }),
    ).rejects.toMatchObject({ code: 'invalid_path' });
    expect(fetch).not.toHaveBeenCalled();
    expect(readdirSync(root)).toEqual(['cache']);
  });
});
