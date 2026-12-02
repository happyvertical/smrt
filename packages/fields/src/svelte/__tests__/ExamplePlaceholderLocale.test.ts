// @vitest-environment jsdom
import { render, screen, userEvent } from '@happyvertical/smrt-vitest/svelte';
import { expect, it } from 'vitest';
import Fixture from './fixtures/ExamplePlaceholderLocaleFixture.svelte';

it('switches the authored example placeholder while preserving an equal-looking entered name', async () => {
  render(Fixture);
  const input = screen.getByPlaceholderText('Widget Deluxe');
  await userEvent.type(input, 'Widget Deluxe');
  await userEvent.click(screen.getByRole('button', { name: 'Switch locale' }));
  expect(screen.getByPlaceholderText('Producto de lujo')).toBe(input);
  expect(input).toHaveValue('Widget Deluxe');
  await userEvent.click(screen.getByRole('button', { name: 'Switch locale' }));
  expect(screen.getByPlaceholderText('Widget Deluxe')).toBe(input);
  expect(input).toHaveValue('Widget Deluxe');
});
