import { describe, expect, it } from 'vitest';
import { english, spanish } from '../template/src/lib/i18n/messages.catalog';
import { shellSpanish } from '../template/src/lib/i18n/shell-spanish';
import { messageCatalog as shell } from '../../smrt-svelte/src/i18n/catalog.generated';

describe('reviewed bilingual starter defaults', () => {
  const placeholders = (text: string) => [...text.matchAll(/\{([^{}]+)\}/g)].map((match) => match[1]).sort();
  it('ships every starter key in English and Spanish as pure data', () => {
    expect(Object.keys(spanish).sort()).toEqual(Object.keys(english).sort());
    for (const key of Object.keys(english) as (keyof typeof english)[]) {
      expect(spanish[key].trim()).not.toBe('');
      expect(placeholders(spanish[key])).toEqual(placeholders(english[key]));
    }
  });
  it('preserves shared shell keys and named placeholders', () => {
    const defaults = new Map(shell.messages.map((message) => [message.key, message.template]));
    for (const [key, translation] of Object.entries(shellSpanish)) {
      expect(defaults.has(key), `Unknown shared shell key ${key}`).toBe(true);
      expect(placeholders(translation), key).toEqual(placeholders(defaults.get(key) ?? ''));
    }
    expect(shellSpanish['ui.app_shell.color_scheme_dark']).toBe('Modo oscuro');
  });
});
