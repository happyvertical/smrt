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

it('localizes the hand-written preview glossary and retains its authored inputs', async () => {
  render(Fixture);
  await userEvent.click(screen.getByText('Help'));
  await userEvent.click(screen.getByRole('radio', { name: 'Advanced' }));
  const description = screen.getByText(
    'A sellable catalog product with wholesale pricing and inventory controls.',
  );
  const input = screen.getByPlaceholderText('Widget Deluxe');
  const descriptionBefore =
    'The customer-facing product name. Keep it short and unique.';
  const help = screen.getAllByText(descriptionBefore);
  await userEvent.click(screen.getByRole('button', { name: 'Switch locale' }));
  expect
    .soft(description)
    .toHaveTextContent(
      'Un producto de catálogo a la venta con precios mayoristas y controles de inventario.',
    );
  expect
    .soft(help[help.length - 1])
    .toHaveTextContent(
      'El nombre del producto que ven los clientes. Debe ser breve y único.',
    );
  expect
    .soft(screen.queryByText('Punto de reposición', { selector: 'dt' }))
    .toBeTruthy();
  expect.soft(screen.getByPlaceholderText('Producto de lujo')).toBe(input);
  await userEvent.click(screen.getByRole('button', { name: 'Switch locale' }));
  expect(description).toHaveTextContent(
    'A sellable catalog product with wholesale pricing and inventory controls.',
  );
});

it('localizes generated captions, help and group legends while retaining the mounted groups', async () => {
  render(Fixture, { props: { generated: true } });
  await userEvent.click(await screen.findByRole('radio', { name: 'Advanced' }));
  const input = screen.getByRole('textbox', { name: /Product name/ });
  const help = screen.getByText('A customer-facing product name.');
  const pricing = screen.getByRole('group', { name: 'Pricing' });
  const publishing = screen.getByRole('group', { name: 'Publishing' });
  await userEvent.type(input, 'Product name');
  await userEvent.click(screen.getByRole('button', { name: 'Switch locale' }));
  expect
    .soft(screen.queryByRole('textbox', { name: /Nombre del producto/ }))
    .toBe(input);
  expect
    .soft(help)
    .toHaveTextContent('El nombre del producto que ven los clientes.');
  expect.soft(screen.queryByRole('group', { name: 'Precios' })).toBe(pricing);
  expect
    .soft(screen.queryByRole('group', { name: 'Publicación' }))
    .toBe(publishing);
  expect
    .soft(screen.queryByText('Metadatos estructurados de publicación.'))
    .toBeTruthy();
  expect(input).toHaveValue('Product name');
  await userEvent.click(screen.getByRole('button', { name: 'Switch locale' }));
  expect(screen.getByRole('group', { name: 'Publishing' })).toBe(publishing);
});
