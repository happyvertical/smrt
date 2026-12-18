import {
  assembleApplicationCatalog,
  validateMessagePlaceholders,
} from '@happyvertical/smrt-ui/i18n/catalog';
import { describe, expect, it } from 'vitest';
import { messageCatalog as productKit } from '../../../smrt-product-kit/src/i18n/catalog.js';
import { messageCatalog as workbench } from '../../../smrt-workbench/src/i18n/catalog.js';
import { messageCatalog as scaffold } from '../../../template-sveltekit/src/i18n/catalog.js';
import { createLocalizedApprovals } from '../lib/ui/approvals.js';
import { createLocalizedChanges } from '../lib/ui/changes.js';
import { createLocalizedCommandSummary } from '../lib/ui/command-summary.js';
import { createLocalizedFields } from '../lib/ui/fields.js';
import { createLocalizedFormat } from '../lib/ui/format.js';
import { createLocalizedImport } from '../lib/ui/import.js';
import { createLocalizedMenu } from '../lib/ui/menu.js';
import { messageCatalog as appShell } from './catalog.js';
import { interfaceCount } from './count.js';
import { fieldSpanishMessages } from './field-catalog.es.js';
import { fieldEnglishMessages } from './field-messages.js';
import { localeDirection, resolveRequestLocale } from './locales.js';
import { englishTranslate } from './translate.js';

const catalogs = [appShell, productKit, workbench, scaffold];
const spanish = Object.fromEntries(
  catalogs
    .flatMap((c) => c.messages)
    .filter((m) => m.locale === 'es')
    .map((m) => [m.key, m.template]),
);
const translate = (key: string, variables: Record<string, unknown> = {}) =>
  (spanish[key] ?? key).replace(/\{([^{}]+)\}/g, (token, name) =>
    Object.hasOwn(variables, name) ? String(variables[name] ?? '') : token,
  );
describe('owned interface catalogs', () => {
  it('inventories all 94 proven stock shell field labels without renaming source fields or inventing help', () => {
    expect(Object.keys(fieldEnglishMessages)).toHaveLength(94);
    expect(
      fieldEnglishMessages['app_shell.fields.App.currentVersion.label'],
    ).toBe('currentVersion');
    expect(
      fieldSpanishMessages['app_shell.fields.App.currentVersion.label'],
    ).toBe('Versión actual');
    expect(
      Object.keys(fieldEnglishMessages).every((key) => key.endsWith('.label')),
    ).toBe(true);
  });
  for (const catalog of catalogs)
    it(`${catalog.packageName} inventories every Spanish default without importing components`, () => {
      expect(
        catalog.messages.filter((m) => m.locale === 'en').length,
      ).toBeGreaterThan(20);
      for (const message of catalog.messages.filter((m) => m.locale === 'en')) {
        const translated = catalog.messages.find(
          (m) => m.locale === 'es' && m.key === message.key,
        );
        expect(translated, message.key).toBeDefined();
        expect(
          validateMessagePlaceholders(message.template, translated!.template),
          message.key,
        ).toBe(true);
      }
      expect(() => assembleApplicationCatalog([catalog])).not.toThrow();
    });
  it('keeps domain text while translating validation, navigation and command summaries', () => {
    expect(
      createLocalizedMenu(translate, 'es')
        .buildMenu({
          models: {
            Cliente: { label: 'Customer entered title', fields: {} },
          } as never,
          reports: {},
        })
        .map((x) => x.label),
    ).toEqual(['Inicio', 'Customer entered title']);
    expect(
      createLocalizedFields(translate, 'es').coerceInput(
        { type: 'text', required: true },
        '',
      ),
    ).toEqual({ ok: false, error: 'Este campo es obligatorio' });
    expect(
      createLocalizedCommandSummary(translate, 'es').commandSummary({
        type: 'defineModel',
        name: 'Client',
        label: 'My exact domain name',
      }),
    ).toBe('Añadir modelo: My exact domain name');
  });
  it('renders owner operation choices from the shipped workbook catalogs', () => {
    const choices = 'app_shell.workbook_design.operation_choices';
    const related = 'app_shell.workbook_design.operation_related';
    const variables = { source: 'Service History', target: 'Asset Register' };
    expect(englishTranslate(choices)).toBe('Tasks you can add');
    expect(englishTranslate(related, variables)).toBe(
      'Add Service History to Asset Register',
    );
    expect(translate(choices)).toBe('Tareas que puedes añadir');
    expect(translate(related, variables)).toBe(
      'Añadir Service History a Asset Register',
    );
  });
  it('uses safe localized labels for unknown external enum values', () => {
    expect(
      createLocalizedImport(translate, 'es').previewType({ type: 'text' }),
    ).toBe('texto');
    expect(
      createLocalizedImport(translate, 'es').previewType({
        type: 'future-type',
      }),
    ).toBe('Tipo desconocido');
    expect(
      createLocalizedApprovals(translate, 'es').statusLabel('future-state'),
    ).toBe('Resultado desconocido');
  });
  it('uses whole count variants for zero, one and many without English suffixes', () => {
    expect(
      [0, 1, 2].map((n) => interfaceCount(n, 'change', translate, 'es')),
    ).toEqual(['0 cambios', '1 cambio', '2 cambios']);
    const changes = { count: 2, checkState: 'ready', blockers: [] } as never;
    expect(
      createLocalizedChanges(translate, 'es').planPill(changes)?.label,
    ).toBe('2 cambios pendientes. Revisar.');
  });
  it('formats dates and relative time in the active locale with an explicit time zone', () => {
    expect(
      createLocalizedFormat(translate, 'es', 'UTC').timeAgo(
        '2026-06-10T11:55:00Z',
        Date.parse('2026-06-10T12:00:00Z'),
      ),
    ).toBe('hace 5 minutos');
    expect(
      createLocalizedFormat(translate, 'es', 'UTC').fullTime(
        '2026-06-10T12:00:00Z',
      ),
    ).toContain('12:00');
    expect(
      createLocalizedFormat(translate, 'es', 'America/Edmonton').fullTime(
        '2026-06-10T12:00:00Z',
      ),
    ).toContain('6:00');
  });
  it('uses the scaffold precedence contract without enabling unknown languages', () => {
    expect(
      resolveRequestLocale({
        explicit: 'es-MX',
        cookie: 'en',
        acceptLanguage: 'en',
      }),
    ).toBe('es');
    expect(
      resolveRequestLocale({
        explicit: 'xx',
        cookie: 'es',
        acceptLanguage: 'en',
      }),
    ).toBe('es');
    expect(resolveRequestLocale({ acceptLanguage: 'en;q=0.2,es;q=0.9' })).toBe(
      'es',
    );
    expect(resolveRequestLocale({ acceptLanguage: 'es;q=0,xx' })).toBe('en');
    expect(localeDirection('az-Arab')).toBe('rtl');
    expect(localeDirection('es')).toBe('ltr');
  });
});
