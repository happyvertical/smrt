import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { test } from 'vitest';
import { parseUploadConfig } from '../lib/upload-config.mjs';

const tests = dirname(fileURLToPath(import.meta.url));
const javaSource = join(tests, '../project/app/src/main/java/com/happyvertical/smrt/androidhost');
const tools = process.env.JAVA_HOME ? join(process.env.JAVA_HOME, 'bin') : '';
const origin = 'https://api.example.test';
const protocol = {
  scope: 'evidence.upload',
  createUrl: `${origin}/uploads`,
  statusUrl: `${origin}/uploads/{uploadId}`,
  signPartsUrl: `${origin}/uploads/{uploadId}/parts`,
  commitUrl: `${origin}/uploads/{uploadId}/commit`,
};
const grant = { scope: protocol.scope, origin };

test('native uploads opt in with a matching issuer grant and one exact API origin', () => {
  assert.equal(parseUploadConfig(undefined), undefined);
  assert.deepEqual(parseUploadConfig(protocol, grant), protocol);
  assert.throws(() => parseUploadConfig(protocol), /auth.upload/);
  assert.throws(() => parseUploadConfig(protocol, { ...grant, scope: 'profile' }), /auth.upload/);
  assert.throws(() => parseUploadConfig(protocol, { ...grant, origin: 'https://elsewhere.test' }), /auth.upload/);
  assert.throws(() => parseUploadConfig({
    ...protocol, statusUrl: 'https://api.example.test:444/uploads/{uploadId}',
  }, grant), /share the createUrl origin/);
  assert.throws(() => parseUploadConfig({
    ...protocol, statusUrl: 'https://{uploadId}.example.test/uploads',
  }, grant), /fixed origin/);
  assert.throws(() => parseUploadConfig({
    ...protocol, tokenKey: 'session',
  }, grant), /unknown field/);
});

// The cold JVM run can exceed Vitest's 5 s default even when both fixtures pass.
// Keep each child bounded and allow the parent time to clean up the temp tree.
const compileTimeout = 30_000;
const fixtureTimeout = 45_000;
const fixtures = ['UploadPolicyTest', 'UploadEngineTest'];
const suiteTimeout = compileTimeout + fixtures.length * fixtureTimeout + 5_000;

test('resumable upload engine and queue run against a loopback multipart API', () => {
  const target = mkdtempSync(join(tmpdir(), 'smrt-upload-tests-'));
  const core = ['UploadEngine', 'UploadJson', 'UploadPolicy', 'UploadRunner', 'UploadSource', 'UploadStore'];
  try {
    execFileSync(join(tools, 'javac'), [
      '--add-modules', 'jdk.httpserver', '-d', target,
      ...core.map((file) => join(javaSource, `${file}.java`)),
      ...fixtures.map((file) => join(tests, 'uploads', `${file}.java`)),
    ], { stdio: 'inherit', timeout: compileTimeout });
    for (const fixture of fixtures) {
      execFileSync(join(tools, 'java'), [
        '--add-modules', 'jdk.httpserver', `-Djava.io.tmpdir=${target}`, '-cp', target,
        `com.happyvertical.smrt.androidhost.${fixture}`,
      ], { stdio: 'inherit', timeout: fixtureTimeout });
    }
  } finally {
    rmSync(target, { recursive: true, force: true });
  }
}, suiteTimeout);
