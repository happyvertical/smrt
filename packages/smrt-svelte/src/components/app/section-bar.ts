import { normalizeShellPath } from '../workspace/admin-shell/mobile-shell.js';

/** Semantic visual tone for {@link SectionBarStatus}. */
export type SectionBarTone =
  | 'neutral'
  | 'info'
  | 'success'
  | 'warning'
  | 'danger';

/** One breadcrumb segment rendered at the inline start of {@link SectionBar}. */
export interface SectionBarBreadcrumb {
  /** Visible segment text. */
  label: string;
  /** Optional navigation target; omit on plain or current segments. */
  href?: string;
}

/** Concise status pill rendered beside the {@link SectionBar} context prefix. */
export interface SectionBarStatus {
  /** Short status label (e.g. "Operating", "Intake", "Blocked"). */
  label: string;
  /** Visual accent tone (`'neutral'` by default). */
  tone?: SectionBarTone;
}

/** One horizontal section tab rendered by {@link SectionBar}. */
export interface SectionBarItem {
  /** Optional stable identifier exposed via `data-tab-id`. */
  id?: string;
  /** Tab label text. */
  label: string;
  /** Destination href. */
  href: string;
  /** Restrict active highlight to an exact path match (`currentHref === href`). */
  exact?: boolean;
  /** Explicit active override (`aria-current="page"`). */
  current?: boolean;
  /** Optional trailing count or badge text. */
  badge?: number | string | null;
  /** Optional shell icon name or host `iconComponent` key. */
  icon?: string;
}

/** Optional max-width constraint for {@link SectionPage}. */
export type SectionPageMaxWidth = 'narrow' | 'medium' | 'wide' | 'full';

function splitPath(raw: string): { path: string; hasQueryOrHash: boolean } {
  const idx = raw.search(/[?#]/);
  return {
    path: normalizeShellPath(idx === -1 ? raw : raw.slice(0, idx)),
    hasQueryOrHash: idx !== -1,
  };
}

function normalizedComparableHref(href: string): string {
  const { path, hasQueryOrHash } = splitPath(href);
  return hasQueryOrHash ? href : path;
}

function itemMatchesHref(item: SectionBarItem, currentHref: string): boolean {
  if (!item.href || !currentHref) return false;
  if (item.href.includes('?') || item.href.includes('#')) {
    if (item.exact) return currentHref === item.href;
    return (
      currentHref === item.href ||
      currentHref.startsWith(`${item.href}&`) ||
      currentHref.startsWith(`${item.href}/`)
    );
  }
  const target = normalizeShellPath(item.href);
  const current = splitPath(currentHref).path;
  if (target === current) return true;
  if (item.exact || target === '/') return false;
  return current.startsWith(`${target}/`);
}

/**
 * Determine the longest matching `href` across {@link SectionBar} tabs using
 * the same longest-prefix / `exact` rules as `TenantNav`.
 */
export function resolveSectionBarActiveHref(
  tabs: readonly SectionBarItem[],
  currentHref: string,
): string | null {
  let bestHref: string | null = null;
  let bestLength = -1;
  for (const tab of tabs) {
    if (!itemMatchesHref(tab, currentHref)) continue;
    const comparable = normalizedComparableHref(tab.href);
    if (comparable.length > bestLength) {
      bestLength = comparable.length;
      bestHref = comparable;
    }
  }
  return bestHref;
}

/**
 * Return whether a {@link SectionBarItem} should carry `aria-current="page"`.
 */
export function isSectionBarItemCurrent(
  item: SectionBarItem,
  currentHref: string,
  bestMatchHref: string | null,
): boolean {
  if (item.current !== undefined) return item.current;
  if (!itemMatchesHref(item, currentHref)) return false;
  if (item.exact) {
    return (
      normalizedComparableHref(item.href) ===
      (item.href.includes('?') || item.href.includes('#')
        ? currentHref
        : splitPath(currentHref).path)
    );
  }
  return normalizedComparableHref(item.href) === bestMatchHref;
}
