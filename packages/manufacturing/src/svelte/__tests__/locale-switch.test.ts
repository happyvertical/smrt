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
it('updates existing validation and failure text after locale switches while quantity writes stay numeric', async () => {
  const store = createI18nContext(snapshot('es'));
  const complete = vi.fn(() => false);
  const view = render(Harness, { store, oncomplete: complete });
  expect(screen.getByText('Necesario: 1,5 kg')).toBeTruthy();
  expect(screen.getByText('User supplied material (SKU-1)')).toBeTruthy();
  await fireEvent.click(
    screen.getByRole('button', {
      name: 'Registrar producción completada de User supplied run',
    }),
  );
  expect(screen.getByRole('alert').textContent).toBe(
    'Introduce una cantidad mayor que cero.',
  );
  store.snapshot = snapshot('en');
  await tick();
  expect(screen.getByRole('alert').textContent).toBe(
    'Enter a quantity greater than zero.',
  );
  store.snapshot = snapshot('es');
  await tick();
  await fireEvent.input(
    screen.getByRole('spinbutton', {
      name: 'Cantidad completada de User supplied run',
    }),
    { target: { value: '1.5' } },
  );
  await fireEvent.click(
    screen.getByRole('button', {
      name: 'Registrar producción completada de User supplied run',
    }),
  );
  await vi.waitFor(() => expect(complete).toHaveBeenCalledWith('run-1', 1.5));
  expect(screen.getByRole('alert').textContent).toBe(
    'No se pudo registrar la producción completada.',
  );
  store.snapshot = snapshot('en');
  await tick();
  expect(screen.getByRole('alert').textContent).toBe(
    'The completion could not be recorded.',
  );
  store.snapshot = { ...snapshot('es'), locale: 'ar' };
  await tick();
  expect(view.container.querySelector('main')?.dir).toBe('rtl');
  expect(screen.getByText('User supplied run')).toBeTruthy();
});
