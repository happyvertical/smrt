import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, beforeEach, describe, it } from 'vitest';
import { fileURLToPath } from 'node:url';
import { assertPageAligned, checkReleaseApk, gradle, nodeArchive } from '../lib/build.mjs';
import { nativeManifest } from '../lib/native-manifest.mjs';
import { parseConfig, versionCode } from '../lib/config.mjs';
import { excludesAndroid, stagePayload } from '../lib/payload.mjs';

const LAUNCHER = fileURLToPath(new URL('../lib/launch.mjs', import.meta.url));
let dir;
beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'smrt-android-host-'));
});
afterEach(() => rm(dir, { recursive: true, force: true }));

async function put(path, content = '') {
  await mkdir(dirname(join(dir, path)), { recursive: true });
  await writeFile(join(dir, path), content);
}

describe('smrt-android.json', () => {
  const valid = {
    version: 1,
    app: '../desktop',
    applicationId: 'com.example.app',
    icon: 'icon.png',
    iconBackground: '#1a1a1a',
  };

  it('resolves paths against the file', () => {
    assert.deepEqual(parseConfig(valid, '/repo/apps/android'), {
      applicationId: 'com.example.app',
      appDir: '/repo/apps/desktop',
      icon: '/repo/apps/android/icon.png',
      iconBackground: '#1a1a1a',
      location: false,
      media: false,
      files: false,
      share: false,
      computer: false,
    });
    assert.equal(parseConfig({ ...valid, location: true }, '/repo').location, true);
    assert.equal(parseConfig({ ...valid, computer: true }, '/repo').computer, true);
  });

  it('refuses unknown keys and out-of-grammar values', () => {
    for (const change of [
      { extra: true },
      { version: 2 },
      { app: '' },
      { applicationId: 'app' },
      { applicationId: 'com.example.app\nversionCode=1' },
      { icon: 'icon.svg' },
      { iconBackground: 'red' },
      { location: 'true' },
      { computer: 'true' },
      { share: 'true' },
    ])
      assert.throws(() => parseConfig({ ...valid, ...change }, '/'), /smrt-android\.json/);
  });

  it('adds only opted-in native permissions', () => {
    const empty = nativeManifest(parseConfig(valid, '/repo'));
    assert.doesNotMatch(empty, /CAMERA|LOCATION|\.media|\.files|\.photos/);
    const media = nativeManifest(parseConfig({ ...valid, media: true, files: true }, '/repo'));
    assert.match(media, /android.permission.CAMERA/);
    assert.match(media, /smrt.android.files/);
    assert.match(media, /android:authorities="\$\{applicationId\}\.photos" android:exported="false"/);
    const computer = nativeManifest(parseConfig({ ...valid, computer: true }, '/repo'));
    assert.match(computer, /android.permission.CAMERA/);
    assert.doesNotMatch(computer, /\.photos/);
    assert.doesNotMatch(media, /LOCATION/);
    const location = nativeManifest(parseConfig({ ...valid, location: true }, '/repo'));
    assert.match(location, /ACCESS_COARSE_LOCATION/);
    assert.match(location, /ACCESS_FINE_LOCATION/);
    assert.doesNotMatch(location, /CAMERA/);
  });

  it('requires separate sharing and file grants for the private provider', () => {
    const manifest = (fields) => nativeManifest(parseConfig({ ...valid, ...fields }, '/repo'));
    assert.doesNotMatch(manifest({ files: true }), /DeviceShareProvider|android\.share/);
    assert.match(manifest({ share: true }), /smrt\.android\.share/);
    assert.doesNotMatch(manifest({ share: true }), /DeviceShareProvider/);
    const files = manifest({ share: true, files: true });
    assert.match(files, /DeviceShareProvider/);
    assert.match(files, /android:authorities="\$\{applicationId\}\.share" android:exported="false" android:grantUriPermissions="true"/);
    assert.doesNotMatch(files, /READ_EXTERNAL_STORAGE|WRITE_EXTERNAL_STORAGE|CAMERA/);
    assert.match(manifest({ share: true, media: true }), /DeviceShareProvider/);
  });

  it('adds browser callbacks and installer access only for declared endpoints', () => {
    const auth = {
      authorizeUrl: 'https://accounts.example.org/oauth/authorize',
      tokenUrl: 'https://accounts.example.org/oauth/token',
      redirectUrl: 'https://accounts.example.org/oauth/android',
      clientId: 'field-notes',
      scope: 'openid',
    };
    const updates = {
      manifestUrl: 'https://updates.example.org/android/release.json',
      apkPathPrefix: '/android/',
    };
    const none = nativeManifest(parseConfig(valid, '/repo'));
    assert.doesNotMatch(none, /AuthCallbackActivity|SmrtUpdateFileProvider|REQUEST_INSTALL_PACKAGES/);
    const browser = nativeManifest(parseConfig({ ...valid, auth }, '/repo'));
    assert.match(browser, /android:scheme="https" android:host="accounts.example.org" android:path="\/oauth\/android"/);
    assert.match(browser, /android:autoVerify="true"/);
    assert.doesNotMatch(browser, /REQUEST_INSTALL_PACKAGES/);
    const installer = nativeManifest(parseConfig({ ...valid, updates }, '/repo'));
    assert.match(installer, /android.permission.REQUEST_INSTALL_PACKAGES/);
    assert.match(installer, /android:exported="false" android:grantUriPermissions="true"/);
    assert.doesNotMatch(installer, /AuthCallbackActivity/);
  });

  it('declares upload services only with their app-scoped grant and file intake', async () => {
    const origin = 'https://uploads.example.org';
    const auth = {
      authorizeUrl: 'https://accounts.example.org/oauth/authorize',
      tokenUrl: 'https://accounts.example.org/oauth/token',
      redirectUrl: 'https://accounts.example.org/oauth/android',
      clientId: 'field-notes',
      scope: 'openid media.upload',
      upload: { origin, scope: 'media.upload' },
    };
    const uploads = {
      scope: 'media.upload',
      createUrl: `${origin}/v1/uploads`,
      statusUrl: `${origin}/v1/uploads/{uploadId}`,
      signPartsUrl: `${origin}/v1/uploads/{uploadId}/parts`,
      commitUrl: `${origin}/v1/uploads/{uploadId}/commit`,
    };
    assert.throws(() => parseConfig({ ...valid, uploads, auth }, '/repo'), /require media or files/);
    const config = parseConfig({ ...valid, uploads, auth, files: true }, '/repo');
    const fragment = await readFile(new URL('../project/app/src/uploads/AndroidManifest.xml', import.meta.url), 'utf8');
    assert.doesNotMatch(nativeManifest(parseConfig({ ...valid, auth }, '/repo')), /SmrtUpload|RUN_USER_INITIATED_JOBS/);
    const manifest = nativeManifest(config, fragment);
    assert.match(manifest, /RUN_USER_INITIATED_JOBS/);
    assert.match(manifest, /SmrtUploadJobService/);
    assert.match(manifest, /SmrtUploadForegroundService/);
    assert.doesNotMatch(manifest, /android.permission.CAMERA/);
  });

  it('derives increasing version codes', () => {
    assert.equal(versionCode('0.1.0'), 1000);
    assert.ok(versionCode('0.2.0') > versionCode('0.1.999'));
    assert.ok(versionCode('1.0.0') > versionCode('0.999.999'));
    assert.throws(() => versionCode('1.0.0-beta.1'));
    assert.throws(() => versionCode('0.1.1000'));
  });
});

