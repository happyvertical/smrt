import { describe, expect, it } from 'vitest';
import {
  type RecipeFieldCuration,
  resolveCookbookFieldPolicy,
} from './policy.js';

/** Recipe field hints under an app's own rows (#6497). */
describe('resolveCookbookFieldPolicy with recipes', () => {
  const objectRef = '@test/shop:Order';
  const definition = {
    objectRef,
    fields: {
      customerId: { type: 'foreignKey' as const },
      notes: { type: 'text' as const },
      total: { type: 'integer' as const, readonly: true },
      snapshot: { type: 'text' as const, ui: { hidden: true } },
    },
  };
  const recipes: RecipeFieldCuration[] = [
    {
      id: 'orders',
      options: {
        [objectRef]: {
          fields: {
            customerId: { required: true, order: 1 },
            notes: { visibility: 'hidden', label: 'Remarks' },
            total: { default: 5, required: true },
          },
        },
      },
    },
    {
      id: 'quotes',
      options: {
        [objectRef]: { fields: { notes: { label: 'Quote notes', order: 9 } } },
      },
    },
  ];
  const resolve = (enabled: string[], policies: object[] = []) =>
    resolveCookbookFieldPolicy(
      definition,
      { recipes: enabled, policies: policies as never },
      recipes,
    ).fields;

  it('applies only enabled recipes, the first one winning', () => {
    expect(resolve([]).notes.visibility).toBe('basic');
    expect(resolve(['quotes']).notes).toMatchObject({
      visibility: 'basic',
      label: 'Quote notes',
    });
    expect(resolve(['orders', 'quotes']).notes).toMatchObject({
      visibility: 'hidden',
      label: 'Remarks',
      order: 9,
    });
  });

  it('lets the app override a recipe', () => {
    const { notes } = resolve(
      ['orders'],
      [{ objectRef, fieldName: 'notes', visibility: 'basic' }],
    );
    expect(notes).toMatchObject({ visibility: 'basic', label: 'Remarks' });
  });

  it('requires a writable field only, and gives a refused one no default', () => {
    const fields = resolve(
      ['orders'],
      [{ objectRef, fieldName: 'total', defaultValue: '7' }],
    );
    expect(fields.customerId.required).toBe(true);
    expect(fields.total).toMatchObject({ required: false, hasDefault: false });
  });

  it('keeps a required field in view, and lets the first recipe decide', () => {
    const optional: RecipeFieldCuration = {
      id: 'walk-in',
      options: { [objectRef]: { fields: { customerId: { required: false } } } },
    };
    const customer = (enabled: string[]) =>
      resolveCookbookFieldPolicy(
        definition,
        {
          recipes: enabled,
          policies: [
            { objectRef, fieldName: 'customerId', visibility: 'advanced' },
          ] as never,
        },
        [...recipes, optional],
      ).fields.customerId;
    expect(customer(['orders', 'walk-in'])).toMatchObject({
      required: true,
      visibility: 'basic',
    });
    expect(customer(['walk-in', 'orders'])).toMatchObject({
      required: false,
      visibility: 'advanced',
    });
  });

  it('does not count an empty starting value as filled in', () => {
    const visibility = (value: string) =>
      resolveCookbookFieldPolicy(
        {
          objectRef,
          fields: { customerId: { type: 'text' as const, default: value } },
        },
        {
          recipes: ['orders'],
          policies: [
            { objectRef, fieldName: 'customerId', visibility: 'advanced' },
          ] as never,
        },
        recipes,
      ).fields.customerId.visibility;
    expect(visibility('')).toBe('basic');
    expect(visibility('walk-in')).toBe('advanced');
  });

  it('keeps an internal field off the form', () => {
    expect(resolve([]).snapshot.visibility).toBe('hidden');
  });
});
