#!/usr/bin/env node
/** Equal translations require contextual evidence; equality alone proves neither validity nor failure. */
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { discoverCatalogPackages, workspaceRoot } from './message-catalogs.mjs';

const identity = (row) => JSON.stringify([row.package, row.key, row.en, row.es]);
export function validateEqualTemplates(actual, ledger) {
  if (ledger?.schemaVersion !== 1 || !Array.isArray(ledger.rows)) throw new Error('Invalid equal-template semantic ledger');
  const remaining = new Set(actual.map(identity));
  if (remaining.size !== actual.length) throw new Error('Duplicate actual equal template');
  const reviewed = new Set();
  for (const row of ledger.rows) {
    const tuple = identity(row);
    if (reviewed.has(tuple)) throw new Error(`Duplicate equal-template disposition: ${row.key}`);
    reviewed.add(tuple);
    if (!remaining.delete(tuple)) throw new Error(`Unknown or changed equal-template disposition: ${row.key}`);
    if (!['locale-neutral', 'valid-same-word', 'domain-data'].includes(row.classification) || typeof row.rationale !== 'string' || row.rationale.trim().length < 20) throw new Error(`Incomplete equal-template disposition: ${row.key}`);
  }
  if (remaining.size) throw new Error(`Unreviewed equal English/Spanish template: ${[...remaining][0]}`);
  return reviewed.size;
}
export async function collectEqualTemplates() {
  const rows = [];
  for (const directory of discoverCatalogPackages()) {
    const root = path.join(workspaceRoot, 'packages', directory);
    const manifest = JSON.parse(readFileSync(path.join(root, 'package.json'), 'utf8'));
    const exported = manifest.exports?.['./i18n/catalog'];
    const entry = typeof exported === 'string' ? exported : exported?.import ?? exported?.default;
    const { messageCatalog } = await import(pathToFileURL(path.resolve(root, entry)).href);
    const english = new Map(messageCatalog.messages.filter((row) => row.locale === 'en').map((row) => [row.key, row.template]));
    for (const row of messageCatalog.messages) if (row.locale === 'es' && english.get(row.key) === row.template) rows.push({ package: directory, key: row.key, en: row.template, es: row.template });
  }
  return rows.sort((a, b) => identity(a) < identity(b) ? -1 : identity(a) > identity(b) ? 1 : 0);
}
if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(import.meta.filename)) {
  const ledger = JSON.parse(readFileSync(path.join(workspaceRoot, 'scripts/interface-localization-equal-templates.json'), 'utf8'));
  console.log(`Contextually reviewed equal templates: ${validateEqualTemplates(await collectEqualTemplates(), ledger)}`);
}
