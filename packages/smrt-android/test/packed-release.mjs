// Build from the packed CLI in isolation, without any signing keys or devices.
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { inspectManifest, sdkTool } from './apk-manifest.mjs';

const host = 'com.happyvertical.smrt.androidhost.';
const origin = 'https://files.example.test';
const scope = 'files:upload';
const full = {
  media: true, files: true, share: true, location: true, computer: true,
  auth: {
    authorizeUrl: 'https://login.example.test/authorize',
    tokenUrl: 'https://login.example.test/token',
    redirectUrl: 'https://app.example.test/oauth/android',
    clientId: 'example-android', scope: `profile ${scope}`,
    upload: { scope, origin },
  },
  updates: { manifestUrl: 'https://release.example.test/latest.json', apkPathPrefix: '/apks/' },
  uploads: {
    scope, createUrl: `${origin}/uploads`, statusUrl: `${origin}/uploads/{uploadId}`,
    signPartsUrl: `${origin}/uploads/{uploadId}/parts`, commitUrl: `${origin}/uploads/{uploadId}/commit`,
  },
};
const cloud = {
  home: 'https://cloud.example.test/',
  signIn: 'https://cloud.example.test/start',
  authorization: 'https://login.example.test/authorize',
  callback: 'https://cloud.example.test/return',
  emailSignIn: 'https://cloud.example.test/login/email',
};

function verifyLink(activity, callback, emailSignIn) {
  assert.equal(activity.exported, 'true');
  const links = activity['intent-filter'].filter((filter) => filter.action.some(
    ({ name }) => name === 'android.intent.action.VIEW',
  ));
  assert.equal(links.length, 1);
  assert.equal(links[0].autoVerify, 'true');
  assert.ok(links[0].category.some(({ name }) => name === 'android.intent.category.BROWSABLE'));
  const { hostname, pathname } = new URL(callback);
  const expected = [{ scheme: 'https', host: hostname, path: pathname }];
  if (emailSignIn) expected.push({ path: new URL(emailSignIn).pathname });
  assert.deepEqual(links[0].data, expected);
}

