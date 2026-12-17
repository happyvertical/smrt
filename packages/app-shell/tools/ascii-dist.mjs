#!/usr/bin/env node
// Make `dist/**/*.js` ASCII-only (#6350). tsc cannot do this itself, so the
// build runs after the JS pass: every character above U+007F in the emitted
// runtime JavaScript becomes a `\uXXXX` escape, the same program with
// one-byte source in V8. Declarations (`*.d.ts`) are not touched.
//
//   node tools/ascii-dist.mjs [dist-dir]
import { readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { escapeNonAscii } from '../../../scripts/ascii-js.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const dist = resolve(process.argv[2] ?? join(root, 'dist'));

const walk = (dir) =>
  readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    return statSync(path).isDirectory() ? walk(path) : [path];
  });

let changed = 0;
for (const file of walk(dist)) {
  if (!file.endsWith('.js')) continue;
  const code = readFileSync(file, 'utf8');
  const ascii = escapeNonAscii(code);
  if (ascii !== code) {
    writeFileSync(file, ascii);
    changed++;
  }
}
console.log(`[ascii-dist] ${changed} files escaped under ${dist}`);
