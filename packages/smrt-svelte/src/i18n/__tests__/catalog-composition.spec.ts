import {
  assembleApplicationCatalog,
  getMessagePlaceholders,
  messageCatalog as uiCatalog,
} from '@happyvertical/smrt-ui/i18n/catalog';
import { describe, expect, it } from 'vitest';
import { messageCatalog as shellCatalog } from '../catalog.js';

describe('shared UI and Svelte shipped catalog composition', () => {
  it('agrees on every overlapping key and locale, preserving complete standalone inventories', () => {
    const ui = new Map(
      uiCatalog.messages.map((message) => [
        JSON.stringify([message.key, message.locale]),
        message.template,
      ]),
    );
    for (const message of shellCatalog.messages) {
      const source = ui.get(JSON.stringify([message.key, message.locale]));
      if (source !== undefined)
        expect(message.template, `${message.key} (${message.locale})`).toBe(
          source,
        );
    }
    const combined = assembleApplicationCatalog([uiCatalog, shellCatalog]);
    const locales = [...new Set(combined.messages.map(({ locale }) => locale))];
    expect(locales.sort()).toEqual(['en', 'es']);
    for (const catalog of [uiCatalog, shellCatalog, combined]) {
      const en = new Map(
        catalog.messages
          .filter(({ locale }) => locale === 'en')
          .map(({ key, template }) => [key, template]),
      );
      for (const locale of locales) {
        const localized = catalog.messages.filter(
          (message) => message.locale === locale,
        );
        expect(localized.map(({ key }) => key).sort()).toEqual(
          [...en.keys()].sort(),
        );
        for (const { key, template } of localized)
          expect(
            getMessagePlaceholders(template),
            `${key} (${locale})`,
          ).toEqual(getMessagePlaceholders(en.get(key) ?? ''));
      }
    }
  });
});
