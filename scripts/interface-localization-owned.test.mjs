import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { authoredEnglishMessages, authoredLocaleMessages, collectPackageMessages, messagePlaceholders, workspaceRoot } from './message-catalogs.mjs';

const owned = ['ingestion', 'manufacturing', 'human-resources', 'reports', 'ads', 'approvals', 'education', 'ledgers', 'places', 'tags', 'voice'];
for (const directory of owned) test(`${directory}: complete exact authored English/Spanish inventory and placeholders`, () => {
  const root = path.join(workspaceRoot, 'packages', directory);
  const manifest = JSON.parse(readFileSync(path.join(root, 'package.json'), 'utf8'));
  const extracted = collectPackageMessages(root);
  const english = extracted.size ? extracted : authoredEnglishMessages(root, manifest);
  const spanish = authoredLocaleMessages(root, manifest, 'es');
  assert.ok(english.size, 'interface inventory cannot be empty');
  assert.deepEqual([...spanish.keys()].sort(), [...english.keys()].sort());
  for (const [key, template] of english) assert.deepEqual(messagePlaceholders(spanish.get(key)), messagePlaceholders(template), key);
  assert.ok(manifest.exports['./i18n/catalog'].import.startsWith('./dist/'));
  assert.ok(manifest.exports['./i18n/catalog'].types.startsWith('./dist/'));
});
