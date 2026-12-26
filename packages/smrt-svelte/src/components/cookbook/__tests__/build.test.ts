import type { Cookbook } from '@happyvertical/smrt-types';
import { beforeAll, describe, expect, it } from 'vitest';
import { createWidgetRegistry } from '../../overview/registry.js';
import type {
  OverviewWidget,
  WidgetLoadContext,
} from '../../overview/types.js';
import { registerCoreWidgets } from '../../overview/widgets/core.js';
import {
  applyShellLayout,
  normalizeShellLayout,
  renameShellItem,
} from '../../workspace/admin-shell/layout.js';
import {
  buildCookbookShell,
  cookbookScreenDefinition,
  humanize,
  pluralize,
} from '../build.js';
import { narrowCatalog } from '../catalog.js';
import { loadSectionWidget } from '../page.js';
import type { CookbookCatalog } from '../types.js';
import {
  FIXTURE_NAMES,
  readFixture,
  workspaceCatalog,
} from './workspace-catalog.js';

let catalog: CookbookCatalog;
beforeAll(async () => {
  catalog = await workspaceCatalog();
}, 120_000);

const fixture = (name: string) => readFixture(name) as Cookbook;

/** The headings and entry labels the shell shows once the layout applies. */
function visibleNav(shell: ReturnType<typeof buildCookbookShell>) {
  return applyShellLayout(
    [],
    shell.navGroups,
    undefined,
    shell.layout,
  ).groups.map((g) => ({
    id: g.id,
    heading: g.heading,
    labels: g.items.map((i) => i.label),
  }));
}

describe('workspace catalog', () => {
  it('carries the recipes and models of the real packages', () => {
    const ids = catalog.recipes.map((r) => r.id);
    for (const id of ['commerce.sales', 'inventory.stock', 'products.simple']) {
      expect(ids).toContain(id);
    }
    expect(
      catalog.models.find((m) => m.id === '@happyvertical/smrt-commerce:Order'),
    ).toMatchObject({ name: 'Order', packageId: 'commerce', exposed: true });
  });
});

describe.each(FIXTURE_NAMES)('buildCookbookShell: %s fixture', (name) => {
  it('resolves every recipe, model and layout id with no issues', () => {
    const cookbook = fixture(name);
    const shell = buildCookbookShell({ cookbook, catalog });
    expect(shell.issues).toEqual([]);

    // Every id the saved layout names exists in the nav the recipes produce.
    const layout = cookbook.layout ?? { version: 1 as const };
    const itemIds = new Set(shell.entries.keys());
    const sectionIds = new Set([
      ...shell.sections.map((s) => s.id),
      ...(layout.customSections ?? []).map((s) => s.id),
    ]);
    const referenced = [
      ...Object.values(layout.itemOrder ?? {}).flat(),
      ...Object.keys(layout.moved ?? {}),
      ...Object.keys(layout.items ?? {}),
      ...(layout.hidden ?? []).filter((id) => id.startsWith('item:')),
    ];
    expect(referenced.filter((id) => !itemIds.has(id))).toEqual([]);
    const referencedSections = [
      ...(layout.sectionOrder ?? []),
      ...Object.keys(layout.sections ?? {}),
      ...Object.values(layout.moved ?? {}),
      ...Object.keys(layout.itemOrder ?? {}),
    ];
    expect(referencedSections.filter((id) => !sectionIds.has(id))).toEqual([]);
  });

  it('uses expanded section subnav with an icon and href on every section', () => {
    const shell = buildCookbookShell({ cookbook: fixture(name), catalog });
    expect(shell.navMode).toBe('sections-with-items');
    for (const group of shell.navGroups) {
      expect(group.href).toMatch(/^\/s\/section-/);
      expect(group.items.length).toBeGreaterThan(0);
      for (const item of group.items) {
        expect(item.id).toMatch(/^item:[a-z0-9-]+:\w+(:\w+)?$/);
        expect(item.icon).toBeTruthy();
        expect(item.description).toBeTruthy();
      }
    }
  });

  it('gives every shown section a page with an overview', () => {
    const shell = buildCookbookShell({ cookbook: fixture(name), catalog });
    const ids = visibleNav(shell).map((g) => g.id);
    for (const id of ids) {
      expect(shell.overviews[id]?.definition.id).toBe(id);
    }
  });
});

