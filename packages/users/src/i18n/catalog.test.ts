import { getMessagePlaceholders } from '@happyvertical/smrt-ui/i18n/catalog';
import { describe, expect, it } from 'vitest';
import { messageCatalog as profiles } from '../../../profiles/src/i18n/catalog.js';
import { messageCatalog as tenancy } from '../../../tenancy/src/i18n/catalog.js';
import { messageCatalog } from './catalog.js';

for (const catalog of [messageCatalog, tenancy, profiles]) {
  describe(`${catalog.packageName} server catalog`, () => {
    it('ships exact Spanish for every interface key with identical named placeholders', () => {
      const english = catalog.messages.filter((entry) => entry.locale === 'en');
      const spanish = catalog.messages.filter((entry) => entry.locale === 'es');
      expect(english.length).toBeGreaterThan(0);
      expect(spanish.map((entry) => entry.key).sort()).toEqual(
        english.map((entry) => entry.key).sort(),
      );
      expect(
        new Set(catalog.messages.map((entry) => `${entry.key}:${entry.locale}`))
          .size,
      ).toBe(catalog.messages.length);
      for (const entry of english) {
        const translated = spanish.find((item) => item.key === entry.key);
        expect(translated?.template, entry.key).toBeTruthy();
        expect(getMessagePlaceholders(translated?.template ?? '')).toEqual(
          getMessagePlaceholders(entry.template),
        );
      }
    });
  });
}
