// @vitest-environment jsdom
import {
  expectNoA11yViolations,
  fireEvent,
  render,
  screen,
  userEvent,
} from '@happyvertical/smrt-vitest/svelte';
import { expect, it } from 'vitest';
import Fixture from './fixtures/GeneratedI18nFixture.svelte';

it('translates generated-form mode labels, JSON validation and full plural messages reactively', async () => {
  const { container } = render(Fixture);
  expect(
    screen.getByRole('radiogroup', { name: 'Modo de vista' }),
  ).toBeInTheDocument();
  await fireEvent.input(screen.getByLabelText('Metadatos'), {
    target: { value: '{bad' },
  });
  expect(screen.getByRole('alert')).toHaveTextContent(
    'Introduce JSON válido antes de enviar este formulario.',
  );
  await userEvent.click(screen.getByRole('radio', { name: 'Avanzado' }));
  expect(screen.getByText('Avanzado · 1 campo')).toBeInTheDocument();
  await expectNoA11yViolations(container);
  await userEvent.click(screen.getByRole('button', { name: 'Switch locale' }));
  expect(screen.getByRole('alert')).toHaveTextContent(
    'Enter valid JSON before submitting this form.',
  );
  expect(screen.getByText('Advanced · 1 field')).toBeInTheDocument();
});

it('localizes the supported ObjectForm actions help workflow and its accessible name reactively', async () => {
  const { container } = render(Fixture);
  const summary = container.querySelector('summary');
  if (!summary) throw new Error('Expected FormHelp inside ObjectForm actions');
  expect(summary).toHaveAccessibleName('Ayuda');
  await userEvent.click(summary);
  expect(summary.parentElement).toHaveAttribute('open');
  expect(
    screen.getByText('No hay ayuda disponible para los campos.'),
  ).toBeVisible();
  await expectNoA11yViolations(container);
  await userEvent.click(screen.getByRole('button', { name: 'Switch locale' }));
  expect(summary).toHaveAccessibleName('Help');
  expect(screen.getByText('No field help available.')).toBeVisible();
  expect(summary.parentElement).toHaveAttribute('open');
});
