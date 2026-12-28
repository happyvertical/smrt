/** Explicit generated-data capabilities of the shipped Planner catalog, never runtime dependency edges. */
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { workspaceRoot } from './message-catalogs.mjs';
export const plannerPackageName = '@happyvertical/smrt-planner';
export const plannerStockFile = 'packages/planner/src/lib/i18n/catalog.stock.generated.ts';
export function selectedStockOwners(catalog) {
  const names = catalog.packages.map((pkg) => pkg.packageName);
  if (names.some(name => typeof name !== 'string' || !/^@happyvertical\/(?:smrt-[a-z0-9-]+|smrter)$/.test(name))) throw new Error('Planner stock catalog requires explicit owning framework package identities');
  if (new Set(names).size !== names.length || names.includes(plannerPackageName)) throw new Error('Duplicate or self-referential Planner stock owner');
  return [...names].sort();
}
export function embeddedCatalogOwners(root = workspaceRoot) {
  if (!existsSync(path.join(root, 'packages/planner/package.json'))) return new Map();
  return new Map([[plannerPackageName, selectedStockOwners(JSON.parse(readFileSync(path.join(root, 'packages/planner/src/lib/catalog/catalog.json'), 'utf8')))]]);
}

/** Required provider leaves are bundled as data too; standalone Planner needs shared chrome before lazy loading. */
export function plannerSnapshotOwners(root = workspaceRoot) {
  const stock = new Set(embeddedCatalogOwners(root).get(plannerPackageName) ?? []);
  const manifests = new Map(readdirSync(path.join(root, 'packages')).flatMap(directory => {
    const file = path.join(root, 'packages', directory, 'package.json');
    if (!existsSync(file)) return [];
    const manifest = JSON.parse(readFileSync(file, 'utf8')); return [[manifest.name, manifest]];
  }));
  const required = new Set(), visited = new Set();
  function visit(name) {
    if (visited.has(name)) return; visited.add(name);
    const manifest = manifests.get(name); if (!manifest) return;
    if (name !== plannerPackageName && manifest.exports?.['./i18n/catalog']) required.add(name);
    for (const child of Object.keys(manifest.dependencies ?? {}).sort()) visit(child);
  }
  visit(plannerPackageName);
  return [...new Set([...stock, ...required])].sort().map(packageName => ({ packageName, selectedStock: stock.has(packageName), requiredProvider: required.has(packageName) }));
}
