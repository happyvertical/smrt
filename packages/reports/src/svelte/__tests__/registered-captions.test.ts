import { ObjectRegistry } from '@happyvertical/smrt-core';
import { expect, it } from 'vitest';
import { registryReportCaption } from '../../registry-presentation.js';
import {
  compileRuntimeReportSpec,
  describeRuntimeReportSource,
} from '../../runtime-compiler.js';
import { describeRuntimeReportMemorySource } from '../../runtime-memory.js';
import { runtimeReportSpecHash } from '../../runtime-spec-hash.js';
import { presentReportCaption } from '../presentation.js';
import { spec } from '../preview-data.js';
import { captionFields } from './caption-fixture.js';

const objectRef = '@happyvertical/smrt-reports:CaptionSource';
function register(hints: boolean) {
  ObjectRegistry.registerFromManifest(
    'CaptionSource',
    {
      className: 'CaptionSource',
      fields: {
        region: {
          type: 'text',
          description: 'Geographic region',
          ...(hints ? { descriptionKey: 'fixture.region' } : {}),
        },
        amount: { type: 'integer' },
        secret: {
          type: 'text',
          sensitive: true,
          descriptionKey: 'fixture.secret',
        },
      },
      methods: {},
      decoratorConfig: { tableName: 'caption_sources' },
    },
    '@happyvertical/smrt-reports',
  );
}
const context = { sources: [{ id: 'sales', className: objectRef }] };
it('projects real public registry defaults through runtime metadata into current UI without changing queries or aliases', async () => {
  register(false);
  const before = await compileRuntimeReportSpec(spec, context);
  register(true);
  const after = await compileRuntimeReportSpec(spec, context);
  expect(after.aggregate).toEqual(before.aggregate);
  expect(after.spec).toEqual(spec);
  expect(after.specHash).toBe(runtimeReportSpecHash(spec));
  expect(after.columns).toEqual(before.columns);
  expect(after.columns.map((c) => c.label)).toEqual(['Region', 'Total']);
  const source = await describeRuntimeReportSource(context, 'sales');
  expect(source.fields.find((f) => f.name === 'region')).toMatchObject({
    label: 'Geographic region',
    labelKey: 'fixture.region',
  });
  expect(source.fields.find((f) => f.name === 'secret')).toBeUndefined();
  expect(source.fields.find((f) => f.name === 'region')).toMatchObject(
    captionFields[0],
  );
});
it('preserves explicit registry labels, nullable clears, unknown hints and serialized legacy/memory labels', () => {
  const t = (key: string) =>
    key === 'fixture.region' ? 'Región geográfica' : key;
  const has = (key: string) => key === 'fixture.region';
  const literal = registryReportCaption(
    objectRef,
    'region',
    { label: 'Geographic region', descriptionKey: 'fixture.region' },
    'Region',
  );
  expect(presentReportCaption(literal, t, has)).toBe('Geographic region');
  const cleared = registryReportCaption(
    objectRef,
    'region',
    { description: 'Geographic region', descriptionKey: null },
    'Region',
  );
  expect(presentReportCaption(cleared, t, has)).toBe('Geographic region');
  expect(
    presentReportCaption(
      { label: 'Geographic region', labelKey: 'unknown' },
      t,
      has,
    ),
  ).toBe('Geographic region');
  const legacy = JSON.parse('{"label":"Geographic region"}');
  expect(presentReportCaption(legacy, t, has)).toBe('Geographic region');
  const memory = describeRuntimeReportMemorySource(
    [
      {
        id: 'memory',
        schema: [
          { name: 'region', type: 'string', label: 'Geographic region' },
          {
            name: 'hinted',
            type: 'string',
            label: 'Geographic region',
            labelKey: 'fixture.region',
          },
        ],
        rows: [],
      },
    ],
    'memory',
  );
  const [literalField, hintedField] = memory.fields;
  if (!literalField || !hintedField)
    throw new Error('Memory fixture fields missing');
  expect(presentReportCaption(literalField, t, has)).toBe('Geographic region');
  expect(presentReportCaption(hintedField, t, has)).toBe('Región geográfica');
  expect(presentReportCaption({ label: '', labelKey: null }, t, has)).toBe('');
  const keyLike = registryReportCaption(
    objectRef,
    'region',
    { label: 'Geographic region', _meta: { labelKey: 'fixture.same' } },
    'Region',
  );
  expect(keyLike).toEqual({
    label: 'Geographic region',
    labelKey: 'fixture.same',
  });
  expect(
    presentReportCaption(
      keyLike,
      (key) => key,
      (key) => key === 'fixture.same',
    ),
  ).toBe('fixture.same');
  expect(
    presentReportCaption(
      keyLike,
      (key) => key,
      () => false,
    ),
  ).toBe('Geographic region');
  expect(
    presentReportCaption(
      keyLike,
      () => '',
      () => true,
    ),
  ).toBe('');
  expect(
    registryReportCaption(
      objectRef,
      'region',
      { label: '', labelKey: null, _meta: { labelKey: 'fixture.region' } },
      'Region',
    ),
  ).toEqual({ label: '', labelKey: null });
});

