#!/usr/bin/env node
// SDK-free checks. The mobile workflow tests SwiftPM and the simulator product.

import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

if (process.argv.length > 2) {
  throw new Error('This check takes no arguments. Run swift test and the mobile workflow for native validation.');
}

const PKG = join(dirname(fileURLToPath(import.meta.url)), '..');
const SPEC = [
  { path: 'package.json', mustContain: ['"@happyvertical/smrt-ios"', '"private": true'] },
  { path: 'AGENTS.md' },
  { path: 'CLAUDE.md', mustContain: ['@AGENTS.md'] },
  { path: 'README.md' },
  { path: 'CLOUD-SESSION.md' },
  { path: 'LOCAL-HOST.md' },
  { path: 'PAIRING.md' },
  { path: 'PACKAGED-CLIENT.md' },
  { path: 'Sources/SmrtIosNative/Packaged/PackagedBrowserSession.swift' },
  { path: 'Sources/SmrtIosNative/Packaged/PackagedWebClient.swift' },
  { path: 'Sources/SmrtIosNative/Packaged/PackagedClient.swift' },
  { path: 'Sources/SmrtIosNative/Packaged/PackagedSubmission.swift' },
  { path: 'Tests/SmrtIosNativeTests/PackagedClientTests.swift' },
  { path: 'Tests/SmrtIosNativeTests/PackagedWebTests.swift' },
  { path: 'Tests/packaged-client.mjs' },
  { path: 'Sources/SmrtIosNative/Local/LocalBrowserSession.swift' },
  { path: 'Tests/ModeConsumer.swift' },
  { path: 'Tests/SmrtIosNativeTests/MobileModeParityTests.swift' },
  { path: 'scripts/bundle-computer.mjs' },
  { path: 'Sources/SmrtIosNative/Paired/PairedBrowserSession.swift' },
  { path: 'Sources/SmrtIosNative/Paired/PairedBrowserView.swift' },
  { path: 'Tests/SmrtIosNativeTests/PairedLaunchTests.swift' },
  { path: 'CloudFixture/CloudBrowserFixture.xcodeproj/project.pbxproj', mustContain: ['productName = SmrtIos'] },
  { path: 'Sources/SmrtIosNative/Cloud/CloudBrowserSession.swift', mustContain: ['WKWebView'] },
  { path: 'Tests/SmrtIosNativeTests/BrowserReturnTests.swift', mustContain: ['@testable import SmrtIos'] },
  { path: 'LocalRuntimeFixture/run.sh', mustContain: ['shasum -a 256 -c'] },
  { path: 'LocalRuntimeFixture/diagnostic.mjs', mustContain: ['@happyvertical/sql', 'secureFile'] },
  { path: 'turbo.json' },
  { path: '../../Package.swift' },
  { path: '../smrt-mobile/src/ios/LocationOutcome.swift' },
  { path: 'Sources/SmrtIosNative/Media/NativePhotoCapture.swift' },
  { path: 'Sources/SmrtIosNative/Media/NativePhotoLocation.swift' },
  { path: 'Sources/SmrtIosNative/NativeBarcodeScanner.swift' },
  { path: 'Sources/SmrtIosSpeech/NativeSpeechTranscriber.swift' },
  { path: 'Sources/SmrtIosFoundationModels/NativeLanguageModel.swift' },
  { path: 'Tests/SmrtIosNativeTests/NativeAdapterTests.swift' },
];

const failures = [];
let contentChecks = 0;

for (const { path, mustContain = [] } of SPEC) {
  const abs = join(PKG, path);
  if (!existsSync(abs)) {
    failures.push(`missing required file: ${path}`);
    continue;
  }
  if (mustContain.length === 0) continue;
  const content = readFileSync(abs, 'utf8');
  for (const needle of mustContain) {
    contentChecks += 1;
    if (!content.includes(needle)) {
      failures.push(`${path}: missing expected content ${JSON.stringify(needle)}`);
    }
  }
}

if (failures.length > 0) {
  console.error('✗ smrt-ios structural validation failed:');
  for (const failure of failures) console.error(`  - ${failure}`);
  process.exit(1);
}
console.log(`✓ smrt-ios structural validation passed (${SPEC.length} files, ${contentChecks} content checks).`);

const launch = spawnSync(process.execPath, ['--test', 'Tests/local-launch.test.mjs'], {
  cwd: PKG,
  stdio: 'inherit',
});
if (launch.error) throw launch.error;
process.exitCode = launch.status ?? 1;