describe('buildCookbookShell: bakery', () => {
  it('applies and retains item icons through layout normalization and renames', () => {
    const cookbook = fixture('bakery');
    const itemId = 'item:commerce:Customer';
    cookbook.layout ??= { version: 1 };
    cookbook.layout.items = {
      ...cookbook.layout.items,
      [itemId]: {
        label: 'Clients',
        icon: 'receipt',
        description: 'Our clients',
      },
    };
    const shell = buildCookbookShell({ cookbook, catalog });
    expect(shell.entries.get(itemId)?.icon).toBe('receipt');
    const layout = normalizeShellLayout(shell.layout);
    expect(layout.items?.[itemId]).toEqual(cookbook.layout.items[itemId]);
    const renamed = renameShellItem([], shell.navGroups, layout, itemId, null);
    expect(renamed.items?.[itemId]).toEqual({
      icon: 'receipt',
      description: 'Our clients',
    });
    const item = applyShellLayout([], shell.navGroups, undefined, renamed)
      .groups.flatMap((g) => g.items)
      .find((i) => i.id === itemId);
    expect(item).toMatchObject({
      label: 'Customers',
      icon: 'receipt',
      description: 'Our clients',
    });
    expect(
      normalizeShellLayout({
        version: 1,
        items: {
          bad: { icon: '<svg/>' },
          good: { icon: 'shoppingBag' },
        },
      }).items,
    ).toEqual({ good: { icon: 'shoppingBag' } });
  });

  it('shows the sections and entry names the planner shows', () => {
    const shell = buildCookbookShell({ cookbook: fixture('bakery'), catalog });
    expect(visibleNav(shell)).toEqual([
      { id: 'custom:shop', heading: 'Shop', labels: ['Orders', 'Customers'] },
      {
        id: 'custom:wholesale',
        heading: 'Wholesale',
        labels: ['Cafe orders', 'Invoices', 'Payments'],
      },
      {
        id: 'custom:kitchen',
        heading: 'Kitchen',
        labels: ['Products', 'Ingredients', 'Stock', 'Batches'],
      },
      {
        id: 'custom:buying',
        heading: 'Buying',
        labels: ['Suppliers', 'Purchase orders'],
      },
      {
        id: 'section:accounting',
        heading: 'Accounting',
        labels: ['Accounts', 'Journals'],
      },
    ]);
  });

  it('keeps stable ids, keyed entries with their filter, and nouns', () => {
    const shell = buildCookbookShell({ cookbook: fixture('bakery'), catalog });
    expect(shell.entries.get('item:commerce:Order')).toMatchObject({
      path: '/m/commerce/Order/',
      recipeId: 'commerce.sales',
    });
    expect(
      shell.entries.get('item:products:Product:ingredients'),
    ).toMatchObject({
      path: '/m/products/Product/ingredients/',
      filter: { field: 'productType', value: 'material' },
    });
    expect(shell.entries.get('item:inventory:StockLevel')?.noun).toBe(
      'stock entry',
    );
    // A feature model no recipe covers is an entry with no recipe.
    expect(
      shell.entries.get('item:commerce:ProductionOrder')?.recipeId,
    ).toBeNull();
  });

  it('applies the cookbook theme', () => {
    const shell = buildCookbookShell({ cookbook: fixture('bakery'), catalog });
    expect(shell.theme).toEqual({
      preset: 'cookbook-brand-b45309-georgia',
      colorScheme: 'system',
      brand: { primary: '#b45309', fontFamily: 'Georgia' },
    });
  });

  it('carries the theme radius, density and contrast, dropping unknown values', () => {
    const base = fixture('bakery');
    const shell = buildCookbookShell({
      cookbook: {
        ...base,
        theme: {
          preset: 'glass',
          borderRadius: 'xl',
          density: 'touch',
          contrast: 'more',
        },
      },
      catalog,
    });
    expect(shell.theme).toEqual({
      preset: 'glass',
      colorScheme: 'system',
      borderRadius: 'xl',
      density: 'touch',
      contrast: 'more',
    });
    const lenient = buildCookbookShell({
      cookbook: {
        ...base,
        theme: { borderRadius: 'huge', density: 'x', contrast: 4 } as never,
      },
      catalog,
    });
    expect(lenient.theme).toEqual({ preset: 'smrt', colorScheme: 'system' });
  });

  it('carries the theme palette beside the preset or a brand colour, dropping a non-string', () => {
    const base = fixture('bakery');
    const themed = (theme: Record<string, unknown>) =>
      buildCookbookShell({ cookbook: { ...base, theme } as never, catalog })
        .theme;
    expect(themed({ preset: 'glass', palette: 'teal' })).toEqual({
      preset: 'glass',
      colorScheme: 'system',
      palette: 'teal',
    });
    expect(
      themed({ custom: { primary: '#b45309' }, palette: 'rose' }),
    ).toMatchObject({ palette: 'rose', brand: { primary: '#b45309' } });
    expect(themed({ palette: 4 })).toEqual({
      preset: 'smrt',
      colorScheme: 'system',
    });
    expect(themed({ preset: 'glass' })).not.toHaveProperty('palette');
  });

  it('passes the app-scope field policies through for the runtime', () => {
    const shell = buildCookbookShell({ cookbook: fixture('bakery'), catalog });
    expect(shell.policies.length).toBeGreaterThan(0);
    expect(shell.policies[0]).toMatchObject({ scopeType: 'app' });
  });

  it('honours href, entryPath and sectionPath', () => {
    const shell = buildCookbookShell({
      cookbook: fixture('bakery'),
      catalog,
      href: (path) => `/app${path}`,
      entryPath: ({ packageId, modelName, key }) =>
        `/data/${packageId}/${modelName}${key ? `/${key}` : ''}`,
      sectionPath: (id) => `/sections/${id.replace(':', '-')}`,
    });
    expect(shell.entries.get('item:commerce:Order')?.href).toBe(
      '/app/data/commerce/Order',
    );
    expect(
      shell.navGroups.every((g) =>
        g.href?.startsWith('/app/sections/section-'),
      ),
    ).toBe(true);
    expect(shell.sectionPath('custom:shop')).toBe('/app/sections/custom-shop');
  });
});

