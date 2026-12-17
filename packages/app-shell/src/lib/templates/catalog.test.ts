import { describe, expect, it } from 'vitest';
import {
  entryProblem,
  TemplateCatalog,
  type TemplateEntry,
} from './catalog.ts';
import { templateCommands } from './commands.ts';
import { SHIPPED_TEMPLATES } from './shipped.ts';

const mine = (
  id: string,
  over: Partial<TemplateEntry> = {},
): TemplateEntry => ({
  id,
  name: 'Mine',
  description: 'A product template.',
  icon: 'list',
  template: {
    format: 1,
    definition: {
      format: 1,
      name: 'Mine',
      recipes: [],
      models: { Thing: { fields: { title: { type: 'text' } } } },
    },
  },
  ...over,
});

describe('shipped catalog', () => {
  it('lists the everyday starting points, every one valid and structure only', () => {
    expect(SHIPPED_TEMPLATES.map((t) => t.id)).toEqual([
      'contacts',
      'customers-invoices',
      'customers-invoices-cad',
      'supplier-purchase-orders',
      'jobs-quotes',
      'stock-suppliers',
      'appointments',
    ]);
    for (const entry of SHIPPED_TEMPLATES) {
      expect(entryProblem(entry), entry.id).toBeNull();
      expect(entry.template.records).toBeUndefined();
    }
  });

  it('summarizes what each creates: model labels and field labels', () => {
    const list = new TemplateCatalog(SHIPPED_TEMPLATES).list();
    const invoices = list.find((t) => t.id === 'customers-invoices')!;
    expect(invoices.source).toBe('shipped');
    expect(invoices.models.map((m) => m.label)).toEqual([
      'Customers',
      'Invoices',
      'Invoice lines',
    ]);
    expect(invoices.models[1].fields).toContain('Invoice number');
  });
});

describe('registration', () => {
  it('a product registers its own template', () => {
    const catalog = new TemplateCatalog(SHIPPED_TEMPLATES);
    catalog.register(mine('mine'));
    expect(catalog.list().at(-1)).toMatchObject({
      id: 'mine',
      source: 'product',
    });
    expect(catalog.get('mine')?.name).toBe('Mine');
  });

  it('a product template with a shipped id replaces it', () => {
    const catalog = new TemplateCatalog(SHIPPED_TEMPLATES);
    catalog.register(mine('contacts', { name: 'People I know' }));
    const found = catalog.list().filter((t) => t.id === 'contacts');
    expect(found).toHaveLength(1);
    expect(found[0]).toMatchObject({
      name: 'People I know',
      source: 'product',
    });
  });

  it('a product can hide shipped templates; a hidden one cannot be applied', () => {
    const catalog = new TemplateCatalog(SHIPPED_TEMPLATES);
    catalog.hide('appointments', 'jobs-quotes');
    expect(catalog.list().map((t) => t.id)).not.toContain('appointments');
    expect(catalog.get('appointments')).toBeUndefined();
    expect(catalog.get('contacts')).toBeDefined();
  });

  it('refuses what cannot be listed safely', () => {
    expect(entryProblem(mine('Bad Id'))).toBe('invalid id');
    expect(entryProblem(mine('x', { icon: 'rocket' as never }))).toMatch(
      /icon/,
    );
    expect(
      entryProblem(
        mine('x', {
          template: {
            format: 1,
            definition: {
              format: 1,
              name: 'x',
              recipes: [],
              models: {
                A: {
                  fields: {},
                  methods: { go: { description: 'd', code: 'return 1;' } },
                },
              },
            },
          },
        }),
      ),
    ).toMatch(/method code/);
    expect(
      entryProblem(
        mine('x', {
          template: {
            ...mine('x').template,
            records: { Thing: [{ title: 'a' }] },
          },
        }),
      ),
    ).toMatch(/structure only/);
    expect(() =>
      new TemplateCatalog().register(mine('x', { name: '' })),
    ).toThrow();
  });
});

describe('templateCommands', () => {
  it('defines referenced models first, one defineModel each', () => {
    const entry = SHIPPED_TEMPLATES.find((t) => t.id === 'customers-invoices')!;
    const commands = templateCommands(entry);
    expect(commands.map((c) => c.type)).toEqual([
      'defineModel',
      'defineModel',
      'defineModel',
      'defineTransaction',
    ]);
    expect(
      commands.flatMap((command) =>
        command.type === 'defineModel' ? [command.name] : [],
      ),
    ).toEqual(['Customer', 'Invoice', 'InvoiceLine']);
    expect(commands.at(-1)).toMatchObject({
      definition: {
        kind: 'invoice',
        lines: { model: 'InvoiceLine', parentField: 'document' },
      },
    });
  });

  it('adds a reference field afterwards when two models point at each other', () => {
    const entry = mine('loop', {
      template: {
        format: 1,
        definition: {
          format: 1,
          name: 'loop',
          recipes: [],
          models: {
            A: { fields: { b: { type: 'reference', ref: 'B' } } },
            B: { fields: { a: { type: 'reference', ref: 'A' } } },
          },
        },
      },
    });
    const kinds = templateCommands(entry).map((c) => c.type);
    expect(kinds.filter((k) => k === 'defineModel')).toHaveLength(2);
    expect(kinds.filter((k) => k === 'addField')).toHaveLength(1);
    expect(kinds.indexOf('addField')).toBeGreaterThan(1);
  });
});
