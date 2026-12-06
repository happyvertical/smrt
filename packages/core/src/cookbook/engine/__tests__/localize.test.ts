import { describe, expect, it } from 'vitest';
import { localizeRecipeDefinition } from '../localize.js';

describe('recipe presentation projection', () => {
  it('accepts readonly compact projections with future surface slots and metadata', () => {
    const recipe = {
      id: 'app.future',
      label: 'Future',
      models: ['app:Future'],
      nav: [],
      surfaces: [
        {
          kind: 'shell-widget',
          slot: 'future.slot',
          export: 'app#Future',
          label: 'Future',
          labelKey: 'future.label',
          futureMetadata: { retained: true },
        },
      ],
    } as const;
    const output = localizeRecipeDefinition(recipe, () => 'Futuro');
    expect(output.surfaces[0]).toEqual({
      ...recipe.surfaces[0],
      label: 'Futuro',
    });
    expect(output.surfaces[0].slot).toBe('future.slot');
    expect(output.surfaces[0].futureMetadata).toBe(
      recipe.surfaces[0].futureMetadata,
    );
  });

  it('localizes the compact browser catalog without changing wire or user data', () => {
    const recipe = {
      id: 'shop.items',
      label: 'Items',
      labelKey: 'shop.items.label',
      models: ['@shop:Item'],
      nav: [
        {
          label: 'Items',
          labelKey: 'shop.items.label',
          model: '@shop:Item',
          filter: { field: 'kind', value: 'item' },
        },
      ],
      options: {
        '@shop:Item': {
          fields: {
            name: {
              label: 'Name',
              labelKey: 'shop.name',
              help: 'Pick a name',
              helpKey: 'shop.help',
              default: 'User supplied name',
            },
          },
        },
      },
    };
    const original = structuredClone(recipe);
    const translations: Record<string, string> = {
      'shop.items.label': 'Artículos',
      'shop.name': 'Nombre',
      'shop.help': 'Elige un nombre',
    };
    const t = (key: string) => translations[key] ?? key;
    const spanish = localizeRecipeDefinition(recipe, t);
    expect(spanish.label).toBe('Artículos');
    expect(spanish.nav[0].label).toBe('Artículos');
    expect(spanish.options['@shop:Item'].fields.name).toEqual({
      ...original.options['@shop:Item'].fields.name,
      label: 'Nombre',
      help: 'Elige un nombre',
    });
    expect(spanish.nav[0].filter).toBe(recipe.nav[0].filter);
    expect(recipe).toEqual(original);
    expect(localizeRecipeDefinition(recipe, (key) => key)).toEqual(recipe);
    expect(
      localizeRecipeDefinition(recipe, () => 'A longer translated name'),
    ).not.toBe(spanish);
  });
});
