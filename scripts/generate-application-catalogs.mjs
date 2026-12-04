#!/usr/bin/env node
/** Emit explicit pure catalogs from the shipped dependency graph, before lazy UI loads. */
import { formatCatalogSource } from './catalog-source-format.mjs';
import { existsSync, readFileSync, readdirSync, writeFileSync, mkdirSync } from 'node:fs';
import path from 'node:path';
import { packageSourceRoot, workspaceRoot } from './message-catalogs.mjs';
import { aggregationSource, requiredCatalogGraph, requiredProductionDependencies } from './catalog-graph.mjs';
import { plannerPackageName } from './planner-stock-catalog.mjs';

export const applicationCatalogTargets = [
  ['packages/app-shell/package.json', 'packages/app-shell/src/i18n/packages.generated.ts'],
  ['packages/template-sveltekit/template/package.json', 'packages/template-sveltekit/template/src/lib/i18n/packages.generated.ts'],
];
/** Application production manifests are authoritative even for catalog-free intermediaries. */
export function applicationCatalogGraph(root, manifests) {
  const roots = new Set(requiredCatalogGraph(manifests).keys());
  for (const [manifestFile] of applicationCatalogTargets) {
    const manifest = JSON.parse(readFileSync(path.join(root, manifestFile), 'utf8'));
    for (const name of requiredProductionDependencies(manifest)) roots.add(name);
  }
  return requiredCatalogGraph(manifests, [...roots]);
}

export function dependencyCatalogs(manifest, manifests, embedded = new Map()) {
  const visited = new Set([manifest.name]);
  const catalogs = new Set(embedded.get(manifest.name) ?? []);
  function visit(name) {
    if (visited.has(name)) return;
    visited.add(name);
    const dependency = manifests.get(name);
    if (!dependency) return;
    if (dependency.exports?.['./i18n/catalog']) catalogs.add(name);
    for (const owner of embedded.get(name) ?? []) catalogs.add(owner);
    for (const child of requiredProductionDependencies(dependency)) visit(child);
  }
  for (const name of requiredProductionDependencies(manifest)) visit(name);
  return [...catalogs].sort();
}
export function applicationInventorySource(names) {
  return aggregationSource(names);
}
export function generateApplicationCatalogs(check = false, root = workspaceRoot) {
  const directories = new Map();
  const manifests = new Map(readdirSync(path.join(root, 'packages')).flatMap((directory) => {
    const file = path.join(root, 'packages', directory, 'package.json');
    if (!existsSync(file)) return [];
    const manifest = JSON.parse(readFileSync(file, 'utf8'));
    directories.set(manifest.name, directory);
    return [[manifest.name, manifest]];
  }));
  const graph = applicationCatalogGraph(root, manifests);

  let stale = false;
  function write(outputFile, content) {
    const formatted = formatCatalogSource(outputFile, content, root);
    const output = path.join(root, outputFile);
    if (check) {
      if (!existsSync(output) || readFileSync(output, 'utf8') !== formatted) { console.error(`Stale application inventory: ${outputFile}`); stale = true; }
    } else { mkdirSync(path.dirname(output), { recursive: true }); writeFileSync(output, formatted); }
  }
  for (const [name, children] of graph) {
    const manifest = manifests.get(name);
    const packageRoot = path.join(root, 'packages', directories.get(name));
    const exported = manifest.exports?.['./i18n/catalogs'];
    if (!exported) throw new Error(`${name}: declare the pure ./i18n/catalogs public export/build entry`);
    const native = typeof exported === 'string' && !exported.startsWith('./dist/');
    const output = native ? path.resolve(packageRoot, exported) : path.join(packageSourceRoot(packageRoot, manifest), 'i18n/catalogs.ts');
    write(path.relative(root, output), aggregationSource(name === plannerPackageName ? [] : children, Boolean(manifest.exports?.['./i18n/catalog']), native, name === plannerPackageName ? [{name: 'stockPackageCatalogs', source: './catalog.stock.generated.js'}] : []));
  }
  for (const [manifestFile, outputFile] of applicationCatalogTargets) {
    const manifest = JSON.parse(readFileSync(path.join(root, manifestFile), 'utf8'));
    const names = requiredProductionDependencies(manifest).filter((name) => graph.has(name)).sort();
    const content = applicationInventorySource(names);
    write(outputFile, content);
    console.log(`${outputFile}: ${names.length} direct production catalog inventories`);
  }
  if (stale) throw new Error('Application dependency catalog inventory must be regenerated');
}
if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(import.meta.filename)) {
  const rootAt = process.argv.indexOf('--root');
  if (rootAt >= 0 && !process.argv[rootAt + 1]) throw new Error('--root requires an application workspace directory');
  generateApplicationCatalogs(process.argv.includes('--check'), rootAt >= 0 ? path.resolve(process.argv[rootAt + 1]) : workspaceRoot);
}
