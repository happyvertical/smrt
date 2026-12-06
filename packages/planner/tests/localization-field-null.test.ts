import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describeRuntimeReportMemorySource } from '@happyvertical/smrt-reports/spec';
import { createI18nContext } from '@happyvertical/smrt-ui/i18n';
import { expect, it } from 'vitest';
import {
  extractPackage,
  type RawManifest,
} from '../src/lib/catalog/generate/extract.ts';
import {
  presentFieldDescription,
  presentFieldLabel,
  presentViewField,
} from '../src/lib/i18n/fields.ts';
import { resolveFields, viewFields } from '../src/lib/recipes/policy.ts';
import { reportSourceFor } from '../src/lib/reports/sources.ts';

const id = '@happyvertical/smrt-commerce:Invoice';
const labelKey = 'commerce.fields.Invoice.status.label',
  descriptionKey = 'commerce.fields.Invoice.status.description';
const store = createI18nContext({
  locale: 'es',
  messages: { [labelKey]: 'Estado', [descriptionKey]: 'Ayuda localizada.' },
});
function fixture(mode: 'direct' | 'meta' | 'absent') {
  const manifest: RawManifest = JSON.parse(
    readFileSync(
      resolve(process.cwd(), '../commerce/dist/manifest.json'),
      'utf8',
    ),
  );
  const object = Object.values(manifest.objects).find(
    (object) => object.qualifiedName === id,
  );
  if (!object?.fields.status)
    throw new Error('Actual Invoice.status source missing');
  const field = object.fields.status;
  field.description = 'Original declared help.';
  field._meta = {
    ...field._meta,
    ui: { basic: true },
    labelKey: mode === 'direct' ? labelKey : mode === 'meta' ? null : undefined,
    descriptionKey:
      mode === 'direct' ? descriptionKey : mode === 'meta' ? null : undefined,
  };
  if (mode === 'direct') {
    field.labelKey = null;
    field.descriptionKey = null;
  } else {
    delete field.labelKey;
    delete field.descriptionKey;
  }
  const before = JSON.stringify(manifest);
  const freeze = (value: unknown) => {
    if (value && typeof value === 'object') {
      Object.values(value).forEach(freeze);
      Object.freeze(value);
    }
  };
  freeze(manifest);
  const pkg = extractPackage({
    packageName: manifest.packageName,
    version: 'fixture',
    description: 'Original npm data',
    manifest,
    knowledge: null,
  });
  const model = pkg.models.find((model) => model.id === id)!;
  const schema = model.fields.find((field) => field.name === 'status')!;
  expect(JSON.stringify(manifest)).toBe(before);
  return { model, schema };
}
it.each([
  'direct',
  'meta',
] as const)('preserves explicit %s null hints through the real frozen producer, policy and report adapter', (mode) => {
  const { model, schema } = fixture(mode),
    before = JSON.stringify(model);
  expect(schema.labelKey).toBeNull();
  expect(schema.descriptionKey).toBeNull();
  expect(presentFieldLabel(schema, id, store)).toBe('Status');
  expect(presentFieldDescription(schema, id, store)).toBe(
    'Original declared help.',
  );
  const view = viewFields(resolveFields(model, undefined)).find(
    (field) => field.name === 'status',
  )!;
  expect(view.labelKey).toBeNull();
  expect(presentViewField(view, id, store)).toMatchObject({
    label: 'Status',
    description: 'Original declared help.',
    labelKey: null,
    descriptionKey: null,
  });
  const source = reportSourceFor(model, 'Invoice');
  expect(
    source.schema.find((field) => field.name === 'status')?.labelKey,
  ).toBeNull();
  expect(
    describeRuntimeReportMemorySource([source], source.id).fields.find(
      (field) => field.name === 'status',
    )?.labelKey,
  ).toBeNull();
  expect(JSON.stringify(model)).toBe(before);
});
it('distinguishes absent hints from null, and keeps explicit policy/equal-English/empty/missing values literal', () => {
  const { schema } = fixture('absent');
  expect(schema.labelKey).toBeUndefined();
  expect(schema.descriptionKey).toBeUndefined();
  expect(presentFieldLabel(schema, id, store)).toBe('Estado');
  expect(presentFieldDescription(schema, id, store)).toBe('Ayuda localizada.');
  expect(
    presentFieldLabel({ ...schema, labelKey: 'host.unknown' }, id, store),
  ).toBe('Status');
  expect(
    presentFieldDescription(
      { ...schema, description: '', descriptionKey: null },
      id,
      store,
    ),
  ).toBe('');
  expect(
    presentFieldDescription(
      { ...schema, description: undefined, descriptionKey: null },
      id,
      store,
    ),
  ).toBeUndefined();
  expect(
    presentViewField(
      { ...schema, label: 'Status', labelSource: 'policy' },
      id,
      store,
    ).label,
  ).toBe('Status');
  expect(
    presentViewField({ ...schema, label: '', labelSource: 'policy' }, id, store)
      .label,
  ).toBe('');
});
