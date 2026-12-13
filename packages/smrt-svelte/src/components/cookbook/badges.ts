/**
 * Navigation badge counts: a recipe names a count on a nav entry, the host's
 * query answers it, the shell draws it. Pure except for the source it is given.
 */
import type {
  ShellNavGroup,
  ShellNavItem,
} from '../workspace/admin-shell/types.js';
import type { CookbookEntry } from './types.js';

/** The host's count query. */
export interface CookbookBadgeSource {
  /**
   * Counts by id for the ids the shell shows. An id left out, or a value that
   * is not a positive integer, draws nothing. Only counts the signed-in person
   * may see belong here.
   */
  load(
    ids: string[],
    options: { signal: AbortSignal },
  ): Promise<Readonly<Record<string, number>>>;
  /** Call the listener when counts may have changed. Returns an unsubscribe. */
  subscribe?(listener: () => void): () => void;
}

/** The distinct count ids the shell's entries declare, sorted. */
export function navBadgeIds(
  entries: ReadonlyMap<string, CookbookEntry>,
): string[] {
  const ids = new Set<string>();
  for (const entry of entries.values())
    if (entry.badge) ids.add(entry.badge.count);
  return [...ids].sort();
}

/** The nav groups with each declared badge filled from `counts`. */
export function applyNavBadges(
  groups: ShellNavGroup[],
  entries: ReadonlyMap<string, CookbookEntry>,
  counts: Readonly<Record<string, number>>,
): ShellNavGroup[] {
  const withBadge = (item: ShellNavItem): ShellNavItem => {
    const badge = item.id ? entries.get(item.id)?.badge : undefined;
    const count =
      badge && Object.hasOwn(counts, badge.count)
        ? counts[badge.count]
        : undefined;
    if (!badge || !Number.isSafeInteger(count) || (count as number) <= 0)
      return item;
    const shown = (count as number) > 99 ? '99+' : (count as number);
    return { ...item, badge: shown, badgeLabel: `${badge.label}: ${count}` };
  };
  return groups.map((group) => ({
    ...group,
    items: group.items.map(withBadge),
  }));
}