it.each([
  {
    name: 'explicit fallback key',
    registry: { labelKey: 'fixture.region' },
    label: 'Region',
    labelKey: 'fixture.region',
  },
  {
    name: 'explicit sourced description',
    registry: {
      description: 'Geographic region',
      descriptionKey: 'fixture.region',
    },
    label: 'Geographic region',
    labelKey: 'fixture.region',
  },
  {
    name: 'cleared fallback key',
    registry: { labelKey: null },
    label: 'Region',
    labelKey: null,
  },
  {
    name: 'cleared description key',
    registry: { description: 'Geographic region', descriptionKey: null },
    label: 'Geographic region',
    labelKey: null,
  },
  {
    name: 'explicit key and authored fallback',
    registry: { label: 'Region', labelKey: 'fixture.region' },
    label: 'Region',
    labelKey: 'fixture.region',
  },
  {
    name: 'literal equal to default English',
    registry: { label: 'Region' },
    label: 'Region',
    labelKey: undefined,
  },
])('pairs SQL and explicit memory captions: $name without altering the report plan', async ({
  name,
  registry,
  label,
  labelKey,
}) => {
  const className = `CaptionPair${name.replace(/[^a-zA-Z]/g, '')}`;
  const pairContext = {
    sources: [
      { id: 'sales', className: `@happyvertical/smrt-reports:${className}` },
    ],
  };
  const registerPair = (hinted: boolean) =>
    ObjectRegistry.registerFromManifest(
      hinted ? className : `${className}Plain`,
      {
        className: hinted ? className : `${className}Plain`,
        fields: {
          region: { type: 'text', ...(hinted ? registry : {}) },
          amount: { type: 'integer' },
          secret: { type: 'text', sensitive: true },
        },
        methods: {},
        decoratorConfig: { tableName: 'caption_pairs' },
      },
      '@happyvertical/smrt-reports',
    );
  registerPair(false);
  const before = await compileRuntimeReportSpec(spec, {
    sources: [
      {
        id: 'sales',
        className: `@happyvertical/smrt-reports:${className}Plain`,
      },
    ],
  });
  registerPair(true);
  if (labelKey === null) {
    const key = 'description' in registry ? 'descriptionKey' : 'labelKey';
    const registered = ObjectRegistry.getFields(
      `@happyvertical/smrt-reports:${className}`,
    ).get('region');
    expect(registered?._meta?.[key]).toBeNull();
    const resolved = (
      await ObjectRegistry.getAllFields(
        `@happyvertical/smrt-reports:${className}`,
      )
    ).get('region');
    expect(resolved?.[key]).toBeNull();
  }
  const after = await compileRuntimeReportSpec(spec, pairContext);
  expect(after.aggregate).toEqual(before.aggregate);
  expect(after.spec).toEqual(before.spec);
  expect(after.specHash).toBe(before.specHash);
  expect(after.columns).toEqual(before.columns);
  const sql = await describeRuntimeReportSource(pairContext, 'sales');
  const memory = describeRuntimeReportMemorySource(
    [
      {
        id: 'sales',
        schema: [
          {
            name: 'region',
            type: 'string',
            label,
            ...(labelKey !== undefined ? { labelKey } : {}),
          },
          { name: 'amount', type: 'integer' },
        ],
      },
    ],
    'sales',
  );
  const sqlField = sql.fields.find((field) => field.name === 'region');
  const memoryField = memory.fields.find((field) => field.name === 'region');
  expect(sqlField).toBeDefined();
  expect(memoryField).toEqual(sqlField);
  expect(sqlField?.label).toBe(label);
  expect(sqlField?.labelKey).toBe(labelKey);
  if (labelKey === undefined) {
    expect(sqlField).not.toHaveProperty('labelKey');
    expect(memoryField).not.toHaveProperty('labelKey');
  }
  expect(sql.fields.find((field) => field.name === 'secret')).toBeUndefined();
  // Matching stock English supplies no provenance for arbitrary memory text.
  const literal = describeRuntimeReportMemorySource(
    [
      {
        id: 'literal',
        schema: [{ name: 'region', type: 'string', label: 'Region' }],
      },
    ],
    'literal',
  );
  expect(literal.fields[0]?.label).toBe('Region');
  expect(literal.fields[0]).not.toHaveProperty('labelKey');
});
