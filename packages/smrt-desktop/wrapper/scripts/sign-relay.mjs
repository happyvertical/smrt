// Tauri `bundle.windows.signCommand` relay for the consumer Windows release
// (smrt#5954). It never signs anything and holds no credential. Tauri calls it
// once for every binary it would sign (the app executable, sidecars, resource
// DLLs, the NSIS plugins, the uninstaller and the installer):
//
//   node sign-relay.mjs record <dir> <file>   (a `*-setup.exe` is left alone;
//     the NSIS uninstaller arrives as a `*.tmp` PE and is stored as an .exe)
//     Copies <file> into <dir>/files/ and appends it to <dir>/record.json.
//     The build leaves the binary untouched, so the installer from this pass
//     is unsigned and is never published.
//   node sign-relay.mjs apply <dir> <file>
//     Replaces <file> with the Nth signed binary in <dir>/files/ (N is the
//     call order, the same as when it was recorded; extensions must agree) and
//     counts the call in <dir>/applied.json.
//
// Between the two passes a job that holds the signing identity signs the
// recorded files in place. That job runs no cargo and no caller code, and the
// pass that does (the build) holds no identity.

import {
  copyFileSync,
  existsSync,
  lstatSync,
  mkdirSync,
  readFileSync,
  writeFileSync,
} from 'node:fs';
import { createHash } from 'node:crypto';
import { basename, extname, join } from 'node:path';

export const RECORD_FILE = 'record.json';
export const APPLIED_FILE = 'applied.json';
export const FILES_DIR = 'files';
export const MAX_ENTRIES = 64;
/**
 * The finished installer is signed by its own job after the repack. Tauri
 * calls signCommand for it last; relaying it would put the first pass's
 * installer (with unsigned binaries inside) over the repacked one.
 */
export const isInstaller = (file) => /-setup\.exe$/i.test(basename(file));
/**
 * Files the relay accepts although the signer cannot take them as they are.
 * NSIS builds the uninstaller by running a stub that writes it to a temporary
 * `*.tmp` file, then hands that to `!uninstfinalize` (Tauri wires the
 * signCommand there). A native addon (`*.node`) is a PE that Tauri never signs
 * but the installer ships. Both are stored under a signable extension (the
 * signing step filters on `exe,dll`) and marked with a `kind`; only an entry
 * of the same kind can be applied back over such a file.
 */
export const relayKind = (file) => {
  const extension = extname(file).toLowerCase();
  if (extension === '.tmp') return { kind: 'uninstaller', stored: '.exe' };
  if (extension === '.node') return { kind: 'addon', stored: '.dll' };
  return undefined;
};
export const SIGNABLE_EXTENSIONS = Object.freeze(['.exe', '.dll']);

const safeName = (name) =>
  basename(name)
    .replace(/[^A-Za-z0-9._-]+/g, '_')
    .replace(/^\.+/, '_');

export const sha256File = (path) =>
  createHash('sha256').update(readFileSync(path)).digest('hex');

export function readRecord(dir) {
  const path = join(dir, RECORD_FILE);
  if (!lstatSync(path).isFile()) throw new Error('record.json is not a file');
  const record = JSON.parse(readFileSync(path, 'utf8'));
  if (
    record === null ||
    typeof record !== 'object' ||
    record.version !== 1 ||
    !Array.isArray(record.entries)
  ) {
    throw new Error('record.json is malformed');
  }
  return record;
}

function entryPath(dir, entry) {
  return join(dir, FILES_DIR, entry.file);
}

export function record(dir, file) {
  if (isInstaller(file)) return;
  const special = relayKind(file);
  const extension = special?.stored ?? extname(file).toLowerCase();
  if (special === undefined && !SIGNABLE_EXTENSIONS.includes(extension)) {
    throw new Error(`refusing to relay a ${extension || 'extensionless'} file`);
  }
  if (!lstatSync(file).isFile()) throw new Error('not a regular file');
  if (special !== undefined) {
    const head = readFileSync(file).subarray(0, 2);
    if (head[0] !== 0x4d || head[1] !== 0x5a) {
      throw new Error('a relayed .tmp or .node file that is not a PE executable');
    }
  }
  mkdirSync(join(dir, FILES_DIR), { recursive: true });
  const existing = existsSync(join(dir, RECORD_FILE))
    ? readRecord(dir)
    : { version: 1, entries: [] };
  if (existing.entries.length >= MAX_ENTRIES) throw new Error('too many files');
  const index = existing.entries.length;
  const stored = `${String(index).padStart(3, '0')}-${
    special === undefined
      ? safeName(file)
      : `${safeName(file).replace(/\.[^.]*$/, '')}${special.stored}`
  }`;
  copyFileSync(file, join(dir, FILES_DIR, stored));
  existing.entries.push({
    index,
    file: stored,
    extension,
    ...(special === undefined ? {} : { kind: special.kind }),
    size: lstatSync(file).size,
    sha256: sha256File(file),
  });
  writeFileSync(join(dir, RECORD_FILE), `${JSON.stringify(existing, null, 2)}\n`);
}

export function apply(dir, file) {
  if (isInstaller(file)) return;
  const { entries } = readRecord(dir);
  const statePath = join(dir, APPLIED_FILE);
  const applied = existsSync(statePath)
    ? JSON.parse(readFileSync(statePath, 'utf8')).applied
    : 0;
  const entry = entries[applied];
  if (entry === undefined) {
    throw new Error('the build asked to sign more files than were recorded');
  }
  const special = relayKind(file);
  if (special?.kind !== entry.kind) {
    throw new Error('the file to sign differs in kind from the recorded one');
  }
  if (special === undefined && extname(file).toLowerCase() !== entry.extension) {
    throw new Error('the file to sign differs in kind from the recorded one');
  }
  const signed = entryPath(dir, entry);
  if (!lstatSync(signed).isFile()) throw new Error('signed file is missing');
  copyFileSync(signed, file);
  writeFileSync(statePath, `${JSON.stringify({ applied: applied + 1 })}\n`);
}

export function main(argv) {
  const [mode, dir, file] = argv;
  if (!['record', 'apply'].includes(mode) || !dir || !file) {
    console.error('usage: sign-relay.mjs record|apply <dir> <file>');
    return 2;
  }
  try {
    (mode === 'record' ? record : apply)(dir, file);
    return 0;
  } catch (error) {
    console.error(`sign-relay ${mode}: ${error.message}`);
    return 1;
  }
}

if (process.argv[1]?.endsWith('sign-relay.mjs')) {
  process.exit(main(process.argv.slice(2)));
}
