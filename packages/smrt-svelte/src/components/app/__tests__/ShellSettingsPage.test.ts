import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/svelte';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as shellState from '../../workspace/admin-shell/state.svelte.js';
import Harness from './settings-page-harness.svelte';

beforeEach(() => {
  localStorage.clear();
  vi.stubGlobal('matchMedia', () => ({
    matches: false,
    addEventListener() {},
    removeEventListener() {},
  }));
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const page = () =>
  document.querySelector<HTMLElement>(
    '[data-smrt-component="ShellSettingsPage"]',
  ) as HTMLElement;
const part = (name: string) =>
  page().querySelector<HTMLElement>(`[data-smrt-part="${name}"]`);

describe('ShellSettingsPage', () => {
  it('draws further panels after the built-in ones, in the same column', () => {
    render(Harness, { chrome: false, withPanels: true });
    expect(part('account')).not.toBeNull();
    expect(
      within(part('panels') as HTMLElement).getByTestId('extra-panel'),
    ).toBeTruthy();
  });

  it('leaves further panels out of the sectioned mode', () => {
    render(Harness, { chrome: false, withPanels: true, basePath: '/settings' });
    expect(screen.queryByTestId('extra-panel')).toBeNull();
  });

  it('uses AppShell’s one canonical state and renders settings without shell chrome', () => {
    const create = vi.spyOn(shellState, 'createShellState');
    const onShell = vi.fn();
    try {
      render(Harness, { chrome: false, onShell });
      expect(create).toHaveBeenCalledOnce();
      expect(onShell).toHaveBeenCalledWith(create.mock.results[0].value);
      for (const name of ['appearance', 'account', 'layout']) {
        expect(part(name)).not.toBeNull();
      }
      expect(
        document.querySelector('[data-smrt-component="AdminShell"]'),
      ).toBeNull();
      expect(document.querySelector('nav')).toBeNull();
    } finally {
      create.mockRestore();
    }
  });

  it('renders Appearance, Account and Layout sections reusing the theme controls', () => {
    render(Harness, {});
    for (const name of ['appearance', 'account', 'layout']) {
      expect(part(name)).not.toBeNull();
    }
    expect(
      part('appearance')?.querySelector(
        '[data-smrt-component="ThemeSwitcher"]',
      ),
    ).not.toBeNull();
    expect(
      part('appearance')?.querySelector(
        '[data-smrt-component="ColorSchemeToggle"]',
      ),
    ).not.toBeNull();
  });

  it('shows the signed-in name and email from the Provider user', () => {
    render(Harness, {});
    expect(part('account')?.textContent).toContain('Ada Owner');
    expect(part('account')?.textContent).toContain('ada@example.com');
  });

  it('renders sign-out only when the host provides one', async () => {
    render(Harness, {});
    expect(screen.queryByText('Sign out')).toBeNull();
    cleanup();
    const onSignOut = vi.fn();
    render(Harness, { onSignOut });
    await fireEvent.click(screen.getByRole('button', { name: 'Sign out' }));
    expect(onSignOut).toHaveBeenCalledOnce();
    cleanup();
    render(Harness, { signOutHref: '/logout' });
    expect(
      screen.getByRole('link', { name: 'Sign out' }).getAttribute('href'),
    ).toBe('/logout');
  });

  it('awaits an async sign-out: busy while pending, no double submit', async () => {
    let resolve!: () => void;
    const onSignOut = vi.fn(() => new Promise<void>((r) => (resolve = r)));
    render(Harness, { onSignOut });
    const button = screen.getByRole('button', { name: 'Sign out' });
    await fireEvent.click(button);
    await fireEvent.click(button);
    expect(onSignOut).toHaveBeenCalledOnce();
    expect(button).toHaveAttribute('aria-busy', 'true');
    expect(button).toBeDisabled();
    resolve();
    await waitFor(() =>
      expect(button).not.toHaveAttribute('aria-busy', 'true'),
    );
  });

  it('shows an inline error in the Account section when sign-out rejects', async () => {
    const onSignOut = vi.fn().mockRejectedValue(new Error('nope'));
    render(Harness, { onSignOut });
    await fireEvent.click(screen.getByRole('button', { name: 'Sign out' }));
    expect(await screen.findByRole('alert')).toHaveTextContent(
      "Couldn't sign out. Try again.",
    );
    expect(part('account')?.contains(screen.getByRole('alert'))).toBe(true);
    expect(screen.getByRole('button', { name: 'Sign out' })).not.toBeDisabled();
  });

  it('hides the keyboard shortcuts section when hotkeys and edge toggles are off', () => {
    render(Harness, {});
    expect(part('shortcuts')).toBeNull();
  });

  it('shows the keyboard shortcuts section when edge toggles are enabled', () => {
    render(Harness, { edgeToggles: true });
    expect(part('shortcuts')).not.toBeNull();
  });

  it('shows the shortcuts section when only hotkeys are enabled', () => {
    render(Harness, { hotkeys: true });
    expect(part('shortcuts')).not.toBeNull();
  });

  it('describes inline regions without collapse / expand wording and uses user-facing names', () => {
    render(Harness, {});
    const layout = part('layout') as HTMLElement;
    const rows = layout.querySelectorAll('[data-edge]');
    expect(rows.length).toBeGreaterThan(0);
    for (const row of rows) {
      if (row.getAttribute('data-edge') === 'right') continue;
      expect(row.textContent).not.toMatch(/collapse|expand/i);
    }
    expect(layout.textContent).toContain('Left sidebar');
    expect(layout.textContent).toContain('Shown');
  });

  it('leaves regions that are not rendered out of the Layout rows', () => {
    // The harness has no footer or right-sidebar content, so those are skipped.
    render(Harness, {});
    const layout = part('layout') as HTMLElement;
    expect(layout.querySelector('[data-edge="left"]')).not.toBeNull();
    expect(layout.querySelector('[data-edge="top"]')).not.toBeNull();
    expect(layout.querySelector('[data-edge="bottom"]')).toBeNull();
    expect(layout.querySelector('[data-edge="right"]')).toBeNull();
  });

  it('keeps a region the user hid listed so Show can restore it', async () => {
    render(Harness, {});
    const layout = within(part('layout') as HTMLElement);
    await fireEvent.click(layout.getByRole('button', { name: 'Edit layout' }));
    // Editing renders every band, so the footer has a row.
    await waitFor(() =>
      expect(
        part('layout')?.querySelector('[data-edge="bottom"]'),
      ).not.toBeNull(),
    );
    await fireEvent.click(layout.getByRole('button', { name: 'Hide Footer' }));
    await fireEvent.click(
      layout.getByRole('button', { name: 'Editing layout' }),
    );
    await waitFor(() =>
      expect(
        layout.queryByRole('button', { name: 'Editing layout' }),
      ).toBeNull(),
    );
    // Not rendered (empty) yet hidden by the user: still listed.
    expect(
      part('layout')?.querySelector('[data-edge="bottom"]'),
    ).not.toBeNull();
    expect(
      layout.getByRole('button', { name: 'Show Footer' }),
    ).toBeInTheDocument();
  });

  it('lets the user show a footer the host hides by default and remembers it', async () => {
    const props = {
      showFooterByDefault: false,
      section: 'layout',
      edgeToggles: true,
    } as const;
    const footer = () =>
      document.querySelector('#smrt-admin-shell-bottom-panel');
    const settings = () => within(part('layout') as HTMLElement);

    const first = render(Harness, props);
    expect(footer()).toBeNull();
    await fireEvent.click(
      settings().getByRole('button', { name: 'Show Footer' }),
    );
    await waitFor(() => expect(footer()).not.toBeNull());

    first.unmount();
    render(Harness, props);
    await waitFor(() => expect(footer()).not.toBeNull());
    await fireEvent.click(
      settings().getByRole('button', { name: 'Hide Footer' }),
    );
    await waitFor(() => expect(footer()).toBeNull());
  });

  it('offers collapse / expand only for drop-down regions', () => {
    render(Harness, { edgeToggles: true });
    expect(part('layout')?.textContent).toMatch(/Collapse|Expand/);
  });

  it('toggles layout editing and hides a region from the Layout section', async () => {
    render(Harness, {});
    const layout = within(part('layout') as HTMLElement);
    const edit = layout.getByRole('button', { name: 'Edit layout' });
    expect(edit.getAttribute('aria-pressed')).toBe('false');
    await fireEvent.click(edit);
    expect(
      layout
        .getByRole('button', { name: 'Editing layout' })
        .getAttribute('aria-pressed'),
    ).toBe('true');
    await fireEvent.click(layout.getByRole('button', { name: 'Hide Footer' }));
    expect(
      part('layout')?.querySelector('[data-edge="bottom"]')?.textContent,
    ).toContain('Hidden');
    await fireEvent.click(layout.getByRole('button', { name: 'Reset layout' }));
    expect(
      part('layout')?.querySelector('[data-edge="bottom"]')?.textContent,
    ).toContain('Shown');
  });

  it('omits the edit-layout toggle when the host did not opt in', () => {
    render(Harness, { layoutEditing: false });
    expect(
      within(part('layout') as HTMLElement).queryByRole('button', {
        name: 'Edit layout',
      }),
    ).toBeNull();
  });
});

describe('ShellSettingsPage sections', () => {
  const links = () =>
    [...page().querySelectorAll<HTMLAnchorElement>('nav a')].map((a) => [
      a.getAttribute('data-section'),
      a.getAttribute('href'),
    ]);

  it('lists the sections as a menu when given a basePath, host sections last', () => {
    render(Harness, {
      basePath: '/settings',
      extraSections: [{ id: 'inference', label: 'Inference' }],
    });
    expect(links()).toEqual([
      ['appearance', '/settings/appearance'],
      ['account', '/settings/account'],
      ['layout', '/settings/layout'],
      ['inference', '/settings/inference'],
    ]);
    expect(part('appearance')).toBeNull();
    expect(part('layout')).toBeNull();
  });

  it('lists the shortcuts section only when shortcuts are available', () => {
    render(Harness, { basePath: '/settings', hotkeys: true });
    expect(links().map(([id]) => id)).toContain('shortcuts');
  });

  it('renders one built-in section with a link back to the menu', () => {
    render(Harness, { basePath: '/settings', section: 'layout' });
    expect(part('layout')).not.toBeNull();
    expect(part('appearance')).toBeNull();
    expect(part('account')).toBeNull();
    expect(page().querySelector('nav')).toBeNull();
    expect(part('back')?.getAttribute('href')).toBe('/settings');
    expect(page().querySelector('h1')?.textContent).toBe('Layout');
  });

  it('renders Appearance and Account on their own without flags', () => {
    render(Harness, { basePath: '/settings', section: 'account' });
    expect(part('account')?.textContent).toContain('ada@example.com');
    expect(part('appearance')).toBeNull();
    cleanup();
    render(Harness, { basePath: '/settings', section: 'appearance' });
    expect(part('appearance')).not.toBeNull();
    expect(part('account')).toBeNull();
  });

  it('renders host content as a section page', () => {
    render(Harness, { basePath: '/settings', withChildren: true });
    expect(screen.getByTestId('host-section')).toBeInTheDocument();
    expect(page().querySelector('h1')?.textContent).toBe('Host section');
    expect(page().querySelector('nav')).toBeNull();
    expect(part('back')?.getAttribute('href')).toBe('/settings');
  });

  it('keeps the one-page mode without a basePath', () => {
    render(Harness, {});
    expect(page().querySelector('nav')).toBeNull();
    expect(part('appearance')).not.toBeNull();
    expect(part('layout')).not.toBeNull();
  });
});
