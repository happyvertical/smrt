import type {
  ShellNavGroup,
  ShellNavItem,
} from '../workspace/admin-shell/types.js';

/** `phoneTabBar` option object. */
export interface PhoneTabBarOptions {
  /** Navigation and dock tabs shown before "More" (default 4). */
  items?: number;
}

/** Default number of navigation and dock tabs. */
export const PHONE_TAB_DEFAULT_ITEMS = 4;

/** One navigation destination eligible for a tab. */
export interface PhoneTabNavEntry {
  id: string;
  label: string;
  href: string;
  icon?: string;
  /** Match `href` exactly, never as an ancestor (see `ShellNavItem.exact`). */
  exact?: boolean;
  /** The host's explicit current state (see `currentPhoneTabIds`). */
  current?: boolean;
}

/** The tabs a phone bar shows for a navigation and dock configuration. */
export interface PhoneTabPlan {
  /** Navigation tabs, in order. */
  nav: PhoneTabNavEntry[];
  /** True when navigation overflows and a "More" tab opens the drawer. */
  more: boolean;
}

/** Normalise the `phoneTabBar` prop: `null` when off, else the item budget. */
export function resolvePhoneTabBar(
  value: boolean | PhoneTabBarOptions | undefined,
): { items: number } | null {
  if (!value) return null;
  const items = typeof value === 'object' ? value.items : undefined;
  const n = Number.isFinite(items)
    ? Math.floor(items as number)
    : PHONE_TAB_DEFAULT_ITEMS;
  return { items: Math.max(1, n) };
}

/**
 * Top-level navigation destinations in order: the flat items, then either each
 * group's entries (`items` mode) or one entry per group (`sections` modes),
 * the way the left sidebar lists them. A section entry takes the group's
 * `current`, else `true` when one of its items is explicitly current.
 */
export function phoneTabNavEntries(
  nav: readonly ShellNavItem[],
  groups: readonly ShellNavGroup[],
  navMode: 'items' | 'sections' | 'sections-with-items' = 'items',
  sectionHref?: (sectionId: string) => string | undefined,
): PhoneTabNavEntry[] {
  const out: PhoneTabNavEntry[] = [];
  const add = ({ current, exact, ...entry }: PhoneTabNavEntry) => {
    if (out.some((existing) => existing.id === entry.id)) return;
    out.push({
      ...entry,
      ...(exact ? { exact } : {}),
      ...(current === undefined ? {} : { current }),
    });
  };
  const addItem = (item: ShellNavItem) =>
    add({
      id: item.id ?? item.href,
      label: item.label,
      href: item.href,
      icon: item.icon,
      exact: item.exact,
      current: item.current,
    });
  for (const item of nav) addItem(item);
  for (const group of groups) {
    if (navMode === 'items') {
      for (const item of group.items) addItem(item);
      continue;
    }
    const id = group.id ?? group.heading;
    const href = group.href ?? sectionHref?.(id) ?? group.items[0]?.href;
    const current =
      group.current ??
      (group.items.some((item) => item.current === true) ? true : undefined);
    if (href) {
      add({ id, label: group.heading, href, icon: group.icon, current });
    }
  }
  return out;
}

/**
 * Choose the tabs: `budget` counts navigation and dock tabs together (the
 * dock tab takes one place when present); "More" is added on top only when
 * navigation overflows.
 */
export function planPhoneTabs(
  entries: readonly PhoneTabNavEntry[],
  budget: number,
  hasDockTab: boolean,
): PhoneTabPlan {
  const slots = Math.max(0, budget - (hasDockTab ? 1 : 0));
  return {
    nav: entries.slice(0, slots),
    more: entries.length > slots,
  };
}

/** True when `href` is the current page or an ancestor of it. */
export function isTabCurrent(href: string, currentHref: string): boolean {
  return href === currentHref || currentHref.startsWith(`${href}/`);
}

/**
 * Ids of the current tabs, over every entry (also those behind "More"). When
 * any entry is flagged `current: true`, the flags alone decide. Otherwise the
 * path does: only the longest matching `href` is current, and an entry
 * flagged `current: false` never is. An `exact` entry matches only its own
 * `href`.
 */
export function currentPhoneTabIds(
  entries: readonly PhoneTabNavEntry[],
  currentHref: string,
): Set<string> {
  let current = entries.filter((entry) => entry.current === true);
  if (current.length === 0) {
    const matches = entries.filter((entry) =>
      entry.exact
        ? entry.href === currentHref
        : isTabCurrent(entry.href, currentHref),
    );
    const longest = Math.max(0, ...matches.map((entry) => entry.href.length));
    current = matches.filter(
      (entry) => entry.href.length === longest && entry.current !== false,
    );
  }
  return new Set(current.map((entry) => entry.id));
}