describe('buildCookbookShell: sections and features', () => {
  const base = (over: Partial<Cookbook>): Cookbook => ({
    $schema: 'https://smrt.happyvertical.com/schemas/cookbook/v1.json',
    version: 1,
    recipes: [],
    features: [],
    policies: [],
    ...over,
  });

  it("with no layout, groups entries under the recipes' suggested sections", () => {
    const shell = buildCookbookShell({
      cookbook: base({ recipes: ['commerce.sales', 'commerce.customers'] }),
      catalog,
    });
    expect(shell.layout).toBeNull();
    expect(shell.issues).toEqual([]);
    const ids = shell.navGroups.map((g) => g.id);
    expect(new Set(ids).size).toBe(ids.length);
    expect(shell.sections.every((s) => s.id.startsWith('section:'))).toBe(true);
    // Each entry appears once, in the section of the first recipe that lists it.
    const all = shell.navGroups.flatMap((g) => g.items.map((i) => i.id));
    expect(new Set(all).size).toBe(all.length);
  });

  it("puts features in a More section after the recipes'", () => {
    const shell = buildCookbookShell({
      cookbook: base({
        recipes: ['inventory.stock'],
        features: ['@happyvertical/smrt-commerce:ProductionOrder'],
      }),
      catalog,
    });
    const last = shell.navGroups.at(-1);
    expect(last).toMatchObject({ id: 'section:more', heading: 'More' });
    expect(last?.items.map((i) => i.id)).toEqual([
      'item:commerce:ProductionOrder',
    ]);
    expect(last?.items[0]?.label).toBe('Production Order');
  });

  it('reports unknown recipes, models and features without throwing', () => {
    const shell = buildCookbookShell({
      cookbook: base({
        recipes: ['nope.nothing'],
        features: ['@happyvertical/smrt-commerce:Nothing'],
      }),
      catalog,
    });
    expect(shell.navGroups).toEqual([]);
    expect(shell.issues).toEqual([
      'Unknown recipe "nope.nothing".',
      'Feature @happyvertical/smrt-commerce:Nothing is not an exposed model.',
    ]);
  });

  it('is deterministic and unchanged by narrowing the catalog to the cookbook', () => {
    const cookbook = fixture('bakery');
    const full = buildCookbookShell({ cookbook, catalog });
    const narrow = buildCookbookShell({
      cookbook,
      catalog: narrowCatalog(catalog, cookbook),
    });
    expect(narrow.navGroups).toEqual(full.navGroups);
    expect(narrow.sections).toEqual(full.sections);
    expect(
      JSON.parse(JSON.stringify(narrowCatalog(catalog, cookbook))),
    ).toEqual(narrowCatalog(catalog, cookbook));
    expect(narrowCatalog(catalog, cookbook).recipes.length).toBeLessThan(
      catalog.recipes.length,
    );
  });
});

