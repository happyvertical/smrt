#!/usr/bin/env node
/**
 * Validation for @happyvertical/smrt-capacitor-app Android plugins (#6569).
 *
 * Default: structural checks (no JDK or Android SDK required).
 * `--test` also compiles and runs pure-Java policy/envelope tests with javac/java.
 */
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const PKG = join(dirname(fileURLToPath(import.meta.url)), '..');
const JAVA = 'android/src/main/java/com/happyvertical/smrt/capacitor/app';

const SPEC = [
  { path: 'AGENTS.md' },
  { path: 'CLAUDE.md', mustContain: ['@AGENTS.md'] },
  { path: 'README.md' },
  {
    path: 'android/build.gradle',
    mustContain: [
      'namespace = "com.happyvertical.smrt.capacitor.app"',
      "project(':capacitor-android')",
    ],
  },
  {
    path: `${JAVA}/SmrtSecureStoragePlugin.java`,
    mustContain: ['@CapacitorPlugin(name = "SmrtSecureStorage")', 'AndroidSecureStore'],
  },
  {
    path: `${JAVA}/AndroidSecureStore.java`,
    mustContain: [
      'AndroidKeyStore',
      'SecureStorageEnvelope.encrypt',
      'SecureStorageEnvelope.decrypt',
      '.commit()',
    ],
  },
  { path: `${JAVA}/SecureStoragePolicy.java`, mustContain: ['isValidKey', 'isValidValue'] },
  {
    path: `${JAVA}/SecureStorageEnvelope.java`,
    mustContain: ['AES/GCM/NoPadding', 'GCMParameterSpec', 'cipher.getIV()'],
  },
  { path: 'test/SecureStoragePolicyTest.java' },
  { path: 'test/SecureStorageEnvelopeTest.java' },
  {
    path: `${JAVA}/SmrtDevicePlugin.java`,
    mustContain: [
      '@CapacitorPlugin(',
      'name = "SmrtDevice"',
      'MediaStore.ACTION_IMAGE_CAPTURE',
      'MediaStore.ACTION_VIDEO_CAPTURE',
      'ACTION_OPEN_DOCUMENT',
      'ACTION_OPEN_DOCUMENT_TREE',
      'DevicePolicy.classifyLocationPermission',
      'DevicePolicy.isWithinDirectory',
      'DevicePolicy.isFreshLocation',
      'getCurrentLocation',
    ],
  },
  {
    path: `${JAVA}/DevicePolicy.java`,
    mustContain: [
      'sanitizeFileName',
      'sanitizeRelativePath',
      'isWithinDirectory',
      'classifyLocationPermission',
      'matchesMimeAccept',
      'isDataUri',
    ],
  },
  { path: `${JAVA}/SmrtDeviceFileProvider.java`, mustContain: ['extends FileProvider'] },
  { path: 'android/src/main/res/xml/smrt_device_paths.xml', mustContain: ['smrt-media/'] },
  { path: 'test/DevicePolicyTest.java' },
  {
    path: `${JAVA}/SmrtSqlitePlugin.java`,
    mustContain: [
      '@CapacitorPlugin(name = "SmrtSqlite")',
      'getNoBackupFilesDir()',
      'beginTransactionNonExclusive()',
      'setTransactionSuccessful()',
      'endTransaction()',
    ],
  },
  { path: `${JAVA}/SqlitePolicy.java` },
  { path: 'test/SqlitePolicyTest.java' },
  {
    path: `${JAVA}/SmrtDesktopPlugin.java`,
    mustContain: ['@CapacitorPlugin(name = "SmrtDesktop")', 'x-smrt-mobile-device'],
  },
  { path: `${JAVA}/DesktopPolicy.java` },
  { path: 'test/DesktopPolicyTest.java' },
  {
    path: `${JAVA}/SmrtUploadPlugin.java`,
    mustContain: ['@CapacitorPlugin(name = "SmrtUpload")', 'UploadPolicy.validateProtocol', 'DevicePolicy.isWithinDirectory'],
  },
  {
    path: `${JAVA}/SmrtUploadJobService.java`,
    mustContain: ['extends JobService', 'setNotification(', 'jobFinished('],
  },
  { path: `${JAVA}/SmrtUploadForegroundService.java`, mustContain: ['FOREGROUND_SERVICE_TYPE_DATA_SYNC', 'PARTIAL_WAKE_LOCK'] },
  { path: `${JAVA}/SmrtUploads.java`, mustContain: ['setUserInitiated(true)', 'startForegroundService'] },
  { path: `${JAVA}/UploadTokens.java`, mustContain: ['SecureStorageEnvelope.decrypt'] },
  {
    path: `${JAVA}/UploadEngine.java`,
    mustContain: [
      'UploadPolicy.isApiUrl',
      'UploadPolicy.isForbiddenPartHeader',
      'setInstanceFollowRedirects(false)',
      'setFixedLengthStreamingMode',
    ],
  },
  { path: `${JAVA}/UploadRunner.java`, mustContain: ['STATE_NEEDS_SIGN_IN', 'Result.RETRY'] },
  { path: `${JAVA}/UploadPolicy.java`, mustContain: ['validateProtocol', 'isApiUrl', 'missingParts'] },
  { path: `${JAVA}/UploadStore.java`, mustContain: ['renameTo(target)'] },
  { path: `${JAVA}/UploadJson.java`, mustContain: ['MAX_DEPTH'] },
  { path: 'android/src/main/res/values/smrt_upload_strings.xml', mustContain: ['smrt_upload_channel_name'] },
  { path: 'test/UploadPolicyTest.java' },
  { path: 'test/UploadEngineTest.java' },
  { path: 'scripts/sign-apk.sh', mustContain: ['--v2-signing-enabled true', '--v3-signing-enabled true', 'SMRT_APK_KEYSTORE'] },
  {
    path: 'android/src/main/AndroidManifest.xml',
    mustContain: [
      'SmrtDeviceFileProvider',
      '${applicationId}.smrt.device.fileprovider',
      'smrt_device_paths',
      'SmrtUploadJobService',
      'android.permission.BIND_JOB_SERVICE',
      'SmrtUploadForegroundService',
      'android:foregroundServiceType="dataSync"',
      'android.permission.RUN_USER_INITIATED_JOBS',
    ],
  },
  {
    path: 'package.json',
    mustContain: ['"@happyvertical/smrt-capacitor-app"', '"android/src/main/"', '"src": "android"'],
  },
];

