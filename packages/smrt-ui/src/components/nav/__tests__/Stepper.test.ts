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

  it('vertical is a read-only status list with detail lines, bars and a failed step', async () => {
    const { container } = render(Stepper, {
      props: {
        orientation: 'vertical',
        steps: [
          { id: 'a', label: 'Reading', detail: 'Sheets: 2' },
          { id: 'b', label: 'Loading', detail: '5 of 10', progress: 0.5 },
          { id: 'c', label: 'Proving' },
        ],
        current: 'b',
        label: 'Import steps',
      },
    });
    expect(screen.queryAllByRole('button')).toHaveLength(0);
    expect(screen.getByText('Sheets: 2')).toBeTruthy();
    const bar = screen.getByRole('progressbar', { name: 'Loading' });
    expect(bar).toHaveAttribute('aria-valuenow', '50');
    expect(
      container.querySelector('[aria-current="step"]')?.textContent,
    ).toContain('Loading');
    expect(
      container.querySelector('.smrt-stepper__done .smrt-stepper__mark')
        ?.textContent,
    ).toBe('✓');
    await expectNoA11yViolations(container);
  });

  it('vertical shows an indeterminate bar only for the current step, and marks a failed one', () => {
    const { container } = render(Stepper, {
      props: {
        orientation: 'vertical',
        steps: [
          { id: 'a', label: 'Reading' },
          { id: 'b', label: 'Planning', progress: null },
        ],
        current: 'b',
        label: 'Import steps',
      },
    });
    const bar = screen.getByRole('progressbar', { name: 'Planning' });
    expect(bar.hasAttribute('aria-valuenow')).toBe(false);
    expect(container.querySelector('.smrt-stepper__failed')).toBeNull();
  });

  it('vertical announces a failed step and drops its bar', () => {
    const { container } = render(Stepper, {
      props: {
        orientation: 'vertical',
        steps: [
          { id: 'a', label: 'Reading' },
          {
            id: 'b',
            label: 'Loading',
            failed: true,
            detail: 'No AI',
            progress: 0.3,
          },
        ],
        current: 'b',
        label: 'Import steps',
        failedLabel: 'failed',
      },
    });
    expect(screen.queryByRole('progressbar')).toBeNull();
    const failed = container.querySelector('.smrt-stepper__failed');
    expect(failed?.textContent).toContain('failed');
    expect(failed?.querySelector('.smrt-stepper__mark')?.textContent).toBe('!');
  });

  it('announces ", done" in English by default and honours doneLabel', () => {
    for (const orientation of ['horizontal', 'vertical'] as const) {
      const { container, unmount } = render(Stepper, {
        props: { steps, current: 'b', label: 'Steps', orientation },
      });
      const sr = container.querySelector('.smrt-stepper__sr');
      expect(sr?.textContent).toBe(', done');
      unmount();
    }
    const { container } = render(Stepper, {
      props: { steps, current: 'b', label: 'Steps', doneLabel: 'hecho' },
    });
    expect(container.querySelector('.smrt-stepper__sr')?.textContent).toBe(
      ', hecho',
    );
  });
});
