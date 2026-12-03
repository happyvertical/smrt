import { readFileSync } from 'node:fs';
import {
  assembleApplicationCatalog,
  getMessagePlaceholders,
} from '@happyvertical/smrt-ui/i18n/catalog';
import { describe, expect, it } from 'vitest';
import { messageCatalog as baseEnglish } from './catalog.generated.js';
import { messageCatalog } from './catalog.js';
import { enumSpanishMessages } from './enum-catalog.es.js';
import { enumEnglishMessages } from './enum-messages.js';
import { modelSpanishMessages } from './model-catalog.es.js';
import { modelContextSpanishMessages } from './model-context-catalog.es.js';
import { modelContextEnglishMessages } from './model-context-messages.js';
import { modelEnglishMessages } from './model-messages.js';
import { modelPluralSpanishMessages } from './model-plural-catalog.es.js';
import { modelPluralEnglishMessages } from './model-plural-messages.js';
import { packageSpanishMessages } from './package-catalog.es.js';
import { packageEnglishMessages } from './package-messages.js';
import { screenFieldSpanishMessages } from './screen-field-catalog.es.js';
import { screenFieldEnglishMessages } from './screen-field-messages.js';
import { spanishMessages } from './spanish.js';

describe('content package interface inventory', () => {
  it('ships exact Spanish for every English key with identical named placeholders', () => {
    const english = messageCatalog.messages.filter(
      (entry) => entry.locale === 'en',
    );
    expect(english.length).toBeGreaterThan(1000);
    // Base and supplemental sources are independent of the final wrapper.
    expect(Object.keys(spanishMessages).sort()).toEqual(
      baseEnglish.messages.map((entry) => entry.key).sort(),
    );
    const expectedEnglish = Object.fromEntries([
      ...baseEnglish.messages.map((entry) => [entry.key, entry.template]),
      ...Object.entries(modelEnglishMessages),
      ...Object.entries(enumEnglishMessages),
      ...Object.entries(screenFieldEnglishMessages),
      ...Object.entries(modelPluralEnglishMessages),
      ...Object.entries(modelContextEnglishMessages),
      ...Object.entries(packageEnglishMessages),
    ]);
    const expectedSpanish = Object.fromEntries([
      ...Object.entries(spanishMessages),
      ...Object.entries(modelSpanishMessages),
      ...Object.entries(enumSpanishMessages),
      ...Object.entries(screenFieldSpanishMessages),
      ...Object.entries(modelPluralSpanishMessages),
      ...Object.entries(modelContextSpanishMessages),
      ...Object.entries(packageSpanishMessages),
    ]);
    const spanish = messageCatalog.messages.filter(
      (entry) => entry.locale === 'es',
    );
    expect(Object.keys(expectedEnglish)).toHaveLength(1670);
    expect(Object.keys(expectedSpanish).sort()).toEqual(
      Object.keys(expectedEnglish).sort(),
    );
    for (const [actual, expected] of [
      [english, expectedEnglish],
      [spanish, expectedSpanish],
    ] as const) {
      expect(actual.map((entry) => entry.key).sort()).toEqual(
        Object.keys(expected).sort(),
      );
      expect(
        Object.fromEntries(actual.map((entry) => [entry.key, entry.template])),
      ).toEqual(expected);
    }

    for (const source of english) {
      expect(expectedSpanish[source.key]?.trim(), source.key).toBeTruthy();
      expect(
        getMessagePlaceholders(expectedSpanish[source.key]),
        source.key,
      ).toEqual(getMessagePlaceholders(source.template));
    }
    expect(spanishMessages['content.content_title_field.dynamic_1']).toBe(
      'Título',
    );
    expect(
      spanishMessages['content.content_transparency_report.dynamic_2'],
    ).toBe('No hay ninguna instantánea de transparencia disponible.');
  });

  it('discovers lazy editor, routes and metadata without importing component registration', () => {
    expect(
      assembleApplicationCatalog([messageCatalog, messageCatalog]),
    ).toEqual(assembleApplicationCatalog([messageCatalog]));
    const source = readFileSync(
      new URL('./catalog.ts', import.meta.url),
      'utf8',
    );
    expect(source).not.toMatch(/\.svelte|\/svelte|defineMessages/);
    for (const key of [
      'content.content_picture_drawer.title',
      'content.metadata.module_label_1',
      'content.facts.heading',
    ]) {
      expect(
        messageCatalog.messages.some((entry) => entry.key === key),
        key,
      ).toBe(true);
    }
  });
});
