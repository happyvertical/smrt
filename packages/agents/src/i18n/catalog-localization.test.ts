import { readFileSync } from 'node:fs';
import { getMessagePlaceholders } from '@happyvertical/smrt-ui/i18n/catalog';
import { describe, expect, it } from 'vitest';
import { messageCatalog as english } from './catalog.generated.js';
import { messageCatalog } from './catalog.js';

describe('server-safe exact interface catalog', () => {
  it('discovers module and lazy playground metadata without importing components', () => {
    const keys = new Set(messageCatalog.messages.map((m) => m.key));
    for (const file of ['../ui.ts', '../svelte/playground.ts']) {
      const source = readFileSync(new URL(file, import.meta.url), 'utf8');
      const declared = [
        ...source.matchAll(
          /(?:label|title|displayName|description)Key:\s*['"]([^'"]+)['"]/g,
        ),
      ].map((m) => m[1]);
      expect(declared.length).toBeGreaterThan(0);
      for (const key of declared) expect(keys.has(key)).toBe(true);
    }
  });
  it('supplies an exact Spanish entry for every English default including lazy components', () => {
    const es = messageCatalog.messages.filter((m) => m.locale === 'es');
    expect(english.messages.length).toBeGreaterThan(0);
    expect(es.map((m) => m.key)).toEqual(
      messageCatalog.messages
        .filter((m) => m.locale === 'en')
        .map((m) => m.key),
    );
    for (const source of messageCatalog.messages.filter(
      (m) => m.locale === 'en',
    )) {
      const translation = es.find((m) => m.key === source.key)!;
      expect(translation.template.trim()).not.toBe('');
      expect(getMessagePlaceholders(translation.template)).toEqual(
        getMessagePlaceholders(source.template),
      );
    }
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
