import type { Cookbook } from '@happyvertical/smrt-types';
import { expect, it } from 'vitest';
import { createCompositionAdmission } from '../host/composition-admission.js';

const CUSTOMER = '@fixture/commerce:Customer';
const ESTIMATE = '@fixture/commerce:Estimate';
const NOTE = '@fixture/app:Note';
const catalog = {
  models: [],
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
  expect(() => admit({ ...customers, features: [ESTIMATE] }, estimates)).toThrow(
    /Estimate.*hostedModels/,
  );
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
