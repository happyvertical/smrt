import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { ManifestAdapter, OxcScanner } from '@happyvertical/smrt-scanner';
import type { Cookbook } from '@happyvertical/smrt-types';
import { I18nStore } from '@happyvertical/smrt-ui/i18n';
import { cleanup, render, screen } from '@testing-library/svelte';
import { afterEach, beforeAll, beforeEach, expect, it, vi } from 'vitest';
import { modelSpanishMessages } from '../../../../../commerce/src/i18n/model-catalog.es.js';
import { modelEnglishMessages } from '../../../../../commerce/src/i18n/model-messages.js';
import { messageCatalog } from '../../../i18n/catalog.js';
import { buildCookbookShell } from '../build.js';
import {
  type CookbookManifest,
  catalogFromManifests,
  narrowCatalog,
} from '../catalog.js';
import { entryDescription } from '../sections.js';
import type { CookbookCatalog } from '../types.js';
import Harness from './model-caption-harness.svelte';

beforeEach(() =>
  vi.stubGlobal('matchMedia', () => ({
    matches: false,
    addEventListener() {},
    removeEventListener() {},
  })),
);
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});
const objectRef = '@happyvertical/smrt-commerce:Customer';
const itemId = 'item:commerce:Customer';
const labelKey = 'commerce.models.Customer.label';
const descriptionKey = 'commerce.models.Customer.description';
const book: Cookbook = {
  $schema: 'https://happyvertical.com/schemas/smrt/cookbook/v1.json',
  version: 1,
  recipes: [],
  features: [objectRef],
  policies: [],
};
const snapshot = (locale: string) => ({
  locale,
  messages: {
    ...Object.fromEntries(
      messageCatalog.messages
        .filter((m) => m.locale === locale)
        .map((m) => [m.key, m.template]),
    ),
    ...(locale === 'es' ? modelSpanishMessages : modelEnglishMessages),
  },
});
let manifest: CookbookManifest;
let catalog: CookbookCatalog;
let canonical: string;
let sourceText: string;
const freeze = <T>(value: T): T => {
  if (value && typeof value === 'object') {
    for (const child of Object.values(value)) freeze(child);
    Object.freeze(value);
  }
  return value;
};
beforeAll(async () => {
  const cwd = resolve(process.cwd(), '../commerce');
  sourceText = readFileSync(resolve(cwd, 'src/models/Customer.ts'), 'utf8');
  const scanner = new OxcScanner({
    cwd,
    include: ['src/**/*.ts'],
    exclude: ['**/*.test.ts', '**/__tests__/**', '**/*.d.ts'],
  });
  const { results, resolved } = await scanner.scanAndResolve();
  manifest = new ManifestAdapter().toManifest(resolved, {
    packageName: '@happyvertical/smrt-commerce',
    packageVersion: '0.0.0',
    typeAliases: results.typeAliases,
    recipes: results.recipes,
  }) as unknown as CookbookManifest;
  canonical = JSON.stringify(manifest);
  catalog = freeze(
    narrowCatalog(catalogFromManifests([manifest]), {
      recipes: [],
      features: [objectRef],
    }),
  );
  expect(catalog.models).toHaveLength(1);
}, 30000);

