// @vitest-environment jsdom
import { render, screen, userEvent } from '@happyvertical/smrt-vitest/svelte';
import { expect, it } from 'vitest';
import Fixture from './fixtures/PolicyLocalizationFixture.svelte';

it('localizes policy settings, required-field guidance and suggestion plurals after mount', async () => {
  render(Fixture);
  expect(
    screen.getByRole('dialog', { name: 'Ajustes de campos' }),
  ).toBeVisible();
  expect(
    screen.getByRole('button', {
      name: 'Ajustes de campos, 2 sugerencias pendientes',
    }),
  ).toBeVisible();
  expect(
    await screen.findByText('No hay sugerencias de campos pendientes.'),
  ).toBeVisible();
  expect(screen.getByText('Host title')).toBeVisible();
  await userEvent.click(screen.getByRole('button', { name: 'Switch count' }));
  expect(
    screen.getByRole('button', {
      name: 'Ajustes de campos, 1 sugerencia pendiente',
    }),
  ).toBeVisible();
  await userEvent.click(screen.getByRole('button', { name: 'Switch locale' }));
  expect(screen.getByRole('dialog', { name: 'Field settings' })).toBeVisible();
  expect(
    screen.getByRole('button', {
      name: 'Field settings, 1 pending suggestion',
    }),
  ).toBeVisible();
  expect(screen.getByRole('tabpanel', { name: 'Organization' })).toBeVisible();
  expect(screen.getByText('Host title')).toBeVisible();
});

it('renders malformed-response failure in Spanish and follows a locale switch in RTL', async () => {
  const { container } = render(Fixture, { fail: true, direction: 'rtl' });
  expect(await screen.findByRole('alert')).toHaveTextContent(
    'No se pudieron cargar las sugerencias de campos pendientes.',
  );
  expect(container.querySelector('[dir="rtl"]')).toHaveAttribute('lang', 'es');
  await userEvent.click(screen.getByRole('button', { name: 'Switch locale' }));
  expect(screen.getByRole('alert')).toHaveTextContent(
    'Unable to load pending field suggestions.',
  );
});
