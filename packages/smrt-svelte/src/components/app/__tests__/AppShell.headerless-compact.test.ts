import { expectNoA11yViolations } from '@happyvertical/smrt-ui/test-support/a11y';
import { render } from '@testing-library/svelte';
import { createRawSnippet, mount, tick, unmount } from 'svelte';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import AdminShell from '../../workspace/admin-shell/AdminShell.svelte';
import { createShellLayout } from '../../workspace/admin-shell/layout.js';
import Harness from './app-shell-headerless-harness.svelte';

let container: HTMLDivElement;
let component: ReturnType<typeof mount> | undefined;
let phone = false;

beforeEach(() => {
  phone = false;
  localStorage.clear();
  vi.stubGlobal('matchMedia', (query: string) => ({
    get matches() {
      if (query.includes('prefers-reduced-motion')) return false;
      return /max-width:\s*48rem/.test(query) ? phone : false;
    },
    media: query,
    addEventListener() {},
    removeEventListener() {},
  }));
  container = document.createElement('div');
  document.body.appendChild(container);
});

afterEach(() => {
  if (component) unmount(component);
  component = undefined;
  vi.unstubAllGlobals();
  container.remove();
});

async function renderHarness(props: Record<string, unknown> = {}) {
  component = mount(Harness, { target: container, props });
  for (let i = 0; i < 4; i++) await tick();
}

const follows = (a: Element | null, b: Element | null) =>
  Boolean(
    a && b && a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING,
  );

describe('AppShell & AdminShell headerless mode', () => {
  it('brand={false} leaves the product name out of the shell', async () => {
    await renderHarness({ header: false, brand: false });
    expect(
      container.querySelector('[data-smrt-component="ShellBrand"]'),
    ).toBeNull();
    await expectNoA11yViolations(container);
  });

  it('suppresses top header bands and floating inline reserve when header={false}', async () => {
    await renderHarness({
      header: false,
      layoutEditing: { floating: true },
      accountMenu: { compact: true, theme: true },
    });
    expect(container.querySelector('#smrt-admin-shell-header')).toBeNull();
    expect(container.querySelector('#smrt-admin-shell-top-panel')).toBeNull();
    const shell = container.querySelector<HTMLElement>('.smrt-admin-shell');
    expect(
      shell?.style.getPropertyValue('--smrt-admin-shell-header-track').trim(),
    ).toBe('0rem');
    expect(
      shell?.style.getPropertyValue('--smrt-admin-shell-top-track').trim(),
    ).toBe('0rem');
    expect(
      shell?.style
        .getPropertyValue('--smrt-shell-floating-reserve-inline')
        .trim(),
    ).toBe('0px');
    expect(
      shell?.style
        .getPropertyValue('--smrt-shell-floating-reserve-block')
        .trim(),
    ).not.toBe('0px');
    expect(
      container.querySelectorAll(
        '#smrt-admin-shell-left-panel [data-smrt-component="ShellBrand"]',
      ),
    ).toHaveLength(1);
    await expectNoA11yViolations(container);
  });

  it('reserves floating main padding when header={false} and right edge is absent', async () => {
    await renderHarness({
      header: false,
      layoutEditing: { floating: true },
      config: { left: { initial: 'expanded' }, right: false },
    });
    const shell = container.querySelector<HTMLElement>('.smrt-admin-shell');
    expect(
      shell?.style
        .getPropertyValue('--smrt-shell-floating-reserve-inline')
        .trim(),
    ).toBe('0px');
    expect(
      shell?.style
        .getPropertyValue('--smrt-shell-floating-reserve-block')
        .trim(),
    ).toBe('0px');
    expect(
      shell?.style
        .getPropertyValue('--smrt-shell-floating-reserve-main')
        .trim(),
    ).not.toBe('0px');
  });

  it('keeps the compact phone opener bar when header={false} and phoneTabBar is off', async () => {
    phone = true;
    await renderHarness({
      header: false,
      phoneTabBar: false,
    });
    expect(container.querySelector('#smrt-admin-shell-top-panel')).toBeNull();
    const phoneTop = container.querySelector(
      '[data-testid="admin-shell-phone-top"]',
    );
    expect(phoneTop).toBeTruthy();
    const menuBtn = phoneTop?.querySelector<HTMLButtonElement>(
      'button[aria-label="Menu"]',
    );
    expect(menuBtn).toBeTruthy();
    menuBtn?.click();
    for (let i = 0; i < 4; i++) await tick();
    expect(
      container
        .querySelector('#smrt-admin-shell-left-panel')
        ?.getAttribute('data-state'),
    ).toBe('expanded');
  });

  it('supports header={false} directly on standalone AdminShell', async () => {
    component = mount(AdminShell, {
      target: container,
      props: {
        header: false,
        title: 'Standalone',
        children: createRawSnippet(() => ({ render: () => '<p>Body</p>' })),
      },
    });
    for (let i = 0; i < 4; i++) await tick();
    expect(container.querySelector('#smrt-admin-shell-header')).toBeNull();
    expect(container.querySelector('#smrt-admin-shell-top-panel')).toBeNull();
    const shell = container.querySelector<HTMLElement>('.smrt-admin-shell');
    expect(
      shell?.style.getPropertyValue('--smrt-admin-shell-top-track').trim(),
    ).toBe('0rem');
  });
});

