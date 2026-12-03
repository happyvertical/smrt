/** Match the normal hook's safe formatting and import organization exactly. */
import { execFileSync } from 'node:child_process';
import { closeSync, mkdtempSync, openSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { workspaceRoot } from './message-catalogs.mjs';

export function formatCatalogSource(file, source, root = workspaceRoot) {
  // The official launcher synchronously inherits stdin into the native binary.
  // A regular file supplies deterministic EOF across both processes; nested
  // socket stdin has stalled while formatting actual large stock catalogs.
  const directory = mkdtempSync(path.join(tmpdir(), 'smrt-catalog-format-'));
  let descriptor;
  try {
    const input = path.join(directory, 'source');
    writeFileSync(input, source, { encoding: 'utf8', mode: 0o600 });
    descriptor = openSync(input, 'r');
    const result = execFileSync(path.join(root, 'node_modules/.bin/biome'), [
      'check', '--write', '--stdin-file-path', file,
    ], { cwd: root, stdio: [descriptor, 'pipe', 'pipe'], encoding: 'utf8', timeout: 60_000 });
    if (!result.trim()) throw new Error(`Catalog formatter returned no source: ${file}`);
    return result;
  } finally {
    try { if (descriptor !== undefined) closeSync(descriptor); }
    finally { rmSync(directory, { recursive: true, force: true }); }
  }
}
