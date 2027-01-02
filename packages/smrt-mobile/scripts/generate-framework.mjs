#!/usr/bin/env node
/**
 * Writes (--write) or verifies (--verify, default) the generated framework
 * contract files in this KMP consumer. Use the public code generator.
 */

import path from 'node:path';
import { frameworkKotlinFiles, verifyFileSet, writeFileSet } from '@happyvertical/smrt-mobile-contract';

const targetDir = path.resolve(
  import.meta.dirname,
  '../src/commonMain/kotlin/com/happyvertical/smrt/mobile/contract',
);

const files = frameworkKotlinFiles();
const write = process.argv.includes('--write');

if (write) {
  writeFileSet(targetDir, files);
  console.log(`✓ wrote ${files.size} framework contract file(s) to ${targetDir}`);
} else {
  const stale = verifyFileSet(targetDir, files);
  if (stale.length > 0) {
    console.error('✗ smrt-mobile framework contract is stale:');
    for (const relPath of stale) {
      console.error(`  - ${relPath}`);
    }
    console.error(
      'Run: pnpm --filter @happyvertical/smrt-mobile generate:framework',
    );
    process.exit(1);
  }
  console.log(`✓ smrt-mobile framework contract is fresh (${files.size} file(s)).`);
}