it('retains qualified creation hints from the actual public manifest, with no guessed description or foreign hints', () => {
  const model = catalog.models[0];
  expect(model).toMatchObject({
    id: objectRef,
    name: 'Customer',
    packageId: 'commerce',
    labelKey,
    descriptionKey,
    description: modelEnglishMessages[descriptionKey],
  });
  const foreign = catalogFromManifests([
    {
      packageName: '@other/catalog',
      objects: {
        x: {
          qualifiedName: '@other/catalog:Customer',
          className: 'Customer',
          description: model.description,
          fields: { name: { type: 'text' } },
        },
      },
    },
  ]).models[0];
  expect(foreign.labelKey).toBeUndefined();
  expect(foreign.descriptionKey).toBeUndefined();
  const noDocs = catalogFromManifests([
    {
      packageName: '@happyvertical/smrt-commerce',
      objects: {
        x: {
          qualifiedName: objectRef,
          className: 'Customer',
          fields: { name: { type: 'text' } },
        },
      },
    },
  ]).models[0];
  expect(noDocs.labelKey).toBe(labelKey);
  expect(noDocs.descriptionKey).toBeUndefined();
  expect(JSON.stringify(manifest)).toBe(canonical);
});
it('projects known model captions using current membership and leaves direct, foreign and missing-dictionary values literal', () => {
  const store = new I18nStore(snapshot('en'));
  const build = (
    source: CookbookCatalog = catalog,
    cookbook: Cookbook = book,
  ) =>
    buildCookbookShell({
      cookbook,
      catalog: source,
      translate: store.t,
      hasMessage: store.hasMessage,
    });
  expect(build().entries.get(itemId)).toMatchObject({
    label: 'Customer',
    description: modelEnglishMessages[descriptionKey],
  });
  store.snapshot = snapshot('es');
  expect(build().entries.get(itemId)).toMatchObject({
    label: modelSpanishMessages[labelKey],
    description: modelSpanishMessages[descriptionKey],
  });
  const host = {
    recipes: [],
    models: [
      {
        id: objectRef,
        name: 'Customer',
        packageId: 'commerce',
        exposed: true,
        description: modelEnglishMessages[descriptionKey],
      },
    ],
  };
  expect(build(host).entries.get(itemId)).toMatchObject({
    label: 'Customer',
    description: modelEnglishMessages[descriptionKey],
  });
  const missing = {
    recipes: [],
    models: [
      {
        ...catalog.models[0],
        labelKey: 'foreign.Customer.label',
        descriptionKey: 'foreign.Customer.description',
      },
    ],
  };
  expect(build(missing).entries.get(itemId)).toMatchObject({
    label: 'Customer',
    description: modelEnglishMessages[descriptionKey],
  });
  const foreign = catalogFromManifests([
    {
      packageName: '@foreign/app',
      objects: {
        one: {
          qualifiedName: '@foreign/app:Customer',
          className: 'Customer',
          description: modelEnglishMessages[descriptionKey],
          fields: { name: { type: 'text' } },
        },
      },
    },
  ]);
  expect(
    build(foreign, {
      ...book,
      features: ['@foreign/app:Customer'],
    }).entries.get('item:app:Customer'),
  ).toMatchObject({
    label: 'Customer',
    description: modelEnglishMessages[descriptionKey],
  });
  const imported = JSON.parse(
    JSON.stringify({
      ...book,
      layout: { version: 1, items: { [itemId]: { label: 'Customer' } } },
    }),
  ) as Cookbook;
  const importedBefore = JSON.stringify(imported);
  expect(build(catalog, imported).entries.get(itemId)?.label).toBe('Customer');
  expect(JSON.stringify(imported)).toBe(importedBefore);
  const reset = JSON.parse(
    JSON.stringify({
      ...book,
      layout: { version: 1, items: { [itemId]: { label: null } } },
    }),
  ) as Cookbook;
  expect(build(catalog, reset).entries.get(itemId)?.label).toBe(
    modelSpanishMessages[labelKey],
  );
  store.snapshot = snapshot('en');
  expect(build().entries.get(itemId)?.label).toBe('Customer');
  expect(JSON.stringify(manifest)).toBe(canonical);
  expect(
    readFileSync(
      resolve(process.cwd(), '../commerce/src/models/Customer.ts'),
      'utf8',
    ),
  ).toBe(sourceText);
});
it('keeps explicit recipe descriptions including empty/null ahead of translated model fallback', () => {
  const store = new I18nStore(snapshot('es'));
  const model = catalog.models[0];
  expect(entryDescription(undefined, model, store.t, store.hasMessage)).toBe(
    modelSpanishMessages[descriptionKey],
  );
  for (const value of [
    '',
    modelEnglishMessages[descriptionKey],
    '<b>Caller description</b>',
  ])
    expect(entryDescription(value, model, store.t, store.hasMessage)).toBe(
      value,
    );
  expect(entryDescription(null, model, store.t, store.hasMessage)).toBe('');
  expect(
    entryDescription(
      undefined,
      { name: 'Foreign', description: '<script>Caller</script>' },
      store.t,
      store.hasMessage,
    ),
  ).toBe('<script>Caller</script>');
});
it('updates the mounted bare-model navigation and description en→es→en while preserving readonly inputs and equal-English imported labels', async () => {
  const catalogBefore = JSON.stringify(catalog);
  const esSnapshot = freeze(snapshot('es'));
  const snapshotBefore = JSON.stringify(esSnapshot);
  const imported = freeze(JSON.parse(JSON.stringify(book)) as Cookbook);
  const view = render(Harness, {
    catalog,
    cookbook: imported,
    snapshot: snapshot('en'),
  });
  expect(screen.getAllByText('Customer').length).toBeGreaterThan(0);
  expect(
    await screen.findByText(modelEnglishMessages[descriptionKey]),
  ).toBeTruthy();
  await view.rerender({ catalog, cookbook: imported, snapshot: esSnapshot });
  expect(
    screen.getAllByText(modelSpanishMessages[labelKey]).length,
  ).toBeGreaterThan(0);
  expect(
    await screen.findByText(modelSpanishMessages[descriptionKey]),
  ).toBeTruthy();
  const custom = freeze(
    JSON.parse(
      JSON.stringify({
        ...book,
        layout: { version: 1, items: { [itemId]: { label: 'Customer' } } },
      }),
    ) as Cookbook,
  );
  await view.rerender({ catalog, cookbook: custom, snapshot: snapshot('es') });
  expect(screen.getAllByText('Customer').length).toBeGreaterThan(0);
  const hostDescription =
    '<b>Customer represents the customer role for a Profile.</b>';
  const host = freeze({
    recipes: [],
    models: [
      {
        id: objectRef,
        name: 'Customer',
        packageId: 'commerce',
        exposed: true,
        description: hostDescription,
      },
    ],
  } satisfies CookbookCatalog);
  await view.rerender({
    catalog: host,
    cookbook: custom,
    snapshot: snapshot('es'),
  });
  expect(await screen.findByText(hostDescription)).toBeTruthy();
  expect(view.container.querySelector('script,b')).toBeNull();
  await view.rerender({
    catalog,
    cookbook: imported,
    snapshot: snapshot('en'),
  });
  expect(screen.getAllByText('Customer').length).toBeGreaterThan(0);
  expect(
    await screen.findByText(modelEnglishMessages[descriptionKey]),
  ).toBeTruthy();
  expect(JSON.stringify(catalog)).toBe(catalogBefore);
  expect(imported).toEqual(book);
  expect(JSON.stringify(esSnapshot)).toBe(snapshotBefore);
  expect(JSON.stringify(manifest)).toBe(canonical);
});

