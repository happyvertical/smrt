// @vitest-environment jsdom
import {
  expectNoA11yViolations,
  render,
  screen,
  userEvent,
} from '@happyvertical/smrt-vitest/svelte';
import { expect, it } from 'vitest';
import Fixture from './__tests__/content-package-localization-harness.svelte';

it('switches mounted defaults, expanded metadata and empty states while preserving host and domain text', async () => {
  const { container } = render(Fixture);
  expect(screen.getByRole('textbox', { name: 'Título' })).toHaveAttribute(
    'placeholder',
    'Título',
  );
  expect(screen.getByRole('textbox', { name: 'Host title' })).toHaveAttribute(
    'placeholder',
    'Host placeholder',
  );
  const summary = container.querySelector('summary');
  if (!summary) throw new Error('Missing metadata disclosure');
  await userEvent.click(summary);
  expect(summary.parentElement).toHaveAttribute('open');
  expect(
    screen.getByText('No hay ninguna instantánea de transparencia disponible.'),
  ).toBeVisible();
  expect(screen.getByText('Por Ada Lovelace')).toBeVisible();
  expect(container.querySelector('time')?.textContent).toBe(
    new Date('2026-03-14T12:00:00Z').toLocaleDateString('es', {
      year: 'numeric',
      month: 'long',
      day: 'numeric',
    }),
  );
  await expectNoA11yViolations(container);
  await userEvent.click(screen.getByRole('button', { name: 'Switch locale' }));
  expect(screen.getByRole('textbox', { name: 'Title' })).toHaveValue(
    'User-authored title',
  );
  expect(
    screen.getByText('No transparency snapshot is available.'),
  ).toBeVisible();
  expect(summary).toHaveTextContent('Details');
  expect(summary.parentElement).toHaveAttribute('open');
  expect(screen.getByRole('textbox', { name: 'Host title' })).toHaveValue(
    'Untouched domain text',
  );
  expect(screen.getByText('By Ada Lovelace')).toBeVisible();
});

it('retains inherited RTL direction with expanded Spanish copy', async () => {
  const { container } = render(Fixture, { direction: 'rtl' });
  const summary = container.querySelector('summary');
  if (!summary) throw new Error('Missing disclosure');
  await userEvent.click(summary);
  expect(container.querySelector('[dir="rtl"]')).toHaveAttribute('lang', 'es');
  expect(screen.getByLabelText('Título')).toBeVisible();
  expect(
    screen.getByText('No hay ninguna instantánea de transparencia disponible.'),
  ).toBeVisible();
});
