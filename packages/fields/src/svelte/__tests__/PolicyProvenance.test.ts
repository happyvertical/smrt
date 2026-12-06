// @vitest-environment jsdom
import { render, screen, userEvent } from '@happyvertical/smrt-vitest/svelte';
import { expect, it } from 'vitest';
import Fixture from './fixtures/PolicyProvenanceFixture.svelte';

it('updates code-origin labels/help after mount and preserves identical custom policy text', async () => {
  const { container } = render(Fixture);
  expect(screen.getByLabelText('Etiqueta')).toBeVisible();
  expect(screen.getAllByText('Ayuda de código')[0]).toBeVisible();
  const summary = container.querySelector('summary');
  if (!summary) throw Error('Missing glossary');
  await userEvent.click(summary);
  expect(screen.getAllByText('Ayuda de código')).toHaveLength(2);
  await userEvent.click(screen.getByRole('button', { name: 'Switch locale' }));
  expect(screen.getByLabelText('Title')).toBeVisible();
  expect(screen.getAllByText('Code help')).toHaveLength(2);
  await userEvent.click(
    screen.getByRole('button', { name: 'Apply literal override' }),
  );
  await userEvent.click(screen.getByRole('button', { name: 'Switch locale' }));
  expect(screen.getByLabelText('Title')).toBeVisible();
  expect(screen.queryByLabelText('Etiqueta')).not.toBeInTheDocument();
  expect(screen.getAllByText('Code help')).toHaveLength(2);
  expect(screen.queryByText('Ayuda de código')).not.toBeInTheDocument();
});
