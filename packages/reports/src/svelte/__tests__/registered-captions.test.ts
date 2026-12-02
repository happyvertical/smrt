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
});
