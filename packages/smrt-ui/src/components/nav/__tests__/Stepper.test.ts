import { render, screen } from '@testing-library/svelte';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { expectNoA11yViolations } from '../../../test-support/a11y';
import Stepper from '../Stepper.svelte';

const steps = [
  { id: 'a', label: 'Choose a look' },
  { id: 'b', label: 'Connect your AI' },
  { id: 'c', label: 'How to start' },
];

describe('Stepper', () => {
  it('names the steps, marks the current one and the ones before it', async () => {
    const { container } = render(Stepper, {
      props: { steps, current: 'b', label: 'Welcome steps' },
    });
    expect(
      screen.getByRole('navigation', { name: 'Welcome steps' }),
    ).toBeTruthy();
    const current = screen.getByRole('button', { name: /Connect your AI/ });
    expect(current).toHaveAttribute('aria-current', 'step');
    expect(
      screen.getByRole('button', { name: /Choose a look\s*,?\s*done/ }),
    ).not.toHaveAttribute('aria-current');
    expect(
      screen.getByRole('button', { name: /How to start/ }),
    ).not.toHaveAttribute('aria-current');
    await expectNoA11yViolations(container);
  });

  it('a step is a button: click and keyboard choose it', async () => {
    const onselect = vi.fn();
    const user = userEvent.setup();
    render(Stepper, {
      props: { steps, current: 'a', label: 'Steps', onselect },
    });
    await user.click(screen.getByRole('button', { name: /How to start/ }));
    expect(onselect).toHaveBeenLastCalledWith('c');
    screen.getByRole('button', { name: /Connect your AI/ }).focus();
    await user.keyboard('{Enter}');
    expect(onselect).toHaveBeenLastCalledWith('b');
  });

  it('completed overrides the default of every earlier step', () => {
    render(Stepper, {
      props: { steps, current: 'a', completed: ['b'], label: 'Steps' },
    });
    expect(
      screen.getByRole('button', { name: /Connect your AI\s*,?\s*done/ }),
    ).toBeTruthy();
  });

  it('a skipped step passed without completing shows a dash and is announced as skipped, not done', () => {
    const { container } = render(Stepper, {
      props: {
        steps: [
          { id: 'a', label: 'Choose a look' },
          { id: 'b', label: 'Connect your AI', skipped: true },
          { id: 'c', label: 'How to start' },
        ],
        current: 'c',
        label: 'Steps',
        skippedLabel: 'skipped',
      },
    });
    expect(
      screen.getByRole('button', { name: /Connect your AI\s*,?\s*skipped/ }),
    ).toBeTruthy();
    expect(
      screen.queryByRole('button', { name: /Connect your AI\s*,?\s*done/ }),
    ).toBeNull();
    const marks = [...container.querySelectorAll('.smrt-stepper__mark')].map(
      (m) => m.textContent,
    );
    expect(marks).toEqual(['✓', '–', '3']);
  });
});
