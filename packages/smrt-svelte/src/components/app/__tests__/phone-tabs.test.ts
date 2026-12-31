import { describe, expect, it } from 'vitest';
import {
  currentPhoneTabIds,
  isTabCurrent,
  phoneTabNavEntries,
  planPhoneTabs,
  resolvePhoneTabBar,
} from '../phone-tabs.js';

const entries = Array.from({ length: 6 }, (_, i) => ({
  id: `n${i}`,
  label: `N${i}`,
  href: `/n${i}`,
}));

describe('phone tab selection', () => {
  it('is off unless asked for and defaults to four items', () => {
    expect(resolvePhoneTabBar(undefined)).toBeNull();
    expect(resolvePhoneTabBar(false)).toBeNull();
    expect(resolvePhoneTabBar(true)).toEqual({ items: 4 });
    expect(resolvePhoneTabBar({})).toEqual({ items: 4 });
    expect(resolvePhoneTabBar({ items: 3 })).toEqual({ items: 3 });
  });

  it('takes N navigation items and adds More only when navigation overflows', () => {
    const plan = planPhoneTabs(entries, 4, false);
    expect(plan.nav.map((e) => e.id)).toEqual(['n0', 'n1', 'n2', 'n3']);
    expect(plan.more).toBe(true);
    expect(planPhoneTabs(entries.slice(0, 4), 4, false).more).toBe(false);
  });

  it('gives the dock tab one of the places', () => {
    const plan = planPhoneTabs(entries, 4, true);
    expect(plan.nav).toHaveLength(3);
    expect(plan.more).toBe(true);
    expect(planPhoneTabs(entries.slice(0, 3), 4, true).more).toBe(false);
  });

  it('flattens groups in items mode and lists one entry per group in sections mode', () => {
    const groups = [
      { heading: 'Floor', href: '/floor', items: [{ href: '/a', label: 'A' }] },
      { heading: 'Office', items: [{ href: '/b', label: 'B' }] },
    ];
    const flat = [{ href: '/home', label: 'Home' }];
    expect(
      phoneTabNavEntries(flat, groups, 'items').map((e) => e.href),
    ).toEqual(['/home', '/a', '/b']);
    expect(
      phoneTabNavEntries(flat, groups, 'sections').map((e) => e.href),
    ).toEqual(['/home', '/floor', '/b']);
  });

  it('marks a tab current on its page or a child page', () => {
    expect(isTabCurrent('/a', '/a')).toBe(true);
    expect(isTabCurrent('/a', '/a/b')).toBe(true);
    expect(isTabCurrent('/a', '/ab')).toBe(false);
  });
});

describe('current phone tab', () => {
  const overview = { href: '/app', label: 'Overview' };
  const projects = {
    id: 'projects',
    heading: 'Projects',
    href: '/app/projects/overview',
    items: [{ href: '/app/board', label: 'Board' }],
  };
  const current = (
    nav: Parameters<typeof phoneTabNavEntries>[0],
    groups: Parameters<typeof phoneTabNavEntries>[1],
    href: string,
    mode: 'items' | 'sections' | 'sections-with-items' = 'sections',
  ) => [...currentPhoneTabIds(phoneTabNavEntries(nav, groups, mode), href)];

  it('takes only the longest matching href', () => {
    const settings = { href: '/app/settings', label: 'Settings' };
    expect(current([overview, settings], [], '/app/settings/team')).toEqual([
      '/app/settings',
    ]);
    expect(current([overview, settings], [], '/app/other')).toEqual(['/app']);
    expect(current([overview, settings], [], '/elsewhere')).toEqual([]);
  });

  it('matches an exact item only on its own href', () => {
    const settings = { href: '/app/settings', label: 'Settings', exact: true };
    const nav = [overview, settings];
    expect(current(nav, [], '/app/settings/team')).toEqual(['/app']);
    expect(current(nav, [], '/app/settings')).toEqual(['/app/settings']);
    expect(
      current([overview, { ...settings, current: true }], [], '/app/x'),
    ).toEqual(['/app/settings']);
  });

  it.each([
    'sections',
    'sections-with-items',
  ] as const)('uses a current group over the path in %s mode', (mode) => {
    const groups = [{ ...projects, current: true }];
    for (const href of ['/app/projects', '/app/board']) {
      expect(current([overview], groups, href, mode)).toEqual(['projects']);
    }
  });

  it('flags a section whose item is explicitly current', () => {
    const groups = [
      {
        ...projects,
        items: [{ href: '/app/board', label: 'Board', current: true }],
      },
    ];
    expect(current([overview], groups, '/app/board')).toEqual(['projects']);
  });

  it('keeps the path fallback when flags are only false', () => {
    const groups = [{ ...projects, current: false }];
    expect(current([overview], groups, '/app')).toEqual(['/app']);
    expect(current([overview], groups, '/app/projects/overview')).toEqual([]);
    expect(current([{ ...overview, current: false }], [], '/app')).toEqual([]);
  });

  it('ignores the group flag and uses item flags in items mode', () => {
    const groups = [{ ...projects, current: true }];
    expect(current([overview], groups, '/app/board', 'items')).toEqual([
      '/app/board',
    ]);
    const flagged = [
      {
        ...projects,
        items: [{ href: '/app/board', label: 'Board', current: true }],
      },
    ];
    expect(current([overview], flagged, '/app/x', 'items')).toEqual([
      '/app/board',
    ]);
  });
});