describe('payload', () => {
  const manifest = {
    version: 1,
    executable: 'app-node',
    args: ['app/build/index.js'],
    healthRoute: '/health',
    ownerClaimRoute: '/claim',
    dataDirectory: 'runtime',
    env: { SMRT_APP_ID: 'demo' },
  };
  const stage = () =>
    stagePayload({
      bundleDir: join(dir, 'bundle'),
      stageDir: join(dir, 'stage'),
      launcher: LAUNCHER,
    });

  beforeEach(async () => {
    await put('bundle/resources/sidecar-manifest.json', JSON.stringify(manifest));
    await put('bundle/resources/app/build/index.js', 'export {};');
    await put('bundle/resources/licenses/LICENSE', 'MIT');
    await put('bundle/binaries/app-node', '\x7fELF');
    await put(
      'bundle/resources/app/node_modules/@libsql/linux-arm64-gnu/index.node',
      '\x7fELF',
    );
    await put(
      'bundle/resources/app/node_modules/@libsql/linux-arm64-gnu/package.json',
      '{"os":["linux"]}',
    );
  });

  it('keeps the app and drops what was built for Linux', async () => {
    const { files, omitted, server } = await stage();
    assert.deepEqual(omitted, ['app/node_modules/@libsql/linux-arm64-gnu']);
    assert.deepEqual(files, ['app/build/index.js', 'launch.mjs', 'licenses/LICENSE']);
    assert.equal(server.files, 3);
    assert.equal(server.entry, 'app/build/index.js');
    assert.deepEqual(server.env, { SMRT_APP_ID: 'demo' });
    assert.ok(!existsSync(join(dir, 'stage/app/node_modules/@libsql/linux-arm64-gnu')));
  });

  it('keeps the working directory the manifest selects', async () => {
    assert.equal((await stage()).server.workingDirectory, '');
    const write = (change) =>
      put(
        'bundle/resources/sidecar-manifest.json',
        JSON.stringify({ ...manifest, ...change }),
      );
    await write({ workingDirectory: 'app', args: ['build/index.js'] });
    const { server } = await stage();
    assert.equal(server.workingDirectory, 'app');
    assert.equal(server.entry, 'build/index.js');
    await write({ workingDirectory: '../x' });
    await assert.rejects(stage(), /workingDirectory/);
  });

  it('keeps the entry and data inside the app’s own roots and contacts only local routes', async () => {
    for (const [change, message] of [
      [{ args: ['../other.js'] }, /server entry/],
      [{ args: ['app/build/missing.js'] }, /missing its server entry/],
      [{ args: ['launch.mjs'] }, /inside the packaged app/],
      [{ dataDirectory: '../computer' }, /private app data/],
      [{ healthRoute: '/../../health' }, /sidecar.healthRoute/],
      [{ ownerClaimRoute: '//elsewhere/claim' }, /sidecar.ownerClaimRoute/],
      [{ env: { 'x=y': 'invalid' } }, /sidecar env/],
    ]) {
      await put('bundle/resources/sidecar-manifest.json', JSON.stringify({ ...manifest, ...change }));
      await assert.rejects(stage(), message);
    }
  });

  it('refuses file names that cannot be passed to the archive tool', async () => {
    await put('bundle/resources/app/build/new\nline.js');
    await assert.rejects(stage(), /line break in a file name/);
  });

  it('names a version by its content', async () => {
    const first = (await stage()).server.id;
    assert.equal((await stage()).server.id, first);
    await put('bundle/resources/app/build/index.js', 'export { };');
    assert.notEqual((await stage()).server.id, first);
  });

  it('leaves out a whole native package, wherever it is nested', async () => {
    const modules = 'bundle/resources/app/node_modules';
    const addon = `${modules}/canvas/node_modules/@scope/canvas-linux`;
    await put(`${modules}/canvas/package.json`, '{}');
    await put(`${modules}/canvas/index.js`);
    // Sorts before the native file, so it is seen first.
    await put(`${addon}/a.js`);
    await put(`${addon}/lib/z.so`, '\x7fELF');
    await put(`${addon}/package.json`, '\uFEFF{"os":["linux"]}');
    // A similar name, and an `os` list without native code, are kept.
    await put(`${addon}-extra/index.js`);
    await put(`${modules}/plain/package.json`, '{"os":["linux","darwin"]}');
    const { files, omitted } = await stage();
    assert.equal(omitted.length, 2);
    assert.deepEqual(
      files.filter((name) => name.includes('node_modules')),
      [
        'app/node_modules/canvas/index.js',
        'app/node_modules/canvas/node_modules/@scope/canvas-linux-extra/index.js',
        'app/node_modules/canvas/package.json',
        'app/node_modules/plain/package.json',
      ],
    );
    assert.ok(
      !existsSync(
        join(dir, 'stage/app/node_modules/canvas/node_modules/@scope/canvas-linux'),
      ),
    );
  });

  it('reads `os` as package managers do', () => {
    for (const os of [['linux'], 'linux', ['!android'], ['linux', 'any']])
      assert.equal(excludesAndroid(os), true);
    for (const os of [undefined, [], ['android', 'linux'], ['!win32'], ['any']])
      assert.equal(excludesAndroid(os), false);
  });

  it('refuses other native code and links', async () => {
    const other = 'bundle/resources/app/node_modules/other';
    await put(`${other}/addon.node`, '\x7fELF');
    for (const manifest of ['{}', '{"os":["linux","android"]}']) {
      await put(`${other}/package.json`, manifest);
      await assert.rejects(stage(), /ELF code Android cannot run: .*other\/addon\.node/);
    }
    await put('bundle/resources/app/build/addon.node', '\x7fELF');
    await rm(join(dir, other), { recursive: true });
    await assert.rejects(stage(), /ELF code Android cannot run: app\/build/);
    await rm(join(dir, 'bundle/resources/app/build/addon.node'));
    await put(`${other}/index.js`);
    await rm(join(dir, 'bundle/resources/app/node_modules/other'), { recursive: true });
    await symlink('/etc', join(dir, 'bundle/resources/app/link'));
    await assert.rejects(stage(), /symbolic link/);
  });
});

