import { render, screen } from '@testing-library/svelte';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { expectNoA11yViolations } from '../../../test-support/a11y';
import SegmentedControl from '../SegmentedControl.svelte';

const options = [
  { value: 'light', label: 'Light', icon: 'sun' },
  { value: 'dark', label: 'Dark', icon: 'moon' },
  { value: 'system', label: 'Match my computer', icon: 'monitor' },
];

describe('SegmentedControl iconOnly', () => {
  it('shows icons only, keeps each name as the accessible name and tooltip text', async () => {
    const { container } = render(SegmentedControl, {
      props: { options, value: 'dark', label: 'Light or dark', iconOnly: true },
    });
    const group = screen.getByRole('radiogroup', { name: 'Light or dark' });
    expect(group.querySelectorAll('svg')).toHaveLength(3);
    for (const name of ['Light', 'Dark', 'Match my computer'])
      expect(screen.getByRole('radio', { name })).toBeTruthy();
    expect(screen.getByRole('radio', { name: 'Dark' })).toBeChecked();
    expect(group.textContent?.trim()).toBe('');
    expect(
      [...group.querySelectorAll('label')].map((l) =>
        l.getAttribute('data-tooltip'),
      ),
    ).toEqual(['Light', 'Dark', 'Match my computer']);
    await expectNoA11yViolations(container);
  });

  it('arrow keys move the selection like a radio group', async () => {
    const onvaluechange = vi.fn();
    const user = userEvent.setup();
    render(SegmentedControl, {
      props: {
        options,
        value: 'light',
        label: 'Scheme',
        iconOnly: true,
        onvaluechange,
      },
    });
    screen.getByRole('radio', { name: 'Light' }).focus();
    await user.keyboard('{ArrowRight}');
    expect(onvaluechange).toHaveBeenLastCalledWith('dark');
    await user.keyboard('{ArrowRight}');
    expect(onvaluechange).toHaveBeenLastCalledWith('system');
    await user.keyboard('{ArrowRight}');
    expect(onvaluechange).toHaveBeenLastCalledWith('light');
  });

  it('without iconOnly the text shows beside the icon', () => {
    render(SegmentedControl, {
      props: { options, value: 'light', label: 'Scheme' },
    });
    expect(screen.getByText('Light')).toBeTruthy();
  });
});
