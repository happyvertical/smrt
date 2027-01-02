#!/usr/bin/env node
// SDK-free layout check. The mobile workflow compiles and tests both templates.

import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const PKG = join(dirname(fileURLToPath(import.meta.url)), '..');

const SPEC = [
  {
    path: 'package.json',
    mustContain: ['"@happyvertical/smrt-android"', '"smrt-android": "./bin/smrt-android.mjs"'],
  },
  { path: 'AGENTS.md' },
  { path: 'CLAUDE.md' },
  { path: 'README.md' },
  { path: 'turbo.json' },
  { path: 'CLOUD-SESSION.md' },
  { path: 'project/app/src/main/kotlin/com/happyvertical/smrt/androidhost/HostActivity.kt' },
  { path: 'project/app/src/main/kotlin/com/happyvertical/smrt/androidhost/ComputerActivity.kt' },
  { path: 'cloud/app/src/main/kotlin/com/happyvertical/smrt/androidcloud/CloudActivity.kt' },
  { path: 'test/parity/host/HostModeParityTest.kt' },
  { path: 'test/parity/cloud/CloudModeParityTest.kt' },
  { path: 'project/gradlew' },
  { path: 'project/gradlew.bat' },
  { path: 'project/gradle/wrapper/gradle-wrapper.jar' },
  { path: 'project/gradle/wrapper/gradle-wrapper.properties' },
  { path: 'project/build.gradle.kts' },
  { path: 'project/gradle.properties' },
  ...['project', 'cloud'].flatMap((target) => [
    { path: `${target}/settings.gradle.kts` },
    { path: `${target}/app/build.gradle.kts` },
    { path: `${target}/app/src/main/AndroidManifest.xml` },
  ]),
];

const failures = [];
let contentChecks = 0;

for (const { path, mustContain = [] } of SPEC) {
  const absPath = join(PKG, path);
  if (!existsSync(absPath)) {
    failures.push(`missing required file: ${path}`);
    continue;
  }

  if (mustContain.length === 0) continue;
  const content = readFileSync(absPath, 'utf8');
  for (const needle of mustContain) {
    contentChecks += 1;
    if (!content.includes(needle)) {
      failures.push(`${path}: missing expected content ${JSON.stringify(needle)}`);
    }
  }
}

if (failures.length > 0) {
  console.error('✗ smrt-android validation failed:');
  for (const failure of failures) {
    console.error(`  - ${failure}`);
  }
  process.exit(1);
}

console.log(
  `✓ smrt-android validation passed (${SPEC.length} files, ${contentChecks} content checks).`,
);
