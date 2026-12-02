import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  type ApplicationMessageCatalog,
  assembleApplicationCatalog,
  getMessagePlaceholders,
  messageCatalog,
  pluralMessageKey,
  selectMessageKey,
  validateMessagePlaceholders,
} from '../catalog.js';
import { renderTemplate } from '../render.js';

const app = (template = 'Hello {name}'): ApplicationMessageCatalog => ({
  packageName: 'app',
  messages: [{ key: 'app.lazy.greeting', locale: 'en', template }],
});

describe('explicit application catalogs', () => {
  it('discovers lazy-route messages without importing route components, independent of order', () => {
    const before = structuredClone(messageCatalog);
    const first = assembleApplicationCatalog([messageCatalog, app()]);
    expect(first).toEqual(
      assembleApplicationCatalog([app(), messageCatalog, app()]),
    );
    expect(
      first.messages.find((message) => message.key === 'app.lazy.greeting')
        ?.template,
    ).toBe('Hello {name}');
    expect(messageCatalog).toEqual(before);
    expect(
      first.messages.find((entry) => entry.key === 'ui.data_table.empty')
        ?.packageName,
    ).toBe('@happyvertical/smrt-ui');
    expect(assembleApplicationCatalog([first]).messages).toEqual(
      first.messages,
    );
  });
  it('rejects conflicting definitions and malformed external values', () => {
    expect(() => assembleApplicationCatalog([app(), app('Different')])).toThrow(
      'Conflicting',
    );
    expect(() =>
      assembleApplicationCatalog([{ packageName: '', messages: [] }]),
    ).toThrow('packageName');
    expect(() =>
      assembleApplicationCatalog([
        {
          packageName: 'app',
          messages: [{ key: '', locale: 'en', template: '' }],
        },
      ]),
    ).toThrow('key');
    expect(() =>
      assembleApplicationCatalog([
        {
          packageName: 'app',
          messages: [
            { key: 'app.key', locale: 'invalid_locale', template: '' },
          ],
        },
      ]),
    ).toThrow();
  });
  it('canonicalizes locale and rejects placeholder mismatch across translations', () => {
    expect(
      assembleApplicationCatalog([
        {
          packageName: 'app',
          messages: [{ key: 'app.key', locale: 'es-mx', template: 'Hola' }],
        },
      ]).messages[0].locale,
    ).toBe('es-MX');
    expect(() =>
      assembleApplicationCatalog([
        app(),
        {
          packageName: 'app',
          messages: [
            {
              key: 'app.lazy.greeting',
              locale: 'es',
              template: 'Hola {nombre}',
            },
          ],
        },
      ]),
    ).toThrow('Placeholder');
    expect(getMessagePlaceholders('{name}: {count}, {name}')).toEqual([
      'count',
      'name',
    ]);
    expect(
      validateMessagePlaceholders('{name}: {count}', '{count}, {name}'),
    ).toBe(true);
    expect(validateMessagePlaceholders('{name}', '{other}')).toBe(false);
  });
  it('ships Spanish stock text and accessible names with identical placeholders', () => {
    const es = Object.fromEntries(
      messageCatalog.messages
        .filter((entry) => entry.locale === 'es')
        .map((entry) => [entry.key, entry.template]),
    );
    expect(es['ui.data_table.empty']).toBe('No hay datos disponibles');
    expect(renderTemplate(es['ui.data_table.select_row'], { row: 'Ana' })).toBe(
      'Seleccionar Ana',
    );
    expect(es['ui.pagination.previous_page']).toBe('Página anterior');
  });
  it('renders whole-message plurals and selects without treating rich content as HTML', () => {
    expect(pluralMessageKey('app.items', 1, 'es')).toBe('app.items_one');
    expect(pluralMessageKey('app.items', 2, 'es')).toBe('app.items_other');
    expect(selectMessageKey('app.status', 'unknown', ['open', 'closed'])).toBe(
      'app.status_other',
    );
    expect(
      renderTemplate('Hello {name}', { name: '<script>bad()</script>' }),
    ).toBe('Hello <script>bad()</script>');
    expect(
      new Intl.NumberFormat('es-ES', {
        style: 'currency',
        currency: 'EUR',
      }).format(12.5),
    ).toContain('12,50');
  });
  it('keeps generated inventories current without evaluating UI modules', () => {
    expect(() =>
      execFileSync(
        process.execPath,
        ['scripts/generate-message-catalogs.mjs', '--check'],
        { cwd: path.resolve(process.cwd(), '../..'), stdio: 'pipe' },
      ),
    ).not.toThrow();
  });
});
