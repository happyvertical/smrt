// "Needs your attention" (smrt-attention): what the owner has to decide, from
// what the shell already holds: approvals waiting for a decision and changes
// waiting for Apply.
//
// Scope follows the package rules. The tenant and recipient come from the
// verified owner principal (`ownerOf` in the route), never from a request
// field. Each source re-checks that principal as the owner of THIS tenant
// before it returns a row (`assertOwner`), and compares it with the requested
// scope, so a recipient match alone never authorizes a source record. A source
// that fails, or one whose scope does not match, rejects the whole read: the
// caller shows "unavailable", never an empty queue.

import {
  type AttentionItem,
  type AttentionScope,
  type AttentionSource,
  type AttentionSourceItem,
  listAttentionItems,
} from '@happyvertical/smrt-attention';
import { listApprovalViews } from './approvals.ts';
import { changesState } from './changes.ts';
import { assertOwner, type Principal, runAs } from './owner.ts';

export type ShellAttention =
  | { kind: 'approval'; summary: string; requestedBy: string }
  | { kind: 'change'; group: string };

export type ShellAttentionItem = AttentionItem<ShellAttention>;

/** The signed-in owner is the only recipient, in their own tenant. */
export function ownerScope(owner: Principal): AttentionScope {
  return {
    tenantId: owner.tenantId,
    recipient: { type: 'human', id: owner.id },
  };
}

/** Re-verify, inside the tenant context, that the scope is this owner's. */
async function verifiedOwner(scope: AttentionScope): Promise<Principal> {
  const owner = await assertOwner();
  if (
    owner.tenantId !== scope.tenantId ||
    owner.id !== scope.recipient.id ||
    scope.recipient.type !== 'human'
  )
    throw new Error('Attention scope does not match the verified owner');
  return owner;
}

const approvalsSource: AttentionSource<ShellAttention> = {
  id: 'approvals',
  async list(scope) {
    const owner = await verifiedOwner(scope);
    const items: AttentionSourceItem<ShellAttention>[] = [];
    for (const approval of await listApprovalViews({ status: 'pending' })) {
      items.push({
        id: approval.id,
        tenantId: owner.tenantId,
        recipient: { type: 'human', id: owner.id },
        title: approval.summary.trim() || 'Waiting for your decision',
        status: 'pending',
        href: '/approvals',
        data: {
          kind: 'approval',
          summary: approval.summary,
          requestedBy: approval.requestedBy,
        },
      });
    }
    return items;
  },
};

const changesSource: AttentionSource<ShellAttention> = {
  id: 'changes',
  async list(scope) {
    const owner = await verifiedOwner(scope);
    const state = await changesState();
    return state.cards
      .filter((card) => card.status === 'active')
      .map((card) => ({
        id: card.id,
        tenantId: owner.tenantId,
        recipient: { type: 'human' as const, id: owner.id },
        title: card.summary.trim() || 'Change waiting to apply',
        status: 'pending' as const,
        href: '/changes',
        data: { kind: 'change' as const, group: card.group },
      }));
  },
};

/** The sources, in display order: decisions first, then changes waiting for Apply. */
export const attentionSources: readonly AttentionSource<ShellAttention>[] = [
  approvalsSource,
  changesSource,
];

/** The owner's queue. Rejects when any source fails: the caller shows "unavailable". */
export function loadAttention(owner: Principal): Promise<ShellAttentionItem[]> {
  return runAs(owner, async () =>
    (await listAttentionItems(ownerScope(owner), attentionSources)).filter(
      (item) => item.status === 'pending',
    ),
  );
}
