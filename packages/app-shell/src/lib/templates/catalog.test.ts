import { describe, expect, it } from 'vitest';
import {
  entryProblem,
  ownModels,
  TemplateCatalog,
  type TemplateEntry,
  templateRecipes,
} from './catalog.ts';
import { recipesToEnable, templateCommands } from './commands.ts';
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

describe('a starter: a template that turns package recipes on (#6694)', () => {
  const starter = (
    recipes: unknown,
    models: Record<string, unknown> = {},
  ): TemplateEntry =>
    ({
      id: 'stock-and-orders',
      name: 'Stock and orders',
      description: 'Products, stock and orders.',
      icon: 'box',
      template: {
        format: 1,
        definition: { format: 1, name: 'Stock and orders', recipes, models },
      },
    }) as TemplateEntry;

  it('loads with no package installed: its recipes are checked when used', () => {
    const entry = starter(['products.simple', 'inventory.stock']);
    expect(entryProblem(entry)).toBeNull();
    const [summary] = new TemplateCatalog([entry]).list();
    expect(summary.recipes).toEqual([
      { id: 'products.simple', label: 'Products simple' },
      { id: 'inventory.stock', label: 'Inventory stock' },
    ]);
    expect(summary.models).toEqual([]);
    expect(templateRecipes(entry)).toEqual([
      'products.simple',
      'inventory.stock',
    ]);
  });

  it('carries lists of its own beside the recipes, never the recipes’ lists', () => {
    const entry = starter(['inventory.stock'], {
      Note: { fields: { title: { type: 'text' } } },
      StockLevel: { extends: '@acme/stock:StockLevel', fields: {} },
    });
    expect(entryProblem(entry)).toBeNull();
    expect(Object.keys(ownModels(entry.template.definition))).toEqual(['Note']);
    expect(
      new TemplateCatalog([entry]).list()[0].models.map(({ name }) => name),
    ).toEqual(['Note']);
  });

  it('refuses recipes that are not a list of recipe ids', () => {
    for (const bad of ['products.simple', [1], ['../x'], ['Products']])
      expect(entryProblem(starter(bad))).toMatch(/recipes is a list/);
  });

  it('turns its recipes on first, each after what it builds on, and skips what is on', () => {
    const entry = starter(
      ['commerce.sales', 'inventory.stock', 'products.simple'],
      {
        Note: { fields: { title: { type: 'text' } } },
        StockLevel: { extends: '@acme/stock:StockLevel', fields: {} },
      },
    );
    const needs = (id: string) => ({
      all:
        {
          'commerce.sales': ['inventory.stock'],
          'inventory.stock': ['products.simple'],
        }[id] ?? [],
    });
    expect(recipesToEnable(entry, { needs })).toEqual([
      'products.simple',
      'inventory.stock',
      'commerce.sales',
    ]);
    expect(recipesToEnable(entry, { needs, on: ['products.simple'] })).toEqual([
      'inventory.stock',
      'commerce.sales',
    ]);
    // With nothing known about what builds on what: as written.
    expect(recipesToEnable(entry)).toEqual([
      'commerce.sales',
      'inventory.stock',
      'products.simple',
    ]);
    expect(templateCommands(entry, { needs })).toEqual([
      { type: 'enableRecipe', recipe: 'products.simple' },
      { type: 'enableRecipe', recipe: 'inventory.stock' },
      { type: 'enableRecipe', recipe: 'commerce.sales' },
      {
        type: 'defineModel',
        name: 'Note',
        fields: { title: { type: 'text' } },
      },
    ]);
    // Two recipes that name each other still end, as written: the engine
    // then says what is missing.
    const loop = (id: string) => ({
      all: id === 'products.simple' ? ['inventory.stock'] : ['products.simple'],
    });
    expect(
      recipesToEnable(starter(['products.simple', 'inventory.stock']), {
        needs: loop,
      }),
    ).toEqual(['products.simple', 'inventory.stock']);
    // So does one that builds on a recipe the starter does not name.
    expect(
      recipesToEnable(starter(['inventory.stock', 'products.simple']), {
        needs: (id) => ({
          all: id === 'inventory.stock' ? ['not.in.this.starter'] : [],
        }),
      }),
    ).toEqual(['products.simple', 'inventory.stock']);
  });

  it('places a recipe once one of its alternatives is on or placed', () => {
    // a needs b or c; b builds on a. Only c, a, b works.
    const needs = (id: string) =>
      ({
        'x.a': { any: [['x.b', 'x.c']] },
        'x.b': { all: ['x.a'] },
      })[id] ?? {};
    expect(recipesToEnable(starter(['x.a', 'x.b', 'x.c']), { needs })).toEqual([
      'x.c',
      'x.a',
      'x.b',
    ]);
    // An alternative that is already on counts.
    expect(
      recipesToEnable(starter(['x.a', 'x.b']), { needs, on: ['x.c'] }),
    ).toEqual(['x.a', 'x.b']);
  });

  it('checks a malformed file as written', () => {
    for (const models of [null, [], 'x', 3])
      expect(
        entryProblem(starter(['products.simple'], models as never)),
      ).toMatch(/models must be an object/);
    expect(entryProblem(starter(null))).toMatch(/recipes is a list/);
    // Only a model that names what it extends is a recipe's.
    expect(
      entryProblem(
        starter(['products.simple'], { Bad: { extends: null, fields: 3 } }),
      ),
    ).toMatch(/invalid definition/);
    // A template with no recipes has no recipe lists to leave out.
    expect(
      entryProblem(
        starter([], { Bad: { extends: '@acme/stock:Bad', fields: {} } }),
      ),
    ).toMatch(/invalid definition/);
    // Ids as packages may write them.
    expect(entryProblem(starter(['human-resources.stock_take']))).toBeNull();
  });
});
