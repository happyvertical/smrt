#!/usr/bin/env node
// Exercise the public generator from an installed tarball, outside the workspace.
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { createPackedConsumer } from './packed-consumer.mjs';

const consumer = createPackedConsumer({
  root: join(import.meta.dirname, '..'),
  packageNames: ['@happyvertical/smrt-mobile-contract'],
  evidence: process.env.SMRT_PACKED_EVIDENCE_DIR,
});
try {
  writeFileSync(
    join(consumer.directory, 'consumer.ts'),
    `import assert from 'node:assert/strict';
import {
  buildMobileContract, frameworkKotlinFiles, frameworkSwiftFiles,
  generateKotlinDtoFiles, generateSwiftDtoFile, MOBILE_AUTH_SESSION_SHAPE,
  type MobileAuthSession,
} from '@happyvertical/smrt-mobile-contract';

const field: keyof MobileAuthSession = 'accessToken';
assert.equal(MOBILE_AUTH_SESSION_SHAPE[field], 'required');
assert.ok(frameworkKotlinFiles().has('MobileAuthContract.kt'));
assert.ok(frameworkSwiftFiles().has('MobileContract.swift'));
const contract = buildMobileContract({
  manifests: [{ objects: { Report: { name: 'Report', fields: { revision: { type: 'integer' } } } } }],
  kotlinPackage: 'org.example.reports',
  allowlist: ['Report'],
});
assert.match(generateKotlinDtoFiles(contract).get('ReportDto.kt') ?? '', /val revision: Long/);
assert.match(generateSwiftDtoFile(contract), /let revision: Int64/);
`,
  );
  consumer.run(process.execPath, [
    'node_modules/typescript/bin/tsc', '--strict', '--noEmit', '--module', 'NodeNext',
    '--types', 'node', 'consumer.ts',
  ]);
  consumer.run(process.execPath, ['consumer.ts']);
} finally {
  consumer.cleanup();
}
