import { I18nStore } from '@happyvertical/smrt-ui/i18n';
import { cleanup, fireEvent, render, screen } from '@testing-library/svelte';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { messageCatalog } from '../../../i18n/catalog.js';
import {
  captureFieldError,
  FieldMessageError,
  resolveFieldMessage,
} from '../field-message.js';

const { initialize } = vi.hoisted(() => ({ initialize: vi.fn() }));
vi.mock('../../../hooks/useAppState.svelte.js', () => ({
  useAppState: () => ({ state: { mode: 'smrt' }, setMode: vi.fn() }),
}));
vi.mock('../../../hooks/useSTT.svelte.js', () => ({
  useSTT: () => ({
    isListening: false,
    isInitializing: false,
    isReady: false,
    adapterType: null,
    downloadProgress: 0,
    lastResult: '',
    initialize,
    start: vi.fn(),
    stop: vi.fn(),
  }),
}));

import Harness from './voice-error-localization-harness.svelte';

const messages = (locale: string) =>
  Object.fromEntries(
    messageCatalog.messages
      .filter((m) => m.locale === locale)
      .map((m) => [m.key, m.template]),
  );
beforeEach(() => {
  initialize.mockRejectedValue(null);
});
afterEach(cleanup);
it('updates a visible framework voice failure after a locale switch', async () => {
  render(Harness);
  await fireEvent.mouseDown(screen.getByLabelText('Caller field'), {
    button: 0,
  });
  expect(
    await screen.findByText(
      messages('es')['ui.localized.text_input.could_not_start_voice_input'],
    ),
  ).toBeTruthy();
  await fireEvent.click(screen.getByRole('button', { name: 'Switch' }));
  expect(
    screen.getByText(
      messages('en')['ui.localized.text_input.could_not_start_voice_input'],
    ),
  ).toBeTruthy();
});
it('preserves raw caller/device error messages as escaped text', async () => {
  initialize.mockRejectedValue(new Error('<b>Caller device detail</b>'));
  render(Harness);
  await fireEvent.mouseDown(screen.getByLabelText('Caller field'), {
    button: 0,
  });
  expect(await screen.findByText('<b>Caller device detail</b>')).toBeTruthy();
  expect(document.querySelector('b')).toBeNull();
  await fireEvent.click(screen.getByRole('button', { name: 'Switch' }));
  expect(screen.getByText('<b>Caller device detail</b>')).toBeTruthy();
});
it('retains keyed parser failure provenance and falls back for unknown keys', () => {
  const store = new I18nStore({
    locale: 'es',
    messages: { 'app.error': 'Error propio' },
  });
  const error = new FieldMessageError('app.error', 'Original');
  const message = captureFieldError(error, store.t, 'app.other');
  expect(resolveFieldMessage(message)).toBe('Error propio');
  store.snapshot = { locale: 'en', messages: { 'app.error': 'Own error' } };
  expect(resolveFieldMessage(message)).toBe('Own error');
  expect(
    resolveFieldMessage(
      captureFieldError(
        new FieldMessageError('unknown', 'Literal'),
        store.t,
        'app.other',
      ),
    ),
  ).toBe('Literal');
});