it('preserves model captions when foreign or wrong-model keys exist in the active dictionary', () => {
  const store = new I18nStore(snapshot('es'));
  store.snapshot = {
    ...snapshot('es'),
    messages: {
      ...snapshot('es').messages,
      'foreign.Customer.label': 'Nombre ajeno',
      'foreign.Customer.description': 'Descripción ajena',
      'commerce.models.Invoice.label': 'Factura',
      'commerce.models.Invoice.description': 'Otra clase',
    },
  };
  const build = (model: CookbookCatalog['models'][number]) =>
    buildCookbookShell({
      cookbook: { ...book, features: [model.id] },
      catalog: { recipes: [], models: [model] },
      translate: store.t,
      hasMessage: store.hasMessage,
    }).entries.get(itemId);
  for (const [wrongLabel, wrongDescription] of [
    ['foreign.Customer.label', 'foreign.Customer.description'],
    ['commerce.models.Invoice.label', 'commerce.models.Invoice.description'],
  ]) {
    expect(store.hasMessage(wrongLabel)).toBe(true);
    expect(store.hasMessage(wrongDescription)).toBe(true);
    expect(
      build({
        ...catalog.models[0],
        labelKey: wrongLabel,
        descriptionKey: wrongDescription,
      }),
    ).toMatchObject({
      label: 'Customer',
      description: modelEnglishMessages[descriptionKey],
    });
  }
  expect(
    build({ ...catalog.models[0], id: '@foreign/app:Customer' }),
  ).toMatchObject({
    label: 'Customer',
    description: modelEnglishMessages[descriptionKey],
  });
  const { id: _id, ...withoutIdentity } = catalog.models[0];
  expect(
    entryDescription(undefined, withoutIdentity, store.t, store.hasMessage),
  ).toBe(modelEnglishMessages[descriptionKey]);
  expect(build(catalog.models[0])).toMatchObject({
    label: modelSpanishMessages[labelKey],
    description: modelSpanishMessages[descriptionKey],
  });
});
