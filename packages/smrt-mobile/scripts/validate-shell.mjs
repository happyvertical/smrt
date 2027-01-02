#!/usr/bin/env node
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

const PKG = join(import.meta.dirname, '..');
const failures = [];
const manifest = JSON.parse(readFileSync(join(PKG, 'package.json'), 'utf8'));
if (manifest.private !== true) failures.push('smrt-mobile must stay private');

for (const path of ['build.gradle.kts', 'settings.gradle.kts', 'src/commonMain']) {
  if (existsSync(join(PKG, path))) {
    failures.push(`Keep Kotlin in smrt-android. Unexpected mobile framework path: ${path}`);
  }
}

// Both native suites consume this fixture. Check that a negative case can't
// disappear or accidentally pass because a *second* condition is also false.
const modes = JSON.parse(
  readFileSync(join(PKG, 'test/parity/fixtures/mobile-modes.json'), 'utf8'),
);
const allowed = { ...modes.queued, trigger: 'packaged', grant: 'active' };
const exercised = new Set();
for (const row of modes.resume) {
  const changed = Object.keys(allowed).filter((key) => row[key] !== allowed[key]);
  if (row.allow !== (changed.length === 0)) {
    failures.push(`incorrect resume expectation: ${JSON.stringify(row)}`);
  }
  if (changed.length === 0) exercised.add('allowed');
  if (changed.length === 1) {
    const [key] = changed;
    if (row[key]) {
      exercised.add(key in modes.queued ? key : `${key}:${row[key]}`);
    }
  }
}
for (const condition of [
  'allowed',
  'trigger:foreground',
  'trigger:cloud',
  'trigger:paired',
  'grant:absent',
  'grant:expired',
  'principal',
  'tenant',
  'destination',
]) {
  if (!exercised.has(condition)) failures.push(`missing resume case: ${condition}`);
}

if (failures.length > 0) {
  console.error(`✗ smrt-mobile shell validation failed (${failures.length} issue(s)):`);
  for (const failure of failures) {
    console.error(`  - ${failure}`);
  }
  process.exit(1);
}

console.log('✓ smrt-mobile shell validation passed');
