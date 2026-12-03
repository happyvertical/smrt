import { getMessagePlaceholders } from '@happyvertical/smrt-ui/i18n/catalog';
import { describe, expect, it } from 'vitest';
import { M as historyMessages } from '../svelte/history.messages.js';
import { messageCatalog as english } from './catalog.generated.js';
import { messageCatalog } from './catalog.js';

describe('server-safe exact interface catalog', () => {
  it('supplies an exact Spanish entry for every English default including lazy components', () => {
    const en = messageCatalog.messages.filter((m) => m.locale === 'en');
    const es = messageCatalog.messages.filter((m) => m.locale === 'es');
    expect(english.messages.length).toBeGreaterThan(0);
    expect(en.map((m) => m.key)).toEqual(
      [
        ...english.messages.map((m) => m.key),
        'inference.package.label',
        'inference.package.description',
      ].sort(),
    );
    expect(es.map((m) => m.key)).toEqual(en.map((m) => m.key));
    for (const source of english.messages) {
      expect(en.find((m) => m.key === source.key)?.template).toBe(
        source.template,
      );
    }
    for (const source of en) {
      const translation = es.find((m) => m.key === source.key)!;
      expect(translation.template.trim()).not.toBe('');
      expect(getMessagePlaceholders(translation.template)).toEqual(
        getMessagePlaceholders(source.template),
      );
    }
  });
  it('preserves the two qualified package captions and their authored defaults', () => {
    const captions = messageCatalog.messages.filter((m) =>
      m.key.startsWith('inference.package.'),
    );
    expect(
      captions.map(({ key, locale, template }) => ({ key, locale, template })),
    ).toEqual([
      {
        key: 'inference.package.description',
        locale: 'en',
        template:
          'Inference alias chains with classified failures, recorded fallback and ladder degradation, consumer-defined fusions, per-user and per-tenant bindings, the InferenceSettingsPanel, hosted provisioning and spend gate, and the smrt doctor --ai binding check, for SMRT inference tiers',
      },
      {
        key: 'inference.package.description',
        locale: 'es',
        template:
          'Cadenas de alias de inferencia con errores clasificados, registro de alternativas y degradación por niveles, fusiones definidas por consumidores, vinculaciones por usuario y organización, InferenceSettingsPanel, aprovisionamiento alojado y control de gasto, y la comprobación de vinculaciones `smrt doctor --ai`, para los niveles de inferencia SMRT',
      },
      { key: 'inference.package.label', locale: 'en', template: 'Inference' },
      { key: 'inference.package.label', locale: 'es', template: 'Inferencia' },
    ]);
  });
  it('keeps ownership and deterministic unique identities for request snapshots', () => {
    expect(
      new Set(messageCatalog.messages.map((m) => `${m.key}/${m.locale}`)).size,
    ).toBe(messageCatalog.messages.length);
    expect(
      messageCatalog.messages.every(
        (m) => m.packageName === messageCatalog.packageName,
      ),
    ).toBe(true);
  });
});

it('owns complete Spanish defaults for all incoming recorded-history captions and the explicit cost view', () => {
  const keys: string[] = Object.values(historyMessages).sort();
  expect(keys).toHaveLength(55);
  for (const locale of ['en', 'es']) {
    const messages = messageCatalog.messages.filter(
      (message) => message.locale === locale && keys.includes(message.key),
    );
    expect(messages.map((message) => message.key).sort()).toEqual(keys);
    expect(
      messages.every(
        (message) => message.packageName === '@happyvertical/smrt-inference',
      ),
    ).toBe(true);
  }
  for (const key of keys) {
    const en = messageCatalog.messages.find(
      (message) => message.key === key && message.locale === 'en',
    );
    const es = messageCatalog.messages.find(
      (message) => message.key === key && message.locale === 'es',
    );
    expect(getMessagePlaceholders(es?.template ?? '')).toEqual(
      getMessagePlaceholders(en?.template ?? ''),
    );
  }
});
