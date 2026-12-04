#!/usr/bin/env node
/** Verify actual published pure catalogs, exact locales and authored source inventory. */
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { authoredEnglishMessages, collectPackageMessages, discoverCatalogPackages, messagePlaceholders, workspaceRoot } from './message-catalogs.mjs';
import { mergeCatalogInventories } from './catalog-graph.mjs';
import { applicationCatalogGraph, dependencyCatalogs } from './generate-application-catalogs.mjs';
import { embeddedCatalogOwners } from './planner-stock-catalog.mjs';

export function validateCatalog(catalog, english, packageName) {
  if (!catalog || catalog.packageName !== packageName || !Array.isArray(catalog.messages)) throw new Error(`${packageName}: invalid catalog envelope`);
  const locales = new Map([['en', new Map()], ['es', new Map()]]);
  for (const message of catalog.messages) {
    if (!message || typeof message.key !== 'string' || !message.key || typeof message.template !== 'string' || !message.template.trim()) throw new Error(`${packageName}: malformed message`);
    if (!locales.has(message.locale)) throw new Error(`${packageName}: unsupported exact locale ${message.locale}`);
    const entries = locales.get(message.locale);
    if (entries.has(message.key) && entries.get(message.key) !== message.template) throw new Error(`${packageName}: conflicting ${message.locale} key ${message.key}`);
    entries.set(message.key, message.template);
  }
  const en = locales.get('en');
  const es = locales.get('es');
  for (const [key, template] of english) {
    if (en.get(key) !== template) throw new Error(`${packageName}: missing or stale English default ${key}`);
  }
  for (const key of en.keys()) {
    if (!english.has(key)) throw new Error(`${packageName}: orphan English default ${key}`);
    if (!es.has(key)) throw new Error(`${packageName}: missing exact Spanish ${key}`);
    if (JSON.stringify(messagePlaceholders(en.get(key))) !== JSON.stringify(messagePlaceholders(es.get(key)))) throw new Error(`${packageName}: Spanish placeholder mismatch ${key}`);
  }
  for (const key of es.keys()) if (!en.has(key)) throw new Error(`${packageName}: orphan Spanish default ${key}`);
  if (!en.size) throw new Error(`${packageName}: empty interface catalog`);
  return { english: en.size, spanish: es.size };
}
/** A complete host can compose any shipped packages without ambiguous defaults. */
export function validateCatalogUnion(catalogs) {
  const entries = new Map();
  for (const catalog of catalogs) for (const message of catalog.messages) {
    const identity = JSON.stringify([message.locale, message.key]);
    if (entries.has(identity) && entries.get(identity) !== message.template) throw new Error(`Cross-package message conflict: ${message.key} (${message.locale})`);
    entries.set(identity, message.template);
  }
  return entries.size;
}

export async function checkCatalogPackages(directories = discoverCatalogPackages(), root = workspaceRoot) {
  const inventory = [];
  const catalogs = [];
  for (const directory of directories) {
    const packageRoot = path.join(root, 'packages', directory);
    const manifest = JSON.parse(readFileSync(path.join(packageRoot, 'package.json'), 'utf8'));
    const exported = manifest.exports?.['./i18n/catalog'];
    const entry = typeof exported === 'string' ? exported : exported?.import ?? exported?.default;
    const nativeJavaScript = typeof exported === 'string' && entry?.endsWith('.js') && !entry.startsWith('./dist/');
    if (!entry || (!nativeJavaScript && (!entry.startsWith('./dist/') || !exported?.types?.startsWith('./dist/') || !existsSync(path.resolve(packageRoot, exported.types))))) throw new Error(`${manifest.name}: missing published pure catalog JS/declarations export`);
    // Built entry import is intentional: source-only checks miss broken exports,
    // emitted .svelte imports, missing runtime dependencies and stale build output.
    const { messageCatalog } = await import(pathToFileURL(path.resolve(packageRoot, entry)).href);
    const extracted = collectPackageMessages(packageRoot);
    const english = extracted.size ? extracted : authoredEnglishMessages(packageRoot, manifest);
    const counts = validateCatalog(messageCatalog, english, manifest.name);
    catalogs.push(messageCatalog);
    inventory.push({ directory, packageName: manifest.name, ...counts });
  }
  validateCatalogUnion(catalogs);
  return inventory;
}
export async function checkAggregatedCatalogs(root = workspaceRoot) {
  const directories = new Map();
  const manifests = new Map(readdirSync(path.join(root, 'packages')).flatMap((directory) => {
    const file = path.join(root, 'packages', directory, 'package.json'); if (!existsSync(file)) return [];
    const manifest = JSON.parse(readFileSync(file, 'utf8')); directories.set(manifest.name, directory); return [[manifest.name, manifest]];
  }));
  const graph = applicationCatalogGraph(root, manifests);
  const embedded = embeddedCatalogOwners(root);
  for (const name of graph.keys()) {
    const manifest = manifests.get(name); const packageRoot = path.join(root, 'packages', directories.get(name));
    const exported = manifest.exports?.['./i18n/catalogs']; const entry = typeof exported === 'string' ? exported : exported?.import ?? exported?.default;
    if (!entry || (typeof exported !== 'string' && (!exported.types || !existsSync(path.resolve(packageRoot, exported.types))))) throw new Error(`${name}: missing public aggregate catalog/declarations`);
    const { packageCatalogs } = await import(pathToFileURL(path.resolve(packageRoot, entry)).href);
    if (!Array.isArray(packageCatalogs)) throw new Error(`${name}: aggregate catalog must export an array`);
    const normalized = mergeCatalogInventories(packageCatalogs);
    const expected = [...new Set([...dependencyCatalogs(manifest, manifests, embedded), ...(manifest.exports?.['./i18n/catalog'] ? [name] : [])])].sort();
    if (packageCatalogs.length !== normalized.length || JSON.stringify(normalized.map((catalog) => catalog.packageName)) !== JSON.stringify(expected)) throw new Error(`${name}: aggregate does not exactly close required production catalog dependencies`);
  }
  return graph.size;
}
if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(import.meta.filename)) {
  const inventory = await checkCatalogPackages(process.argv.slice(2).length ? process.argv.slice(2) : undefined);
  for (const entry of inventory) console.log(`${entry.directory}: en=${entry.english} es=${entry.spanish}`);
  console.log(`Exact published catalog parity: ${inventory.length} packages; ${inventory.reduce((sum, entry) => sum + entry.english, 0)} keys per locale`);
  if (!process.argv.slice(2).length) console.log(`Pure required-production aggregate imports: ${await checkAggregatedCatalogs()} package exports`);
}