describe('accountMenu={{ compact: true }} and single-row leftSidebar.footer', () => {
  it('renders avatar-only compact account trigger inside expanded leftSidebar opening top-start', async () => {
    await renderHarness({
      header: false,
      accountMenu: { compact: true, theme: true },
    });
    const footer = container.querySelector('[data-slot="leftSidebar.footer"]');
    const menu = footer?.querySelector('.smrt-workspace-account-menu');
    expect(menu).toBeTruthy();
    expect(menu?.hasAttribute('data-compact')).toBe(true);
    const trigger = menu?.querySelector<HTMLButtonElement>(
      '.smrt-workspace-account-menu__trigger',
    );
    trigger?.click();
    for (let i = 0; i < 4; i++) await tick();
    expect(
      menu?.querySelector('.smrt-workspace-account-menu__popover--top-start'),
    ).toBeTruthy();
    const menuItems = [...container.querySelectorAll('[role="menuitem"]')].map(
      (el) => el.textContent?.trim(),
    );
    expect(menuItems).toContain('Settings');
    expect(menuItems).toContain('Sign out');
  });

  it('places compact account, dockToggles, layoutEditing, colorSchemeToggle, and collapse chevron in one horizontal footer row', async () => {
    await renderHarness({
      header: false,
      accountMenu: { compact: true, theme: true },
      dockToggles: [
        { tool: 'assistant', label: 'Assistant', slot: 'leftSidebar.footer' },
      ],
      layoutEditing: { slot: 'leftSidebar.footer' },
      edgeToggles: { left: true },
    });
    const footer = container.querySelector<HTMLElement>(
      '[data-slot="leftSidebar.footer"]',
    );
    expect(footer).toBeTruthy();
    expect(
      footer?.classList.contains('smrt-admin-shell__slot--compact-row'),
    ).toBe(true);
    expect(
      container.querySelector(
        '#smrt-admin-shell-left-panel .smrt-admin-shell__tenant-utilities',
      ),
    ).toBeNull();

    const assistantBtn =
      footer?.querySelector('[data-dock-tool="assistant"]') ?? null;
    const editBtn =
      footer?.querySelector('[data-testid="layout-edit-toggle"] button') ??
      null;
    const schemeBtn =
      footer?.querySelector(
        '[data-smrt-component="ShellColorSchemeToggle"] button',
      ) ?? null;
    const accountMenu =
      footer?.querySelector('.smrt-workspace-account-menu[data-compact]') ??
      null;
    const chevron =
      footer?.querySelector('.smrt-admin-shell__edge-toggle--left') ?? null;

    expect(assistantBtn).toBeTruthy();
    expect(editBtn).toBeTruthy();
    expect(schemeBtn).toBeTruthy();
    expect(accountMenu).toBeTruthy();
    expect(chevron).toBeTruthy();
    expect(follows(assistantBtn, editBtn)).toBe(true);
    expect(follows(editBtn, schemeBtn)).toBe(true);
    expect(follows(schemeBtn, accountMenu)).toBe(true);
    expect(follows(accountMenu, chevron)).toBe(true);
    await expectNoA11yViolations(container);
  });

  it('keeps leftSidebar.footer dockToggles in collapsed rail above compact user avatar', async () => {
    await renderHarness({
      header: false,
      accountMenu: { compact: true, theme: true },
      dockToggles: [
        { tool: 'assistant', label: 'Assistant', slot: 'leftSidebar.footer' },
      ],
      edgeToggles: { left: true },
      config: { left: { initial: 'collapsed' } },
    });
    const railFooter = container.querySelector(
      '.smrt-admin-shell__tenant-rail-footer',
    );
    expect(railFooter).toBeTruthy();
    const assistantBtn =
      railFooter?.querySelector('[data-dock-tool="assistant"]') ?? null;
    const accountMenu =
      railFooter?.querySelector('.smrt-workspace-account-menu[data-compact]') ??
      null;
    expect(assistantBtn).toBeTruthy();
    expect(accountMenu).toBeTruthy();
    expect(follows(assistantBtn, accountMenu)).toBe(true);
    await expectNoA11yViolations(container);
  });

  it('restores the top header on the same mounted shell when a headerless layout override is cleared', async () => {
    const view = render(Harness, {
      props: {
        layout: { ...createShellLayout(), header: false },
      },
    });
    try {
      for (let i = 0; i < 4; i++) await tick();
      expect(
        view.container.querySelector('#smrt-admin-shell-top-panel'),
      ).toBeNull();

      await view.rerender({
        layout: createShellLayout(),
      });
      for (let i = 0; i < 4; i++) await tick();
      expect(
        view.container.querySelector('#smrt-admin-shell-top-panel'),
      ).not.toBeNull();
    } finally {
      view.unmount();
    }
  });

  it('reserves zero floating space when header={false}, right edge is disabled, and floating layout trigger is none', async () => {
    await renderHarness({
      header: false,
      layoutEditing: { floating: true, trigger: 'none' },
      config: { left: { initial: 'expanded' }, right: false },
    });
    expect(
      container.querySelector('[data-testid="layout-edit-toggle"]'),
    ).toBeNull();
    const shell = container.querySelector<HTMLElement>('.smrt-admin-shell');
    expect(
      shell?.style
        .getPropertyValue('--smrt-shell-floating-reserve-main')
        .trim(),
    ).toBe('0px');
    expect(
      shell?.style
        .getPropertyValue('--smrt-shell-floating-reserve-inline')
        .trim(),
    ).toBe('0px');
    expect(
      shell?.style
        .getPropertyValue('--smrt-shell-floating-reserve-block')
        .trim(),
    ).toBe('0px');
  });
});
