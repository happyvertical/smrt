import type { Cookbook } from '@happyvertical/smrt-types';
import { describe, expect, it, vi } from 'vitest';
import { messageCatalog } from '../../../../../commerce/src/i18n/catalog.js';
import {
  type CookbookToolOptions,
  createCookbookToolService,
} from '../../tools.js';
import { canonical } from '../document.js';
import { createCookbookEngine } from '../engine.js';
import { localizeRecipeDefinition } from '../localize.js';
import { buildNav, withItemRenamed, withSectionRenamed } from '../nav.js';
import type { EngineRecipe, ExportData } from '../types.js';

const model = {
  id: '@app/test:Extra',
  name: 'Extra',
  packageId: 'test',
  exposed: true,
};
const catalog = { recipes: [], models: [model] };
const doc = {
  $schema: 'https://smrt.happyvertical.com/schemas/cookbook/v1.json',
  version: 1 as const,
  recipes: [],
  features: [model.id],
  policies: [],
};

describe('generated feature section presentation', () => {
  it('retains code-origin label keys through snapshots without changing canonical names', () => {
    const engine = createCookbookEngine({ catalog, cookbook: doc });
    expect(engine.snapshot().sections[0]).toMatchObject({
      label: 'More',
      labelKey: 'ui.cookbook.features_label',
    });
    expect(engine.cookbook()).toEqual(canonical(doc));
    expect(JSON.stringify(engine.cookbook())).not.toContain('labelKey');
    const renamed = engine.run({
      name: 'rename_section',
      input: { id: engine.snapshot().sections[0].id, label: 'More' },
    });
    expect(renamed.ok && renamed.receipt.changed).toBe(true);
    expect(engine.snapshot().sections[0].labelKey).toBeUndefined();
    expect(engine.cookbook().layout?.sections?.['section:more']?.label).toBe(
      'More',
    );
    if (!renamed.ok || !renamed.receipt.undoId) throw new Error('missing undo');
    expect(
      engine.run({ name: 'undo', input: { undoId: renamed.receipt.undoId } })
        .ok,
    ).toBe(true);
    expect(engine.snapshot().sections[0].labelKey).toBe(
      'ui.cookbook.features_label',
    );
  });
  it('preserves explicit overrides equal to the generated label and permits an explicit reset', () => {
    const section = buildNav(catalog, doc)[0];
    const layout = withSectionRenamed(undefined, section, 'More');
    expect(layout?.sections?.[section.id]?.label).toBe('More');
    expect(buildNav(catalog, { ...doc, layout })[0].labelKey).toBeUndefined();
    const customized = buildNav(catalog, { ...doc, layout })[0];
    const renamed = withSectionRenamed(layout, customized, 'My records');
    const restoredLiteral = withSectionRenamed(
      renamed,
      buildNav(catalog, { ...doc, layout: renamed })[0],
      'More',
    );
    expect(restoredLiteral?.sections?.[section.id]?.label).toBe('More');
    const cleared = withSectionRenamed(
      restoredLiteral,
      buildNav(catalog, { ...doc, layout: restoredLiteral })[0],
      '',
    );
    expect(buildNav(catalog, { ...doc, layout: cleared })[0].labelKey).toBe(
      'ui.cookbook.features_label',
    );
  });
  it('never attributes the shipped key to imported or custom section labels', () => {
    const sections = buildNav(catalog, {
      ...doc,
      layout: {
        version: 1,
        sections: { 'section:more': { label: 'More' } },
        customSections: [{ id: 'my-section', label: 'More' }],
      },
    });
    expect(sections.every((section) => section.labelKey === undefined)).toBe(
      true,
    );
  });
});

const customer = {
  id: '@happyvertical/smrt-commerce:Customer',
  packageId: 'commerce',
  name: 'Customer',
};
const customersLabelKey = 'commerce.recipes.customers';
const salesLabelKey = 'commerce.recipes.sales';
const customers: EngineRecipe = {
  id: 'commerce.customers',
  label: 'Customers',
  labelKey: customersLabelKey,
  models: [customer.id],
  requires: ['profiles.identity'],
  section: { id: 'sales', label: 'Sales', labelKey: salesLabelKey },
  nav: [
    {
      model: customer.id,
      label: 'Customers',
      labelKey: customersLabelKey,
      icon: 'users',
    },
  ],
};
const identity: EngineRecipe = {
  id: 'profiles.identity',
  label: 'Identity',
  models: [],
  nav: [],
  requires: [],
};
const recipeCatalog = { recipes: [customers, identity], models: [customer] };
const recipeDoc = {
  ...doc,
  recipes: [customers.id, identity.id],
  features: [],
};
const sectionId = 'section:sales';
const itemId = 'item:commerce:Customer';

