import { expect, it } from 'vitest';
import { LanguageRegistry } from '../language-registry.js';
import { validateLanguagePlaceholders } from '../language-settings.js';
import { messageCatalog } from './catalog.js';

it('exports the complete server-safe English and Spanish settings inventory', () => {
  const before = LanguageRegistry.getAll();
  const english = messageCatalog.messages.filter(
    (message) => message.locale === 'en',
  );
  const spanish = messageCatalog.messages.filter(
    (message) => message.locale === 'es',
  );
  expect(english.length).toBeGreaterThan(20);
  expect(spanish.map((message) => message.key).sort()).toEqual(
    english.map((message) => message.key).sort(),
  );
  for (const source of english) {
    const translated = spanish.find((message) => message.key === source.key);
    expect(translated).toBeDefined();
    expect(() =>
      validateLanguagePlaceholders(source.template, translated?.template ?? ''),
    ).not.toThrow();
  }
  expect(LanguageRegistry.getAll()).toEqual(before);
});
