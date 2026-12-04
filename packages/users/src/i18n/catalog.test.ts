import { getMessagePlaceholders } from '@happyvertical/smrt-ui/i18n/catalog';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { messageCatalog as profiles } from '../../../profiles/src/i18n/catalog.js';
import { messageCatalog as tenancy } from '../../../tenancy/src/i18n/catalog.js';
import { messageCatalog as englishCatalog } from './catalog.generated.js';
import { messageCatalog } from './catalog.js';
import { enumSpanishMessages } from './enum-catalog.es.js';
import { enumEnglishMessages } from './enum-messages.js';
import { fieldSpanishMessages } from './field-catalog.es.js';
import { fieldEnglishMessages } from './field-messages.js';
import { modelSpanishMessages } from './model-catalog.es.js';
import { modelContextSpanishMessages } from './model-context-catalog.es.js';
import { modelContextEnglishMessages } from './model-context-messages.js';
import { modelEnglishMessages } from './model-messages.js';
import { modelPluralSpanishMessages } from './model-plural-catalog.es.js';
import { modelPluralEnglishMessages } from './model-plural-messages.js';
import { packageSpanishMessages } from './package-catalog.es.js';
import { packageEnglishMessages } from './package-messages.js';
import { plannerFieldSpanishMessages } from './planner-field-catalog.es.js';
import { plannerFieldEnglishMessages } from './planner-field-messages.js';
import { screenFieldSpanishMessages } from './screen-field-catalog.es.js';
import { screenFieldEnglishMessages } from './screen-field-messages.js';
import { spanishMessages } from './spanish.js';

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

describe('users management server catalog', () => {
  it('retains management messages while adding auth messages before components render', () => {
    const english = messageCatalog.messages.filter(
      (entry) => entry.locale === 'en',
    );
    const supported = english.filter((entry) =>
      /users\.(management|user_form|user_list|invite_user_modal)\./.test(
        entry.key,
      ),
    );
    expect(supported.length).toBeGreaterThan(25);
    expect(messageCatalog.packageName).toBe('@happyvertical/smrt-users');
    expect(
      messageCatalog.messages.find(
        (entry) => entry.key === 'users.auth.sign_in' && entry.locale === 'es',
      )?.template,
    ).toBe('Iniciar sesión');
  });
});

describe('complete Users catalog assembly', () => {
  afterEach(() => {
    vi.doUnmock('./model-messages.js');
    vi.doUnmock('./catalog.generated.js');
    vi.resetModules();
  });

  it('owns and canonically orders every complete inventory message', () => {
    expect(messageCatalog.packageName).toBe('@happyvertical/smrt-users');
    expect(
      new Set(messageCatalog.messages.map((message) => message.packageName)),
    ).toEqual(new Set(['@happyvertical/smrt-users']));
    const identities = messageCatalog.messages.map((message) =>
      JSON.stringify([message.key, message.locale]),
    );
    expect(identities).toEqual([...identities].sort());
  });

  it('preserves every exact authored English and Spanish key/template pair', () => {
    const groups = [
      ['en', fieldEnglishMessages],
      ['es', fieldSpanishMessages],
      ['en', modelEnglishMessages],
      ['es', modelSpanishMessages],
      ['en', enumEnglishMessages],
      ['es', enumSpanishMessages],
      ['en', plannerFieldEnglishMessages],
      ['es', plannerFieldSpanishMessages],
      ['en', screenFieldEnglishMessages],
      ['es', screenFieldSpanishMessages],
      ['en', modelPluralEnglishMessages],
      ['es', modelPluralSpanishMessages],
      ['en', modelContextEnglishMessages],
      ['es', modelContextSpanishMessages],
      ['en', packageEnglishMessages],
      ['es', packageSpanishMessages],
      ['es', spanishMessages],
    ] as const;
    const expected = [
      ...englishCatalog.messages,
      ...groups.flatMap(([locale, messages]) =>
        Object.entries(messages).map(([key, template]) => ({
          key,
          locale,
          template,
        })),
      ),
    ];
    const pairs = (
      messages: readonly { key: string; locale: string; template: string }[],
    ) =>
      messages
        .map(({ key, locale, template }) =>
          JSON.stringify([key, locale, template]),
        )
        .sort();
    expect(pairs(messageCatalog.messages)).toEqual(pairs(expected));
  });

  it('rejects a conflicting supplemental definition at the actual public catalog boundary', async () => {
    vi.resetModules();
    vi.doMock('./model-messages.js', () => ({
      modelEnglishMessages: {
        ...modelEnglishMessages,
        'users.auth.sign_in': 'Conflicting sign-in text',
      },
    }));
    await expect(import('./catalog.js')).rejects.toThrow(
      'Conflicting message users.auth.sign_in (en)',
    );
  });

  it('deduplicates an identical supplemental definition without mutating its input', async () => {
    const source = englishCatalog.messages.find(
      (message) =>
        message.key === 'users.auth.sign_in' && message.locale === 'en',
    );
    if (!source) throw new Error('The shipped sign-in default is required');
    const supplement = {
      ...modelEnglishMessages,
      [source.key]: source.template,
    };
    const before = { ...supplement };
    vi.resetModules();
    vi.doMock('./model-messages.js', () => ({
      modelEnglishMessages: supplement,
    }));
    const { messageCatalog: assembled } = await import('./catalog.js');
    expect(
      assembled.messages.filter(
        (message) =>
          message.key === source.key && message.locale === source.locale,
      ),
    ).toHaveLength(1);
    expect(supplement).toEqual(before);
  });

  it('preserves an explicitly foreign message owner while retaining the Users catalog identity', async () => {
    const foreign = {
      key: 'users.catalog.explicit_owner',
      locale: 'en',
      template: 'Host-authored label',
      packageName: '@host/labels',
    };
    vi.resetModules();
    vi.doMock('./catalog.generated.js', () => ({
      messageCatalog: {
        packageName: englishCatalog.packageName,
        messages: [...englishCatalog.messages, foreign],
      },
    }));
    const { messageCatalog: assembled } = await import('./catalog.js');
    expect(assembled.packageName).toBe('@happyvertical/smrt-users');
    expect(
      assembled.messages.find((message) => message.key === foreign.key),
    ).toEqual(foreign);
  });
});
