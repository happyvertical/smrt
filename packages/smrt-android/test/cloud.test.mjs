import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, it } from 'vitest';
import { buildAndroid, stageCloud } from '../lib/build.mjs';
import { ConfigError, parseConfig } from '../lib/config.mjs';

const cloud = {
  home: 'https://cloud.example.com/',
  signIn: 'https://cloud.example.com/start',
  authorization: 'https://identity.example.com/authorize',
  callback: 'https://cloud.example.com/return',
};
const product = {
  version: 1,
  app: '.',
  applicationId: 'com.example.hosted',
  icon: 'icon.png',
  iconBackground: '#112233',
  cloud,
};

describe('hosted Android shell', () => {
  it('accepts distinct endpoints and limits lifetime like the iOS shell', () => {
    assert.deepEqual(parseConfig(product, '/app').cloud, { ...cloud, lifetimeSeconds: 300 });
    const sameOrigin = { ...cloud, authorization: 'https://cloud.example.com/authorize', lifetimeSeconds: 900 };
    assert.deepEqual(parseConfig({ ...product, cloud: sameOrigin }, '/app').cloud, sameOrigin);
    for (const lifetimeSeconds of [0, -1, 901, 1.5, '300', null]) {
      assert.throws(() => parseConfig({ ...product, cloud: { ...cloud, lifetimeSeconds } }, '/app'), ConfigError);
    }
  });

  it('rejects malformed or ambiguous App Link, authorization and kickoff settings', () => {
    for (const change of [
      { home: 'http://cloud.example.com/' },
      { home: 'https://cloud.example.com' },
      { home: 'https://cloud.example.com/?a=b' },
      { signIn: 'https://cloud.example.com//start' },
      { signIn: 'https://cloud.example.com/a/../start' },
      { signIn: 'https://cloud.example.com/start#' },
      { signIn: 'https://cloud.example.com:8443/start' },
      { callback: 'https://user@cloud.example.com/return' },
      { callback: 'https://cloud.example.com/return%2f' },
      { callback: 'https://cloud.example.com.evil.example/return' },
      { callback: 'https://cloud.example.com/return\nversionCode=9' },
      { callback: cloud.home },
      { callback: `${cloud.signIn}/` },
      { authorization: cloud.signIn },
      { authorization: 'https://identity.example.com:0/authorize' },
      { authorization: 'https://-identity.example.com/authorize' },
      { authorization: 'https://identity.example.com/authorize?evil=true' },
      { authorization: 'https://identity.example.com/authorize"\\' },
      { authorization: undefined },
      { emailSignIn: cloud.callback + '/' },
      { emailSignIn: cloud.signIn },
      { emailSignIn: 'https://foreign.example/auth/email' },
      { emailSignIn: 'https://cloud.example.com:8443/auth/email' },
      { emailSignIn: 'https://cloud.example.com/auth/email?ticket=secret' },
      { emailSignIn: 'https://cloud.example.com/auth/%65mail' },
      { emailSignIn: null },
      { nativeBridge: true },
    ]) {
      assert.throws(() => parseConfig({ ...product, cloud: { ...cloud, ...change } }, '/app'), ConfigError);
    }
    for (const value of [false, null, [], 'home'])
      assert.throws(() => parseConfig({ ...product, cloud: value }, '/app'), ConfigError);
  });

  it('refuses local mode settings rather than exposing native capabilities to the site', () => {
    for (const key of ['media', 'files', 'location', 'computer', 'auth', 'updates', 'uploads']) {
      assert.throws(() => parseConfig({ ...product, [key]: true }, '/app'), /cannot be combined/);
    }
  });

  it('stages a standalone Gradle project with no server or local host', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'smrt-android-cloud-'));
    try {
      const project = join(dir, 'work/cloud');
      const app = join(project, 'app/src/main');
      await mkdir(join(app, 'assets'), { recursive: true });
      await writeFile(join(app, 'assets/server.zip'), 'stale');
      const intermediates = ['app/build/intermediates', '.gradle', '.kotlin', 'build'];
      for (const entry of intermediates) await mkdir(join(project, entry), { recursive: true });
      await writeFile(join(dir, 'smrt-android.json'), JSON.stringify(product));
      await writeFile(join(dir, 'package.json'), JSON.stringify({ version: '1.2.3', displayName: 'Fields & Notes' }));
      await writeFile(join(dir, 'icon.png'), 'icon');
      for (const option of [{ bundleDir: '.' }, { nodeVersion: '26' }])
        await assert.rejects(buildAndroid({ configDir: dir, outDir: dir, ...option }), /cloud builds do not accept/);

      assert.equal(await stageCloud(project, parseConfig(product, dir)), '1.2.3');
      for (const entry of intermediates) assert.equal(existsSync(join(project, entry)), false);
      const properties = await readFile(join(project, 'product.properties'), 'utf8');
      assert.match(properties, /^cloudHost=cloud\.example\.com$/m);
      assert.match(properties, /^cloudPath=\/return$/m);
      assert.match(properties, /^CLOUD_LIFETIME_SECONDS=300$/m);
      assert.match(properties, /^versionCode=1002003$/m);
      for (const url of Object.values(cloud)) assert.ok(properties.includes(`=${url}\n`));
      assert.match(await readFile(join(app, 'res/values/product.xml'), 'utf8'), /Fields &amp; Notes/);
      assert.ok(existsSync(join(project, 'gradle/wrapper/gradle-wrapper.jar')));
      const manifest = await readFile(join(app, 'AndroidManifest.xml'), 'utf8');
      assert.match(manifest, /android:autoVerify="true"/);
      assert.match(manifest, /android:usesCleartextTraffic="false"/);
      assert.deepEqual(manifest.match(/android\.permission\.\w+/g), ['android.permission.INTERNET']);
      assert.doesNotMatch(manifest, /<service|<provider|HostActivity|ComputerActivity/);
      for (const path of ['jniLibs', 'assets', 'cpp', 'kotlin/com/happyvertical/smrt/androidhost'])
        assert.equal(existsSync(join(app, path)), false);
      assert.equal(manifest.match(/android:path=/g).length, 1);
      assert.match(properties, /^CLOUD_EMAIL_SIGN_IN=$/m);

      const emailSignIn = 'https://cloud.example.com/login/email';
      await stageCloud(project, parseConfig({ ...product, cloud: { ...cloud, emailSignIn } }, dir));
      const optIn = await readFile(join(app, 'AndroidManifest.xml'), 'utf8');
      assert.match(optIn, /<data android:path="\/login\/email" \/>/);
      assert.equal(optIn.match(/android:path=/g).length, 2);
      assert.ok((await readFile(join(project, 'product.properties'), 'utf8'))
        .includes(`CLOUD_EMAIL_SIGN_IN=${emailSignIn}\n`));
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});
