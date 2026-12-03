// @vitest-environment jsdom
import { createI18nContext } from '@happyvertical/smrt-ui/i18n';
import { cleanup, render, screen } from '@testing-library/svelte';
import { tick } from 'svelte';
import { afterEach, expect, it } from 'vitest';
import { messageCatalog } from '../../i18n/catalog.js';
import { result } from '../preview-data.js';
import { captionFields } from './caption-fixture.js';
import Harness from './caption-harness.svelte';

afterEach(cleanup);
const snapshot = (locale: string) => ({
  locale,
  messages: {
    ...Object.fromEntries(
      messageCatalog.messages
        .filter((m) => m.locale === locale)
        .map((m) => [m.key, m.template]),
    ),
    'fixture.region':
      locale === 'es' ? 'Región geográfica' : 'Geographic region',
  },
});
it('reacts to en/es/en for the serialized registry-proven caption and preserves saved aliases and raw fields', async () => {
  const fields = JSON.parse(JSON.stringify(captionFields));
  const frozen = JSON.stringify(fields);
  const store = createI18nContext(snapshot('en'));
  const view = render(Harness, { store, fields });
  expect(view.container.textContent).toContain('Geographic region');
  store.snapshot = snapshot('es');
  await tick();
  expect(view.container.textContent).toContain('Región geográfica');
  expect(screen.getByRole('columnheader', { name: 'Region' })).toBeTruthy();
  expect(screen.getByRole('columnheader', { name: 'Total' })).toBeTruthy();
  store.snapshot = snapshot('en');
  await tick();
  expect(view.container.textContent).toContain('Geographic region');
  expect(JSON.stringify(fields)).toBe(frozen);
});
it('does not assign provenance to equal-looking legacy, custom, cleared or unknown fields', async () => {
  for (const labelKey of [undefined, null, 'unknown']) {
    const store = createI18nContext(snapshot('es'));
    const fields = [{ ...captionFields[0], labelKey }];
    const view = render(Harness, { store, fields });
    expect(view.container.textContent).toContain('Geographic region');
    expect(view.container.textContent).not.toContain('Región geográfica');
    cleanup();
  }
});

it('uses explicit result caption hints while retaining canonical saved aliases, rows and serialized data', async () => {
  const reportResult = structuredClone(result);
  const [dimension, measure] = reportResult.columns;
  if (!dimension || !measure) throw new Error('Report fixture columns missing');
  dimension.labelKey = 'fixture.region';
  measure.labelKey = 'unknown';
  const before = JSON.stringify(reportResult);
  const store = createI18nContext(snapshot('es'));
  render(Harness, { store, fields: captionFields, reportResult });
  expect(
    screen.getByRole('columnheader', { name: 'Región geográfica' }),
  ).toBeTruthy();
  expect(screen.getByRole('columnheader', { name: 'Total' })).toBeTruthy();
  expect(screen.getAllByText('West').length).toBeGreaterThan(0);
  store.snapshot = snapshot('en');
  await tick();
  expect(
    screen.getByRole('columnheader', { name: 'Geographic region' }),
  ).toBeTruthy();
  expect(JSON.stringify(reportResult)).toBe(before);
});
