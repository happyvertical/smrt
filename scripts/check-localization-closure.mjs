#!/usr/bin/env node
/** Validate semantic review receipts against the exact source revision. */
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { sourceFiles, workspaceRoot } from './message-catalogs.mjs';

const classifications = new Set(['translated', 'host-data', 'protocol', 'docs', 'demo', 'no-copy', 'generated']);
export function validateClosure(ledger, candidates, readSource) {
  if (ledger?.schemaVersion !== 1 || !Array.isArray(ledger.files)) throw new Error('Invalid localization closure ledger');
  const expected = new Set(candidates);
  if (expected.size !== candidates.length) throw new Error('Duplicate localization candidate');
  const reviewed = new Set();
  for (const row of ledger.files) {
    if (typeof row.path !== 'string' || path.posix.normalize(row.path) !== row.path || row.path.startsWith('/') || row.path.startsWith('../')) throw new Error('Invalid closure source path');
    if (reviewed.has(row.path)) throw new Error(`Duplicate localization disposition: ${row.path}`);
    if (!expected.has(row.path)) throw new Error(`Unknown localization disposition: ${row.path}`);
    reviewed.add(row.path);
    if (!classifications.has(row.classification) || typeof row.owner !== 'string' || !row.owner.trim() || typeof row.rationale !== 'string' || row.rationale.trim().length < 20 || !Array.isArray(row.evidence) || row.evidence.length === 0 || !row.sourceTags?.length) throw new Error(`Incomplete semantic disposition: ${row.path}`);
    const actual = createHash('sha256').update(readSource(row.path)).digest('hex');
    if (actual !== row.currentSourceSha256) throw new Error(`Unreviewed localization source change: ${row.path}`);
  }
  for (const candidate of expected) if (!reviewed.has(candidate)) throw new Error(`Missing localization disposition: ${candidate}`);
  return { files: reviewed.size, classifications: Object.fromEntries([...classifications].map((kind) => [kind, ledger.files.filter((row) => row.classification === kind).length])) };
}

export function requireNewCandidateReview(baselineSources, candidates, currentSources) {
  const baseline = new Set(baselineSources);
  const reviewed = new Set(candidates);
  for (const file of currentSources) if (!baseline.has(file) && !reviewed.has(file)) throw new Error(`Unreviewed new localization candidate: ${file}`);
}

/** Generated pure inventories are shipped source surfaces even when extraction excludes generated input. */
export function generatedInventorySources(root) {
  const result = [];
  function visit(directory) {
    if (!existsSync(directory)) return;
    for (const entry of readdirSync(directory, { withFileTypes: true })) {
      const file = path.join(directory, entry.name);
      if (entry.isDirectory()) visit(file);
      else if (/\.generated\.(?:ts|js|mjs)$/.test(entry.name)) result.push(path.relative(root,file).split(path.sep).join('/'));
    }
  }
  for (const directory of readdirSync(path.join(root,'packages'))) for (const sub of ['src/i18n','src/lib/i18n']) visit(path.join(root,'packages',directory,sub));
  return result.sort();
}

if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(import.meta.filename)) {
  const ledger = JSON.parse(readFileSync(path.join(workspaceRoot, 'scripts/interface-localization-closure.json'), 'utf8'));
  const candidates = JSON.parse(readFileSync(path.join(workspaceRoot, 'scripts/interface-localization-candidates.json'), 'utf8'));
  const currentSources = readdirSync(path.join(workspaceRoot, 'packages')).flatMap((directory) => ['src', 'template/src'].flatMap((sourceRoot) => {
    const root = path.join(workspaceRoot, 'packages', directory, sourceRoot);
    return existsSync(root) ? sourceFiles(root).map((file) => path.relative(workspaceRoot, file).split(path.sep).join('/')) : [];
  }));
  requireNewCandidateReview(candidates.baselineSources, candidates.files.map((row) => row.path), [...currentSources, ...generatedInventorySources(workspaceRoot)]);
  console.log(JSON.stringify(validateClosure(ledger, candidates.files.map((row) => row.path), (file) => readFileSync(path.join(workspaceRoot, file))), null, 2));
}
