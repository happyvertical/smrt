import { fireEvent, render, screen } from '@testing-library/svelte';
import { describe, expect, it } from 'vitest';
import Harness from './DisplayLocaleHarness.svelte';

describe('shared displays follow the active interface locale', () => {
  it('renders Spanish on first render, then changes date and money after snapshot replacement', async () => {
    const { container } = render(Harness);
    expect(container.textContent).toContain('123,45');
    expect(screen.getByText('ahora')).toBeInTheDocument();
    expect(container.querySelector('time')?.textContent).toContain('sept');
    await fireEvent.click(
      screen.getByRole('button', { name: 'Switch locale' }),
    );
    expect(container.textContent).toContain('$123.45');
    expect(screen.getByText('now')).toBeInTheDocument();
    expect(container.querySelector('time')?.textContent).toContain('Sep');
  });
  it('keeps explicit locale and currency settings while the interface is Spanish', () => {
    const { container } = render(Harness, { explicit: true });
    expect(container.textContent).toContain('$123.45');
    expect(screen.getByText('now')).toBeInTheDocument();
    expect(container.querySelector('time')?.textContent).toContain('Sep');
    expect(container.querySelector('time')?.textContent).toContain('30');
  });
});
