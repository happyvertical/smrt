import { readFileSync } from 'node:fs';
import {
  assembleApplicationCatalog,
  getMessagePlaceholders,
} from '@happyvertical/smrt-ui/i18n/catalog';
import { describe, expect, it } from 'vitest';
import { messageCatalog } from './catalog.js';
import { spanishMessages } from './spanish.js';

describe('content package interface inventory', () => {
  it('ships exact Spanish for every English key with identical named placeholders', () => {
    const english = messageCatalog.messages.filter(
      (entry) => entry.locale === 'en',
    );
    expect(english.length).toBeGreaterThan(1000);
    expect(Object.keys(spanishMessages).sort()).toEqual(
      english.map((entry) => entry.key).sort(),
    );
    for (const source of english) {
      expect(spanishMessages[source.key]?.trim(), source.key).toBeTruthy();
      expect(
        getMessagePlaceholders(spanishMessages[source.key]),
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
