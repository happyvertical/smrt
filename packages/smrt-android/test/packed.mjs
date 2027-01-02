// Builds an APK with the tool as npm delivers it. `pnpm test:packed`; needs the
// Android SDK and NDK, and downloads Node for Android once.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import {
  mkdirSync,
  mkdtempSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { inspectManifest } from './apk-manifest.mjs';

const PACKAGE = join(dirname(fileURLToPath(import.meta.url)), '..');
const dir = mkdtempSync(join(tmpdir(), 'smrt-android-packed-'));
const run = (command, args, options) =>
  execFileSync(command, args, { encoding: 'utf8', ...options });
function dexContents(apk, entries) {
  const files = entries.filter((name) => /^classes\d*\.dex$/.test(name));
  assert.ok(files.length > 0, 'APK has no executable classes');
  return run('unzip', ['-p', apk, ...files], { encoding: 'latin1', maxBuffer: 96_000_000 });
}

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
    files.every(({ path }) => !/^(?:cloud|project)\/(?:.*\/)?(?:\.gradle|\.kotlin|build|local\.properties|product\.properties)(?:\/|$)/.test(path)),
    'Gradle outputs and local toolchain settings must stay out of the npm artifact',
  );
  run('tar', ['xzf', join(dir, filename), '-C', dir]);
  put('package/device-client-smoke.mjs', `
    import assert from 'node:assert/strict';
    import { connectNativeDevice } from '@happyvertical/smrt-android/media';
    import { createServerApi } from '@happyvertical/smrt-android/server';
    import { createPairedApi } from '@happyvertical/smrt-android/paired';
    import { createNativeAuth } from '@happyvertical/smrt-android/auth';
    import { createNativeUpdates } from '@happyvertical/smrt-android/updates';
    import { createNativeUploads, uploadProgress } from '@happyvertical/smrt-android/uploads';
    await assert.rejects(connectNativeDevice().request('files.pick'), { code: 'unsupported' });
    assert.equal(await createServerApi().available(), false);
    const serverId = crypto.randomUUID();
    const pin = { origin: 'https://example.test', installation: 'example' };
    const servers = createServerApi(async (method, params) => {
      assert.equal(method, 'server.confirm');
      assert.equal(params.origin, pin.origin);
      return { serverId };
    });
    assert.deepEqual(await servers.confirm(pin), { ...pin, serverId });
    assert.equal(await createPairedApi().available(), false);
    const paired = createPairedApi(async (method, params) => {
      assert.equal(method, 'paired.request');
      assert.equal(params.path, '/api/mobile/session');
      return { status: 401, headers: { 'x-smrt-phone-pairing': 'none' }, body: '' };
    });
    const reply = await paired.request({ pairingId: crypto.randomUUID(), pin: 'A'.repeat(43) }, '/api/mobile/session');
    assert.equal(reply.headers.get('X-Smrt-Phone-Pairing'), 'none');
    await assert.rejects(createNativeAuth().status(), { code: 'unsupported' });
    await assert.rejects(createNativeUpdates().check(), { code: 'unsupported' });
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
  inspectManifest(apk, {
    appId: 'com.example.packed.dev', version: '0.1.0', code: 1000, debug: true,
  });
  const entries = run('unzip', ['-Z1', apk]).split('\n');
  for (const name of [
    'assets/server.zip',
    'assets/computer/launch.mjs',
    'assets/computer/computer.mjs',
    'assets/computer/computer.mjs.licenses.txt',
    'lib/arm64-v8a/libnode.so',
  ])
    assert.ok(entries.includes(name), `${name} is missing from the APK`);
  const local = dexContents(apk, entries);
  for (const activity of ['HostActivity', 'ComputerActivity']) {
    assert.ok(local.includes(`Lcom/happyvertical/smrt/androidhost/${activity};`), `missing ${activity}`);
  }
  assert.ok(!local.includes('Lcom/happyvertical/smrt/androidcloud/'), 'cloud code in local APK');
  run('unzip', ['-q', apk, 'assets/server.zip', '-d', dir]);
  assert.deepEqual(
    run('unzip', ['-Z1', join(dir, 'assets/server.zip')]).trim().split('\n').sort(),
    ['app/build/index.js', 'launch.mjs', 'licenses/LICENSE'],
  );
  // Reuse the output folder deliberately. A hosted build must never inherit
  // the local assets, paired proxy or native libraries from the previous APK.
  put('desktop/package.json', JSON.stringify({ version: '0.1.0', name: 'Hosted' }));
  const callback = 'https://cloud.example.com/return';
  put('android/smrt-android.json', JSON.stringify({
    version: 1,
    app: '../desktop',
    applicationId: 'com.example.hosted',
    icon: 'icon.png',
    iconBackground: '#ffffff',
    cloud: {
      home: 'https://cloud.example.com/',
      signIn: 'https://cloud.example.com/start',
      authorization: 'https://identity.example.com/authorize',
      callback,
    },
  }));
  run(
    process.execPath,
    [
      join(dir, 'package/bin/smrt-android.mjs'),
      'build', '--config', join(dir, 'android'), '--out', join(dir, 'out'),
    ],
    { stdio: 'inherit' },
  );
  const hosted = join(dir, 'out/com.example.hosted.dev-0.1.0.apk');
  inspectManifest(hosted, {
    appId: 'com.example.hosted.dev', version: '0.1.0', code: 1000, debug: true,
  });
  const contents = run('unzip', ['-Z1', hosted]).split('\n');
  assert.ok(!contents.some((name) => /^(lib|assets)\//.test(name)), 'unexpected hosted payload');
  const dex = dexContents(hosted, contents);
  assert.ok(dex.includes('Lcom/happyvertical/smrt/androidcloud/CloudActivity;'), 'missing CloudActivity');
  // A short ASCII DEX string has a one-byte length and a trailing NUL.
  // A URL embedded in a longer string must not satisfy the assertion.
  const literal = String.fromCharCode(callback.length) + callback + '\0';
  assert.ok(dex.includes(literal), 'missing exact hosted callback literal');
  assert.ok(!dex.includes('Lcom/happyvertical/smrt/androidhost/'), 'local code in hosted APK');
  process.stdout.write('The packed tool builds local, paired and hosted Android shells.\n');
} finally {
  rmSync(dir, { recursive: true, force: true });
}
