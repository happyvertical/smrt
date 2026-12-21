// Cookbook host "Needs your attention" (smrt-attention): what the owner has to
// decide, from records the host already holds.
//
// Scope follows the smrt-attention package rules. The tenant and recipient come
// from the verified session principal, never from a request field. Every source
// re-checks that principal as the owner of THIS tenant before it returns a row
// (`ownedAttentionSource`), so a recipient match alone never authorizes a
// record. A source that fails is reported as unavailable and never as empty;
// the other sources still list, because each runs through the aggregator on its
// own.
//
// Two projections exist on purpose. The owner's UI gets the full item. Anything
// a model or an MCP client can read gets `coarseAttention`: kinds and counts
// only, never a title, summary or record content.

import {
  type AttentionItem,
  type AttentionScope,
  type AttentionSource,
  type AttentionSourceItem,
  listAttentionItems,
} from '@happyvertical/smrt-attention';

/** What each kind of item carries for the owner's own page. */
export type CookbookAttentionData =
  | {
      kind: 'approval';
      /** Approval id and the revision the owner saw: the decision is bound to both. */
      approvalId: string;
      revision: string;
      /** The assistant or tool that asked, as a label. */
      requestedBy: string;
      tool: string;
      summary: string;
      args: Record<string, unknown>;
      expiresAt: number;
    }
  | { kind: 'change'; proposalId: string; filename: string };

export type CookbookAttentionKind = CookbookAttentionData['kind'];
export type CookbookAttentionItem = AttentionItem<CookbookAttentionData>;

/** The verified session principal. */
export interface AttentionPrincipal {
  tenantId: string;
  userId: string;
}

export class AttentionAccessError extends Error {
  constructor(readonly code: 'unauthenticated' | 'forbidden') {
    super(`Attention: ${code}`);
    this.name = 'AttentionAccessError';
  }
}

/** A source before the owner check is attached; it never sees an unverified scope. */
export type CookbookAttentionSourceLoader = (
  owner: AttentionPrincipal,
) => Promise<
  readonly Omit<
    AttentionSourceItem<CookbookAttentionData>,
    'tenantId' | 'recipient' | 'status'
  >[]
>;

export interface CookbookAttentionSourceDefinition {
  /** Stable source id, also the key of the "unavailable" list. */
  id: string;
  load: CookbookAttentionSourceLoader;
}

export type IsAttentionOwner = (
  tenantId: string,
  userId: string,
) => Promise<boolean>;

/**
 * Attach the owner re-check to a source. The check runs inside `list`, so a
 * caller that reaches a source directly (not through the service) is held to
 * it too: a scope that is not a human owner of its own tenant throws.
 */
export function ownedAttentionSource(
  isOwner: IsAttentionOwner,
  definition: CookbookAttentionSourceDefinition,
): AttentionSource<CookbookAttentionData> {
  return {
    id: definition.id,
    async list(scope) {
      if (
        scope.recipient.type !== 'human' ||
        !(await isOwner(scope.tenantId, scope.recipient.id))
      )
        throw new Error('Attention scope is not the verified owner');
      const rows = await definition.load({
        tenantId: scope.tenantId,
        userId: scope.recipient.id,
      });
      return rows.map((row) => ({
        ...row,
        tenantId: scope.tenantId,
        recipient: scope.recipient,
        status: 'pending' as const,
      }));
    },
  };
}

export interface AttentionRead {
  /** Pending items, in source order. */
  items: CookbookAttentionItem[];
  /** Sources that could not be read. Never confuse these with "nothing". */
  unavailable: string[];
}

export interface CoarseAttention {
  count: number;
  kinds: { kind: CookbookAttentionKind; count: number }[];
  /** Whether some sources could not be read, so the counts may be low. */
  unavailable: boolean;
}

export function ownerScope(owner: AttentionPrincipal): AttentionScope {
  return {
    tenantId: owner.tenantId,
    recipient: { type: 'human', id: owner.userId },
  };
}

/** Kinds and counts only: safe for an assistant turn or an MCP client. */
export function coarseAttention(read: AttentionRead): CoarseAttention {
  const counts = new Map<CookbookAttentionKind, number>();
  for (const item of read.items)
    counts.set(item.data.kind, (counts.get(item.data.kind) ?? 0) + 1);
  return {
    count: read.items.length,
    kinds: [...counts].map(([kind, count]) => ({ kind, count })),
    unavailable: read.unavailable.length > 0,
  };
}

export function createCookbookAttention(options: {
  isOwner: IsAttentionOwner;
  /** Sources in display order: decisions first. */
  sources: readonly CookbookAttentionSourceDefinition[];
  onSourceError?: (sourceId: string, error: unknown) => void;
}) {
  const sources = options.sources.map((definition) =>
    ownedAttentionSource(options.isOwner, definition),
  );

  /** Throws `AttentionAccessError` unless the principal is this tenant's owner. */
  async function verify(
    principal: AttentionPrincipal | null | undefined,
  ): Promise<AttentionPrincipal> {
    if (!principal?.tenantId || !principal.userId)
      throw new AttentionAccessError('unauthenticated');
    if (!(await options.isOwner(principal.tenantId, principal.userId)))
      throw new AttentionAccessError('forbidden');
    return principal;
  }

  async function list(
    principal: AttentionPrincipal | null | undefined,
  ): Promise<AttentionRead> {
    const owner = await verify(principal);
    const scope = ownerScope(owner);
    const items: CookbookAttentionItem[] = [];
    const unavailable: string[] = [];
    // One aggregator call per source: the aggregator rejects a whole read when
    // any source fails, so isolating them keeps the others listing.
    for (const source of sources) {
      try {
        items.push(
          ...(await listAttentionItems(scope, [source])).filter(
            (item) => item.status === 'pending',
          ),
        );
      } catch (error) {
        unavailable.push(source.id);
        options.onSourceError?.(source.id, error);
      }
    }
    return { items, unavailable };
  }

  return {
    sourceIds: sources.map((source) => source.id),
    verify,
    list,
    /** The badge: the count of readable pending items, plus unreadable sources. */
    async state(principal: AttentionPrincipal | null | undefined) {
      const read = await list(principal);
      return { count: read.items.length, unavailable: read.unavailable };
    },
    async coarse(principal: AttentionPrincipal | null | undefined) {
      return coarseAttention(await list(principal));
    },
  };
}

export type CookbookAttention = ReturnType<typeof createCookbookAttention>;
