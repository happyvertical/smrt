// @vitest-environment jsdom
import { createI18nContext } from '@happyvertical/smrt-ui/i18n';
import { cleanup, fireEvent, render } from '@testing-library/svelte';
import { tick } from 'svelte';
import { afterEach, expect, it } from 'vitest';
import { validReportResult } from '../../display.js';
import { messageCatalog } from '../../i18n/catalog.js';
import { result as preview, spec as previewSpec } from '../preview-data.js';
import type { RuntimeReportResult } from '../types.js';
import Harness from './format-cell-identity-harness.svelte';

afterEach(cleanup);
const freeze = <T>(value: T): T => {
  if (value && typeof value === 'object') {
    for (const child of Object.values(value)) freeze(child);
    Object.freeze(value);
  }
  return value;
};
const snapshot = (locale: string) => ({
  locale,
  messages: {
    ...Object.fromEntries(
      messageCatalog.messages
        .filter((message) => message.locale === locale)
        .map((message) => [message.key, message.template]),
    ),
    'fixture.revenue': locale === 'es' ? 'Ingresos' : 'Revenue',
    'fixture.cost': locale === 'es' ? 'Costes' : 'Cost',
  },
});
it.each([
  1, 2,
])('keeps canonical callback columns through money figures, chart and table while only display captions follow en/es/en (%i rows)', async (rowCount) => {
  const result: RuntimeReportResult = structuredClone(preview);
  result.columns[1] = {
    ...result.columns[1],
    label: 'Canonical amount',
    labelKey: 'fixture.revenue',
  };
  result.columns.push({
    id: 'cost',
    label: 'Canonical cost',
    labelKey: 'fixture.cost',
    role: 'measure',
    type: 'integer',
    format: 'money',
  });
  result.rows = [
    { region: 'West', total: 12345, cost: 100 },
    { region: 'East', total: 6789, cost: 200 },
  ];
  result.rows = result.rows.slice(0, rowCount);
  result.rowCount = result.rows.length;
  expect(validReportResult(result)).toBe(true);
  const spec = structuredClone(previewSpec);
  freeze(result);
  freeze(spec);
  const original = JSON.stringify({ result, spec });
  const calls: Array<{
    column: RuntimeReportResult['columns'][number];
    label: string;
  }> = [];
  const formatCell = (
    value: unknown,
    column: RuntimeReportResult['columns'][number],
  ) => {
    calls.push({ column, label: column.label });
    return column.format === 'money' ? `host:${String(value)}` : undefined;
  };
  const store = createI18nContext(snapshot('en'));
  const mounted = render(Harness, { store, result, spec, formatCell });
  for (const locale of ['en', 'es', 'en']) {
    store.snapshot = snapshot(locale);
    await fireEvent.click(mounted.getByTestId('show-chart'));
    await tick();
    expect(
      mounted.container.querySelector('[data-smrt-part="list"]'),
    ).toBeTruthy();
    expect(mounted.container.textContent).toContain(
      locale === 'es' ? 'Ingresos' : 'Revenue',
    );
    expect(mounted.container.textContent).toContain(
      locale === 'es' ? 'Costes' : 'Cost',
    );
    expect(mounted.container.textContent).not.toContain('Canonical amount');
    expect(calls.some((call) => call.column.id === 'total')).toBe(true);
    for (const call of calls) {
      const canonical = result.columns.find(
        (column) => column.id === call.column.id,
      );
      expect(call.column).toBe(canonical);
      expect(call.label).toBe(canonical?.label);
    }
    calls.length = 0;
    await fireEvent.click(mounted.getByTestId('show-table'));
    await tick();
    expect(
      mounted.getByRole('columnheader', {
        name: locale === 'es' ? 'Ingresos' : 'Revenue',
      }),
    ).toBeTruthy();
    expect(calls.some((call) => call.column.id === 'total')).toBe(true);
    for (const call of calls) {
      const canonical = result.columns.find(
        (column) => column.id === call.column.id,
      );
      expect(call.column).toBe(canonical);
      expect(call.label).toBe(canonical?.label);
    }
    expect(JSON.stringify({ result, spec })).toBe(original);
    calls.length = 0;
  }
});

it('uses the authored SKU caption verbatim in the chart series and table', async () => {
  const result: RuntimeReportResult = {
    ...preview,
    columns: [{ ...preview.columns[0], label: 'SKU' }, preview.columns[1]],
  };
  const store = createI18nContext(snapshot('en'));
  const mounted = render(Harness, {
    store,
    result,
    spec: previewSpec,
    formatCell: () => undefined,
  });
  const series = () =>
    mounted.container.querySelector('.smrt-report-result__series')?.textContent;
  expect(series()).toBe('Total by SKU');
  store.snapshot = snapshot('es');
  await tick();
  expect(series()).toBe('Total por SKU');
  await fireEvent.click(mounted.getByTestId('show-table'));
  expect(mounted.getByRole('columnheader', { name: 'SKU' })).toBeTruthy();
  expect(mounted.getByRole('cell', { name: 'West' })).toBeTruthy();
});
