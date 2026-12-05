import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { createI18nContext } from '@happyvertical/smrt-ui/i18n';
import { mount, tick, unmount } from 'svelte';
import { expect, it } from 'vitest';
import { enumSpanishMessages } from '../../commerce/src/i18n/enum-catalog.es.ts';
import { enumEnglishMessages } from '../../commerce/src/i18n/enum-messages.ts';
import {
  extractPackage,
  type RawManifest,
} from '../src/lib/catalog/generate/extract.ts';
import { getModelByQualifiedName } from '../src/lib/catalog/index.ts';
import type { CatalogField } from '../src/lib/catalog/types.ts';
import { enumLabel, formatValue } from '../src/lib/data/format.ts';
import { createMemoryDataSource } from '../src/lib/data/source.ts';
import { messageCatalog } from '../src/lib/i18n/catalog.ts';
import Fixture from './localization-enum.fixture.svelte';

const modelId = '@happyvertical/smrt-commerce:Invoice';
function manifest() {
  const value: RawManifest = JSON.parse(
    readFileSync(
      resolve(process.cwd(), '../commerce/dist/manifest.json'),
      'utf8',
    ),
  );
  return value;
}
function freeze(value: unknown) {
  if (value && typeof value === 'object') {
    for (const next of Object.values(value)) freeze(next);
    Object.freeze(value);
  }
}
function extracted(source: RawManifest = manifest()) {
  const pkg = extractPackage({
    packageName: source.packageName,
    version: 'fixture',
    description: '',
    manifest: source,
    knowledge: null,
  });
  const model = pkg.models.find((m) => m.id === modelId);
  if (!model) throw new Error('Missing actual Invoice model');
  const field = model.fields.find((f) => f.name === 'status');
  if (!field) throw new Error('Missing actual Invoice.status');
  return { model, field };
}
const snapshot = (locale: string) => ({
  locale,
  messages: {
    ...Object.fromEntries(
      messageCatalog.messages
        .filter((m) => m.locale === locale)
        .map((m) => [m.key, m.template]),
    ),
    ...(locale === 'es' ? enumSpanishMessages : enumEnglishMessages),
  },
});
it('projects actual frozen manifest enums into reactive select captions and record cells while preserving native values', async () => {
  const source = manifest(),
    original = JSON.stringify(source);
  freeze(source);
  const extractedField = extracted(source).field;
  const model = getModelByQualifiedName(modelId)?.model;
  if (!model) throw new Error('Missing generated Invoice');
  const field = model.fields.find((f) => f.name === 'status');
  if (!field) throw new Error('Missing generated status');
  expect(field.enumLabelKeys).toEqual(extractedField.enumLabelKeys);
  const data = createMemoryDataSource({ empty: [modelId] });
  const row = await data.create(model, {
    invoiceNumber: 'INV-ENUM',
    status: 'draft',
  });
  Object.freeze(row);
  const stored = JSON.stringify(await data.list(model));
  const canonical = JSON.stringify(field);
  expect(field.enumLabelKeys?.draft).toBe(
    'commerce.fields.Invoice.status.values.draft.label',
  );
  const store = createI18nContext(snapshot('en')),
    target = document.createElement('div');
  document.body.append(target);
  const changes: unknown[] = [];
  const app = mount(Fixture, {
    target,
    props: {
      store,
      field,
      modelId,
      model,
      source: data,
      value: 'draft',
      onchange: (value: unknown) => changes.push(value),
    },
  });
  try {
    for (let n = 0; n < 12; n++) await tick();
    const select = target.querySelector('select');
    if (!select) throw new Error('Native select missing');
    const values = () => Array.from(select.options).map((o) => o.value);
    const initial = values();
    const caption = (value: string) =>
      Array.from(select.options).find((o) => o.value === value)?.textContent;
    expect(caption('draft')).toBe('Draft');
    expect(target.querySelector('td')?.textContent).toBe('Draft');
    expect(select.value).toBe('draft');
    store.snapshot = snapshot('es');
    await tick();
    expect(caption('draft')).toBe('Borrador');
    expect(target.querySelector('td')?.textContent).toBe('Borrador');
    expect(select.value).toBe('draft');
    expect(values()).toEqual(initial);
    select.value = 'sent';
    select.dispatchEvent(new Event('change', { bubbles: true }));
    await tick();
    expect(changes).toEqual(['sent']);
    store.snapshot = snapshot('en');
    await tick();
    expect(caption('draft')).toBe('Draft');
    expect(target.querySelector('td')?.textContent).toBe('Draft');
    expect(values()).toEqual(initial);
    expect(JSON.stringify(source)).toBe(original);
    expect(JSON.stringify(field)).toBe(canonical);
    expect(JSON.stringify(await data.list(model))).toBe(stored);
  } finally {
    await unmount(app);
    target.remove();
  }
});
it('retains creation keys in the actual generated catalog, without copying them into model screen or record data', () => {
  const generated = getModelByQualifiedName(modelId)?.model.fields.find(
    (f) => f.name === 'status',
  );
  expect(generated?.enumLabelKeys?.draft).toBe(
    'commerce.fields.Invoice.status.values.draft.label',
  );
  const { field } = extracted();
  const t = createI18nContext(snapshot('es'));
  const row = Object.freeze({ status: 'draft' });
  expect(
    formatValue(field, row.status, undefined, 'es', t.t, t.hasMessage),
  ).toBe('Borrador');
  expect(row).toEqual({ status: 'draft' });
});
it('keeps blank sentinels, unknown values and direct equal-looking custom schemas literal while explicit captions win', async () => {
  const { field } = extracted(),
    store = createI18nContext(snapshot('es'));
  const custom: CatalogField = {
    name: field.name,
    type: field.type,
    required: true,
    enum: [...(field.enum ?? [])],
  };
  expect(enumLabel('draft', custom, store.t, store.hasMessage)).toBe('Draft');
  expect(
    formatValue(custom, 'draft', undefined, 'es', store.t, store.hasMessage),
  ).toBe('Draft');
  expect(
    formatValue(
      field,
      'FUTURE_STATE',
      undefined,
      'es',
      store.t,
      store.hasMessage,
    ),
  ).toBe('FUTURE_STATE');
  expect(
    enumLabel(
      'draft',
      { ...field, enumLabelKeys: { draft: 'unknown.forward.caption' } },
      store.t,
      store.hasMessage,
    ),
  ).toBe('Draft');
  expect(
    enumLabel(
      'draft',
      { ...field, enumLabels: { draft: 'Draft' } },
      store.t,
      store.hasMessage,
    ),
  ).toBe('Draft');
  expect(
    enumLabel(
      'draft',
      { ...field, enumLabels: { draft: '' } },
      store.t,
      store.hasMessage,
    ),
  ).toBe('');
  expect(
    formatValue(field, '', undefined, 'es', store.t, store.hasMessage),
  ).toBe('');
  const source = manifest();
  const { model } = extracted(source);
  const blank = model.fields.find((f) => f.name === 'collectionMethod');
  if (!blank) throw new Error('Missing blank sentinel');
  expect(blank.enum).toContain('');
  expect(Object.hasOwn(blank.enumLabelKeys ?? {}, '')).toBe(false);
  const target = document.createElement('div');
  document.body.append(target);
  let app = mount(Fixture, {
    target,
    props: { store, field: blank, modelId, value: '', onchange: () => {} },
  });
  try {
    await tick();
    const select = target.querySelector('select');
    if (!select) throw new Error('Missing blank control');
    expect(select.value).toBe('');
    expect(
      Array.from(select.options).find((o) => o.value === '')?.textContent,
    ).toBe('(ninguno)');
    expect(target.querySelector('td')?.textContent).toBe('');
    await unmount(app);
    app = mount(Fixture, {
      target,
      props: {
        store,
        field: custom,
        modelId,
        value: 'draft',
        onchange: () => {},
      },
    });
    await tick();
    expect(target.querySelector('td')?.textContent).toBe('Draft');
    expect(
      Array.from(target.querySelectorAll('option')).find(
        (o) => o.value === 'draft',
      )?.textContent,
    ).toBe('Draft');
    await unmount(app);
    app = mount(Fixture, {
      target,
      props: {
        store,
        field: { ...field, enumLabels: { draft: 'Draft' } },
        modelId,
        value: 'draft',
        onchange: () => {},
      },
    });
    await tick();
    expect(target.querySelector('td')?.textContent).toBe('Draft');
    expect(
      Array.from(target.querySelectorAll('option')).find(
        (o) => o.value === 'draft',
      )?.textContent,
    ).toBe('Draft');
  } finally {
    await unmount(app);
    target.remove();
  }
});