describe('buildCookbookShell: overviews', () => {
  const cookbook = (over: Partial<Cookbook> = {}): Cookbook => ({
    ...fixture('bakery'),
    ...over,
  });

  it('defines shortcuts by default and adds the lead model with dataWidgets', () => {
    const plain = buildCookbookShell({ cookbook: cookbook(), catalog });
    expect(
      plain.overviews['custom:kitchen']?.definition.defaults.map((w) => w.type),
    ).toEqual(['shortcuts']);

    const rich = buildCookbookShell({
      cookbook: cookbook(),
      catalog,
      dataWidgets: true,
    });
    const defaults = rich.overviews['section:accounting']?.definition.defaults;
    expect(defaults?.map((w) => w.id)).toEqual(['shortcuts', 'latest']);
    expect(defaults?.[1]?.options.model).toMatch(
      /^@happyvertical\/smrt-ledgers:/,
    );
    // Models confine the widgets to the app's catalog.
    expect(rich.overviews['section:accounting']?.definition.models).toContain(
      '@happyvertical/smrt-commerce:Order',
    );
  });

  it('opens a section led by a recipe with its own page on that widget (#4100)', () => {
    const withReports = cookbook({
      recipes: [...fixture('bakery').recipes, 'reports.runtime'],
    });
    const plain = buildCookbookShell({ cookbook: withReports, catalog });
    // Without data widgets the host has no loaders: the shortcuts stay.
    expect(
      plain.overviews['section:reports.runtime']?.definition.defaults.map(
        (w) => w.type,
      ),
    ).toEqual(['shortcuts']);
    const rich = buildCookbookShell({
      cookbook: withReports,
      catalog,
      dataWidgets: true,
    });
    expect(
      rich.overviews['section:reports.runtime']?.definition.defaults,
    ).toEqual([
      { id: 'saved-reports', type: 'saved-reports', span: 4, options: {} },
    ]);
  });

  it("carries the cookbook's stored override, drops an empty one, and reports unknown pages", () => {
    const override = {
      version: 1 as const,
      added: [{ id: 'w1', type: 'note', span: 2, options: { body: 'Hi' } }],
    };
    const shell = buildCookbookShell({
      cookbook: cookbook({
        overviews: {
          'custom:shop': override,
          'custom:kitchen': { version: 1 },
          'section:ghost': override,
        },
      }),
      catalog,
    });
    expect(shell.overviews['custom:shop']?.override).toEqual(override);
    expect(shell.overviews['custom:kitchen']?.override).toBeNull();
    expect(shell.overviews['custom:wholesale']?.override).toBeNull();
    expect(shell.overviews['section:ghost']).toBeUndefined();
    expect(shell.issues).toEqual([
      'Overview "section:ghost" names no section; its override is ignored.',
    ]);
  });

  it('reports a malformed override and keeps it for the page to sanitize', () => {
    const shell = buildCookbookShell({
      cookbook: cookbook({
        overviews: { 'custom:shop': { version: 2 } as never },
      }),
      catalog,
    });
    expect(shell.issues[0]).toMatch(/^Overview custom:shop:/);
  });
});