function projectedSales(cookbook: Cookbook, locale: 'en' | 'es') {
  const templates = new Map(
    messageCatalog.messages
      .filter((message) => message.locale === locale)
      .map(({ key, template }) => [key, template]),
  );
  const translate = (key: string) => templates.get(key) ?? key;
  const localizedCatalog = {
    ...recipeCatalog,
    recipes: recipeCatalog.recipes.map((recipe) =>
      localizeRecipeDefinition(recipe, translate),
    ),
  };
  const section = buildNav(localizedCatalog, cookbook).find(
    ({ id }) => id === sectionId,
  );
  const item = section?.items.find((entry) => entry.id === itemId);
  return {
    sectionId: section?.id,
    heading: section?.label,
    itemId: item?.id,
    label: item?.label,
  };
}

describe('generated recipe navigation presentation', () => {
  it('keeps same-text configure and section renames through export and locale projection', async () => {
    let engine = createCookbookEngine({
      catalog: recipeCatalog,
      cookbook: recipeDoc,
    });
    const published = vi.fn<CookbookToolOptions['commit']>(
      async ({ before, after }) => {
        expect(engine.state()).toEqual(before);
        engine = createCookbookEngine({ catalog: recipeCatalog, state: after });
      },
    );
    const approvals = {
      request: vi.fn(async () => {
        throw new Error('Unexpected approval');
      }),
      get: vi.fn(async () => null),
      consume: vi.fn(async () => {}),
      complete: vi.fn(async () => {}),
    };
    const service = createCookbookToolService({
      catalog: recipeCatalog,
      engineFor: () => engine,
      isOwner: async () => true,
      can: async () => true,
      approvals,
      isAppEmpty: async () => true,
      commit: published,
      audit: async () => {},
    });
    const context = {
      tenantId: 'tenant',
      userId: 'owner',
      surface: 'mcp' as const,
    };
    const configure = (label: string | null) =>
      service.invoke(
        'recipes.configure',
        {
          id: customers.id,
          expectedRevision: engine.snapshot().revision,
          items: [{ id: itemId, label }],
        },
        context,
      );

    const spanishStock = projectedSales(engine.cookbook(), 'es');
    expect(spanishStock).toMatchObject({
      sectionId,
      itemId,
      heading: 'Ventas',
      label: 'Clientes',
    });
    expect(projectedSales(engine.cookbook(), 'en')).toEqual({
      ...spanishStock,
      heading: 'Sales',
      label: 'Customers',
    });
    expect.soft(engine.snapshot().sections[0]).toMatchObject({
      id: sectionId,
      labelKey: salesLabelKey,
      items: [{ id: itemId, labelKey: customersLabelKey }],
    });

    const configured = await configure('Customers');
    expect(configured.status).toBe('ok');
    expect.soft(published).toHaveBeenCalledTimes(1);
    expect
      .soft(engine.cookbook().layout?.items?.[itemId]?.label)
      .toBe('Customers');
    const revision = engine.snapshot().revision;
    await configure('Customers');
    expect(engine.snapshot().revision).toBe(revision);

    const renamed = engine.run({
      name: 'rename_section',
      input: { id: sectionId, label: 'Sales' },
    });
    expect.soft(renamed.ok && renamed.receipt.changed).toBe(true);
    const exported = engine.run({ name: 'export_cookbook' });
    if (!exported.ok) throw new Error(exported.error.message);
    const text = (exported.data as ExportData).text;
    expect(text).not.toContain('labelKey');
    engine = createCookbookEngine({
      catalog: recipeCatalog,
      cookbook: JSON.parse(text),
    });
    expect.soft(engine.cookbook().layout).toMatchObject({
      items: { [itemId]: { label: 'Customers' } },
      sections: { [sectionId]: { label: 'Sales' } },
    });
    expect
      .soft(projectedSales(engine.cookbook(), 'es'))
      .toEqual({ ...spanishStock, heading: 'Sales', label: 'Customers' });
    expect(projectedSales(engine.cookbook(), 'en')).toEqual({
      ...spanishStock,
      heading: 'Sales',
      label: 'Customers',
    });
    expect(engine.snapshot().sections[0].labelKey).toBeUndefined();
    expect(engine.snapshot().sections[0].items[0].labelKey).toBeUndefined();

    await configure('Ventas');
    expect(projectedSales(engine.cookbook(), 'en').label).toBe('Ventas');
    expect(projectedSales(engine.cookbook(), 'es').label).toBe('Ventas');
    await configure(null);
    const resetItem = engine.cookbook();
    expect(projectedSales(resetItem, 'es').label).toBe('Clientes');
    const invalidSectionReset = engine.run({
      name: 'rename_section',
      input: { id: sectionId, label: '' },
    });
    expect(invalidSectionReset).toMatchObject({
      ok: false,
      error: { code: 'invalid_input' },
    });
    const [renamedSection] = buildNav(recipeCatalog, resetItem);
    const layout = withSectionRenamed(resetItem.layout, renamedSection, '');
    expect(projectedSales({ ...resetItem, layout }, 'es')).toEqual(
      spanishStock,
    );
    expect(approvals.request).not.toHaveBeenCalled();
  });

  it.each([
    {
      kind: 'explicit section',
      section: customers.section,
      group: { id: 'group', label: 'Group', labelKey: 'fixture.group' },
      id: 'sales',
      label: 'Sales',
      key: salesLabelKey,
    },
    {
      kind: 'group',
      group: { id: 'group', label: 'Group', labelKey: 'fixture.group' },
      id: 'group',
      label: 'Group',
      key: 'fixture.group',
    },
    {
      kind: 'fallback recipe',
      id: customers.id,
      label: 'Customers',
      key: customersLabelKey,
    },
    {
      kind: 'incomplete group without authored text',
      group: {
        id: 'incomplete',
        label: undefined as unknown as string,
        labelKey: 'fixture.group',
      },
      id: 'incomplete',
      label: 'Customers',
      key: customersLabelKey,
    },
    {
      kind: 'unkeyed group',
      group: { id: 'group', label: 'Customers' },
      id: 'group',
      label: 'Customers',
      key: undefined,
    },
  ])('carries only the winning $kind caption key', ({
    section,
    group,
    id,
    label,
    key,
  }) => {
    const current = {
      ...recipeCatalog,
      recipes: [{ ...customers, section, group }],
    };
    const [nav] = buildNav(current, recipeDoc);
    expect(nav.id).toBe(`section:${id}`);
    expect(nav.label).toBe(label);
    expect.soft(nav.labelKey).toBe(key);
    expect.soft(nav.defaultLabelKey).toBe(key);
    const layout = withSectionRenamed(undefined, nav, label);
    expect
      .soft(layout?.sections?.[nav.id]?.label)
      .toBe(key ? label : undefined);
    expect(
      buildNav(current, { ...recipeDoc, layout })[0].labelKey,
    ).toBeUndefined();
  });

  it.each([
    undefined,
    'fixture.future',
  ])('preserves first-winner captions and their %s key', (key) => {
    const winner: EngineRecipe = {
      ...customers,
      id: 'a.customers',
      section: { id: 'sales', label: 'Owner-defined sales', labelKey: key },
      nav: [
        {
          model: customer.id,
          label: 'Owner-defined customers',
          labelKey: key,
          icon: 'archive',
        },
      ],
    };
    const current = {
      ...recipeCatalog,
      recipes: [customers, winner],
    };
    const [nav] = buildNav(current, {
      ...recipeDoc,
      recipes: [customers.id, winner.id],
    });
    expect(nav.label).toBe('Owner-defined sales');
    expect.soft(nav.labelKey).toBe(key);
    expect(nav.items).toHaveLength(1);
    expect(nav.items[0]).toMatchObject({
      id: itemId,
      label: 'Owner-defined customers',
      icon: 'archive',
    });
    expect.soft(nav.items[0].labelKey).toBe(key);
    expect
      .soft(
        withItemRenamed(undefined, nav.items[0], 'Owner-defined customers')
          ?.items?.[itemId]?.label,
      )
      .toBe(key ? 'Owner-defined customers' : undefined);
  });
});