it('requires the owning qualified manifest identity and validates explicit literal maps without changing source defaults', async () => {
  const source = manifest(),
    original = JSON.stringify(source);
  const foreign = { ...source, packageName: '@host/custom' };
  const foreignModel = extractPackage({
    packageName: foreign.packageName,
    version: 'fixture',
    description: '',
    manifest: foreign,
    knowledge: null,
  }).models.find((m) => m.id === modelId);
  expect(
    foreignModel?.fields.find((f) => f.name === 'status')?.enumLabelKeys,
  ).toBeUndefined();
  const mismatched = extractPackage({
    packageName: source.packageName,
    version: 'fixture',
    description: '',
    manifest: foreign,
    knowledge: null,
  }).models.find((m) => m.id === modelId);
  expect(
    mismatched?.fields.find((f) => f.name === 'status')?.enumLabelKeys,
  ).toBeUndefined();
  const raw = source.objects[modelId];
  if (!raw) throw new Error('Missing raw actual Invoice');
  const status = raw.fields.status;
  if (!status) throw new Error('Missing raw status');
  status.enumLabels = {
    draft: 'Draft',
    sent: 42,
    FUTURE_STATE: 'User caption',
  };
  const { model, field } = extracted(source);
  expect(field.enumLabels).toEqual({ draft: 'Draft' });
  expect(field.default).toBe(status.default);
  const { screenDefinition } = await import('../src/lib/screens/definition.ts');
  expect(JSON.stringify(screenDefinition(model))).not.toContain(
    'enumLabelKeys',
  );
  expect(JSON.stringify(screenDefinition(model))).not.toContain('enumLabels');
  expect(JSON.stringify(manifest())).toBe(original);
});
