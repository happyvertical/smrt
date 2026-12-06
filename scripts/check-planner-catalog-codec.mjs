#!/usr/bin/env node
/** Compare complete public inventories canonically: order is not catalog identity. */
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { registerHooks } from 'node:module';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { canonicalCatalogs, poolCatalogs } from './catalog-compression.mjs';
import { validateCatalogUnion } from './check-message-catalogs.mjs';
import { workspaceRoot } from './message-catalogs.mjs';
const packageRoot = path.join(workspaceRoot, 'packages/planner');
const manifest = JSON.parse(readFileSync(path.join(packageRoot, 'package.json'), 'utf8'));
function publicEntry(name) {
  const entry = manifest.exports[name];
  assert.ok(entry && typeof entry === 'object' && typeof entry.import === 'string' && typeof entry.types === 'string', `${name}: explicit public JS/declarations required`);
  assert.ok(existsSync(path.join(packageRoot, entry.types)), `${name}: missing built declaration`);
  return pathToFileURL(path.join(packageRoot, entry.import)).href;
}
const hooks = registerHooks({ resolve(specifier, context, next) {
  if (specifier === 'svelte' || specifier.startsWith('svelte/') || specifier.endsWith('.svelte') || specifier === '@happyvertical/smrt-ui/i18n' || /^@happyvertical\/(?:sql|ai)(?:\/|$)/.test(specifier)) throw new Error(`Pure decoded catalog imported runtime dependency ${specifier}`);
  return next(specifier, context);
} });
try {
  const { packageCatalogs } = await import(publicEntry('./i18n/catalogs'));
  const { loadPlannerCatalogs } = await import(publicEntry('./i18n/compressed-catalogs'));
  const decoded = await loadPlannerCatalogs();
  // Existing producer validation rejects missing locale pairs and conflicting duplicate metadata.
  poolCatalogs(decoded); poolCatalogs(packageCatalogs);
  validateCatalogUnion(decoded); validateCatalogUnion(packageCatalogs);
  const actual = JSON.stringify(canonicalCatalogs(decoded));
  const expected = JSON.stringify(canonicalCatalogs(packageCatalogs));
  // This includes optional message ownership and duplicate multiplicity, not a set projection.
  const digest = value => createHash('sha256').update(value).digest('hex');
  assert.equal(digest(actual), digest(expected), 'Decoded public inventory differs from canonical public owner payloads');
  console.log(JSON.stringify({ owners: decoded.length, rawRecords: decoded.reduce((count, catalog) => count + catalog.messages.length, 0), canonicalSha256: createHash('sha256').update(actual).digest('hex') }));
} finally { hooks.deregister(); }
