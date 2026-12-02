/** Match the normal hook's safe formatting and import organization exactly. */
import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { workspaceRoot } from './message-catalogs.mjs';

export function formatCatalogSource(file, source, root = workspaceRoot) {
  const result = execFileSync(path.join(root, 'node_modules/.bin/biome'), [
    'check', '--write', '--stdin-file-path', file,
  ], { cwd: root, input: source, encoding: 'utf8' });
  if (!result.trim()) throw new Error(`Catalog formatter returned no source: ${file}`);
  return result;
}
