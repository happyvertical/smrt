import {
  describeRuntimeReportMemorySource,
  parseRuntimeReportSpec,
  runRuntimeReportInMemory,
  runtimeReportSpecDigest,
} from '@happyvertical/smrt-reports/spec';
import { expect, it } from 'vitest';
import { getModelByQualifiedName } from '../src/lib/catalog/index.ts';
import { resolvePlannerSnapshot } from '../src/lib/i18n/snapshot.ts';
import { recipes } from '../src/lib/recipes/index.ts';
import {
  presentReportTemplate,
  specFromIntent,
} from '../src/lib/reports/intent.ts';
import {
  plannerReportSources,
  reportSourceFor,
} from '../src/lib/reports/sources.ts';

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

it('projects only known stock captions without changing an equal-looking explicit host label', () => {
  const canonical = plannerReportSources(['commerce.invoicing'], recipes).find(
    (source) => source.id === 'invoices',
  );
  if (!canonical) throw new Error('missing invoices');
  const snapshot = resolvePlannerSnapshot('es');
  const t = (key: string, values?: Record<string, unknown>) =>
    (snapshot.messages[key] ?? key).replace(/\{([^{}]+)\}/g, (token, name) =>
      values && Object.hasOwn(values, name) ? String(values[name]) : token,
    );
  const question = (source: typeof canonical) => {
    const result = specFromIntent(
      { source: source.id, measures: [{ fn: 'sum', field: 'unclear' }] },
      [source],
      new Date(0),
    );
    if (result.ok || !result.followUp?.promptKey)
      throw new Error('missing follow-up');
    return {
      canonical: result.question,
      shown: presentReportTemplate(
        t,
        result.followUp.promptKey,
        result.followUp.variables,
      ),
      options: result.followUp.options.map(({ label, labelKey }) =>
        labelKey ? t(labelKey) : label,
      ),
    };
  };
  const owned = question(canonical);
  const raw = question(
    reportSourceFor(canonical.model, canonical.label, canonical.id),
  );
  expect(raw.canonical).toBe(owned.canonical);
  expect(owned.shown).toContain('Facturas');
  expect(raw.shown).toContain('Invoices');
  expect(owned.options).toContain('Importe total');
  const literalKey = 'commerce.recipes.invoices';
  expect(
    question(reportSourceFor(canonical.model, literalKey, canonical.id)).shown,
  ).toContain(literalKey);
  const hostField = {
    ...canonical.model,
    fields: canonical.model.fields.map((field) =>
      field.name === 'totalAmount' ? { ...field, labelKey: null } : field,
    ),
  };
  expect(
    question(reportSourceFor(hostField, 'Host source', canonical.id)).options,
  ).toContain('Total amount');
});
