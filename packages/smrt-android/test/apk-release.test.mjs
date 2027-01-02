import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'vitest';
import { signApk, writeApkManifest } from '../lib/apk-release.mjs';

const digest = 'ab'.repeat(32);
const fakePassword = 'synthetic-signing-password';

async function fixture(t) {
  const root = await mkdtemp(join(tmpdir(), 'smrt-release-test-'));
  t.onTestFinished(() => rm(root, { recursive: true, force: true }));
  const path = (name) => join(root, name);
  const env = {
    KEYTOOL: path('keytool'),
    APKSIGNER: path('apksigner'),
    SMRT_APK_KEYSTORE: path('fake.jks'),
    SMRT_APK_KEY_ALIAS: 'fake',
    SMRT_APK_KEYSTORE_PASSWORD: fakePassword,
    SMRT_APK_KEY_PASSWORD_FILE: path('fake-password.txt'),
  };
  const scriptHeader = `#!${process.execPath}\n`;
  await writeFile(env.KEYTOOL, scriptHeader + `
    const args = process.argv.slice(2);
    if (!args.includes('-storepass:env') || !args.includes('SMRT_APK_KEYSTORE_PASSWORD') ||
        args.includes(process.env.SMRT_APK_KEYSTORE_PASSWORD)) process.exit(2);
    console.log('SHA256: ${digest.match(/../g).join(':').toUpperCase()}');
  `, { mode: 0o700 });
  await writeFile(env.APKSIGNER, scriptHeader + `
    const fs = require('node:fs');
    const args = process.argv.slice(2);
    if (args[0] === 'sign') {
      if (process.env.SMRT_TEST_SIGNING_FAILED === '1') {
        console.error(process.env.SMRT_APK_KEYSTORE_PASSWORD);
        process.exit(1);
      }
      if (!args.includes('env:SMRT_APK_KEYSTORE_PASSWORD') ||
          !args.includes('file:' + process.env.SMRT_APK_KEY_PASSWORD_FILE) ||
          args.includes(process.env.SMRT_APK_KEYSTORE_PASSWORD)) process.exit(2);
      fs.copyFileSync(args.at(-1), args[args.indexOf('--out') + 1]);
    } else {
      // With minSdk 29, apksigner reports v3 only unless explicitly checking older APIs.
      const v2 = args.includes('--min-sdk-version') && args[args.indexOf('--min-sdk-version') + 1] === '24' &&
        args.includes('--max-sdk-version') && args[args.indexOf('--max-sdk-version') + 1] === '27';
      console.log('Verified using v2 scheme (APK Signature Scheme v2): ' + (v2 && process.env.SMRT_TEST_V2_FAILED !== '1'));
      console.log('Verified using v3 scheme (APK Signature Scheme v3): ' + (!v2 && process.env.SMRT_TEST_V3_FAILED !== '1'));
      console.log('Number of signers: 1');
      console.log('Signer #1 certificate SHA-256 digest: ' + (process.env.SMRT_TEST_WRONG_CERT === '1' || (v2 && process.env.SMRT_TEST_SPLIT_CERT === '1') ? 'ba'.repeat(32) : '${digest}'));
    }
  `, { mode: 0o700 });
  const unsigned = path('unsigned.apk');
  await writeFile(unsigned, 'fixture archive contents');
  return { path, env, unsigned };
}

test('signing verifies both schemes and alias certificate before publishing', async (t) => {
  const { path, env, unsigned } = await fixture(t);
  await assert.rejects(signApk(unsigned, path('v2.apk'), { ...env, SMRT_TEST_V2_FAILED: '1' }), /valid v2 and v3/);
  await assert.rejects(signApk(unsigned, path('split.apk'), { ...env, SMRT_TEST_SPLIT_CERT: '1' }), /different certificates/);
  await assert.rejects(signApk(unsigned, path('v3.apk'), { ...env, SMRT_TEST_V3_FAILED: '1' }), /valid v2 and v3/);
  await assert.rejects(signApk(unsigned, path('wrong.apk'), { ...env, SMRT_TEST_WRONG_CERT: '1' }), /does not match/);
  await assert.rejects(signApk(unsigned, path('failed.apk'), { ...env, SMRT_TEST_SIGNING_FAILED: '1' }), (error) => {
    assert.equal(error.message, 'APK signing failed.');
    return true;
  });
  const signed = path('signed.apk');
  assert.equal(await signApk(unsigned, signed, env), digest);
  assert.equal(await readFile(signed, 'utf8'), 'fixture archive contents');
  await assert.rejects(signApk(unsigned, signed, env), { code: 'EEXIST' });
  assert.deepEqual((await readdir(path('.'))).filter((name) => name.endsWith('.apk')).sort(), ['signed.apk', 'unsigned.apk']);
});

test('manifest records verified signer, digest and size for native integrity checks', async (t) => {
  const { path, env, unsigned } = await fixture(t);
  const apkPath = path('signed.apk');
  await signApk(unsigned, apkPath, env);
  const options = {
    apkPath, env, manifestPath: path('version.json'), checksumPath: path('version.sha256'),
    appId: 'example.apptest', versionName: '1.0.0', build: 10, minSupportedBuild: 3,
    url: 'https://release.example/app/apks/signed.apk',
  };
  await assert.rejects(writeApkManifest({ ...options, url: 'https://release.example/signed.apk?token=bad' }), /APK URL/);
  await assert.rejects(writeApkManifest({ ...options, build: 0 }), /build number/);
  const manifest = await writeApkManifest(options);
  assert.equal(manifest.signerSha256, digest);
  assert.equal(manifest.build, 10);
  assert.equal(manifest.minSupportedBuild, 3);
  assert.equal(manifest.sizeBytes, 24);
  const sha = createHash('sha256').update('fixture archive contents').digest('hex');
  assert.equal(manifest.sha256, sha);
  assert.deepEqual(JSON.parse(await readFile(options.manifestPath, 'utf8')), manifest);
  assert.equal(await readFile(options.checksumPath, 'utf8'), `${sha}  signed.apk\n`);
});
