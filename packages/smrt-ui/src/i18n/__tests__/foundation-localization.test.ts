import { cleanup, fireEvent, render, screen } from '@testing-library/svelte';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it } from 'vitest';
import { createControlInteractionRegistry } from '../../components/forms/control-interaction.js';
import { getMessagePlaceholders, messageCatalog } from '../catalog.js';
import FoundationLocaleHarness from './FoundationLocaleHarness.svelte';
import StagedLocaleHarness from './StagedLocaleHarness.svelte';

afterEach(cleanup);
describe('complete foundation localization', () => {
  it('ships exact English/Spanish inventory including lazy previews and preserves placeholders', () => {
    const english = messageCatalog.messages.filter(
      ({ locale }) => locale === 'en',
    );
    const spanish = messageCatalog.messages.filter(
      ({ locale }) => locale === 'es',
    );
    expect(spanish.map(({ key }) => key)).toEqual(
      english.map(({ key }) => key),
    );
    const es = new Map(spanish.map(({ key, template }) => [key, template]));
    for (const { key, template } of english)
      expect(getMessagePlaceholders(es.get(key)!), key).toEqual(
        getMessagePlaceholders(template),
      );
    expect(es.get('ui.playground.interactive')).toBe('Interactivo');
  });
  it('updates visible copy, plural sentences and accessible names while preserving caller data', async () => {
    render(FoundationLocaleHarness);
    for (const text of [
      '0 resultados',
      'No hay elementos disponibles',
      'Ada y Bob están escribiendo',
      'User supplied name',
    ])
      expect(screen.queryAllByText(text).length).toBeGreaterThan(0);
    expect(screen.getByRole('group', { name: 'Añadir reacción' })).toBeTruthy();
    expect(
      screen.getByRole('button', { name: 'Pulgar hacia arriba' }),
    ).toBeTruthy();
    expect(
      screen.getAllByRole('searchbox', { name: 'Buscar' })[0],
    ).toBeTruthy();
    expect(
      screen
        .getByRole('searchbox', { name: 'Caller search' })
        .getAttribute('placeholder'),
    ).toBe('Caller placeholder');
    expect(
      screen.getByRole('button', { name: 'Eliminar <strong>Ada</strong>' }),
    ).toBeTruthy();
    expect(screen.queryAllByText('enero').length).toBeGreaterThan(0);
    await fireEvent.click(screen.getByRole('button', { name: 'Add result' }));
    expect(screen.queryAllByText('1 resultado').length).toBeGreaterThan(0);
    await fireEvent.click(screen.getByRole('button', { name: 'Add result' }));
    expect(screen.queryAllByText('2 resultados').length).toBeGreaterThan(0);
    await fireEvent.click(
      screen.getByRole('button', { name: 'Switch locale' }),
    );
    for (const text of [
      '2 results',
      'No items available',
      'Ada and Bob are typing',
      'January',
    ])
      expect(screen.queryAllByText(text).length).toBeGreaterThan(0);
    expect(screen.getByRole('button', { name: 'Thumbs up' })).toBeTruthy();
    expect(
      screen.getAllByRole('searchbox', { name: 'Search' })[0],
    ).toBeTruthy();
    expect(
      screen.getByRole('searchbox', { name: 'Caller search' }),
    ).toBeTruthy();
  });
  it('falls back to English and loud keys, and escapes translated markup', async () => {
    const { container } = render(FoundationLocaleHarness, { malicious: true });
    expect(
      screen.queryAllByText('<img src=x onerror=bad()>').length,
    ).toBeGreaterThan(0);
    expect(container.querySelector('img')).toBeNull();
    expect(screen.getByTestId('missing').textContent).toBe('app.unknown');
    await fireEvent.click(
      screen.getByRole('button', { name: 'Fallback locale' }),
    );
    expect(screen.getByTestId('fallback').textContent).toBe(
      'No items available',
    );
    expect(screen.queryAllByText('No items available').length).toBeGreaterThan(
      0,
    );
  });
});

it('relocalizes completed proposal announcements after the local action', async () => {
  const registry = createControlInteractionRegistry({
    isLocalGesture: () => true,
  });
  render(StagedLocaleHarness, { registry });
  await registry.execute(
    {
      action: 'stage',
      identity: { formId: 'profile', controlId: 'display-name' },
      value: 'Grace',
    },
    { source: 'agent', actorId: 'assistant' },
  );
  await userEvent.click(
    await screen.findByRole('button', { name: 'Aplicar Display name' }),
  );
  expect(screen.getByText('Cambio propuesto aplicado.')).toBeTruthy();
  await userEvent.click(screen.getByRole('button', { name: 'Switch locale' }));
  expect(screen.getByText('Applied proposed change.')).toBeTruthy();
  expect(screen.queryByText('Cambio propuesto aplicado.')).toBeNull();
});

it('updates touched native constraints with locale while retaining custom validity verbatim', async () => {
  const registry = createControlInteractionRegistry();
  const { container } = render(StagedLocaleHarness, {
    registry,
    initialValue: '',
  });
  const field = screen.getByRole('textbox', {
    name: 'Display name',
  }) as HTMLInputElement;
  await fireEvent.focusOut(field);
  expect(screen.getByText('Completa este campo.')).toBeTruthy();
  await userEvent.click(screen.getByRole('button', { name: 'Switch locale' }));
  expect(screen.getByText('Please fill out this field.')).toBeTruthy();
  expect(field.getAttribute('aria-invalid')).toBe('true');
  field.setCustomValidity('Caller <strong>custom</strong> failure');
  await fireEvent.input(field);
  await userEvent.click(screen.getByRole('button', { name: 'Switch locale' }));
  expect(
    screen.getByText('Caller <strong>custom</strong> failure'),
  ).toBeTruthy();
  expect(container.querySelector('strong')).toBeNull();
});
