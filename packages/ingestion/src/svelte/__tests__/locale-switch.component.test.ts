import { createI18nContext } from '@happyvertical/smrt-ui/i18n';
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/svelte';
import { tick } from 'svelte';
import { afterEach, expect, it, vi } from 'vitest';
import { messageCatalog } from '../../i18n/catalog.js';
import type { IntakeReviewHost } from '../../review-dto.js';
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
function host(): IntakeReviewHost {
  return {
    list: vi.fn(async () => ({ items: [] })),
    upload: vi.fn(async () => ({ itemId: 'uploaded' })),
    load: vi.fn(),
    preview: vi.fn(),
    decide: vi.fn(),
    apply: vi.fn(),
    candidates: vi.fn(),
    assign: vi.fn(),
    split: vi.fn(),
    feedback: vi.fn(),
  };
}
it('switches accessible controls, empty state and failed reads without changing host payloads', async () => {
  const store = createI18nContext(snapshot('en'));
  const callbacks = host();
  const view = render(Harness, { store, host: callbacks });
  await waitFor(() =>
    expect(screen.getByText('No intake items.')).toBeTruthy(),
  );
  store.snapshot = snapshot('es');
  await tick();
  expect(screen.getByText('No hay elementos de entrada.')).toBeTruthy();
  expect(screen.getByRole('combobox', { name: 'Estado' })).toBeTruthy();
  callbacks.list = vi.fn(async () => {
    throw new Error('private server diagnostic');
  });
  await fireEvent.click(screen.getByRole('button', { name: 'Actualizar' }));
  await waitFor(() =>
    expect(screen.getByRole('alert').textContent).toContain(
      'Esta vista no está disponible.',
    ),
  );
  expect(view.container.textContent).not.toContain('private server diagnostic');
  store.snapshot = snapshot('en');
  await tick();
  expect(screen.getByRole('alert').textContent).toContain(
    'This view is unavailable.',
  );
  store.snapshot = { ...snapshot('es'), locale: 'ar' };
  await tick();
  expect(view.container.querySelector('main')?.dir).toBe('rtl');
  expect(screen.getByRole('combobox', { name: 'Estado' })).toBeTruthy();
});
