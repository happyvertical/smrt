import {
  getMessagePlaceholders,
  pluralMessageKey,
} from '@happyvertical/smrt-ui/i18n/catalog';
import { expect, it } from 'vitest';
import { messageCatalog } from './catalog.js';
import { packageCatalogs } from './catalogs.js';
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

it('discovers generated form help labels and empty states in the pure en/es catalog', () => {
  for (const [key, locale, template] of [
    ['fields.help.label', 'en', 'Help'],
    ['fields.help.label', 'es', 'Ayuda'],
    ['fields.help.empty', 'en', 'No field help available.'],
    ['fields.help.empty', 'es', 'No hay ayuda disponible para los campos.'],
  ]) {
    expect(
      messageCatalog.messages.find(
        (entry) => entry.key === key && entry.locale === locale,
      ),
    ).toMatchObject({ key, locale, template });
  }
});

it('ships an exact Spanish translation for every generated and policy-control key', () => {
  const english = messageCatalog.messages.filter(
    (entry) => entry.locale === 'en',
  );
  expect(english.length).toBeGreaterThan(100);
  const spanish = new Map(
    messageCatalog.messages
      .filter((entry) => entry.locale === 'es')
      .map((entry) => [entry.key, entry.template]),
  );
  expect([...spanish.keys()].sort()).toEqual(
    english.map((entry) => entry.key).sort(),
  );
  for (const source of english) {
    expect(
      getMessagePlaceholders(spanish.get(source.key) ?? ''),
      source.key,
    ).toEqual(getMessagePlaceholders(source.template));
  }
});

it('composes the Fields catalog with its required package catalogs', () => {
  const packageNames = packageCatalogs.map((catalog) => catalog.packageName);
  expect(packageNames).toEqual([...new Set(packageNames)].sort());
  expect(packageNames).toEqual(
    expect.arrayContaining([
      '@happyvertical/smrt-core',
      '@happyvertical/smrt-fields',
      '@happyvertical/smrt-tenancy',
      '@happyvertical/smrt-ui',
      '@happyvertical/smrt-users',
    ]),
  );
  expect(packageCatalogs).toContain(messageCatalog);
});
