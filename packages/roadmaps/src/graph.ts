/**
 * Pure graph rules over a subject's items and "blocked by" links: derived
 * state, transitive requirements and cycle detection. Nothing here is stored;
 * the service recomputes it on every read, so a reopened item re-blocks its
 * dependants without any stale flag to repair.
 *
 * @packageDocumentation
 */

import type { RoadmapItemState, RoadmapItemStatus } from './types.js';

/** The slice of an item the rules read. */
export interface GraphNode {
  /** Item id. */
  id: string;
  /** Stored status. */
  status: RoadmapItemStatus;
  /** Position in the flat list. */
  sortOrder: number;
  /** Free-text owner wait; empty for none. */
  waitingNote: string;
  /** Owner sign-off is needed and has been requested but not confirmed. */
  signOffPending: boolean;
}

/** Whether an item no longer holds its dependants back. */
export function isSatisfied(status: RoadmapItemStatus): boolean {
  return status === 'done' || status === 'not_applicable';
}

/** A proposed item is only a suggestion: it never blocks and is never required. */
export function isProposed(status: RoadmapItemStatus): boolean {
  return status === 'proposed';
}

/** Direct requirements by item id, from `(itemId, blockedByItemId)` pairs. */
export function requirementsMap(
  links: readonly { itemId: string; blockedByItemId: string }[],
): Map<string, string[]> {
  const map = new Map<string, string[]>();
  for (const link of links) {
    const list = map.get(link.itemId);
    if (list) list.push(link.blockedByItemId);
    else map.set(link.itemId, [link.blockedByItemId]);
  }
  return map;
}

/** Derive the readiness of every node. */
export function deriveStates(
  nodes: readonly GraphNode[],
  requires: ReadonlyMap<string, readonly string[]>,
): Map<string, RoadmapItemState> {
  const byId = new Map(nodes.map((node) => [node.id, node]));
  const states = new Map<string, RoadmapItemState>();
  for (const node of nodes) {
    const done = node.status === 'done';
    const notApplicable = node.status === 'not_applicable';
    const proposed = isProposed(node.status);
    const open = !done && !notApplicable && !proposed;
    const blockers = open
      ? (requires.get(node.id) ?? [])
          .map((id) => byId.get(id))
          .filter(
            (blocker): blocker is GraphNode =>
              blocker !== undefined &&
              !isProposed(blocker.status) &&
              !isSatisfied(blocker.status),
          )
          .sort((a, b) => a.sortOrder - b.sortOrder)
      : [];
    const blocked = blockers.length > 0;
    const waitingOnOwner = open && node.waitingNote.trim() !== '';
    states.set(node.id, {
      itemId: node.id,
      done,
      notApplicable,
      ready: open && !blocked && !waitingOnOwner,
      blocked,
      blockedByItemId: blocked ? blockers[0].id : null,
      blockerItemIds: blockers.map((blocker) => blocker.id),
      waitingOnOwner,
      signOffPending: node.signOffPending && open,
    });
  }
  return states;
}

/**
 * Every transitive requirement of `itemId`, once each, dependencies before
 * dependants (a diamond counts its shared requirement once). The item itself
 * is excluded even if the graph is corrupt enough to loop back to it.
 */
export function transitiveRequirements(
  itemId: string,
  requires: ReadonlyMap<string, readonly string[]>,
): string[] {
  const seen = new Set<string>([itemId]);
  const order: string[] = [];
  const visit = (id: string): void => {
    for (const next of requires.get(id) ?? []) {
      if (seen.has(next)) continue;
      seen.add(next);
      visit(next);
      order.push(next);
    }
  };
  visit(itemId);
  return order;
}

/**
 * Whether adding "`itemId` is blocked by `blockedByItemId`" would close a
 * cycle: a self-link, or the blocker already (transitively) requiring the
 * item.
 */
export function wouldCreateCycle(
  itemId: string,
  blockedByItemId: string,
  requires: ReadonlyMap<string, readonly string[]>,
): boolean {
  if (itemId === blockedByItemId) return true;
  return transitiveRequirements(blockedByItemId, requires).includes(itemId);
}
