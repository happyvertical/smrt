// @vitest-environment jsdom

import { createI18nContext } from '@happyvertical/smrt-ui/i18n';
import { cleanup, render } from '@testing-library/svelte';
import { tick } from 'svelte';
import { afterEach, expect, it } from 'vitest';
import { messageCatalog } from '../../i18n/catalog.js';
import { result, saved } from '../preview-data.js';
import type { RuntimeReportResult, SavedRuntimeReport } from '../types.js';
import Harness from './saved-report-card-locale-harness.svelte';

afterEach(cleanup);
const snapshot = (language: 'en' | 'es', locale = language as string) => ({
  locale,
  messages: {
    ...Object.fromEntries(
      messageCatalog.messages
        .filter((entry) => entry.locale === language)
        .map((entry) => [entry.key, entry.template]),
    ),
    'fixture.first': language === 'es' ? 'Total compartido' : 'First total',
    'fixture.second': language === 'es' ? 'Total compartido' : 'Second total',
  },
});

it('keeps distinct secondary measure rows through colliding captions on en/es/en switches', async () => {
  const report: SavedRuntimeReport = {
    ...saved,
    spec: {
      ...saved.spec,
      dimensions: [],
      measures: ['headline', 'first', 'second'].map((as) => ({
        fn: 'count',
        as,
      })),
      chart: { type: 'table' },
    },
  };
  const reportResult: RuntimeReportResult = {
    ...result,
    columns: ['headline', 'first', 'second'].map((id) => ({
      id,
      label: id,
      labelKey: `fixture.${id}`,
      role: 'measure',
      type: 'integer',
    })),
    rows: [{ headline: 30, first: 11, second: 22 }],
    chart: { type: 'table' },
  };
  const before = JSON.stringify({ report, reportResult });
  const store = createI18nContext(snapshot('en'));
  const view = render(Harness, { store, report, result: reportResult });
  const rows = () => [...view.container.querySelectorAll('dl > div')];
  const originalRows = rows();
  expect(originalRows.map((row) => row.textContent)).toEqual([
    'First total11',
    'Second total22',
  ]);
  store.snapshot = snapshot('es');
  await tick();
  expect(rows().map((row) => row.textContent)).toEqual([
    'Total compartido11',
    'Total compartido22',
  ]);
  rows().forEach((row, index) => {
    expect(row).toBe(originalRows[index]);
  });
  store.snapshot = snapshot('en');
  await tick();
  expect(rows().map((row) => row.textContent)).toEqual([
    'First total11',
    'Second total22',
  ]);
  rows().forEach((row, index) => {
    expect(row).toBe(originalRows[index]);
  });
  expect(JSON.stringify({ report, reportResult })).toBe(before);
});

const groupedResult = (count: number): RuntimeReportResult => ({
  ...result,
  rows: Array.from({ length: count }, (_, index) => ({
    region: `Region ${index}`,
    total: 100,
  })),
  rowCount: count,
});

it('formats populated group counts after mount with active and explicit locales', async () => {
  const reportResult = groupedResult(42);
  const before = JSON.stringify(reportResult);
  const store = createI18nContext(snapshot('en'));
  const view = render(Harness, { store, report: saved, result: reportResult });
  const groupLine = () =>
    view.container.querySelector('.smrt-saved-report-card__muted')?.textContent;
  const expected = (language: 'en' | 'es', locale: string) =>
    snapshot(language).messages['reports.groups_count'].replace(
      '{count}',
      new Intl.NumberFormat(locale).format(42),
    );
  expect(groupLine()).toBe(expected('en', 'en'));
  store.snapshot = snapshot('es');
  await tick();
  expect(groupLine()).toBe(expected('es', 'es'));
  // Arabic is a formatting locale; this does not require an Arabic catalog.
  store.snapshot = snapshot('es', 'ar-EG');
  await tick();
  expect(groupLine()).toBe(expected('es', 'ar-EG'));
  await view.rerender({
    store,
    report: saved,
    result: reportResult,
    locale: 'en-US',
  });
  expect(groupLine()).toBe(expected('es', 'en-US'));
  store.snapshot = snapshot('en');
  await tick();
  expect(groupLine()).toBe(expected('en', 'en-US'));
  expect(JSON.stringify(reportResult)).toBe(before);
});

it.each([
  0, 1,
])('hides the group-count line for %i groups with a numeric locale', (count) => {
  const store = createI18nContext(snapshot('es', 'ar-EG'));
  const view = render(Harness, {
    store,
    report: saved,
    result: groupedResult(count),
  });
  expect(view.container.textContent).not.toContain('grupos');
  if (count === 1) {
    expect(
      view.container.querySelector('.smrt-saved-report-card__muted'),
    ).toBeNull();
  }
});
