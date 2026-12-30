import { execFileSync } from 'node:child_process';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  buildApkReleaseManifest,
  computeFileSha256,
  defaultSignApkScriptPath,
  isUpdateAvailable,
  signApk,
  toInstallUpdateOptions,
  writeApkReleaseArtifacts,
} from '../release.js';

const temps: string[] = [];
afterEach(async () => {
  while (temps.length > 0) {
    const dir = temps.pop();
    if (dir) await rm(dir, { recursive: true, force: true });
  }
});

describe('APK release tooling (#6569, slice U7)', () => {
  it('streams SHA-256, writes manifest + checksum sidecar, and adapts to installUpdate options', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'smrt-cap-rel-'));
    temps.push(dir);
    const apkPath = join(dir, 'fieldapp-7.apk');
    await writeFile(apkPath, Buffer.from('fake-signed-apk-bytes'));

    const digest = await computeFileSha256(apkPath);
    expect(digest.sha256).toMatch(/^[0-9a-f]{64}$/u);
    expect(digest.sizeBytes).toBe(Buffer.byteLength('fake-signed-apk-bytes'));

    const manifestPath = join(dir, 'manifest.json');
    const checksumPath = join(dir, 'fieldapp-7.apk.sha256');
    const manifest = await writeApkReleaseArtifacts({
      apkPath,
      manifestPath,
      checksumPath,
      appId: 'com.example.fieldapp',
      versionName: '1.2.0',
      build: 7,
      url: 'https://api.example.test/download/android/fieldapp-7.apk',
      signerSha256: 'A'.repeat(64),
      minSupportedBuild: 5,
      releasedAt: '2026-12-29T12:00:00.000Z',
    });

    expect(JSON.parse(await readFile(manifestPath, 'utf8'))).toEqual(manifest);
    expect(await readFile(checksumPath, 'utf8')).toBe(
      `${digest.sha256}  fieldapp-7.apk\n`,
    );
    expect(manifest.signerSha256).toBe('a'.repeat(64));
    expect(isUpdateAvailable(6, manifest)).toBe(true);
    expect(isUpdateAvailable(7, manifest)).toBe(false);
    expect(toInstallUpdateOptions(manifest)).toEqual({
      url: 'https://api.example.test/download/android/fieldapp-7.apk',
      sha256: digest.sha256,
      build: 7,
    });
  });

  it('rejects insecure URLs, invalid app IDs, bad builds, and missing manifest URL', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'smrt-cap-rel-'));
    temps.push(dir);
    const apkPath = join(dir, 'app.apk');
    await writeFile(apkPath, 'bytes');

    await expect(
      buildApkReleaseManifest({
        apkPath,
        appId: 'bad',
        versionName: '1.0.0',
        build: 1,
      }),
    ).rejects.toThrow(TypeError);
    await expect(
      buildApkReleaseManifest({
        apkPath,
        appId: 'com.example.fieldapp',
        versionName: '1.0.0',
        build: 0,
      }),
    ).rejects.toThrow(TypeError);
    await expect(
      buildApkReleaseManifest({
        apkPath,
        appId: 'com.example.fieldapp',
        versionName: '1.0.0',
        build: 2,
        url: 'http://api.example.test/app.apk',
      }),
    ).rejects.toThrow(/https/iu);
    await expect(
      buildApkReleaseManifest({
        apkPath,
        appId: 'com.example.fieldapp',
        versionName: '1.0.0',
        build: 2,
        minSupportedBuild: 3,
      }),
    ).rejects.toThrow(/minSupportedBuild/iu);

    const noUrl = await buildApkReleaseManifest({
      apkPath,
      appId: 'com.example.fieldapp',
      versionName: '1.0.0',
      build: 2,
    });
    expect(() => toInstallUpdateOptions(noUrl)).toThrow(/url/iu);
  });

  it('sign-apk.sh passes bash -n and fails closed without printing secrets', async () => {
    const script = defaultSignApkScriptPath();
    execFileSync('bash', ['-n', script]);

    const dir = await mkdtemp(join(tmpdir(), 'smrt-cap-sign-'));
    temps.push(dir);
    const unsigned = join(dir, 'unsigned.apk');
    const signed = join(dir, 'signed.apk');
    await writeFile(unsigned, 'apk');

    expect(() =>
      signApk({
        unsignedApkPath: unsigned,
        signedApkPath: signed,
        env: {
          SMRT_APK_KEYSTORE: join(dir, 'missing.p12'),
          SMRT_APK_KEY_ALIAS: 'release',
          SMRT_APK_KEYSTORE_PASSWORD: 'super-secret-password-value',
        },
      }),
    ).toThrow(/SMRT_APK_KEYSTORE/iu);

    // Verify redaction if a script ever echoes a secret back on failure.
    const echoScript = join(dir, 'echo-secret.sh');
    await writeFile(
      echoScript,
      '#!/usr/bin/env bash\necho "failed with $SMRT_APK_KEYSTORE_PASSWORD" >&2\nexit 1\n',
    );
    const err = (() => {
      try {
        signApk({
          unsignedApkPath: unsigned,
          signedApkPath: signed,
          scriptPath: echoScript,
          env: { SMRT_APK_KEYSTORE_PASSWORD: 'top-secret-password' },
        });
        return '';
      } catch (e) {
        return e instanceof Error ? e.message : String(e);
      }
    })();
    expect(err).not.toContain('top-secret-password');
    expect(err).toContain('[REDACTED]');

    // Verify temporary password files are cleaned up in the parent shell on exit.
    const { readdir } = await import('node:fs/promises');
    const tempDir = await mkdtemp(join(tmpdir(), 'smrt-cap-sign-tmp-'));
    temps.push(tempDir);
    expect(() =>
      signApk({
        unsignedApkPath: unsigned,
        signedApkPath: signed,
        env: {
          TMPDIR: tempDir,
          SMRT_APK_KEYSTORE: unsigned,
          SMRT_APK_KEY_ALIAS: 'release',
          SMRT_APK_KEYSTORE_PASSWORD: 'ephemeral-ks-password',
          SMRT_APK_KEY_PASSWORD: 'ephemeral-key-password',
          APKSIGNER: join(dir, 'missing-apksigner'),
        },
      }),
    ).toThrow();
    expect(await readdir(tempDir)).toEqual([]);
  });
});
