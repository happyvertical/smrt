/** Guard the exact published adapter graph against accidental browser-barrel imports. */
import assert from 'node:assert/strict';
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
