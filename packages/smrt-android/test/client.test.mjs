import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, it } from 'vitest';
import { buildAndroid, stageHost } from '../lib/build.mjs';
import { parseConfig } from '../lib/config.mjs';

const cloud = {
  home: 'https://app.example.org/',
  signIn: 'https://app.example.org/login',
  authorization: 'https://id.example.org/authorize',
  callback: 'https://app.example.org/login/return',
};
const auth = {
  authorizeUrl: cloud.authorization, tokenUrl: 'https://id.example.org/token',
  redirectUrl: 'https://app.example.org/mobile/return', clientId: 'notes', scope: 'openid',
};
const product = {
  version: 1, app: '.', applicationId: 'com.example.notes', icon: 'icon.png', iconBackground: '#ffffff',
  client: './site', cloud, auth, media: true,
};

describe('trusted packaged client', () => {
  let dir;
  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), 'smrt-client-'));
    await mkdir(join(dir, 'site/_app'), { recursive: true });
    await writeFile(join(dir, 'site/index.html'), '<script src="_app/app.js"></script>');
    await writeFile(join(dir, 'site/_app/app.js'), 'alert("packaged");');
    await writeFile(join(dir, 'smrt-android.json'), JSON.stringify(product));
    await writeFile(join(dir, 'package.json'), JSON.stringify({ name: 'Notes', version: '1.2.3' }));
    await writeFile(join(dir, 'icon.png'), 'icon');
  });
  afterEach(() => rm(dir, { recursive: true, force: true }));

  it('keeps native and hosted callbacks distinct even when App Links ignore ports', () => {
    const config = parseConfig(product, dir);
    assert.equal(config.clientDir, join(dir, 'site'));
    assert.equal(config.cloud.callback, cloud.callback);
    assert.equal(config.auth.redirectUrl, auth.redirectUrl);
    assert.equal(config.media, true);
    for (const client of [true, null, '', [], '  ', 'https://app.example.org/'])
      assert.throws(() => parseConfig({ ...product, client }, dir), /client/);
    for (const redirectUrl of [cloud.callback, cloud.callback + '/', cloud.signIn])
      assert.throws(() => parseConfig({ ...product, auth: { ...auth, redirectUrl } }, dir), /distinct/);
    for (const emailSignIn of [auth.redirectUrl, auth.redirectUrl + '/', 'https://app.example.org/native']) {
      const native = emailSignIn.endsWith('/native') ? { ...auth, tokenUrl: emailSignIn } : auth;
      assert.throws(() => parseConfig({
        ...product, auth: native, cloud: { ...cloud, emailSignIn },
      }, dir), /distinct/);
    }
    const alternatePort = Object.fromEntries(Object.entries(cloud).map(
      ([key, url]) => [key, url.replace('app.example.org', 'app.example.org:8443')],
    ));
    assert.throws(() => parseConfig({
      ...product, cloud: alternatePort, auth: { ...auth, redirectUrl: cloud.callback },
    }, dir), /distinct/);
    const reserved = 'https://appassets.androidplatform.net';
    for (const change of [
      { auth: { ...auth, authorizeUrl: reserved + '/login' } },
      { auth: { ...auth, upload: { origin: reserved, scope: 'openid' } } },
      { cloud: { ...cloud, authorization: reserved + '/login' } },
    ]) assert.throws(() => parseConfig({ ...product, ...change }, dir), /reserved/);
  });

  it('stages only requested native adapters and their distinct permissions', async () => {
    for (const adapters of [null, 'speech', ['nano', 'nano'], ['other'], ['barcode,speech']])
      assert.throws(() => parseConfig({ ...product, adapters }, dir), /adapters/);
    const { client, auth, media, ...hosted } = product;
    assert.throws(() => parseConfig({ ...hosted, adapters: ['speech'] }, dir), /cloud/);

    for (const name of ['speech', 'barcode', 'nano', undefined]) {
      const config = parseConfig({ ...product, media: false, adapters: name && [name] }, dir);
      const { project } = await stageHost({ config, work: join(dir, 'work') });
      const settings = await readFile(join(project, 'product.properties'), 'utf8');
      assert.ok(settings.split('\n').includes('adapters=' + (name ?? '')));
      const manifest = (variant) => readFile(join(project, 'app/src', variant, 'AndroidManifest.xml'), 'utf8');
      const release = await manifest('release');
      assert.equal(await manifest('debug'), release);
      assert.equal(release.includes('android.permission.CAMERA'), name === 'barcode');
      assert.equal(release.includes('android.permission.RECORD_AUDIO'), name === 'speech');
      assert.equal(release.includes('android.speech.RecognitionService'), name === 'speech');
      assert.doesNotMatch(release, /\.photos/);
    }
  });

  it('stages a separate hosted process, packaged client and native grants without Node', async () => {
    const work = join(dir, 'work');
    const project = join(work, 'project');
    const main = join(project, 'app/src/main');
    await mkdir(join(main, 'assets'), { recursive: true });
    await writeFile(join(main, 'assets/server.zip'), 'stale');
    const stage = (data) => stageHost({ config: parseConfig(data, dir), work });
    const emailSignIn = 'https://app.example.org/login/email';
    const result = await stage({ ...product, cloud: { ...cloud, emailSignIn } });
    assert.equal(result.version, '1.2.3');
    assert.equal(result.server, undefined);
    const props = await readFile(join(project, 'product.properties'), 'utf8');
    for (const setting of ['client=true', 'server=false', 'cloud=true', 'CLOUD_CALLBACK=' + cloud.callback])
      assert.ok(props.split('\n').includes(setting), setting);
    const file = (relative) => readFile(join(main, relative), 'utf8');
    assert.match(await file('assets/smrt-client/_app/app.js'), /packaged/);
    assert.deepEqual(JSON.parse(await file('assets/smrt-client/smrt-shell.json')), {
      packagedUI: true, hostedUI: true, local: false, cloud: true, paired: false, offline: true,
    });
    assert.equal(JSON.parse(await file('assets/smrt-native-session.json')).auth.redirectUrl, auth.redirectUrl);
    for (const name of ['assets/server.zip', 'assets/server.json', 'jniLibs', 'assets/computer'])
      assert.equal(existsSync(join(main, name)), false, name);
    const manifest = await file('../release/AndroidManifest.xml');
    assert.equal(manifest, await file('../debug/AndroidManifest.xml'));
    assert.match(manifest, /android:process=":cloud"/);
    assert.match(manifest, /<activity android:name="\.OfflineActivity"\s+android:exported="false"/);
    assert.match(manifest, /android:path="\/login\/return"/);
    assert.match(manifest, /android:path="\/login\/email"/);
    assert.ok(props.includes(`CLOUD_EMAIL_SIGN_IN=${emailSignIn}\n`));
    assert.match(manifest, /android:path="\/mobile\/return"/);
    assert.doesNotMatch(manifest, /LAUNCHER/);
    const cloudSource = 'kotlin/com/happyvertical/smrt/androidcloud/CloudActivity.kt';
    assert.match(await file(cloudSource), /setDataDirectorySuffix\(config\.storageSuffix\)/);
    assert.doesNotMatch(await file(cloudSource), /DeviceBridge|addJavascriptInterface|addWebMessageListener/);
    assert.match(await file('res/values/strings.xml'), /name="starting"/);
    const { cloud: _cloud, auth: _auth, ...offline } = product;
    await assert.rejects(stage(offline), /execution target/);
    assert.ok(existsSync(join(main, cloudSource)), 'invalid input must not reset existing artifacts');
    const { capabilities } = await stage({ ...offline, clientOrigin: 'https://api.example.org' });
    assert.equal(capabilities.hostedUI, false);
    assert.equal(capabilities.cloud, true);
    assert.equal(existsSync(join(main, cloudSource)), false);
    assert.equal(existsSync(join(main, 'assets/smrt-native-session.json')), false);
    assert.doesNotMatch(await file('../release/AndroidManifest.xml'), /CloudActivity|OfflineActivity|AuthCallbackActivity/);
  });

  it('limits the paired API to installed clients and exact desktop routes', async () => {
    const routes = ['/api/mobile/login', '/api/mobile/notes/day-1'];
    const pairedApi = { routes };
    const { client, cloud: site, media, auth: login, ...local } = product;
    assert.throws(() => parseConfig({ ...local, pairedApi }, dir), /packaged client/);
    assert.throws(() => parseConfig({ ...local, cloud: site, pairedApi }, dir), /cloud/);
    for (const path of [
      '/api/mobile/pair', '/api/mobile', '/api/mobile/', '/api/mobile/../owner',
      'https://desktop/api/mobile/login', '/api/mobile/end?x', '/api/mobile/*',
      '/api/mobile/a\ncomputer=true', '/api/mobile/%2f', '/api/mobile/' + 'a'.repeat(501), null,
    ]) assert.throws(() => parseConfig({ ...product, pairedApi: { routes: [path] } }, dir), /pairedApi/);
    for (const invalid of [null, [], true, {}, { routes, origin: 'https://a' }, { routes: [] },
      { routes: [...routes, routes[0]] }, { routes: Array.from({ length: 65 }, (_, i) => '/api/mobile/p' + i) }])
      assert.throws(() => parseConfig({ ...product, pairedApi: invalid }, dir), /pairedApi/);

    const work = join(dir, 'work');
    const config = parseConfig({ ...local, client, clientOrigin: 'https://api.example.org', pairedApi }, dir);
    const { project, capabilities } = await stageHost({ config, work });
    const props = () => readFile(join(project, 'product.properties'), 'utf8');
    assert.ok((await props()).split('\n').includes('pairedRoutes=' + routes.join(',')));
    // Paired APIs never advertise the separate desktop page or turn on its grants.
    assert.equal(capabilities.paired, false);
    assert.equal(existsSync(join(project, 'app/src/main/assets/computer')), false);
    const manifest = await readFile(join(project, 'app/src/release/AndroidManifest.xml'), 'utf8');
    assert.doesNotMatch(manifest, /android\.permission\.CAMERA/);
    await stageHost({ config: parseConfig(product, dir), work });
    assert.match(await props(), /^pairedRoutes=$/m);
  });

  it('stages a fixed Cloud site and opt-in user-selected servers without sharing WebView access', async () => {
    const routes = ['/api/mobile/login', '/api/mobile/record'];
    const serverApi = { product: 'field-notes', apiVersion: 2, requiredCapabilities: ['notes'], routes };
    const { client, cloud: site, auth: login, ...local } = product;
    assert.throws(() => parseConfig({ ...local, serverApi }, dir), /packaged client/);
    assert.throws(() => parseConfig({ ...local, cloud: site, serverApi }, dir), /cloud/);
    for (const invalid of [
      null, [], true, {}, { ...serverApi, origin: 'https://example.org' },
      ...['', 'bad product', true, 'a'.repeat(257)].map((value) => ({ ...serverApi, product: value })),
      ...[null, 1.5, 0, -1, '2', 2 ** 53].map((apiVersion) => ({ ...serverApi, apiVersion })),
      ...[null, 'notes', ['x', 'x'], [''], ['a\nb']].map((requiredCapabilities) => ({ ...serverApi, requiredCapabilities })),
      ...[[], ['/api/mobile/connection'], ['/api/mobile/pair'], ['/api/mobile/login?site=other'],
        ['/api/mobile/../auth'], ['/api/mobile/*'], ['/api/mobile/records', '/api/mobile/records'],
      ].map((routes) => ({ ...serverApi, routes })),
    ]) assert.throws(() => parseConfig({ ...product, serverApi: invalid }, dir), /serverApi/);

    const work = join(dir, 'work');
    const stage = (input) => stageHost({ config: parseConfig(input, dir), work });
    const { project, capabilities } = await stage({ ...product, serverApi, pairedApi: { routes } });
    const config = join(project, 'app/src/main/assets/server-api.json');
    const settings = () => readFile(join(project, 'product.properties'), 'utf8');
    assert.deepEqual(JSON.parse(await readFile(config, 'utf8')), serverApi);
    assert.deepEqual(capabilities, {
      packagedUI: true, hostedUI: true, local: false, cloud: true, paired: false, offline: true,
    });
    assert.match(await settings(), /^serverApi=true$/m);
    assert.ok((await settings()).split('\n').includes('CLOUD_HOME=' + site.home));
    assert.ok((await settings()).split('\n').includes('pairedRoutes=' + routes.join(',')));

    const apiOnly = await stage({ ...local, client, serverApi: { product: 'notes', apiVersion: 1, routes } });
    assert.equal(apiOnly.capabilities.cloud, true);
    assert.equal(apiOnly.capabilities.hostedUI, false);
    assert.doesNotMatch(await settings(), /CLOUD_HOME/);
    assert.deepEqual(JSON.parse(await readFile(config, 'utf8')).requiredCapabilities, []);
    await stage(product);
    assert.match(await settings(), /^serverApi=false$/m);
    assert.equal(existsSync(config), false);
  });

  it('limits API-only clients to one explicit canonical HTTPS origin', async () => {
    const { cloud: _cloud, auth: _auth, ...client } = product;
    const clientOrigin = 'https://api.example.org:8443';
    for (const change of [
      { ...product, clientOrigin }, { ...client, client: undefined, clientOrigin },
      ...[null, true, '', [], 'http://api.example.org', 'https://api.example.org/',
        'https://api.example.org:0', 'https://api.example.org:443', 'https://API.example.org',
        'https://user@api.example.org', 'https://api.example.org?query',
        'https://api.example.org/v1', 'https://api.example.org#fragment',
        'https://api.example.org\ncloud=true', 'https://appassets.androidplatform.net',
      ].map((origin) => ({ ...client, clientOrigin: origin })),
    ]) assert.throws(() => parseConfig(change, dir), /clientOrigin|reserved/);

    const work = join(dir, 'work');
    const config = parseConfig({ ...client, clientOrigin }, dir);
    const { project, capabilities } = await stageHost({ config, work });
    const settings = await readFile(join(project, 'product.properties'), 'utf8');
    assert.ok(settings.split('\n').includes('CLOUD_HOME=' + clientOrigin + '/'));
    assert.match(settings, /^cloud=false$/m);
    assert.doesNotMatch(settings, /^CLOUD_CALLBACK=/m);
    assert.deepEqual(capabilities, {
      packagedUI: true, hostedUI: false, local: false, cloud: true, paired: false, offline: true,
    });
    const native = await stageHost({ config: parseConfig({ ...client, auth }, dir), work });
    assert.equal(native.capabilities.cloud, true);
    assert.doesNotMatch(await readFile(join(project, 'product.properties'), 'utf8'), /^CLOUD_HOME=/m);
  });

  it('rejects missing, overlapping, linked or non-public client inputs', async () => {
    const build = (options) => buildAndroid({ configDir: dir, outDir: join(dir, 'out'), ...options });
    await assert.rejects(build({ nodeVersion: '26' }), /--node requires --bundle/);
    await assert.rejects(build({ outDir: join(dir, 'site') }), /overlap/);
    await writeFile(join(dir, 'smrt-android.json'), JSON.stringify({ ...product, computer: true }));
    await assert.rejects(build(), /computer requires --bundle/);
    await writeFile(join(dir, 'smrt-android.json'), JSON.stringify(product));
    await writeFile(join(dir, 'site/smrt-shell.json'), '{"local":true}');
    await assert.rejects(build(), /smrt-shell.json/);
    await rm(join(dir, 'site/smrt-shell.json'));
    await symlink(join(dir, 'package.json'), join(dir, 'site/link'));
    await assert.rejects(build(), /client asset/);
    await rm(join(dir, 'site/link'));
    await writeFile(join(dir, 'site/.env'), 'private');
    await assert.rejects(build(), /client asset/);
    await rm(join(dir, 'site/index.html'));
    await assert.rejects(build(), /index.html/);
  });
});
