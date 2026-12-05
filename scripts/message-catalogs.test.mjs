import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { validateCatalog, validateCatalogUnion } from './check-message-catalogs.mjs';
import { collectPackageMessages, discoverCatalogPackages, packageSourceRoot, staticMessages } from './message-catalogs.mjs';

test('static extraction reads aliased bindings and lazy route sources without executing them', () => {
  const source = `import { defineMessages as messages } from 'ui/i18n'; throw new Error('must not execute'); messages({ 'test.title': 'Hello {name}' });`;
  assert.deepEqual([...staticMessages('route.ts', source)], [['test.title', 'Hello {name}']]);
  assert.deepEqual([...staticMessages('route.svelte', `<script>${source}</script><p>preview</p>`)], [['test.title', 'Hello {name}']]);
  assert.throws(() => staticMessages('bad.ts', `import {defineMessages} from 'ui/i18n'; defineMessages({dynamic: lookup()});`), /string literals/);
});
test('deterministic discovery includes unopened routes and excludes fixtures', () => {
  const root = mkdtempSync(path.join(os.tmpdir(), 'smrt-catalog-inventory-'));
  try {
    for (const name of ['zeta', 'alpha', 'empty']) {
      const base = path.join(root, 'packages', name);
      mkdirSync(path.join(base, 'src/routes'), { recursive: true });
      mkdirSync(path.join(base, 'src/__tests__'), { recursive: true });
      writeFileSync(path.join(base, 'package.json'), JSON.stringify({ name }));
      writeFileSync(path.join(base, 'src/__tests__/fixture.ts'), `import {defineMessages} from 'ui'; defineMessages({'fixture':'Fixture'});`);
      if (name !== 'empty') writeFileSync(path.join(base, 'src/routes/lazy.ts'), `import {defineMessages} from 'ui'; defineMessages({'${name}.lazy':'Lazy'});`);
    }
    assert.deepEqual(discoverCatalogPackages(root), ['alpha', 'zeta']);
    assert.deepEqual([...collectPackageMessages(path.join(root, 'packages/alpha')).keys()], ['alpha.lazy']);
    const planner = path.join(root, 'packages/planner');
    mkdirSync(path.join(planner, 'src/lib/i18n'), { recursive: true });
    writeFileSync(path.join(planner, 'src/lib/i18n/catalog.ts'), '');
    assert.equal(packageSourceRoot(planner, {}), path.join(planner, 'src/lib'));
  } finally { rmSync(root, { recursive: true, force: true }); }
});
const english = new Map([['app.saved', 'Saved {count} for {name}']]);
const catalog = () => ({ packageName: 'app', messages: [
  { key: 'app.saved', locale: 'en', template: english.get('app.saved') },
  { key: 'app.saved', locale: 'es', template: 'Para {name}: {count} guardados' },
] });
test('exact parity accepts reordered placeholders and rejects fallback, stale and malformed definitions', () => {
  assert.deepEqual(validateCatalog(catalog(), english, 'app'), { english: 1, spanish: 1 });
  let value = catalog(); value.messages.pop(); assert.throws(() => validateCatalog(value, english, 'app'), /missing exact Spanish/);
  value = catalog(); value.messages[1].locale = 'es-MX'; assert.throws(() => validateCatalog(value, english, 'app'), /unsupported exact locale/);
  value = catalog(); value.messages[1].template = 'Guardado {count}'; assert.throws(() => validateCatalog(value, english, 'app'), /placeholder mismatch/);
  value = catalog(); value.messages[0].template = 'Stale'; assert.throws(() => validateCatalog(value, english, 'app'), /stale English/);
  value = catalog(); value.messages.push({ key: 'unknown', locale: 'es', template: 'Desconocido' }); assert.throws(() => validateCatalog(value, english, 'app'), /orphan Spanish/);
  value = catalog(); value.messages[1].template = ''; assert.throws(() => validateCatalog(value, english, 'app'), /malformed message/);
});

