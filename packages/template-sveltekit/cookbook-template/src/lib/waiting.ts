// Ordering and link display for the "Waiting on you" page. Pure, so the page
// shows decisions in a stable order whatever order the store returned them in.

const URGENCY_RANK: Record<string, number> = {
  urgent: 0,
  high: 1,
  normal: 2,
  low: 3,
};

/** Most urgent first, then the oldest first; ties keep a stable id order. */
export function byUrgencyThenAge<
  T extends { id: string; urgency: string; askedAt: string | null },
>(a: T, b: T): number {
  const rank = (urgency: string) => URGENCY_RANK[urgency] ?? URGENCY_RANK.normal;
  return (
    rank(a.urgency) - rank(b.urgency) ||
    String(a.askedAt ?? '').localeCompare(String(b.askedAt ?? '')) ||
    a.id.localeCompare(b.id)
  );
}

/** The host an external link goes to (punycode as the browser sees it), or ''. */
export function externalHost(link: string): string {
  if (!/^https:\/\//i.test(link)) return '';
  try {
    return new URL(link).host;
  } catch {
    return '';
  }
}

/**
 * Items raised before per-conversation roots carry a bare `assistant` or a
 * `client:<label>` with no credential id; they are labelled neutrally.
 */
export function raiserKind(root: string | undefined) {
  if (root?.startsWith('assistant:') && root.length > 'assistant:'.length) return 'assistant' as const;
  if (root?.startsWith('client:') && root.includes('#')) return 'client' as const;
  return 'earlier' as const;
}
