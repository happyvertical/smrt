/** Nav badges, route and settings surfaces, and links out of the app. */
import type { Cookbook } from '@happyvertical/smrt-types';
import { cleanup, render, screen, waitFor } from '@testing-library/svelte';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { applyNavBadges, navBadgeIds } from '../badges.js';
import { buildCookbookShell } from '../build.js';
import type { CookbookCatalog } from '../types.js';
import Harness from './app-harness.svelte';
import AssistantFixture from './assistant-fixture.svelte';

const catalog: CookbookCatalog = {
  recipes: [
    {
      id: 'test.inbox',
      label: 'Inbox',
      models: ['@test/app:Ask', '@test/app:Wait'],
      nav: [
        {
          model: '@test/app:Ask',
          label: 'Asks',
          badge: { count: 'test.inbox.asks', label: 'Open asks' },
        },
        {
          model: '@test/app:Wait',
          label: 'Waits',
          badge: { count: 'test.inbox.waits', label: 'Waiting' },
        },
      ],
      surfaces: [
        {
          kind: 'route',
          path: '/m/app/Ask/',
          export: '@test/app/svelte#Asks',
          label: 'Asks',
        },
        {
          kind: 'settings-panel',
          export: '@test/app/svelte#Settings',
          label: 'Inbox settings',
        },
      ],
    },
  ],
  models: [
    { id: '@test/app:Ask', name: 'Ask', packageId: 'app' },
    { id: '@test/app:Wait', name: 'Wait', packageId: 'app' },
  ],
};
const cookbook: Cookbook = {
  $schema: 'https://smrt.happyvertical.com/schemas/cookbook/v1.json',
  version: 1,
  recipes: ['test.inbox'],
  features: [],
  policies: [],
  links: [{ id: 'classic', label: 'Classic app', href: 'https://old.test/' }],
};
const sectionId = 'section:test.inbox';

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

const navText = (href: string) =>
  document
    .querySelector(`[data-smrt-component="TenantNav"] a[href="${href}"]`)
    ?.textContent?.replace(/\s+/g, ' ')
    .trim();

describe('nav badges', () => {
  const shell = buildCookbookShell({ cookbook, catalog });

  it('names the counts and fills only positive whole numbers', () => {
    expect(navBadgeIds(shell.entries)).toEqual([
      'test.inbox.asks',
      'test.inbox.waits',
    ]);
    const items = (counts: Record<string, number>) =>
      applyNavBadges(shell.navGroups, shell.entries, counts)[0].items.map(
        (item) => [item.badge, item.badgeLabel],
      );
    expect(items({ 'test.inbox.asks': 3, 'test.inbox.waits': 120 })).toEqual([
      [3, 'Open asks: 3'],
      ['99+', 'Waiting: 120'],
    ]);
    for (const count of [0, -1, 1.5, Number.NaN])
      expect(items({ 'test.inbox.asks': count })[0]).toEqual([
        undefined,
        undefined,
      ]);
  });

  it("draws the host's counts, again when the host says so", async () => {
    let waits = 2;
    let notify = () => {};
    const unsubscribe = vi.fn();
    const load = vi.fn(async () => ({ 'test.inbox.waits': waits }));
    const view = render(Harness, {
      cookbook,
      catalog,
      sectionId,
      badges: {
        load,
        subscribe(listener) {
          notify = listener;
          return unsubscribe;
        },
      },
    });
    await waitFor(() => expect(navText('/m/app/Wait/')).toContain('2'));
    expect(navText('/m/app/Ask/')).toBe('Asks');
    expect(load).toHaveBeenCalledWith(
      ['test.inbox.asks', 'test.inbox.waits'],
      expect.objectContaining({ signal: expect.any(AbortSignal) }),
    );
    waits = 7;
    notify();
    await waitFor(() => expect(navText('/m/app/Wait/')).toContain('7'));
    view.unmount();
    expect(unsubscribe).toHaveBeenCalled();
  });

  it('draws no badge when the count query fails', async () => {
    const load = vi.fn(async () => {
      throw new Error('down');
    });
    render(Harness, { cookbook, catalog, sectionId, badges: { load } });
    await waitFor(() => expect(load).toHaveBeenCalled());
    expect(navText('/m/app/Wait/')).toBe('Waits');
  });
});

describe('links and recipe surfaces', () => {
  it('lists links after the recipe sections, without a section page', () => {
    const shell = buildCookbookShell({ cookbook, catalog });
    expect(shell.navGroups.at(-1)).toMatchObject({
      id: 'links:external',
      items: [
        { id: 'link:classic', href: 'https://old.test/', label: 'Classic app' },
      ],
    });
    expect(shell.sections.map((section) => section.id)).toEqual([sectionId]);
    expect(Object.keys(shell.overviews)).toEqual([sectionId]);
  });

  it('mounts the route surface of an entry, else the fallback', async () => {
    const resolveExport = vi.fn(async () => AssistantFixture);
    render(Harness, {
      cookbook,
      catalog,
      sectionId,
      routeEntryId: 'item:app:Ask',
      resolveExport,
    });
    await screen.findByTestId('assistant-dock');
    expect(resolveExport).toHaveBeenCalledWith('@test/app/svelte', 'Asks');
    cleanup();
    render(Harness, {
      cookbook,
      catalog,
      sectionId,
      routeEntryId: 'item:app:Wait',
      resolveExport,
    });
    await screen.findByText('no surface');
  });

  it('renders settings panels, and leaves out one the host declines', async () => {
    const resolveExport = vi.fn(async () => AssistantFixture);
    render(Harness, {
      cookbook,
      catalog,
      sectionId,
      settings: true,
      resolveExport,
    });
    await screen.findByTestId('assistant-dock');
    expect(screen.getByRole('region', { name: 'Inbox settings' })).toBeTruthy();
    cleanup();
    render(Harness, {
      cookbook,
      catalog,
      sectionId,
      settings: true,
      resolveExport,
      panelProps: () => null,
    });
    expect(screen.queryByRole('region', { name: 'Inbox settings' })).toBeNull();
  });
});
