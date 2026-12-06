import { cleanup, fireEvent, render, screen } from '@testing-library/svelte';
import { afterEach, expect, it, vi } from 'vitest';
import Harness from './plural-fallback-harness.svelte';

afterEach(cleanup);
it.each([
  ['ar', 0, 'zero'],
  ['ar', 2, 'two'],
  ['ar', 3, 'few'],
  ['ru', 3, 'few'],
  ['ru', 5, 'many'],
] as const)('falls back to whole other templates for %s count%i category%s without changing count or item identities', async (locale, count, category) => {
  expect(new Intl.PluralRules(locale).select(count)).toBe(category);
  const view = render(Harness, { locale, count });
  const formatted = new Intl.NumberFormat(locale).format(count);
  expect(
    screen.getByRole('region', { name: `Caller lane, ${formatted} cards` }),
  ).toBeTruthy();
  expect(
    screen.getByRole('list', { name: `Caller group, ${formatted} items` }),
  ).toBeTruthy();
  expect(
    view.container.querySelector('[data-smrt-component="Board"]')?.textContent,
  ).not.toContain('ui.board.column_');
  expect(
    view.container.querySelectorAll('[data-smrt-sortable-item-id]'),
  ).toHaveLength(count);
  await view.rerender({ locale: 'ru', count: 1 });
  expect(
    screen.getByRole('region', { name: 'Caller lane, 1 card' }),
  ).toBeTruthy();
  expect(
    screen.getByRole('list', { name: 'Caller group, 1 item' }),
  ).toBeTruthy();
  expect(
    view.container.querySelector('[data-smrt-sortable-item-id]'),
  ).toHaveAttribute('data-smrt-sortable-item-id', 'item-0');
});
it.each([
  'ar',
  'ru',
])('uses other templates for rejected type and size alerts with Intl counts, retaining accepted file payload in %s', async (locale) => {
  const changed = vi.fn();
  const view = render(Harness, { locale, count: 2, onfiles: changed });
  const rejected = Array.from(
    { length: 3 },
    (_, i) => new File(['x'], `rejected-${i}.txt`, { type: 'text/plain' }),
  );
  const oversized = Array.from(
    { length: 2 },
    (_, i) => new File(['123456'], `oversized-${i}.png`, { type: 'image/png' }),
  );
  const accepted = new File(['ok'], 'caller-good.png', { type: 'image/png' });
  await fireEvent.drop(screen.getByRole('button', { name: /Caller files/ }), {
    dataTransfer: { files: [...rejected, ...oversized, accepted] },
  });
  const alert = screen.getByRole('alert');
  expect(alert.textContent).toContain(
    `${new Intl.NumberFormat(locale).format(3)} files rejected: type not allowed`,
  );
  expect(alert.textContent).toContain(
    `${new Intl.NumberFormat(locale).format(2)} files exceed the maximum size of ${new Intl.NumberFormat(locale).format(5)} B`,
  );
  expect(alert.textContent).not.toContain('ui.file_upload.');
  expect(changed).toHaveBeenLastCalledWith([accepted]);
  const input =
    view.container.querySelector<HTMLInputElement>('input[type="file"]');
  if (!input) throw new Error('Expected the native file input');
  expect(input.name).toBe('files');
  expect(input.accept).toBe('image/png');
  expect(
    Array.from(input.files ?? []).every(
      (file) => file.name === 'caller-good.png',
    ),
  ).toBe(true);
  expect(screen.getByText('caller-good.png')).toBeTruthy();
  expect(
    view.container.querySelectorAll('[data-smrt-sortable-item-id]'),
  ).toHaveLength(2);
});
