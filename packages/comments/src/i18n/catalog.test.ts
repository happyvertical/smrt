import {
  assembleApplicationCatalog,
  getMessagePlaceholders,
} from '@happyvertical/smrt-ui/i18n/catalog';
import { describe, expect, it } from 'vitest';
import { messageCatalog } from './catalog.js';

describe('server-safe shipped interface inventory', () => {
  it('includes exact en/es defaults before any lazy component is imported', () => {
    const english = messageCatalog.messages.filter(
      (row) => row.locale === 'en',
    );
    const spanish = messageCatalog.messages.filter(
      (row) => row.locale === 'es',
    );
    expect(english.length).toBeGreaterThan(10);
    expect(spanish.map((row) => row.key)).toEqual(
      english.map((row) => row.key),
    );
    for (const source of english) {
      const translated = spanish.find((row) => row.key === source.key);
      if (!translated) throw new Error(`Missing Spanish: ${source.key}`);
      expect(translated.template.trim()).not.toBe('');
      expect(getMessagePlaceholders(translated.template)).toEqual(
        getMessagePlaceholders(source.template),
      );
    }
    expect(
      assembleApplicationCatalog([messageCatalog, messageCatalog]).messages,
    ).toEqual(messageCatalog.messages);
    expect(assembleApplicationCatalog([messageCatalog]).messages).toEqual(
      messageCatalog.messages,
    );
  });
  it('rejects conflicting templates and mismatched translated variables', () => {
    const first = messageCatalog.messages[0];
    expect(() =>
      assembleApplicationCatalog([
        messageCatalog,
        { packageName: 'host', messages: [{ ...first, template: 'Conflict' }] },
      ]),
    ).toThrow(/Conflicting/);
    expect(() =>
      assembleApplicationCatalog([
        {
          packageName: 'host',
          messages: [
            { key: 'host.greeting', locale: 'en', template: 'Hello {name}' },
            { key: 'host.greeting', locale: 'es', template: 'Hola {wrong}' },
          ],
        },
      ]),
    ).toThrow(/Placeholder mismatch/);
  });
});