describe('Node archive', () => {
  const body = 'node';
  const pins = {
    '1.0.0': {
      url: 'https://example.com/node.zip',
      sha256: createHash('sha256').update(body).digest('hex'),
    },
  };
  const options = (fetchArchive) => ({
    version: '1.0.0',
    cacheDir: join(dir, 'cache'),
    pins,
    fetchArchive,
  });

  it('downloads once and rechecks the cached copy', async () => {
    let downloads = 0;
    const fetchArchive = async () => {
      downloads += 1;
      return new Response(body);
    };
    const path = await nodeArchive(options(fetchArchive));
    await nodeArchive(options(fetchArchive));
    assert.equal(downloads, 1);
    await writeFile(path, 'changed');
    await nodeArchive(options(fetchArchive));
    assert.equal(downloads, 2);
    assert.equal(await readFile(path, 'utf8'), body);
  });

  it('refuses a file that does not match its pin, and unpinned versions', async () => {
    await assert.rejects(
      nodeArchive(options(async () => new Response('other'))),
      /does not match its pinned SHA-256/,
    );
    await assert.rejects(nodeArchive({ version: '9.9.9' }), /No pinned/);
  });
});

it('runs a Gradle wrapper that is not executable', async () => {
  await writeFile(join(dir, 'gradlew'), 'echo "$@" > ran; test "$3" != :fail', {
    mode: 0o644,
  });
  await gradle(dir, ':app:build');
  assert.match(await readFile(join(dir, 'ran'), 'utf8'), /:app:build --no-watch-fs/);
  await assert.rejects(gradle(dir, ':fail'), /Gradle :fail failed \(exit 1\)/);
});