describe('buildCookbookShell: recipe surfaces', () => {
  it('places shell-widget, route, settings-panel and widget surfaces', () => {
    const surfaced = catalog.recipes.filter((r) => (r.surfaces ?? []).length);
    const synthetic = {
      id: 'demo.surfaces',
      label: 'Demo',
      models: ['@happyvertical/smrt-commerce:Order'],
      nav: [
        {
          label: 'Orders',
          model: '@happyvertical/smrt-commerce:Order',
          icon: 'shoppingBag',
        },
      ],
      surfaces: [
        {
          kind: 'shell-widget' as const,
          slot: 'header.end' as const,
          export: '@acme/demo#Bell' as const,
          label: 'Bell',
          icon: 'bell',
        },
        {
          kind: 'route' as const,
          path: '/demo',
          export: '@acme/demo#Page' as const,
          label: 'Demo page',
        },
        {
          kind: 'settings-panel' as const,
          export: '@acme/demo#Settings' as const,
          label: 'Demo settings',
        },
        {
          kind: 'widget' as const,
          type: 'sales-total',
          export: '@acme/demo#SalesTotal' as const,
          label: 'Sales total',
        },
        {
          kind: 'record-panel' as const,
          model: 'Order',
          export: '@acme/demo#Lines' as const,
          label: 'Lines',
        },
        {
          kind: 'record-panel' as const,
          model: 'Elsewhere',
          export: '@acme/demo#Lines' as const,
          label: 'Lines',
        },
      ],
    };
    const shell = buildCookbookShell({
      cookbook: {
        $schema: 'https://smrt.happyvertical.com/schemas/cookbook/v1.json',
        version: 1,
        recipes: ['demo.surfaces'],
        features: [],
        policies: [],
      },
      catalog: { recipes: [...surfaced, synthetic], models: catalog.models },
    });
    expect(shell.shellWidgets).toContainEqual({
      recipeId: 'demo.surfaces',
      slot: 'header.end',
      export: '@acme/demo#Bell',
      label: 'Bell',
      icon: 'bell',
    });
    expect(shell.routes).toEqual([
      {
        recipeId: 'demo.surfaces',
        path: '/demo',
        export: '@acme/demo#Page',
        label: 'Demo page',
      },
    ]);
    expect(shell.settingsPanels).toHaveLength(1);
    expect(shell.recordPanels).toEqual([
      {
        recipeId: 'demo.surfaces',
        model: '@happyvertical/smrt-commerce:Order',
        export: '@acme/demo#Lines',
        label: 'Lines',
      },
    ]);
    expect(shell.issues).toContain(
      'Recipe "demo.surfaces" has a panel for Elsewhere, which is not one of its models.',
    );
    expect(shell.widgets).toEqual([
      { id: 'demo.surfaces', surfaces: [synthetic.surfaces[3]] },
    ]);
  });

  it("surfaces the real recipes' shell widgets when their cookbook includes them", () => {
    const withSurfaces = catalog.recipes.filter((r) =>
      (r.surfaces ?? []).some((s) => s.kind !== 'widget'),
    );
    expect(withSurfaces.length).toBeGreaterThan(0);
    const shell = buildCookbookShell({
      cookbook: {
        $schema: 'https://smrt.happyvertical.com/schemas/cookbook/v1.json',
        version: 1,
        recipes: withSurfaces.map((r) => r.id),
        features: [],
        policies: [],
      },
      catalog,
    });
    expect(
      shell.shellWidgets.length +
        shell.routes.length +
        shell.settingsPanels.length,
    ).toBeGreaterThan(0);
  });
});

describe('pluralize', () => {
  it('pluralizes model labels, leaving nouns that are their own plural', () => {
    expect(pluralize(humanize('Customer'))).toBe('Customers');
    expect(pluralize(humanize('Category'))).toBe('Categories');
    expect(pluralize(humanize('Address'))).toBe('Addresses');
    expect(pluralize(humanize('EventSeries'))).toBe('Event Series');
    expect(pluralize('Species')).toBe('Species');
  });
});

