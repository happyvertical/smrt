import {
  getMessagePlaceholders,
  pluralMessageKey,
} from '@happyvertical/smrt-ui/i18n/catalog';
import { expect, it } from 'vitest';
import { messageCatalog } from './catalog.js';
import { spanishMessages } from './spanish.js';

it('ships generated-form Spanish exact keys and full plural messages with stable variables', () => {
  const english = new Map(
    messageCatalog.messages
      .filter((entry) => entry.locale === 'en')
      .map((entry) => [entry.key, entry.template]),
  );
  for (const [key, translation] of Object.entries(spanishMessages)) {
    expect(english.has(key), key).toBe(true);
    const source = english.get(key);
    if (!source) throw new Error(`Missing English source: ${key}`);
    expect(getMessagePlaceholders(translation)).toEqual(
      getMessagePlaceholders(source),
    );
  }
  expect(spanishMessages[pluralMessageKey('fields.advanced', 1, 'es')]).toBe(
    'Avanzado · {count} campo',
  );
  expect(spanishMessages[pluralMessageKey('fields.advanced', 2, 'es')]).toBe(
    'Avanzado · {count} campos',
  );
  expect(messageCatalog.packageName).toBe('@happyvertical/smrt-fields');
});
