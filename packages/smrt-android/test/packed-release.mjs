// Build from the packed CLI in isolation, without any signing keys or devices.
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { inspectManifest, sdkTool } from './apk-manifest.mjs';

const host = 'com.happyvertical.smrt.androidhost.';
const origin = 'https://files.example.test';
const scope = 'files:upload';
const full = {
  media: true, files: true, location: true, computer: true,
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
};

function verifyLink(activity, callback) {
  assert.equal(activity.exported, 'true');
  const links = activity['intent-filter'].filter((filter) => filter.action.some(
    ({ name }) => name === 'android.intent.action.VIEW',
  ));
  assert.equal(links.length, 1);
  assert.equal(links[0].autoVerify, 'true');
  assert.ok(links[0].category.some(({ name }) => name === 'android.intent.category.BROWSABLE'));
  const { hostname, pathname } = new URL(callback);
  assert.deepEqual(links[0].data, [{ scheme: 'https', host: hostname, path: pathname }]);
}

function verifyLocal(manifest, entries, enabled) {
  const app = manifest.application;
  const permissions = manifest['uses-permission'].map(({ name }) => name);
  assert.ok(permissions.includes('android.permission.INTERNET'));
  assert.ok(permissions.includes('android.permission.FOREGROUND_SERVICE'));
  for (const permission of [
    'CAMERA', 'ACCESS_COARSE_LOCATION', 'ACCESS_FINE_LOCATION', 'ACCESS_NETWORK_STATE',
    'REQUEST_INSTALL_PACKAGES', 'RUN_USER_INITIATED_JOBS', 'FOREGROUND_SERVICE_DATA_SYNC',
    'POST_NOTIFICATIONS', 'WAKE_LOCK',
  ]) {
    assert.equal(permissions.includes(`android.permission.${permission}`), enabled, permission);
  }
  for (const key of ['media', 'files', 'location', 'auth', 'updates', 'uploads', 'computer']) {
    const flag = app['meta-data'].find(({ name }) => name === `com.happyvertical.smrt.android.${key}`);
    assert.equal(flag?.value ?? 'false', String(enabled), key);
  }
  for (const [suffix, name] of [
    ['photos', 'androidx.core.content.FileProvider'],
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
  assert.equal(service('ComputerService').enabled ?? 'true', String(enabled));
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
  for (const file of ['assets/server.zip', 'assets/server.json', 'lib/arm64-v8a/libnode.so'])
    assert.ok(entries.includes(file), file);
  for (const file of ['assets/uploads.json', 'assets/smrt-native-session.json', 'assets/computer/computer.mjs'])
    assert.equal(entries.includes(file), enabled, file);
}

function verifyCloud(manifest, entries) {
  const app = manifest.application;
  assert.equal(app.usesCleartextTraffic, 'false');
  assert.equal(app.activity.length, 1);
  assert.equal(app.activity[0].name, 'com.happyvertical.smrt.androidcloud.CloudActivity');
  verifyLink(app.activity[0], cloud.callback);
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

function build(applicationId, capabilities, patch = 3) {
  const version = `1.2.${patch}`;
  const entry = `export const version = '${version}';`;
  put('app/package.json', JSON.stringify({ name: 'Release', version }));
  put('bundle/resources/app/build/index.js', entry);
  put('android/smrt-android.json', JSON.stringify({
    version: 1, app: '../app', applicationId, icon: 'icon.png', iconBackground: '#ffffff',
    ...capabilities,
  }));
  execFileSync(process.execPath, [
    path('package/bin/smrt-android.mjs'), 'build', '--release',
    '--config', path('android'), '--out', path('out'),
    ...(capabilities.cloud ? [] : ['--bundle', path('bundle')]),
  ], { stdio: 'inherit' });
  const apk = path(`out/${applicationId}-${version}-unsigned.apk`);
  execFileSync(sdkTool('zipalign'), ['-c', '-P', '16', '4', apk]);
  const signature = spawnSync(sdkTool('apksigner'), ['verify', '--verbose', apk], { encoding: 'utf8' });
  if (signature.error) throw signature.error;
  assert.equal(signature.status, 1, 'Expected an unsigned APK');
  assert.match(signature.stderr, /Missing META-INF\/MANIFEST.MF|No signatures/);
  const manifest = inspectManifest(apk, { appId: applicationId, version, code: 1002000 + patch, debug: false });
  const entries = execFileSync('unzip', ['-Z1', apk], { encoding: 'utf8' }).split('\n');
  if (capabilities.cloud) return verifyCloud(manifest, entries);
  verifyLocal(manifest, entries, Boolean(capabilities.uploads));
  put('server.zip', execFileSync('unzip', ['-p', apk, 'assets/server.zip']));
  const bundled = execFileSync('unzip', ['-p', path('server.zip'), 'app/build/index.js'], { encoding: 'utf8' });
  assert.equal(bundled, entry, 'The APK contains a stale server');
  const description = JSON.parse(execFileSync('unzip', ['-p', apk, 'assets/server.json'], { encoding: 'utf8' }));
  assert.match(description.id, /^[a-f0-9]{32}$/);
  return description.id;
}

try {
  const [{ filename }] = JSON.parse(execFileSync('npm', ['pack', '--json', '--pack-destination', dir], {
    cwd: join(import.meta.dirname, '..'), encoding: 'utf8',
  }));
  execFileSync('tar', ['xzf', path(filename), '-C', dir]);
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
  build('com.example.packed', full);
  const initial = build('com.example.minimal', {});
  // Keep app identity, capabilities and payload length constant across upgrades.
  const upgraded = build('com.example.minimal', {}, 4);
  assert.notEqual(upgraded, initial, 'The upgraded APK reuses the previous server identity');
  build('com.example.hosted', { cloud });
  process.stdout.write('Verified unsigned Android release APKs with all, minimal and hosted capabilities.\n');
} finally {
  rmSync(dir, { recursive: true, force: true });
}