it('checks zip alignment, version and production identity before exporting a release', async () => {
  const apk = join(dir, 'app-release-unsigned.apk');
  const env = { ZIPALIGN: join(dir, 'zipalign'), AAPT2: join(dir, 'aapt2') };
  await writeFile(env.ZIPALIGN, `#!/bin/sh
    [ "$1" = -c ] && [ "$2" = -P ] && [ "$3" = 16 ] && [ "$4" = 4 ] && [ -f "$5" ]
  `, { mode: 0o700 });
  await writeFile(env.AAPT2, `#!/bin/sh
    [ "$1" = dump ] && [ "$2" = badging ] && cat "$3"
  `, { mode: 0o700 });
  const check = () => checkReleaseApk(apk, 'com.example.app', '1.2.3', env);
  await assert.rejects(check(), /zipalign/);
  const identity = "package: name='com.example.app' versionCode='1002003' versionName='1.2.3' platformBuildVersionCode='36'";
  for (const badging of [
    '',
    identity.replace('com.example.app', 'com.example.app.dev'),
    identity.replace('1002003', '1002002'),
    identity.replace('1.2.3', '1.2.2'),
    `${identity}\napplication-debuggable`,
  ]) {
    await writeFile(apk, badging);
    await assert.rejects(check(), /unexpected package, version or debug flags/);
  }
  await writeFile(apk, identity);
  await check();
});

