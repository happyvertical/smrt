// @vitest-environment jsdom

import { createI18nContext } from '@happyvertical/smrt-ui/i18n';
import {
  cleanup,
  fireEvent,
  render,
  screen,
} from '@happyvertical/smrt-vitest/svelte';
import { tick } from 'svelte';
import { afterEach, expect, it, vi } from 'vitest';
import { messageCatalog } from '../../../i18n/catalog.js';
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
it('updates date display, accessible controls and existing validation while preserving record and wire values', async () => {
  const store = createI18nContext(snapshot('es'));
  const submit = vi.fn();
  const view = render(Harness, { store, onsubmit: submit });
  expect(
    screen.getByRole('columnheader', { name: 'Número de empleado' }),
  ).toBeTruthy();
  expect(screen.getByText('Ada Own Name')).toBeTruthy();
  expect(screen.getByText('custom-worker-type')).toBeTruthy();
  const date = view.container.querySelector('time');
  expect(date?.getAttribute('datetime')).toBe('2025-04-01');
  expect(date?.textContent).toContain('abr');
  await fireEvent.submit(view.container.querySelector('form')!);
  expect(screen.getByText('Introduce un número de empleado.')).toBeTruthy();
  expect(submit).not.toHaveBeenCalled();
  store.snapshot = snapshot('en');
  await tick();
  expect(screen.getByText('Enter an employee number.')).toBeTruthy();
  await fireEvent.input(
    screen.getByRole('textbox', { name: /Employee number/ }),
    { target: { value: 'E-200' } },
  );
  await fireEvent.click(screen.getByRole('button', { name: 'Hire employee' }));
  expect(submit).toHaveBeenCalledWith(
    expect.objectContaining({
      employeeNumber: 'E-200',
      workerType: 'employee',
      startedOn: '2025-04-01',
    }),
  );
  store.snapshot = { ...snapshot('es'), locale: 'ar' };
  await tick();
  expect(view.container.querySelector('main')?.dir).toBe('rtl');
  expect(screen.getByText('Ada Own Name')).toBeTruthy();
});
