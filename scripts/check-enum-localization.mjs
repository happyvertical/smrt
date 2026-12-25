#!/usr/bin/env node
/** Published normal manifests, not an isolated source subset, own inherited enum scope. */
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { registerHooks } from 'node:module';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { workspaceRoot } from './message-catalogs.mjs';
const root = workspaceRoot;
const read = (file) => JSON.parse(readFileSync(file, 'utf8'));
const hash = (file) => createHash('sha256').update(readFileSync(file)).digest('hex');
const revision = { head: execFileSync('git', ['rev-parse', 'HEAD'], { cwd: root, encoding: 'utf8' }).trim(), status: execFileSync('git', ['status', '--porcelain=v1'], { cwd: root, encoding: 'utf8' }).trim().split('\n').filter(Boolean) };
const artifacts = new Map();
const hooks = registerHooks({ load(url, context, nextLoad) {
  const result = nextLoad(url, context);
  if (url.startsWith('file:')) {
    const file = fileURLToPath(url);
    if (file.startsWith(path.join(root, 'packages') + path.sep) && file.includes(`${path.sep}dist${path.sep}`)) artifacts.set(path.relative(root, file), createHash('sha256').update(typeof result.source === 'string' || Buffer.isBuffer(result.source) ? result.source : readFileSync(file)).digest('hex'));
  }
  return result;
} });
const { extractPackage } = await import(pathToFileURL(path.join(root, 'packages/planner/dist/catalog/generate/extract.js')).href);
const { enumLabel } = await import(pathToFileURL(path.join(root, 'packages/planner/dist/data/format.js')).href);
const { enumValueLabelMessageKey } = await import(pathToFileURL(path.join(root, 'packages/core/dist/ui-metadata.js')).href);
const sourceFields = read(path.join(root, 'scripts/interface-field-localization.json')).fields;
const inheritedFields = read(path.join(root, 'scripts/interface-live-field-localization.json')).fields;
const plannerFields = read(path.join(root, 'scripts/interface-planner-field-localization.json')).fields;
const visible = new Set([...sourceFields, ...inheritedFields, ...plannerFields].map((row) => `${row.objectRef}.${row.field}`));
const exported = (value) => typeof value === 'string' ? value : value?.import ?? value?.default;
// A payment brand's own spelling, which title-casing the stored value cannot produce.
const brandedEnglish = new Map([['commerce.fields.Payment.method.values.e_transfer.label', 'e-Transfer']]);
const evidence = []; let translated = 0; let blanks = 0;
for (const directory of readdirSync(path.join(root, 'packages')).sort()) {
  const packageRoot = path.join(root, 'packages', directory); const packageFile = path.join(packageRoot, 'package.json');
  if (!existsSync(packageFile)) continue;
  const pkg = read(packageFile); if (pkg.private === true) continue;
  const entry = exported(pkg.exports?.['./manifest.json']); if (!entry) continue;
  const manifestFile = path.resolve(packageRoot, entry); const manifest = read(manifestFile);
  const projected = extractPackage({ packageName: pkg.name, version: pkg.version, description: pkg.description ?? '', manifest, knowledge: null });
  const enumFields = projected.models.flatMap((model) => model.fields.filter((field) => visible.has(`${model.id}.${field.name}`) && field.enum?.length).map((field) => ({ model, field })));
  if (!enumFields.length) continue;
  const aggregate = exported(pkg.exports?.['./i18n/catalogs']); assert.ok(aggregate, `${pkg.name}: missing required defaults`);
  const { packageCatalogs } = await import(pathToFileURL(path.resolve(packageRoot, aggregate)).href);
  const messages = packageCatalogs.flatMap((catalog) => catalog.messages);
  const english = new Map(messages.filter((row) => row.locale === 'en').map((row) => [row.key, row.template]));
  const spanish = new Map(messages.filter((row) => row.locale === 'es').map((row) => [row.key, row.template]));
  const t = (key) => spanish.get(key) ?? key; const hasMessage = (key) => spanish.has(key);
  for (const { model, field } of enumFields) {
    const raw = Object.entries(manifest.objects).find(([key, object]) => (object.qualifiedName ?? key) === model.id)?.[1]; assert.ok(raw, `${model.id}: actual declaration`);
    const keys = [];
    for (const value of field.enum) {
      if (value === '') { assert.equal(enumValueLabelMessageKey(model.id, field.name, value), undefined); assert.equal(Object.hasOwn(field.enumLabelKeys ?? {}, value), false); keys.push(null); blanks++; continue; }
      const key = enumValueLabelMessageKey(model.id, field.name, value);
      assert.equal(field.enumLabelKeys?.[value], key, `${model.id}.${field.name}: creation-only identity hint`);
      assert.equal(english.get(key), brandedEnglish.get(key) ?? enumLabel(value), `${key}: exact existing English fallback`);
      assert.ok(spanish.has(key), `${key}: exact Spanish`);
      assert.equal(enumLabel(value, field, t, hasMessage), spanish.get(key), `${key}: active known Spanish caption`);
      const literal = enumLabel(value);
      assert.equal(enumLabel(value, { ...field, enumLabels: { [value]: literal } }, t, hasMessage), literal, `${key}: same-looking custom literal wins`);
      assert.equal(enumLabel(value, { ...field, enumLabelKeys: { [value]: 'unknown.caption' } }, t, hasMessage), literal, `${key}: unknown hint fallback`);
      assert.equal(enumLabel(value, { name: field.name, type: field.type, enum: [...field.enum] }, t, hasMessage), literal, `${key}: custom schema without origin hint`);
      keys.push(key); translated++;
    }
    const sourcePath = raw.filePath.startsWith('packages/') ? raw.filePath : path.posix.join('packages', directory, raw.filePath);
    evidence.push({ package: directory, objectRef: model.id, field: field.name, sourcePath, sourceSha256: hash(path.join(root, sourcePath)), values: field.enum, keys });
  }
}
evidence.sort((a, b) => `${a.objectRef}.${a.field}` < `${b.objectRef}.${b.field}` ? -1 : `${a.objectRef}.${a.field}` > `${b.objectRef}.${b.field}` ? 1 : 0);
const scope = { schemaVersion: 1, fields: evidence.length, values: translated + blanks, translated, blanks, rows: evidence };
const scopeFile = path.join(root, 'scripts/interface-enum-localization.json');
if (process.argv.includes('--write-scope')) writeFileSync(scopeFile, `${JSON.stringify(scope, null, 2)}\n`);
else assert.deepEqual(scope, read(scopeFile), 'Actual published inherited enum scope/source changed; review values, caption hints and exact translations');
hooks.deregister();
const evidenceIndex = process.argv.indexOf('--evidence');
if (evidenceIndex !== -1) {
  assert.equal(execFileSync('git', ['rev-parse', 'HEAD'], { cwd: root, encoding: 'utf8' }).trim(), revision.head, 'Revision changed during enum proof');
  writeFileSync(process.argv[evidenceIndex + 1], `${JSON.stringify({ command: ['node', ...process.argv.slice(1)], revision, sourceScopeSha256: hash(scopeFile), loadedPublishedArtifacts: Object.fromEntries([...artifacts].sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0)), result: scope }, null, 2)}\n`);
}
console.log(`Stock enum captions: ${evidence.length} actual published CatalogFields; ${translated} exact captions; ${blanks} existing localized-none/blank values; strict custom/unknown/canonical-value checks pass`);
