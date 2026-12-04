import { describe, expect, it } from 'vitest';
import {
  localizePlaygroundModules,
  mergePlaygroundModules,
  playgroundModulesFromExports,
} from '../runtime.js';
import type { SmrtPlaygroundModule } from '../types.js';

describe('request-local playground presentation', () => {
  it('projects keys and package factories without changing loaders, IDs or mock data', () => {
    const loadComponent = async () => ({ default: () => null });
    const module: SmrtPlaygroundModule = {
      packageName: 'app',
      displayName: 'Application',
      displayNameKey: 'app.name',
      entries: [
        {
          id: 'records',
          title: 'Records',
          titleKey: 'app.records',
          loadComponent,
          props: { name: 'User supplied name' },
          modes: { mock: { label: 'Mock', labelKey: 'app.mock' } },
        },
      ],
    };
    const original = module.entries[0];
    const dictionary: Record<string, string> = {
      'app.name': 'Aplicación',
      'app.records': 'Registros',
      'app.mock': 'Ejemplo',
    };
    const spanish = localizePlaygroundModules(
      [module],
      (key) => dictionary[key] ?? key,
    )[0];
    expect(spanish.displayName).toBe('Aplicación');
    expect(spanish.entries[0].title).toBe('Registros');
    expect(spanish.entries[0].loadComponent).toBe(loadComponent);
    expect(spanish.entries[0].props).toBe(original.props);
    expect(spanish.entries[0].id).toBe(original.id);
    expect(module.entries[0].title).toBe('Records');
    expect(
      localizePlaygroundModules([module], (key) => key)[0].entries[0].title,
    ).toBe('Records');
    const exported = playgroundModulesFromExports({
      default: module,
      getLocalizedPlayground: (t) => ({
        ...module,
        displayName: t('app.name'),
      }),
    });
    expect(
      localizePlaygroundModules(exported, (key) => dictionary[key] ?? key)[0]
        .displayName,
    ).toBe('Aplicación');
    expect(
      localizePlaygroundModules(exported, () => 'Changed again')[0].displayName,
    ).toBe('Changed again');
  });
});

it('keeps explicit module captions, including empty text, through resolution and merge', () => {
  const moduleMeta = {
    name: 'catalog',
    displayName: 'Stock module',
    displayNameKey: 'stock.module',
    description: 'Stock description',
    descriptionKey: 'stock.description',
  };
  const modules = [
    {
      packageName: 'literal',
      displayName: '',
      description: 'Raw {caller} description',
      moduleMeta,
      entries: [],
    },
    {
      packageName: 'owned',
      displayName: 'Owned fallback',
      displayNameKey: 'owned.module',
      description: 'Owned description',
      descriptionKey: 'owned.description',
      moduleMeta,
      entries: [],
    },
    { packageName: 'stock', moduleMeta, entries: [] },
  ];
  const translations: Record<string, string> = {
    'stock.module': 'Nombre de catálogo',
    'stock.description': 'Descripción de catálogo',
    'owned.module': 'Nombre del módulo',
  };
  const projected = localizePlaygroundModules(
    modules,
    (key) => translations[key] ?? key,
  );
  expect(projected[0]).toMatchObject({
    displayName: '',
    description: 'Raw {caller} description',
  });
  expect(projected[1]).toMatchObject({
    displayName: 'Nombre del módulo',
    description: 'Owned description',
  });
  expect(projected[2]).toMatchObject({
    displayName: 'Nombre de catálogo',
    description: 'Descripción de catálogo',
  });
  expect(
    mergePlaygroundModules(projected).find(
      (item) => item.packageName === 'literal',
    )?.displayName,
  ).toBe('');
  expect(
    mergePlaygroundModules([
      { packageName: 'literal', displayName: 'Earlier package', entries: [] },
      projected[0],
    ])[0].displayName,
  ).toBe('');
});

it.each([
  {
    captions: { displayName: 'Addons' },
    displayName: 'Addons',
    description: 'Descripción de catálogo',
  },
  {
    captions: { description: 'Raw description' },
    displayName: 'Nombre de catálogo',
    description: 'Raw description',
  },
  {
    captions: { displayName: '', description: '' },
    displayName: '',
    description: '',
  },
  {
    captions: { displayName: 'base.name', description: 'base.description' },
    displayName: 'base.name',
    description: 'base.description',
  },
  {
    captions: {
      displayNameKey: 'override.name',
      descriptionKey: 'override.description',
    },
    displayName: 'Nombre propio',
    description: 'Descripción propia',
  },
])('preserves explicit overrides through same-package entries-only additions ($displayName)', ({
  captions,
  displayName,
  description,
}) => {
  const packageName = '@happyvertical/smrt-addons';
  const base: SmrtPlaygroundModule = {
    packageName,
    displayName: 'Catalog name',
    displayNameKey: 'base.name',
    description: 'Catalog description',
    descriptionKey: 'base.description',
    entries: [{ id: 'base', title: 'Catalog preview' }],
  };
  const literals: Record<string, string> = {
    'base.name': 'Nombre de catálogo',
    'base.description': 'Descripción de catálogo',
    'override.name': 'Nombre propio',
    'override.description': 'Descripción propia',
  };
  const [merged] = mergePlaygroundModules(
    localizePlaygroundModules(
      [
        base,
        { packageName, ...captions, entries: [] },
        { packageName, entries: [{ id: 'added', title: 'App preview' }] },
      ],
      (key) => literals[key] ?? key,
    ),
  );
  expect(merged).toMatchObject({ packageName, displayName, description });
  if (captions.displayNameKey) {
    expect(merged.displayNameKey).toBe(captions.displayNameKey);
    expect(merged.descriptionKey).toBe(captions.descriptionKey);
  }
  expect(merged.entries.map((entry) => entry.qualifiedId)).toEqual([
    `${packageName}:added`,
    `${packageName}:base`,
  ]);
});
