import { cleanup, fireEvent, render, screen } from '@testing-library/svelte';
import { afterEach, expect, it, vi } from 'vitest';
import SemanticLocaleHarness from './SemanticLocaleHarness.svelte';

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});
it('updates script-only accessible names and custom validity without changing caller text', async () => {
  vi.stubGlobal(
    'matchMedia',
    vi.fn(() => ({
      matches: false,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    })),
  );
  render(SemanticLocaleHarness);
  expect(
    screen.getByRole('spinbutton', { name: 'Valor de Caller quantity' }),
  ).toHaveValue(12.5);
  expect(screen.getByRole('group', { name: 'Notificación' })).toBeTruthy();
  expect(screen.getByRole('group', { name: 'Tema' })).toHaveTextContent(
    'Completa este campo.',
  );
  expect(screen.getByRole('button', { name: 'Cerrar ventana' })).toBeTruthy();
  const file = document.querySelector('input[type=file]') as HTMLInputElement;
  await fireEvent.change(file, {
    target: { files: [new File(['x'], 'Caller.txt')] },
  });
  expect(screen.getByText('1 archivo seleccionado')).toBeTruthy();
  const meter = screen.getByRole('meter', { name: /Confianza: 82\s%/ });
  expect(meter.getAttribute('aria-valuetext')).toMatch(
    /Confianza alta \(82\s%\)/,
  );
  expect(screen.getByRole('meter', { name: 'Caller confidence' })).toBeTruthy();
  expect(
    screen.getByRole('radiogroup', { name: 'Cambiar esquema de color' }),
  ).toBeTruthy();
  expect(screen.getByRole('radio', { name: 'Claro' })).toBeTruthy();
  expect(screen.getByRole('combobox', { name: 'Tema' })).toBeTruthy();
  expect(screen.getByRole('combobox', { name: 'Caller theme' })).toBeTruthy();
  const choice = screen.getByRole('combobox', {
    name: 'Caller choice',
  }) as HTMLInputElement;
  await fireEvent.input(choice, { target: { value: 'missing' } });
  expect(choice.validationMessage).toBe('Elige una opción de la lista.');
  const segment = screen.getByRole('radio', {
    name: 'Caller option',
  }) as HTMLInputElement;
  expect(segment.validationMessage).toBe('Selecciona una opción.');
  await fireEvent.click(screen.getByRole('button', { name: 'Switch' }));
  expect(screen.getByRole('meter', { name: 'Confidence: 82%' })).toBeTruthy();
  expect(
    screen.getByRole('radiogroup', { name: 'Toggle color scheme' }),
  ).toBeTruthy();
  expect(screen.getByRole('radio', { name: 'Light' })).toBeTruthy();
  expect(
    screen.getByRole('spinbutton', { name: 'Caller quantity value' }),
  ).toHaveValue(12.5);
  expect(screen.getByRole('group', { name: 'Notification' })).toBeTruthy();
  expect(screen.getByRole('group', { name: 'Theme' })).toHaveTextContent(
    'Please fill out this field.',
  );
  expect(screen.getByRole('button', { name: 'Close modal' })).toBeTruthy();
  expect(screen.getByText('1 file selected')).toBeTruthy();
  expect(choice.validationMessage).toBe('Choose an option from the list.');
  expect(segment.validationMessage).toBe('Please select an option.');
});

import {
  createThemeFromColor,
  registerTheme,
} from '../../themes/create-theme.js';
import { getThemeOptions } from '../../themes/registry.js';

it('retains an explicit code theme-name hint and preserves literal custom names', () => {
  registerTheme({
    ...createThemeFromColor('#123456', 'locale-brand', 'Brand colour'),
    nameKey: 'ui.cookbook.brand_colour',
  });
  registerTheme(
    createThemeFromColor('#123457', 'locale-custom', 'Brand colour'),
  );
  expect(
    getThemeOptions().find((option) => option.value === 'locale-brand'),
  ).toMatchObject({
    label: 'Brand colour',
    labelKey: 'ui.cookbook.brand_colour',
  });
  expect(
    getThemeOptions().find((option) => option.value === 'locale-custom'),
  ).toEqual({ value: 'locale-custom', label: 'Brand colour' });
});