test('application inventory closes cyclic transitive dependencies before lazy component loading', async () => {
  const { dependencyCatalogs, applicationInventorySource } = await import('./generate-application-catalogs.mjs');
  const manifests = new Map([
    ['host', { name: 'host', dependencies: { lazy: '*' } }],
    ['lazy', { exports: { './i18n/catalog': {} }, dependencies: { primitive: '*', host: '*' } }],
    ['primitive', { exports: { './i18n/catalog': {} } }],
    ['unshipped', { exports: { './i18n/catalog': {} } }],
  ]);
  const names = dependencyCatalogs(manifests.get('host'), manifests);
  assert.deepEqual(names, ['lazy', 'primitive']);
  assert.match(applicationInventorySource(names), /lazy\/i18n\/catalog/);
  assert.doesNotMatch(applicationInventorySource(names), /unshipped|\.svelte|defineMessages/);
});

test('pure model-field defaults need no UI runtime and retain static catalog validation', () => {
  const source = `export const fieldEnglishMessages = { 'products.fields.Product.name.label': 'Name' } as const;`;
  assert.deepEqual([...staticMessages('field-messages.ts', source)], [['products.fields.Product.name.label', 'Name']]);
  assert.deepEqual([...staticMessages('field-messages.ts', `export const fieldEnglishMessages = [{ key: 'products.fields.Product.name.label', locale: 'en', template: 'Name' }];`)], [['products.fields.Product.name.label', 'Name']]);
  assert.throws(() => staticMessages('field-messages.ts', `export const fieldEnglishMessages = [{ key: 'x', locale: 'es', template: 'Nombre' }];`), /en locale/);
  assert.equal(staticMessages('field-messages.ts', source, { includeFieldMaps: false }).size, 0);
  assert.equal(staticMessages('model-messages.ts', `export const modelEnglishMessages = {'products.models.Product.label': 'Product'};`).size, 1);
  assert.equal(staticMessages('model-messages.ts', `export const modelEnglishMessages = {'products.models.Product.label': 'Product'};`, { includeModelMaps: false }).size, 0);
  assert.equal(staticMessages('enum-messages.ts', `export const enumEnglishMessages = {'products.fields.Product.status.values.WEB.label': 'Web'};`).size, 1);
  assert.equal(staticMessages('enum-messages.ts', `export const enumEnglishMessages = {'products.fields.Product.status.values.WEB.label': 'Web'};`, { includeEnumMaps: false }).size, 0);
  assert.equal(staticMessages('inherited-field-messages.ts', `export const inheritedFieldEnglishMessages = {'images.fields.Image.name.label': 'Name'};`).size, 1);
  assert.equal(staticMessages('inherited-field-messages.ts', `export const inheritedFieldEnglishMessages = {'images.fields.Image.name.label': 'Name'};`, { includeInheritedFieldMaps: false }).size, 0);
  assert.throws(() => staticMessages('field-messages.ts', `export const fieldEnglishMessages = loadDefaults();`), /static object/);
});

test('independent package defaults reject global message collisions and allow identical reuse', () => {
  const value = { packageName: 'first', messages: [{ key: 'shared.key', locale: 'en', template: 'Same' }] };
  assert.equal(validateCatalogUnion([value, { ...value, packageName: 'second' }]), 1);
  assert.throws(() => validateCatalogUnion([value, { packageName: 'second', messages: [{ key: 'shared.key', locale: 'en', template: 'Conflict' }] }]), /Cross-package message conflict/);
});

test('all authored supplemental families are excluded together from component-only snapshots', () => {
  for (const name of ['fieldEnglishMessages', 'modelEnglishMessages', 'enumEnglishMessages', 'inheritedFieldEnglishMessages', 'plannerFieldEnglishMessages', 'screenFieldEnglishMessages', 'modelPluralEnglishMessages', 'modelContextEnglishMessages', 'packageEnglishMessages']) {
    const source = `export const ${name} = {'package.visible': 'Visible'};`;
    assert.equal(staticMessages('messages.ts', source).size, 1, name);
    assert.equal(staticMessages('messages.ts', source, { includeSupplementalMaps: false }).size, 0, name);
  }
  assert.equal(staticMessages('messages.ts', `export const interfaceEnglishMessages = {'package.chrome': 'Chrome'};`, { includeSupplementalMaps: false }).size, 1);
});