it('requires 16 KB page alignment', () => {
  const load = (align) => `  LOAD  0x0 0x0 0x0 0x1 0x1 R E ${align}\n`;
  assertPageAligned('a.so', load('0x4000') + load('0x10000'));
  assert.throws(() => assertPageAligned('a.so', load('0x4000') + load('0x1000')));
  assert.throws(() => assertPageAligned('a.so', ''));
});

describe('launcher', () => {
  async function freePort() {
    const server = createServer().listen(0, '127.0.0.1');
    await new Promise((done) => server.once('listening', done));
    const { port } = server.address();
    await new Promise((done) => server.close(done));
    return port;
  }

  function launch(port) {
    const child = spawn(process.execPath, [LAUNCHER], {
      cwd: dir,
      stdio: ['ignore', 'ignore', 'pipe'],
      env: {
        PATH: process.env.PATH,
        HOST: '127.0.0.1',
        PORT: String(port),
        SMRT_ANDROID_READY_FILE: join(dir, 'ready'),
        SMRT_ANDROID_ENTRY: 'server.mjs',
        SMRT_ANDROID_HEALTH_ROUTE: '/health',
        SMRT_ANDROID_COMPILE_CACHE: join(dir, 'cache'),
      },
    });
    child.stderr.resume();
    return child;
  }

  const until = async (condition) => {
    for (let i = 0; i < 200 && !condition(); i += 1)
      await new Promise((done) => setTimeout(done, 50));
    assert.ok(condition());
  };

  it('reports only after its own server is healthy', async () => {
    // Listens on another port first, and is unhealthy until told otherwise.
    await put(
      'server.mjs',
      `import { createServer } from 'node:http';
import { existsSync } from 'node:fs';
createServer().listen(0, '127.0.0.1');
createServer((q, r) => { r.statusCode = existsSync('healthy') ? 200 : 503; r.end(); })
  .listen(Number(process.env.PORT), process.env.HOST);`,
    );
    const port = await freePort();
    const child = launch(port);
    try {
      let up = false;
      await until(() => {
        fetch(`http://127.0.0.1:${port}/health`).then(() => { up = true; }, () => {});
        return up;
      });
      await new Promise((done) => setTimeout(done, 300));
      assert.ok(!existsSync(join(dir, 'ready')));
      await put('healthy');
      await until(() => existsSync(join(dir, 'ready')));
      assert.equal(await readFile(join(dir, 'ready'), 'utf8'), String(port));
    } finally {
      child.kill();
    }
  });

  it('never reports when another process answers on the port', async () => {
    await put(
      'server.mjs',
      `import { createServer } from 'node:http';
createServer((q, r) => r.end()).listen(Number(process.env.PORT), process.env.HOST);`,
    );
    const other = createServer((socket) =>
      socket.end('HTTP/1.1 200 OK\r\nContent-Length: 0\r\n\r\n'),
    ).listen(0, '127.0.0.1');
    await new Promise((done) => other.once('listening', done));
    const child = launch(other.address().port);
    const code = await new Promise((done) => child.once('exit', done));
    other.close();
    assert.notEqual(code, 0);
    assert.ok(!existsSync(join(dir, 'ready')));
  });
});
