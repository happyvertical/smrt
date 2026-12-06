// @vitest-environment jsdom

import { createI18nContext } from '@happyvertical/smrt-ui/i18n';
import { cleanup, render, screen } from '@testing-library/svelte';
import { tick } from 'svelte';
import { afterEach, expect, it } from 'vitest';
import { messageCatalog } from '../../i18n/catalog.js';
import Harness from './locale-harness.svelte';

afterEach(cleanup);
function snapshot(locale: string) {
  return {
    locale,
    messages: Object.fromEntries(
      messageCatalog.messages
        .filter((entry) => entry.locale === locale)
        .map((entry) => [entry.key, entry.template]),
    ),
  };
}
it('follows active interface locale for numeric output and owned copy while retaining report data', async () => {
  const store = createI18nContext(snapshot('en'));
  const view = render(Harness, { store });
  expect(screen.getByRole('heading', { name: 'Saved reports' })).toBeTruthy();
  expect(view.container.textContent).toContain('$123.45');
  store.snapshot = snapshot('es');
  await tick();
  expect(
    screen.getByRole('heading', { name: 'Informes guardados' }),
  ).toBeTruthy();
  expect(view.container.textContent).toContain('123,45');
  expect(screen.getByText('West')).toBeTruthy();
  store.snapshot = { ...snapshot('es'), locale: 'ar' };
  await tick();
  expect(view.container.querySelector('main')?.dir).toBe('rtl');
  expect(screen.getByText('West')).toBeTruthy();
});
it('honors explicit formatting locale and a zero-minor-unit currency without changing the amount', () => {
  const store = createI18nContext(snapshot('es'));
  const view = render(Harness, {
    store,
    currency: 'JPY',
    formatLocale: 'en-US',
  });
  expect(
    screen.getByRole('heading', { name: 'Informes guardados' }),
  ).toBeTruthy();
  expect(view.container.textContent).toContain('12,345');
  expect(view.container.textContent).not.toContain('123,45');
});
