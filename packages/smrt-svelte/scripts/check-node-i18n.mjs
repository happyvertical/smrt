/** Guard the exact published adapter graph against accidental browser-barrel imports. */
import assert from 'node:assert/strict';
import { assembleApplicationCatalog, messageCatalog as uiCatalog } from '@happyvertical/smrt-ui/i18n/catalog';
import { messageCatalog as shellCatalog } from '../dist/i18n/catalog.js';
import { defineMessages } from '@happyvertical/smrt-ui/i18n/server';
import { buildI18nSnapshot } from '../dist/i18n/server.js';

assert.equal(typeof defineMessages, 'function');
const snapshot = await buildI18nSnapshot({
  locale: 'es',
  catalog: {
    packageName: 'node-import-check',
    messages: [
      { key: 'node.import.title', locale: 'en', template: 'Node import' },
      { key: 'node.import.title', locale: 'es', template: 'Importación de Node' },
    ],
  },
});
assert.deepEqual(snapshot, {
  locale: 'es',
  messages: { 'node.import.title': 'Importación de Node' },
});


// Validate the complete reusable inventories, not just a synthetic app key.
// This plain-Node import also proves the built server graph composes every
// shipped locale before any component or Svelte loader has been loaded.
const combined = assembleApplicationCatalog([uiCatalog, shellCatalog]);
const locales = [...new Set(combined.messages.map(({ locale }) => locale))];
for (const locale of locales) {
  const expected = Object.fromEntries(combined.messages
    .filter((message) => message.locale === locale)
    .map(({ key, template }) => [key, template]));
  const result = await buildI18nSnapshot({ locale, catalog: combined });
  assert.equal(result.locale, locale);
  assert.deepEqual(result.messages, expected);
}
