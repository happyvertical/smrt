import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { messageCatalog } from './catalog.js';
import { fieldSpanishMessages } from './field-catalog.es.js';
import { fieldEnglishMessages } from './field-messages.js';

const placeholders = (value: string) =>
  [...value.matchAll(/\{([A-Za-z_][A-Za-z0-9_]*)\}/g)]
    .map((match) => match[1])
    .sort();
describe('package localization catalog', () => {
  it('publishes exact Spanish generated-field labels without mutating field identifiers', () => {
    expect(Object.keys(fieldEnglishMessages).sort()).toEqual(
      Object.keys(fieldSpanishMessages).sort(),
    );
    for (const [key, template] of Object.entries(fieldEnglishMessages)) {
      expect(
        messageCatalog.messages.find(
          (message) => message.key === key && message.locale === 'en',
        )?.template,
      ).toBe(template);
      expect(
        messageCatalog.messages.find(
          (message) => message.key === key && message.locale === 'es',
        )?.template,
      ).toBe(fieldSpanishMessages[key]);
      expect(fieldSpanishMessages[key]?.trim(), key).toBeTruthy();
    }
  });

  it('includes every statically referenced owned component key before lazy UI imports', () => {
    const keys = new Set(
      messageCatalog.messages
        .filter((message) => message.locale === 'en')
        .map((message) => message.key),
    );
    const walk = (directory: string): string[] =>
      readdirSync(directory, { withFileTypes: true }).flatMap((entry) =>
        entry.isDirectory()
          ? walk(join(directory, entry.name))
          : [join(directory, entry.name)],
      );
    for (const file of walk(
      fileURLToPath(new URL('../', import.meta.url)),
    ).filter(
      (file) => file.endsWith('.svelte') && !file.includes('__tests__'),
    )) {
      for (const match of readFileSync(file, 'utf8').matchAll(
        /B\[['"]([^'"]+)['"]\]/g,
      ))
        expect(keys.has(match[1]), `${file}: ${match[1]}`).toBe(true);
    }
  });

  it('catalogs authored metadata keys used by lazy discovery and generated field help', () => {
    const keys = new Set(
      messageCatalog.messages
        .filter((message) => message.locale === 'en')
        .map((message) => message.key),
    );
    const walk = (directory: string): string[] =>
      readdirSync(directory, { withFileTypes: true }).flatMap((entry) =>
        entry.isDirectory()
          ? walk(join(directory, entry.name))
          : [join(directory, entry.name)],
      );
    for (const file of walk(
      fileURLToPath(new URL('../', import.meta.url)),
    ).filter(
      (file) =>
        file.endsWith('.ts') &&
        !file.includes('__tests__') &&
        !file.endsWith('.test.ts'),
    )) {
      for (const match of readFileSync(file, 'utf8').matchAll(
        /(?:label|description|displayName|title|summary|help|noun|fallback|message)Key\s*[:=]\s*['"]([^'"]+)['"]/g,
      )) {
        if (match[1].startsWith('timesheets.') && !match[1].endsWith('.'))
          expect(keys.has(match[1]), `${file}: ${match[1]}`).toBe(true);
      }
    }
  });
  it('has one exact Spanish translation per English message with identical named variables', () => {
    const english = messageCatalog.messages.filter(
      (message) => message.locale === 'en',
    );
    const spanish = messageCatalog.messages.filter(
      (message) => message.locale === 'es',
    );
    expect(english.length).toBeGreaterThan(0);
    expect(new Set(english.map((message) => message.key)).size).toBe(
      english.length,
    );
    expect(new Set(spanish.map((message) => message.key)).size).toBe(
      spanish.length,
    );
    expect(spanish.map((message) => message.key).sort()).toEqual(
      english.map((message) => message.key).sort(),
    );
    for (const message of english) {
      const translated = spanish.find(
        (candidate) => candidate.key === message.key,
      );
      expect(translated?.template.trim(), message.key).toBeTruthy();
      expect(placeholders(translated!.template), message.key).toEqual(
        placeholders(message.template),
      );
      expect(translated!.template, message.key).not.toMatch(
        /^(?:ES:|Español:|\[es\])/,
      );
    }
  });
  it('supplies real Spanish interface copy independently of UI imports', () => {
    const spanish = messageCatalog.messages.filter(
      (message) => message.locale === 'es',
    );
    expect(spanish.some((message) => /[áéíóúñ¿¡]/.test(message.template))).toBe(
      true,
    );
    expect(messageCatalog.packageName).toBe('@happyvertical/smrt-timesheets');
  });
});
