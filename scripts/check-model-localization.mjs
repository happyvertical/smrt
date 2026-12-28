#!/usr/bin/env node
/** Actual stock model eligibility and public factory -> localized shell proof. */
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { workspaceRoot } from './message-catalogs.mjs';

const root = workspaceRoot;
const { catalogFromManifests, buildCookbookShell } = await import(pathToFileURL(path.join(root, 'packages/smrt-svelte/dist/components/cookbook/server.js')).href);
const { buildNav } = await import(pathToFileURL(path.join(root, 'packages/core/dist/cookbook/engine/index.js')).href);
const manifests = []; const dictionaries = new Map(); const declarations = new Map();
const exportedPath = (value) => typeof value === 'string' ? value : value?.import ?? value?.default;
for (const directory of readdirSync(path.join(root, 'packages')).sort()) {
  const packageRoot = path.join(root, 'packages', directory); const packageFile = path.join(packageRoot, 'package.json');
  if (!existsSync(packageFile)) continue;
  const pkg = JSON.parse(readFileSync(packageFile, 'utf8')); if (pkg.private === true) continue;
  const exported = exportedPath(pkg.exports?.['./manifest.json']);
  if (!exported) continue;
  const manifestFile = path.resolve(packageRoot, exported);
  if (!existsSync(manifestFile)) throw new Error(`${pkg.name}: declared model manifest is unbuilt`);
  const manifest = JSON.parse(readFileSync(manifestFile, 'utf8'));
  manifests.push({ ...manifest, packageName: pkg.name });
  for (const [key, object] of Object.entries(manifest.objects ?? {})) {
    const id = object.qualifiedName ?? key;
    if (id.startsWith(`${pkg.name}:`)) declarations.set(id, { object, directory, packageName: pkg.name });
  }
  const catalog = exportedPath(pkg.exports?.['./i18n/catalog']);
  if (catalog) {
    const { messageCatalog } = await import(pathToFileURL(path.resolve(packageRoot, catalog)).href);
    dictionaries.set(pkg.name, new Map(messageCatalog.messages.filter((message) => message.locale === 'es').map((message) => [message.key, message.template])));
  }
}
const catalog = catalogFromManifests(manifests);
const models = [...new Map(catalog.models.filter((model) => model.exposed && (model.id.startsWith('@happyvertical/smrt-') || model.id.startsWith('@happyvertical/smrter:'))).map((model) => [model.id, model])).values()];
const cookbook = { $schema: 'https://smrt.happyvertical.com/schemas/cookbook/v1.json', version: 1, recipes: [], features: models.map((model) => model.id), policies: [] };
const spanish = new Map([...dictionaries.values()].flatMap((dictionary) => [...dictionary]));
const t = (key) => spanish.get(key) ?? key; const hasMessage = (key) => spanish.has(key);
const shell = buildCookbookShell({ cookbook, catalog, translate: t, hasMessage });
const nav = buildNav(catalog, cookbook);
const evidence = [];
for (const model of models) {
  const declaration = declarations.get(model.id); assert.ok(declaration, `${model.id}: owning published source declaration`);
  const dictionary = dictionaries.get(declaration.packageName); assert.ok(dictionary, `${model.id}: owning pure model catalog`);
  assert.ok(model.labelKey && dictionary.has(model.labelKey), `${model.id}: creation-only known label hint`);
  const entry = [...shell.entries.values()].find((item) => item.model.id === model.id); assert.ok(entry, `${model.id}: stock feature entry`);
  assert.equal(entry.label, dictionary.get(model.labelKey), `${model.id}: exact Spanish feature caption`);
  const factoryNav = nav.flatMap((section) => section.items).find((item) => item.id === entry.id);
  assert.equal(factoryNav?.labelKey, model.labelKey, `${model.id}: core factory preserves the same origin hint`);
  if (model.description) { assert.ok(model.descriptionKey && dictionary.has(model.descriptionKey), `${model.id}: actual sourced description hint`); assert.equal(entry.description, dictionary.get(model.descriptionKey)); }
  const overridden = buildCookbookShell({ cookbook: { ...cookbook, features: [model.id], layout: { version: 1, items: { [entry.id]: { label: 'Host label' } } } }, catalog, translate: t, hasMessage });
  assert.equal([...overridden.entries.values()][0].label, 'Host label');
  const declaredPath = declaration.object.filePath;
  const sourcePath = declaredPath.startsWith('packages/') ? declaredPath : path.posix.join('packages', declaration.directory, declaredPath);
  assert.ok(existsSync(path.join(root, sourcePath)), `${model.id}: canonical source path`);
  evidence.push({ package: declaration.directory, objectRef: model.id, sourcePath, sourceSha256: createHash('sha256').update(readFileSync(path.join(root, sourcePath))).digest('hex'), labelKey: model.labelKey, descriptionKey: model.descriptionKey ?? null });
}
evidence.sort((a, b) => a.objectRef < b.objectRef ? -1 : a.objectRef > b.objectRef ? 1 : 0);
const file = path.join(root, 'scripts/interface-model-localization.json');
if (process.argv.includes('--write-scope')) writeFileSync(file, `${JSON.stringify(evidence, null, 2)}\n`);
else assert.deepEqual(evidence, JSON.parse(readFileSync(file, 'utf8')), 'Exposed stock model scope/source changed; review actual factory eligibility and exact owning translations');
console.log(`Stock model localization: ${evidence.length} actual exposed identities; ${evidence.filter((row) => row.descriptionKey).length} sourced descriptions; factory/known Spanish/custom-label preservation pass`);
