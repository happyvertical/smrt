import {
  describeRuntimeReportMemorySource,
  parseRuntimeReportSpec,
  runRuntimeReportInMemory,
  runtimeReportSpecDigest,
} from '@happyvertical/smrt-reports/spec';
import { expect, it } from 'vitest';
import { getModelByQualifiedName } from '../src/lib/catalog/index.ts';
import { reportSourceFor } from '../src/lib/reports/sources.ts';

const invoice = getModelByQualifiedName(
  '@happyvertical/smrt-commerce:Invoice',
)!.model;
it('carries known report-source hints without rewriting aliases, labels or specs', () => {
  const before = JSON.stringify(invoice);
  const source = reportSourceFor(invoice, 'My unchanged report');
  const status = source.schema.find((field) => field.name === 'status')!;
  expect(status.label).toBe('Status');
  expect(status.labelKey).toBe('commerce.fields.Invoice.status.label');
  expect(
    describeRuntimeReportMemorySource([source], source.id).fields.find(
      (field) => field.name === 'status',
    )?.labelKey,
  ).toBe(status.labelKey);
  const custom = reportSourceFor(
    {
      ...invoice,
      labelKey: undefined,
      fields: [{ name: 'custom_alias', type: 'text', required: false }],
    },
    'Invoice',
  );
  const field = custom.schema.find((field) => field.name === 'custom_alias')!;
  expect(field.label).toBe('Custom alias');
  expect(field.labelKey).toBeUndefined();
  expect(source.label).toBe('My unchanged report');
  expect(JSON.stringify(invoice)).toBe(before);
});

it('retains canonical ReportSpec digests, rows and arbitrary result aliases when source hints travel to the UI', async () => {
  const source = reportSourceFor(invoice, 'Unchanged source');
  const plain = {
    ...source,
    schema: source.schema.map(({ labelKey: _labelKey, ...field }) => field),
  };
  const spec = parseRuntimeReportSpec({
    title: 'My custom report',
    source: source.id,
    dimensions: [{ field: 'status', as: 'host_group' }],
    measures: [{ fn: 'count', as: 'host_count' }],
  });
  Object.freeze(spec.dimensions[0]);
  Object.freeze(spec.measures[0]);
  Object.freeze(spec);
  const rows = Object.freeze([
    Object.freeze({ id: 'unchanged', status: 'draft' }),
  ]);
  const before = JSON.stringify({ spec, rows }),
    digest = await runtimeReportSpecDigest(spec);
  const hinted = await runRuntimeReportInMemory(spec, [...rows], {
    sources: [source],
    now: () => new Date(0),
  });
  const literal = await runRuntimeReportInMemory(spec, [...rows], {
    sources: [plain],
    now: () => new Date(0),
  });
  expect(hinted).toEqual(literal);
  expect(hinted.columns.map((column) => column.id)).toEqual([
    'host_group',
    'host_count',
  ]);
  expect(await runtimeReportSpecDigest(spec)).toBe(digest);
  expect(JSON.stringify({ spec, rows })).toBe(before);
});
