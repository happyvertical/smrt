// Examine the compiled APK. An XML fragment in a Gradle source set can be
// correct even when Android never merged it into this build variant.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { XMLParser } from 'fast-xml-parser';

export function sdkTool(name) {
  const sdk = process.env.ANDROID_HOME ?? process.env.ANDROID_SDK_ROOT;
  const directory = name === 'apkanalyzer' ? 'cmdline-tools/latest/bin' : 'build-tools/36.0.0';
  const path = sdk && join(sdk, directory, name);
  return process.env[name.toUpperCase()] || (path && existsSync(path) ? path : name);
}

const lists = new Set([
  'uses-permission', 'activity', 'service', 'provider', 'meta-data',
  'intent-filter', 'action', 'category', 'data',
]);
const parser = new XMLParser({
  ignoreAttributes: false,
  removeNSPrefix: true,
  attributeNamePrefix: '',
  isArray: (name) => lists.has(name),
});

export function inspectManifest(apk, { appId, version, code, debug }) {
  const xml = execFileSync(sdkTool('apkanalyzer'), ['manifest', 'print', apk], { encoding: 'utf8' });
  const { manifest } = parser.parse(xml);
  assert.equal(manifest.package, appId, apk);
  assert.equal(manifest.versionName, version, apk);
  assert.equal(manifest.versionCode, String(code), apk);
  assert.equal(manifest.application.debuggable ?? 'false', String(debug), apk);
  if (!debug) assert.equal(manifest.application.testOnly ?? 'false', 'false', apk);
  return manifest;
}
