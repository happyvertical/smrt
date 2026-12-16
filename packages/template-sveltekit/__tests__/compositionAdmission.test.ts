import type { Cookbook } from '@happyvertical/smrt-types';
import { expect, it } from 'vitest';
import {
  compiledCookbookCollectionModels,
  createCompositionAdmission,
  projectCookbookCollections,
} from '../host/composition-admission.js';

const CUSTOMER = '@fixture/commerce:Customer';
const ESTIMATE = '@fixture/commerce:Estimate';
const NOTE = '@fixture/app:Note';
const catalog = {
  models: [
    { id: CUSTOMER, name: 'Customer', packageId: 'commerce', exposed: true },
    { id: ESTIMATE, name: 'Estimate', packageId: 'commerce', exposed: true },
  ],
  recipes: [
    {
      id: 'customers',
      label: 'Customers',
      requires: [],
      models: [CUSTOMER],
      nav: [{ model: CUSTOMER, label: 'Customers' }],
    },
    {
      id: 'estimates',
      label: 'Estimates',
      requires: ['customers'],
      models: [ESTIMATE],
      nav: [{ model: ESTIMATE, label: 'Estimates' }],
    },
  ],
};
const empty: Cookbook = {
  $schema: 'https://smrt.happyvertical.com/schemas/cookbook/v1.json',
  version: 1,
  recipes: [],
  features: [],
  policies: [],
};

it('distinguishes missing compiled navigation, compiled recipes and runtime-authored lists', () => {
  expect(createCompositionAdmission(catalog, undefined)).toBeUndefined();
  const admit = createCompositionAdmission(catalog, [CUSTOMER])!;
  const customers = { ...empty, recipes: ['customers'] };
  const estimates = { ...empty, recipes: ['customers', 'estimates'] };
  expect(() => admit(empty, customers)).not.toThrow();
  expect(() => admit(customers, empty)).not.toThrow();
  expect(() => admit(customers, estimates)).toThrow(/Estimate.*hostedModels/);
  const existingFeature = { ...customers, features: [ESTIMATE] };
  // The same item now belongs to a recipe section; a saved layout may hide
  // only the standalone section, so this is a new placement.
  expect(() => admit(existingFeature, estimates)).toThrow(/Estimate.*hostedModels/);
  const both = createCompositionAdmission(catalog, [CUSTOMER, ESTIMATE])!;
  expect(() => both(existingFeature, estimates)).not.toThrow();

  const existingStandalone = { ...empty, features: [CUSTOMER, ESTIMATE] };
  const reordered: Cookbook = {
    ...existingStandalone,
    layout: {
      version: 1,
      itemOrder: { 'section:more': ['item:commerce:Estimate', 'item:commerce:Customer'] },
    },
  };
  expect(() => admit(existingStandalone, reordered)).not.toThrow();

  const apiOnlyCatalog = {
    ...catalog,
    models: catalog.models.map((model) =>
      model.id === ESTIMATE ? { ...model, exposed: false } : model,
    ),
  };
  const admitApiOnly = createCompositionAdmission(apiOnlyCatalog, [CUSTOMER])!;
  expect(() =>
    admitApiOnly({ ...customers, features: [ESTIMATE] }, estimates),
  ).toThrow(/Estimate.*hostedModels/);
  const custom: Cookbook = {
    ...customers,
    features: [NOTE],
    models: {
      packageName: '@fixture/app',
      version: 1,
      fields: {},
      lists: {
        Note: {
          label: 'Note',
          icon: 'file-text',
          displayField: 'title',
          fields: { title: { type: 'text' } },
        },
      },
    },
  };
  expect(() => admit(customers, custom)).not.toThrow();
});

it('includes provider dependencies in raw imported recipes before admission', () => {
  const admit = createCompositionAdmission(catalog, [ESTIMATE])!;
  const onlyEstimates = { ...empty, recipes: ['estimates'] };
  expect(() => admit(empty, onlyEstimates)).toThrow(/Customer.*hostedModels/);
  const both = createCompositionAdmission(catalog, [CUSTOMER, ESTIMATE])!;
  expect(() => both(empty, onlyEstimates)).not.toThrow();
});

it('includes standalone navigation when the document withdraws API exposure', () => {
  const admit = createCompositionAdmission(catalog, [])!;
  const feature: Cookbook = {
    ...empty,
    features: [ESTIMATE],
    exposure: { [ESTIMATE]: ['api'] },
  };
  expect(() => admit(empty, feature)).toThrow(/Estimate.*hostedModels/);
});

it('keeps layout-only edits separate from available collection screens', () => {
  const admit = createCompositionAdmission(catalog, [])!;
  const feature: Cookbook = {
    ...empty,
    features: [ESTIMATE],
    exposure: { [ESTIMATE]: ['api'] },
  };
  const hidden: Cookbook = {
    ...feature,
    layout: { version: 1, hidden: ['item:commerce:Estimate'] },
  };
  expect(() => admit(hidden, feature)).not.toThrow();
  const app = { cookbook: feature, catalog, warnings: [] };
  expect(projectCookbookCollections(app, new Set(), []).cookbook.features).toEqual([]);
  expect(projectCookbookCollections(app, undefined, [])).toBe(app);
  expect(() => admit(feature, hidden)).not.toThrow();
});

it('uses generated collection definitions and tenant runtime collections only', () => {
  const product = '@fixture/catalog:Product';
  const material = '@fixture/catalog:Material';
  const compiled = compiledCookbookCollectionModels(
    [CUSTOMER, ESTIMATE, product],
    [
      { name: 'customers', objectRef: '@fixture/app:Customer', replacedQualifiedNames: [CUSTOMER] },
      { name: 'products', objectRef: material },
      { name: 'internal', objectRef: '@fixture/internal:Hidden' },
    ],
    (ref) => ref === product ? 'products' : undefined,
  );
  expect([...(compiled ?? [])]).toEqual([CUSTOMER, product]);
  const projected = projectCookbookCollections(
    {
      cookbook: { ...empty, features: [ESTIMATE, NOTE], recipes: ['customers', 'estimates'] },
      catalog,
      warnings: [],
    },
    compiled,
    [{ objectRef: NOTE }],
  );
  expect(projected.cookbook.features).toEqual([NOTE]);
  expect(projected.catalog.recipes.map(({ nav }) => nav.map(({ model }) => model))).toEqual([
    [CUSTOMER],
    [],
  ]);
});