it('the actual cookbook builder preserves explicit legacy count edits without injecting new defaults', () => {
  const original = fixture(FIXTURE_NAMES[0]);
  const rich = buildCookbookShell({
    cookbook: original,
    catalog,
    dataWidgets: true,
  });
  const id = Object.keys(rich.overviews).find((id) =>
    rich.overviews[id].definition.defaults.some((w) => w.id === 'latest'),
  );
  if (!id) throw new Error('No ordinary section');
  expect(
    rich.overviews[id].definition.defaults.some((w) => w.type === 'metric'),
  ).toBe(false);
  const cookbook = {
    ...original,
    overviews: {
      [id]: { version: 1 as const, changed: { count: { span: 2 } } },
    },
  };
  const raw = JSON.stringify(cookbook);
  const projected = buildCookbookShell({
    cookbook,
    catalog,
    dataWidgets: true,
  });
  expect(
    projected.overviews[id].definition.defaults.map((w) => w.id),
  ).toContain('count');
  expect(projected.overviews[id].override).toEqual(cookbook.overviews[id]);
  expect(JSON.stringify(cookbook)).toBe(raw);
});

it('uses cookbook vocabulary for generated captions and leaves caller field copy literal', () => {
  const cookbook = fixture('yoga-studio');
  cookbook.layout = {
    ...cookbook.layout,
    version: 1,
    items: {
      ...cookbook.layout?.items,
      'item:commerce:Customer': { label: 'People', singularLabel: 'Guest' },
    },
  };
  const shell = buildCookbookShell({ cookbook, catalog });
  const definition = cookbookScreenDefinition(shell, {
    name: 'customers',
    objectRef: '@happyvertical/smrt-commerce:Customer',
    className: 'Customer',
    fields: {
      profileId: { type: 'crossPackageRef' },
      customerType: { type: 'text' },
      notesLabel: { type: 'text', label: 'Customer notes' },
      name: { type: 'text', writeThrough: 'profileId' },
      notes: {
        type: 'text',
        description: 'Notes for this customer and other customers.',
      },
    },
  });
  expect(definition.singularLabel).toBe('Guest');
  expect(definition.fields.profileId.label).toBe('Existing guest');
  expect(definition.fields.customerType.label).toBe('Guest type');
  expect(definition.fields.notesLabel.label).toBe('Customer notes');
  const invoice = cookbookScreenDefinition(shell, {
    name: 'invoices',
    objectRef: '@happyvertical/smrt-commerce:Invoice',
    className: 'Invoice',
    fields: {
      customerId: {
        type: 'crossPackageRef',
        description: 'The customer being billed.',
      },
      customerNotes: {
        type: 'text',
        description: 'A message for the customer.',
      },
    },
  });
  expect(invoice.fields.customerId.label).toBe('Guest');
  expect(invoice.fields.customerId.description).toBe(
    'The customer being billed.',
  );
  expect(invoice.fields.customerNotes.label).toBe('Guest notes');
  expect(invoice.fields.customerNotes.description).toBe(
    'A message for the customer.',
  );

  expect(definition.fields.notes.description).toBe(
    'Notes for this customer and other customers.',
  );
});

it('passes an explicit section widget locale and keeps the default on omission', async () => {
  const registry = createWidgetRegistry();
  const received: WidgetLoadContext[] = [];
  registerCoreWidgets(registry, {
    records: (_options, context) => {
      received.push(context);
      return { rows: [] };
    },
  });
  const widget: OverviewWidget = {
    id: 'records',
    type: 'records',
    span: 2,
    options: { model: '@acme/catalog:Widget' },
  };
  const definition = {
    id: 'section:test',
    defaults: [widget],
    allowed: ['records'],
  };
  const signal = new AbortController().signal;
  await loadSectionWidget(
    definition,
    registry,
    { locale: 'es-MX', caller: 'owner' },
    widget,
    signal,
  );
  await loadSectionWidget(definition, registry, {}, widget);
  expect(received.map((context) => context.locale)).toEqual(['es-MX', 'en-US']);
  expect(received[0]).toMatchObject({ signal, caller: 'owner' });
});
