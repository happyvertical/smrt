// Release-time checks for the Windows leg of the consumer workflow
// (smrt#5954). Resolved from the caller's installed package like the other
// release scripts; prints names and counts, never a value.
//
//   node release-windows.mjs check-secrets
//     Every Azure signing input is present in the environment.
//   node release-windows.mjs check-record --dir <dir> [--signed]
//     The relayed binaries are exactly what sign-relay.mjs recorded (or, with
//     --signed, the same set after signing): regular files, PE headers, the
//     recorded sizes and digests (unsigned only), and nothing extra.

import { lstatSync, readdirSync, readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { join } from 'node:path';

import {
  FILES_DIR,
  MAX_ENTRIES,
  SIGNABLE_EXTENSIONS,
  readRecord,
} from './sign-relay.mjs';

export const WINDOWS_SECRETS = Object.freeze([
  'AZURE_TENANT_ID',
  'AZURE_CLIENT_ID',
  'AZURE_SUBSCRIPTION_ID',
  'AZURE_SIGNING_ENDPOINT',
  'AZURE_SIGNING_ACCOUNT',
  'AZURE_SIGNING_CERT_PROFILE',
]);

export function missingSecrets(env) {
  return WINDOWS_SECRETS.filter((name) => (env[name] ?? '').trim() === '');
}

export function checkRecord(dir, { signed = false } = {}) {
  const record = readRecord(dir);
  const { entries } = record;
  if (entries.length === 0 || entries.length > MAX_ENTRIES) {
    throw new Error('the record holds no files or too many');
  }
  const names = readdirSync(join(dir, FILES_DIR)).sort();
  const expected = entries.map((entry) => entry.file).sort();
  if (JSON.stringify(names) !== JSON.stringify(expected)) {
    throw new Error('the relayed files are not exactly the recorded set');
  }
  for (const [position, entry] of entries.entries()) {
    if (entry.index !== position) throw new Error('the record is out of order');
    if (!SIGNABLE_EXTENSIONS.includes(entry.extension)) {
      throw new Error('the record holds an unexpected file type');
    }
    const path = join(dir, FILES_DIR, entry.file);
    const stat = lstatSync(path);
    if (!stat.isFile()) throw new Error('a relayed file is not a regular file');
    const bytes = readFileSync(path);
    if (bytes.length < 64 || bytes[0] !== 0x4d || bytes[1] !== 0x5a) {
      throw new Error('a relayed file is not a PE executable');
    }
    if (!signed) {
      const digest = createHash('sha256').update(bytes).digest('hex');
      if (digest !== entry.sha256 || stat.size !== entry.size) {
        throw new Error('a relayed file changed after it was recorded');
      }
    }
  }
  return entries.length;
}

export function main(argv, env = process.env) {
  const [command, ...rest] = argv;
  try {
    if (command === 'check-secrets') {
      const missing = missingSecrets(env);
      if (missing.length > 0) {
        console.error(
          `Windows release signing is requested but these secrets are missing from the desktop-release environment: ${missing.join(', ')}`,
        );
        return 1;
      }
      console.log('All Windows signing inputs are present.');
      return 0;
    }
    if (command === 'check-record') {
      const dirAt = rest.indexOf('--dir');
      const dir = dirAt === -1 ? undefined : rest[dirAt + 1];
      if (!dir) throw new Error('--dir is required');
      const count = checkRecord(dir, { signed: rest.includes('--signed') });
      console.log(`${count} relayed binaries verified.`);
      return 0;
    }
    console.error('usage: release-windows.mjs check-secrets|check-record');
    return 2;
  } catch (error) {
    console.error(`release-windows: ${error.message}`);
    return 1;
  }
}

if (process.argv[1]?.endsWith('release-windows.mjs')) {
  process.exit(main(process.argv.slice(2)));
}
