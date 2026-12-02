// @vitest-environment jsdom
import { render, screen, userEvent } from '@happyvertical/smrt-vitest/svelte';
import { expect, it } from 'vitest';
import Fixture from './__tests__/publish-readiness-localization-harness.svelte';

it('switches readiness advice and keeps save gating unchanged after mount', async () => {
  render(Fixture);
  expect(
    screen.getByText('La publicación necesita un borrador guardado'),
  ).toBeVisible();
  expect(
    screen.getByRole('button', { name: 'Actualizar contenido' }),
  ).toBeDisabled();
  await userEvent.click(screen.getByRole('button', { name: 'Switch locale' }));
  expect(screen.getByText('Publication Needs A Saved Draft')).toBeVisible();
  expect(screen.getByRole('button', { name: 'Update Content' })).toBeDisabled();
  expect(screen.getByDisplayValue('Host draft')).toBeVisible();
});