function verifyLocal(manifest, entries, capabilities, server) {
  const enabled = Boolean(capabilities.uploads);
  const computer = Boolean(capabilities.computer);
  const app = manifest.application;
  const permissions = manifest['uses-permission'].map(({ name }) => name);
  assert.ok(permissions.includes('android.permission.INTERNET'));
  assert.ok(permissions.includes('android.permission.FOREGROUND_SERVICE'));
  const adapters = capabilities.adapters ?? [];
  assert.equal(permissions.includes('android.permission.RECORD_AUDIO'), adapters.includes('speech'));
  assert.equal(permissions.includes('com.google.android.apps.aicore.service.BIND_SERVICE'), adapters.includes('nano'));
  assert.equal(entries.some((file) => file.includes('barhopper')), computer || adapters.includes('barcode'));
  for (const permission of [
    'CAMERA', 'ACCESS_COARSE_LOCATION', 'ACCESS_FINE_LOCATION', 'ACCESS_NETWORK_STATE',
    'REQUEST_INSTALL_PACKAGES', 'RUN_USER_INITIATED_JOBS', 'FOREGROUND_SERVICE_DATA_SYNC',
    'POST_NOTIFICATIONS', 'WAKE_LOCK',
  ]) {
    assert.equal(permissions.includes(`android.permission.${permission}`), enabled, permission);
  }
  for (const key of ['media', 'files', 'share', 'location', 'auth', 'updates', 'uploads']) {
    const flag = app['meta-data'].find(({ name }) => name === `com.happyvertical.smrt.android.${key}`);
    assert.equal(flag?.value ?? 'false', String(enabled), key);
  }
  for (const [suffix, name] of [
    ['photos', 'androidx.core.content.FileProvider'],
    ['share', `${host}DeviceShareProvider`],
    ['updates', `${host}SmrtUpdateFileProvider`],
  ]) {
    const provider = app.provider?.find((entry) => entry.name === name);
    assert.equal(Boolean(provider), enabled, name);
    if (provider) {
      assert.equal(provider.authorities, `${manifest.package}.${suffix}`);
      assert.equal(provider.exported, 'false');
      assert.equal(provider.grantUriPermissions, 'true');
    }
  }
  const callback = app.activity.find(({ name }) => name === `${host}AuthCallbackActivity`);
  assert.equal(Boolean(callback), enabled);
  if (callback) verifyLink(callback, full.auth.redirectUrl);
  const service = (type) => app.service.find(({ name }) => name === host + type);
  assert.equal(service('ServerService').exported, 'false');
  assert.equal(service('ComputerService').enabled ?? 'true', String(computer));
  assert.equal(service('ServerService').enabled ?? 'true', String(server));
  assert.equal(entries.includes('assets/computer/computer.mjs'), computer);
  const flag = app['meta-data'].find(({ name }) => name === 'com.happyvertical.smrt.android.computer');
  assert.equal(flag?.value ?? 'false', String(computer));
  const optional = app.activity.find(({ name }) => name === host + 'StandaloneActivity');
  assert.equal(optional.exported, 'false');
  assert.equal(optional.enabled ?? 'true', String(Boolean(capabilities.client) && server));
  const website = app.activity.find(({ name }) => name === 'com.happyvertical.smrt.androidcloud.CloudActivity');
  assert.equal(Boolean(website), Boolean(capabilities.cloud));
  const offline = app.activity.find(({ name }) => name === host + 'OfflineActivity');
  assert.equal(Boolean(offline), Boolean(website));
  if (website) {
    assert.equal(offline.exported, 'false');
    assert.equal(offline['intent-filter'], undefined);
    assert.equal(offline.process, undefined);
    verifyLink(website, cloud.callback, cloud.emailSignIn);
    assert.equal(website.process, ':cloud');
    // apkanalyzer also emits the compiled LAUNCH_SINGLE_TASK value.
    assert.ok(['singleTask', '2'].includes(website.launchMode));
    assert.equal(website['intent-filter'].length, 1);
  }
  const job = service('SmrtUploadJobService');
  const foreground = service('SmrtUploadForegroundService');
  assert.equal(Boolean(job), enabled);
  assert.equal(Boolean(foreground), enabled);
  if (enabled) {
    assert.equal(job.exported, 'false');
    assert.equal(job.permission, 'android.permission.BIND_JOB_SERVICE');
    assert.equal(foreground.exported, 'false');
    // apkanalyzer may report the compiled FOREGROUND_SERVICE_TYPE_DATA_SYNC flag.
    const type = foreground.foregroundServiceType;
    assert.ok(type === 'dataSync' || Number(type) === 1, `Expected dataSync, got ${type}`);
  }
  for (const file of ['assets/server.zip', 'assets/server.json', 'lib/arm64-v8a/libnode.so', 'lib/arm64-v8a/libsmrthost.so'])
    assert.equal(entries.includes(file), server, file);
  for (const file of ['assets/smrt-client/index.html', 'assets/smrt-client/_app/app.js'])
    assert.equal(entries.includes(file), Boolean(capabilities.client), file);
  for (const file of ['assets/uploads.json', 'assets/smrt-native-session.json'])
    assert.equal(entries.includes(file), enabled, file);
}

