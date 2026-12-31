#!/usr/bin/env node
import { parseArgs } from 'node:util';
import { signApk, writeApkManifest } from '../lib/apk-release.mjs';

const usage = `smrt-android-release sign <unsigned.apk> <signed.apk>
smrt-android-release manifest <signed.apk> <manifest.json> --app-id ID --version-name VERSION --build INTEGER --url HTTPS_APK [--checksum FILE] [--min-supported-build INTEGER]
`;

try {
  const { values, positionals: [action, apk, output, ...extra] } = parseArgs({
    allowPositionals: true,
    options: {
      'app-id': { type: 'string' },
      'version-name': { type: 'string' },
      build: { type: 'string' },
      url: { type: 'string' },
      checksum: { type: 'string' },
      'min-supported-build': { type: 'string' },
      help: { type: 'boolean', short: 'h' },
    },
  });
  if (values.help) {
    process.stdout.write(usage);
  } else if (!apk || !output || extra.length || !['sign', 'manifest'].includes(action)) {
    process.stderr.write(usage);
    process.exitCode = 2;
  } else if (action === 'sign') {
    if (Object.keys(values).length) throw new Error('sign takes no options.');
    const signer = await signApk(apk, output);
    process.stdout.write(`Verified Android APK signer SHA-256 ${signer}\n`);
  } else {
    await writeApkManifest({
      apkPath: apk, manifestPath: output, checksumPath: values.checksum,
      appId: values['app-id'], versionName: values['version-name'], build: Number(values.build), url: values.url,
      minSupportedBuild: values['min-supported-build'] === undefined ? undefined : Number(values['min-supported-build']),
    });
  }
} catch (error) {
  process.stderr.write(`smrt-android-release: ${error.message}\n`);
  process.exitCode = 1;
}