const problems = [];
for (const { path, mustContain = [] } of SPEC) {
  const file = join(PKG, path);
  if (!existsSync(file)) {
    problems.push(`missing ${path}`);
    continue;
  }
  const text = readFileSync(file, 'utf8');
  for (const needle of mustContain) {
    if (!text.includes(needle)) {
      problems.push(`${path} must contain ${JSON.stringify(needle)}`);
    }
  }
}

if (problems.length > 0) {
  process.stderr.write(`validate-plugin: ${problems.length} problem(s)\n- ${problems.join('\n- ')}\n`);
  process.exit(1);
}
process.stdout.write('validate-plugin: structure ok\n');

if (process.argv.includes('--test')) {
  const out = join(PKG, 'test/out');
  mkdirSync(out, { recursive: true });
  let hasJdk = true;
  try {
    execFileSync('javac', ['-version'], { stdio: 'ignore' });
  } catch {
    hasJdk = false;
  }
  if (!hasJdk && !process.env.CI) {
    process.stderr.write('validate-plugin: no JDK on PATH; Java tests skipped (fails under CI)\n');
  } else {
    execFileSync(
      'javac',
      [
        '-encoding',
        'UTF-8',
        '-d',
        out,
        join(PKG, JAVA, 'SecureStoragePolicy.java'),
        join(PKG, JAVA, 'SecureStorageEnvelope.java'),
        join(PKG, JAVA, 'DevicePolicy.java'),
        join(PKG, JAVA, 'SqlitePolicy.java'),
        join(PKG, JAVA, 'DesktopPolicy.java'),
        join(PKG, JAVA, 'UploadJson.java'),
        join(PKG, JAVA, 'UploadPolicy.java'),
        join(PKG, JAVA, 'UploadStore.java'),
        join(PKG, JAVA, 'UploadEngine.java'),
        join(PKG, JAVA, 'UploadRunner.java'),
        join(PKG, 'test/SecureStoragePolicyTest.java'),
        join(PKG, 'test/SecureStorageEnvelopeTest.java'),
        join(PKG, 'test/DevicePolicyTest.java'),
        join(PKG, 'test/SqlitePolicyTest.java'),
        join(PKG, 'test/DesktopPolicyTest.java'),
        join(PKG, 'test/UploadPolicyTest.java'),
        join(PKG, 'test/UploadEngineTest.java'),
      ],
      { stdio: 'inherit' },
    );
    for (const test of [
      'SecureStoragePolicyTest',
      'SecureStorageEnvelopeTest',
      'DevicePolicyTest',
      'SqlitePolicyTest',
      'DesktopPolicyTest',
      'UploadPolicyTest',
      'UploadEngineTest',
    ]) {
      execFileSync('java', ['-cp', out, `com.happyvertical.smrt.capacitor.app.${test}`], {
        stdio: 'inherit',
      });
    }
  }
}