// The cold App Link has no phone activity to return to. Inspect the compiled
// click handler as well as the private manifest entry in the paired build.
function verifyOfflineReturn(apk) {
  const code = (activity, method) => execFileSync(sdkTool('apkanalyzer'), [
    'dex', 'code', '--class', activity, '--method', method, apk,
  ], { encoding: 'utf8' });
  const open = code('com.happyvertical.smrt.androidcloud.CloudActivity', 'openOffline()V');
  assert.ok(open.includes(host + 'OfflineActivity'));
  assert.match(open, /Intent;-><init>\(\)V/);
  assert.match(open, /->startActivity\(/);
  assert.doesNotMatch(open, /getIntent|getLaunchIntent|putExtra|setData/);
  const leave = code(host + 'OfflineActivity', 'leave()Z');
  assert.doesNotMatch(leave, /Place;|invoke-/);
}

function verifyCloud(manifest, entries) {
  const app = manifest.application;
  assert.equal(app.usesCleartextTraffic, 'false');
  assert.equal(app.activity.length, 1);
  assert.equal(app.activity[0].name, 'com.happyvertical.smrt.androidcloud.CloudActivity');
  verifyLink(app.activity[0], cloud.callback, cloud.emailSignIn);
  assert.deepEqual(manifest['uses-permission'].map(({ name }) => name), ['android.permission.INTERNET']);
  assert.equal(app.provider, undefined);
  assert.equal(app.service, undefined);
  assert.ok(!entries.some((file) => /^(assets|lib)\//.test(file)), 'native payload in hosted APK');
}

const dir = mkdtempSync(join(tmpdir(), 'smrt-android-release-'));
const path = (file) => join(dir, file);
function put(file, contents) {
  mkdirSync(dirname(path(file)), { recursive: true });
  writeFileSync(path(file), contents);
}

// The Android-only CI install deliberately excludes smrt-web. With --with-web,
// also exercise the generated reports through its packed public entry point.
function verifyPackedResolver() {
  const cwd = join(import.meta.dirname, '../../smrt-web');
  const [{ filename, name }] = JSON.parse(execFileSync('npm', [
    'pack', '--offline', '--ignore-scripts', '--json', '--pack-destination', dir,
  ], { cwd, encoding: 'utf8' }));
  const dest = path('node_modules/' + name);
  mkdirSync(dest, { recursive: true });
  execFileSync('tar', ['xf', path(filename), '--strip-components=1', '-C', dest]);
  const { dependencies } = JSON.parse(readFileSync(join(dest, 'package.json'), 'utf8'));
  for (const dep of Object.keys(dependencies)) {
    const link = join(dest, 'node_modules', dep);
    mkdirSync(dirname(link), { recursive: true });
    symlinkSync(realpathSync(join(cwd, 'node_modules', dep)), link, 'junction');
  }
  symlinkSync(path('package'), path('node_modules/@happyvertical/smrt-android'), 'junction');
  symlinkSync(realpathSync(join(cwd, 'node_modules/fake-indexeddb')), path('node_modules/fake-indexeddb'), 'junction');
  put('server-connections.mjs', readFileSync(join(import.meta.dirname, 'server-connections.mjs')));
  execFileSync(process.execPath, ['server-connections.mjs'], { cwd: dir, stdio: 'inherit' });
  put('consumer.mjs', `
    import assert from 'node:assert/strict';
    import { readFileSync } from 'node:fs';
    import { resolveShellCapabilities } from '@happyvertical/smrt-web';
    const offer = (app, patch = 3) => JSON.parse(readFileSync(
      'out/com.example.' + app + '-1.2.' + patch + '-unsigned.apk.capabilities.json', 'utf8',
    ));
    const resolve = (preset, report) => resolveShellCapabilities({ preset }, report);
    assert.equal(resolve('offline-capable', offer('offline', 4)).offline, true);
    assert.equal(resolve('local-and-cloud', offer('offline')).local, true);
    const api = offer('api');
    assert.equal(resolveShellCapabilities({ preset: 'offline-capable', hostedUI: false }, api).cloud, true);
    assert.throws(() => resolve('hosted', api), /Unsupported/);
    const selected = offer('selected');
    assert.equal(resolveShellCapabilities({ preset: 'offline-capable', hostedUI: false }, selected).cloud, true);
    assert.throws(() => resolve('hosted', selected), /Unsupported/);
    assert.equal(resolve('offline-capable', offer('destinations')).hostedUI, true);
    const all = offer('combined');
    for (const preset of ['paired', 'offline-capable', 'local-and-cloud']) resolve(preset, all);
    const computer = offer('packed');
    assert.equal(resolve('paired', computer).paired, true);
    assert.equal(resolveShellCapabilities({ preset: 'local-and-cloud', hostedUI: false }, computer).cloud, true);
    assert.throws(() => resolve('hosted', computer), /Unsupported/);
    assert.equal(resolve('hosted', offer('hosted')).hostedUI, true);
    assert.throws(() => resolve('standalone', offer('offline', 4)), /Unsupported/);
    assert.throws(() => resolve('offline-capable', offer('hosted')), /Unsupported/);
    assert.throws(() => resolve('paired', offer('offline')), /Unsupported/);
    assert.throws(() => resolve('hosted', offer('minimal')), /Unsupported/);
  `);
  execFileSync(process.execPath, ['consumer.mjs'], { cwd: dir, stdio: 'inherit' });
  process.stdout.write('Verified Android build reports against the installed SMRT web resolver.\n');
}

function build(applicationId, capabilities, patch = 3, server = !capabilities.cloud) {
  const version = `1.2.${patch}`;
  const entry = `export const version = '${version}';`;
  put('app/package.json', JSON.stringify({ name: 'Release', version }));
  put('bundle/resources/app/build/index.js', entry);
  put('client/index.html', '<script type="module" src="_app/app.js"></script>');
  put('client/_app/app.js', entry);
  put('android/smrt-android.json', JSON.stringify({
    version: 1, app: '../app', applicationId, icon: 'icon.png', iconBackground: '#ffffff',
    ...capabilities,
  }));
  execFileSync(process.execPath, [
    path('package/bin/smrt-android.mjs'), 'build', '--release',
    '--config', path('android'), '--out', path('out'),
    ...(server ? ['--bundle', path('bundle')] : []),
  ], { stdio: 'inherit' });
  const apk = path(`out/${applicationId}-${version}-unsigned.apk`);
  execFileSync(sdkTool('zipalign'), ['-c', '-P', '16', '4', apk]);
  const signature = spawnSync(sdkTool('apksigner'), ['verify', '--verbose', apk], { encoding: 'utf8' });
  if (signature.error) throw signature.error;
  assert.equal(signature.status, 1, 'Expected an unsigned APK');
  assert.match(signature.stderr, /Missing META-INF\/MANIFEST.MF|No signatures/);
  const manifest = inspectManifest(apk, { appId: applicationId, version, code: 1002000 + patch, debug: false });
  const entries = execFileSync('unzip', ['-Z1', apk], { encoding: 'utf8' }).split('\n');
  const report = JSON.parse(readFileSync(apk + '.capabilities.json', 'utf8'));
  assert.deepEqual(report, {
    packagedUI: Boolean(capabilities.client || server),
    hostedUI: Boolean(capabilities.cloud),
    local: server, cloud: true, paired: Boolean(capabilities.computer), offline: Boolean(capabilities.client),
  });
  if (capabilities.cloud && !capabilities.client) return verifyCloud(manifest, entries);
  verifyLocal(manifest, entries, capabilities, server);
  if (capabilities.computer && capabilities.cloud) verifyOfflineReturn(apk);
  if (capabilities.client) {
    const installed = execFileSync('unzip', ['-p', apk, 'assets/smrt-client/smrt-shell.json'], { encoding: 'utf8' });
    assert.deepEqual(JSON.parse(installed), report);
    const script = execFileSync('unzip', ['-p', apk, 'assets/smrt-client/_app/app.js'], { encoding: 'utf8' });
    assert.equal(script, entry, 'The APK contains a stale client');
    assert.equal(entries.includes('assets/server-api.json'), Boolean(capabilities.serverApi));
    if (capabilities.serverApi) {
      const settings = execFileSync('unzip', ['-p', apk, 'assets/server-api.json'], { encoding: 'utf8' });
      assert.deepEqual(JSON.parse(settings), capabilities.serverApi);
    }
    if (capabilities.clientOrigin || !server || capabilities.serverApi) {
      const dex = entries.filter((file) => /^classes\d*\.dex$/.test(file));
      const bytes = execFileSync('unzip', ['-p', apk, ...dex], { maxBuffer: 96_000_000 });
      assert.equal(bytes.includes('Lcom/happyvertical/smrt/androidhost/NativeServer;'), Boolean(capabilities.serverApi));
      assert.equal(bytes.includes('Lcom/happyvertical/smrt/androidhost/PairedHttpKt;'), Boolean(capabilities.pairedApi));
      if (capabilities.pairedApi) {
        assert.ok(bytes.includes(capabilities.pairedApi.routes.join(',') + '\0'));
      }
      if (capabilities.clientOrigin) {
        assert.ok(bytes.includes(capabilities.clientOrigin + '/\0'), 'missing client HTTPS origin');
        assert.ok(!bytes.includes('Lcom/happyvertical/smrt/androidcloud/CloudActivity;'));
      }
    }
  }
  if (!server) return;
  put('server.zip', execFileSync('unzip', ['-p', apk, 'assets/server.zip']));
  const bundled = execFileSync('unzip', ['-p', path('server.zip'), 'app/build/index.js'], { encoding: 'utf8' });
  assert.equal(bundled, entry, 'The APK contains a stale server');
  const description = JSON.parse(execFileSync('unzip', ['-p', apk, 'assets/server.json'], { encoding: 'utf8' }));
  assert.match(description.id, /^[a-f0-9]{32}$/);
  // Keep the staged project and capability reports for the next checks,
  // but avoid retaining a separate copy of Node in every inspected APK.
  rmSync(apk);
  return description.id;
}

try {
  const [{ filename }] = JSON.parse(execFileSync('npm', ['pack', '--json', '--pack-destination', dir], {
    cwd: join(import.meta.dirname, '..'), encoding: 'utf8',
  }));
  execFileSync('tar', ['xzf', path(filename), '-C', dir]);
  put('package/share-smoke.mjs', `
    import assert from 'node:assert/strict';
    import { connectNativeDevice, createDeviceMedia } from '@happyvertical/smrt-android/media';
    const port = new class extends EventTarget {
      postMessage(payload) {
        const { id, method, params } = JSON.parse(payload);
        assert.equal(method, 'share');
        assert.deepEqual(params, { text: 'Report' });
        this.dispatchEvent(new MessageEvent('message', {
          data: JSON.stringify({ id, error: { code: 'cancelled', message: 'Sharing cancelled' } }),
        }));
      }
    }();
    const client = connectNativeDevice(port);
    const media = createDeviceMedia(client.request, { origin: 'https://app.example' });
    await assert.rejects(media.share({ text: 'Report' }), { code: 'cancelled' });
    client.close();
  `);
  execFileSync(process.execPath, [path('package/share-smoke.mjs')]);
  put('android/icon.png', Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
    'base64',
  ));
  put('bundle/resources/sidecar-manifest.json', JSON.stringify({
    version: 1, args: ['app/build/index.js'], healthRoute: '/health',
    ownerClaimRoute: '/claim', dataDirectory: 'runtime', env: { SMRT_APP_SHELL_NAME: 'Release' },
  }));
  put('bundle/resources/licenses/LICENSE', 'MIT');

  // Reuse one output folder so stale release manifests and assets are visible.
  const composed = { ...full, client: '../client', computer: false, cloud };
  build('com.example.combined', {
    ...composed, computer: true, adapters: ['barcode', 'speech', 'nano'],
  }, 3, true);
  build('com.example.api', {
    client: '../client', clientOrigin: 'https://api.example.test:8443',
    pairedApi: { routes: ['/api/mobile/login', '/api/mobile/record'] },
  }, 3, false);
  const routes = ['/api/mobile/login', '/api/mobile/record'];
  const serverApi = { product: 'notes', apiVersion: 1, requiredCapabilities: ['entries'], routes };
  build('com.example.selected', { client: '../client', serverApi }, 3, false);
  build('com.example.destinations', { client: '../client', cloud, serverApi, pairedApi: { routes } }, 3, false);
  build('com.example.offline', composed, 3, true);
  build('com.example.offline', composed, 4, false);
  build('com.example.packed', full);
  const initial = build('com.example.minimal', {});
  // Keep app identity, capabilities and payload length constant across upgrades.
  const upgraded = build('com.example.minimal', {}, 4);
  assert.notEqual(upgraded, initial, 'The upgraded APK reuses the previous server identity');
  build('com.example.hosted', { cloud });
  if (process.argv.includes('--with-web')) verifyPackedResolver();
  process.stdout.write('Verified unsigned Android release APKs with composed, paired API, selected HTTPS, offline, all, minimal and hosted capabilities.\n');
} finally {
  rmSync(dir, { recursive: true, force: true });
}
