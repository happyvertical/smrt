#!/usr/bin/env node
/** Actual Node catalog imports may load pure data/helpers, never UI or data executors. */
import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { workspaceRoot } from './message-catalogs.mjs';
import { registerHooks } from 'node:module';
import { checkAggregatedCatalogs, checkCatalogPackages } from './check-message-catalogs.mjs';

const hooks = registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier === 'svelte' || specifier.startsWith('svelte/') || specifier.endsWith('.svelte') || /^@happyvertical\/(?:sql|ai)(?:\/|$)/.test(specifier) || specifier === '@happyvertical/smrt-ui' || specifier === '@happyvertical/smrt-ui/i18n' || specifier === '@happyvertical/smrt-core' || specifier === 'node:sqlite') throw new Error(`Pure catalog loaded a runtime dependency: ${specifier}`);
    const resolved = nextResolve(specifier, context);
    if (/\/packages\/[^/]+\/dist\/(?:lib\/)?(?:index|browser|server)\.js$/.test(resolved.url)) throw new Error(`Pure catalog loaded a package runtime root: ${resolved.url}`);
    return resolved;
  },
});
try {
  const requested = process.argv.slice(2).filter((argument) => !argument.startsWith('--')); 
  const inventory = await checkCatalogPackages(requested.length ? requested : undefined);
  for (const row of inventory) console.log(`${row.directory}: en=${row.english} es=${row.spanish}`);
  console.log(`Exact published Node catalogs: ${inventory.length}; ${inventory.reduce((sum, row) => sum + row.english, 0)} keys per locale`);
  if (!requested.length) {
    const aggregates = await checkAggregatedCatalogs();
    console.log(`Pure required-production aggregate exports: ${aggregates}`);
    const scope = JSON.parse(readFileSync(path.join(workspaceRoot, 'scripts/interface-localization-scope.json'), 'utf8'));
    const byPackage = new Map(inventory.map((row) => [row.directory, row]));
    const summary = { schemaVersion: 1, packageCount: Object.keys(scope).length, catalogCount: inventory.length, aggregateCount: aggregates, english: inventory.reduce((sum, row) => sum + row.english, 0), spanish: inventory.reduce((sum, row) => sum + row.spanish, 0), packages: Object.fromEntries(Object.keys(scope).sort().map((directory) => [directory, { kind: scope[directory].kind, english: byPackage.get(directory)?.english ?? 0, spanish: byPackage.get(directory)?.spanish ?? 0 }])) };
    const file = path.join(workspaceRoot, 'scripts/interface-localization-summary.json');
    if (process.argv.includes('--write-summary')) writeFileSync(file, `${JSON.stringify(summary, null, 2)}\n`);
    else if (JSON.stringify(JSON.parse(readFileSync(file, 'utf8'))) !== JSON.stringify(summary)) throw new Error('Published interface catalog denominator changed; review exact coverage and refresh its summary');
  }
} finally { hooks.deregister(); }
