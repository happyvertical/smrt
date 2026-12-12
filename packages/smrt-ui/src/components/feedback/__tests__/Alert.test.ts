import { render, screen } from '@testing-library/svelte';
import { expect, it } from 'vitest';
import Alert from '../Alert.svelte';

it.each([
  ['info', 'status'],
  ['success', 'status'],
  ['warning', 'alert'],
  ['error', 'alert'],
] as const)('uses the default role for a %s notice', (variant, role) => {
  render(Alert, { variant, title: 'Workbook update' });
  expect(screen.getByRole(role)).toHaveTextContent('Workbook update');
});

it('lets a warning use a polite announcement', () => {
  render(Alert, {
    variant: 'warning',
    role: 'status',
    title: 'Review pending',
  });
  expect(screen.getByRole('status')).toHaveTextContent('Review pending');
  expect(screen.queryByRole('alert')).toBeNull();
});

it('can describe a control without becoming a live region', () => {
  render(Alert, {
    id: 'undo-reason',
    variant: 'error',
    role: null,
    title: 'Resolve outstanding changes to undo',
  });
  const notice = document.getElementById('undo-reason');
  expect(notice).toHaveTextContent('Resolve outstanding changes to undo');
  expect(notice).not.toHaveAttribute('aria-live');
  expect(screen.queryByRole('alert')).toBeNull();
  expect(screen.queryByRole('status')).toBeNull();
});

it('keeps the same alert node when revealing a previously hidden error', async () => {
  const { rerender } = render(Alert, { variant: 'error', hidden: true });
  const region = screen.getByRole('alert', { hidden: true });
  expect(region).not.toBeVisible();
  expect(screen.queryByRole('alert')).toBeNull();

  await rerender({ hidden: false, title: 'The workbook is too large' });

  expect(screen.getByRole('alert')).toBe(region);
  expect(region).toBeVisible();
  expect(region).toHaveTextContent('The workbook is too large');
});
