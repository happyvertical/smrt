// Builds an APK with the tool as npm delivers it. `pnpm test:packed`; needs the
// Android SDK and NDK, and downloads Node for Android once.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import {
  mkdirSync,
  mkdtempSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const PACKAGE = join(dirname(fileURLToPath(import.meta.url)), '..');
const dir = mkdtempSync(join(tmpdir(), 'smrt-android-packed-'));
const run = (command, args, options) =>
  execFileSync(command, args, { encoding: 'utf8', ...options });
const put = (path, content) => {
  mkdirSync(dirname(join(dir, path)), { recursive: true });
  writeFileSync(join(dir, path), content);
};

try {
  const [{ filename, files }] = JSON.parse(
    run('npm', ['pack', '--json', '--pack-destination', dir], {
      cwd: PACKAGE,
    }),
  );
  assert.ok(
    files.every(({ path }) => !/^project\/(?:.*\/)?(?:\.gradle|\.kotlin|build|local\.properties|product\.properties)(?:\/|$)/.test(path)),
    'Gradle outputs and local toolchain settings must stay out of the npm artifact',
  );
  run('tar', ['xzf', join(dir, filename), '-C', dir]);
  put('package/device-client-smoke.mjs', `
    import assert from 'node:assert/strict';
    import { connectNativeDevice } from '@happyvertical/smrt-android/media';
    import { createNativeUploads, uploadProgress } from '@happyvertical/smrt-android/uploads';
    await assert.rejects(connectNativeDevice().request('files.pick'), { code: 'unsupported' });
    const uploads = createNativeUploads(async (method) => {
      assert.equal(method, 'uploads.list');
      return { uploads: [] };
    });
    assert.deepEqual(await uploads.list(), []);
    assert.equal(uploadProgress({ state: 'sending', sizeBytes: 10, bytesSent: 5 }), 0.5);
  `);
  run(process.execPath, [join(dir, 'package/device-client-smoke.mjs')]);
  // The release publishes with pnpm, which drops these bits; npm keeps them.
  run('chmod', ['-R', 'a-x,a+X', join(dir, 'package/project')]);
  run('chmod', ['a-x', join(dir, 'package/project/gradlew')]);
  // npm installs its dependencies beside it; here they are the workspace's.
  symlinkSync(join(PACKAGE, 'node_modules'), join(dir, 'package/node_modules'));

  put('desktop/package.json', '{"version":"0.1.0"}');
  put(
    'android/smrt-android.json',
    JSON.stringify({
      version: 1,
      app: '../desktop',
      applicationId: 'com.example.packed',
      icon: 'icon.png',
      iconBackground: '#ffffff',
      computer: true,
    }),
  );
  put(
    'android/icon.png',
    Buffer.from(
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
      'base64',
    ),
  );
  put(
    'bundle/resources/sidecar-manifest.json',
    JSON.stringify({
      version: 1,
      args: ['app/build/index.js'],
      healthRoute: '/health',
      ownerClaimRoute: '/claim',
      dataDirectory: 'runtime',
      env: { SMRT_APP_SHELL_NAME: 'Packed' },
    }),
  );
  put('bundle/resources/app/build/index.js', 'export {};');
  put('bundle/resources/licenses/LICENSE', 'MIT');
  const addon = 'bundle/resources/app/node_modules/@img/sharp-linux-arm64';
  put(`${addon}/package.json`, '{"os":["linux"]}');
  put(`${addon}/lib/sharp.node`, '\x7fELF');

  run(
    process.execPath,
    [
      join(dir, 'package/bin/smrt-android.mjs'),
      'build',
      '--config',
      join(dir, 'android'),
      '--bundle',
      join(dir, 'bundle'),
      '--out',
      join(dir, 'out'),
    ],
    { stdio: 'inherit' },
  );
  const apk = join(dir, 'out/com.example.packed.dev-0.1.0.apk');
  const entries = run('unzip', ['-Z1', apk]).split('\n');
  for (const name of [
    'assets/server.zip',
    'assets/computer/launch.mjs',
    'assets/computer/computer.mjs',
    'lib/arm64-v8a/libnode.so',
  ])
    assert.ok(entries.includes(name), `${name} is missing from the APK`);
  run('unzip', ['-q', apk, 'assets/server.zip', '-d', dir]);
  assert.deepEqual(
    run('unzip', ['-Z1', join(dir, 'assets/server.zip')]).trim().split('\n').sort(),
    ['app/build/index.js', 'launch.mjs', 'licenses/LICENSE'],
  );
  process.stdout.write('The packed tool builds an APK.\n');
} finally {
  rmSync(dir, { recursive: true, force: true });
}
