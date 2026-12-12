import { fireEvent, render, screen } from '@testing-library/svelte';
import userEvent from '@testing-library/user-event';
import { tick } from 'svelte';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import Fixture from './tooltip.fixture.svelte';

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
});

const trigger = () =>
  screen.getByRole('button', { name: 'Remove the table change' });

async function advance(milliseconds: number) {
  vi.advanceTimersByTime(milliseconds);
  await tick();
}

describe('Tooltip', () => {
  it('describes the actual button and opens on keyboard focus without adding a tab stop', async () => {
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    render(Fixture);
    const button = trigger();
    const id = button.getAttribute('aria-describedby')!;
    const panel = document.getElementById(id);
    expect(panel).toHaveAttribute('role', 'tooltip');
    expect(button).toHaveAccessibleDescription('Remove this change');
    expect(panel).toHaveAttribute('hidden');
    await user.tab();
    expect(button).toHaveFocus();
    await advance(400);
    expect(screen.getByRole('tooltip')).toBe(panel);
    await user.keyboard('{Escape}');
    expect(panel).toHaveAttribute('hidden');
    expect(button).toHaveFocus();
    await user.tab();
    const next = screen.getByRole('button', { name: 'Next control' });
    expect(next).toHaveFocus();
    await advance(400);
    expect(screen.getByRole('tooltip')).toHaveTextContent(
      'Previous trigger content',
    );
    expect(screen.getByRole('tooltip')).not.toHaveAttribute('id', id);
  });

  it('opens after hover delay, dismisses from outside the trigger, and cancels pending opens', async () => {
    render(Fixture);
    const root = trigger().closest('[data-smrt-component="Tooltip"]')!;
    await fireEvent.mouseEnter(root);
    await advance(399);
    expect(screen.queryByRole('tooltip')).toBeNull();
    await fireEvent.mouseLeave(root);
    await advance(1);
    expect(screen.queryByRole('tooltip')).toBeNull();
    await fireEvent.mouseEnter(root);
    await advance(400);
    expect(screen.getByRole('tooltip')).toBeInTheDocument();
    await fireEvent.keyDown(document.body, { key: 'Escape' });
    expect(screen.queryByRole('tooltip')).toBeNull();
  });

  it('stays open while either hovered or focused, then dismisses on blur or leave', async () => {
    render(Fixture);
    const button = trigger();
    const root = button.closest('[data-smrt-component="Tooltip"]')!;
    button.focus();
    await fireEvent.mouseEnter(root);
    await advance(400);
    await fireEvent.mouseLeave(root);
    expect(screen.getByRole('tooltip')).toBeInTheDocument();
    button.blur();
    await tick();
    expect(screen.queryByRole('tooltip')).toBeNull();
    await fireEvent.mouseEnter(root);
    await advance(400);
    expect(screen.getByRole('tooltip')).toBeInTheDocument();
    await fireEvent.mouseLeave(root);
    expect(screen.queryByRole('tooltip')).toBeNull();
  });
});
