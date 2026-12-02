import { describe, expect, it } from 'vitest';
import { getMessagePlaceholders } from '../../i18n/catalog.js';
import { playgroundSpanishMessages } from '../../i18n/catalog.playground.es.js';
import { getRegisteredDefault } from '../../i18n/registry.js';
import playground, { getLocalizedPlayground } from '../playground.js';

describe('smrt-ui playground', () => {
  it('publishes themed base-control, data-table, capture, and touch previews', () => {
    expect(playground.packageName).toBe('@happyvertical/smrt-ui');
    expect(playground.entries.map((entry) => entry.id)).toEqual([
      'permission-picker',
      'code-selectors',
      'base-controls',
      'interactive-controls',
      'feedback-overlays',
      'collections',
      'data-table',
      'calendar',
      'capture',
      'styleless-mode',
      'touch-tools',
    ]);

    for (const entry of playground.entries) {
      expect(entry.loadComponent).toEqual(expect.any(Function));
      expect(entry.modes).toHaveProperty('mock');
    }
  });
});

describe('localized foundation manifest', () => {
  it('changes interface metadata while retaining preview identity and loaders', () => {
    const spanish = Object.fromEntries(
      playgroundSpanishMessages.map(({ key, template }) => [key, template]),
    );
    const localized = getLocalizedPlayground((key) => spanish[key] ?? key);
    expect(localized.displayName).toBe('Base de la interfaz');
    expect(localized.entries[0].title).toBe('Selector de permisos');
    for (const [index, entry] of localized.entries.entries()) {
      expect(entry.id).toBe(playground.entries[index].id);
      expect(entry.loadComponent).toBe(playground.entries[index].loadComponent);
      expect(entry.modes.mock.label).toBe('Interactivo');
      expect(entry.description).not.toContain('ui.playground.');
    }
    const english = getLocalizedPlayground(
      (key) => getRegisteredDefault(key) ?? key,
    );
    expect(english.displayName).toBe(playground.displayName);
    expect(english.entries.map(({ title }) => title)).toEqual(
      playground.entries.map(({ title }) => title),
    );
  });

  it('ships Spanish messages with the same named placeholders as English', () => {
    for (const { key, template } of playgroundSpanishMessages) {
      const english = getRegisteredDefault(key);
      expect(english, key).toBeDefined();
      expect(getMessagePlaceholders(template), key).toEqual(
        getMessagePlaceholders(english!),
      );
    }
  });
});
