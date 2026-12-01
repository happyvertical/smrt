<script lang="ts">
import { AssistantApprovalCard } from '@happyvertical/smrt-chat/svelte';
import { Button } from '@happyvertical/smrt-ui';
import {
  approvalHeading,
  describeApproval,
  failureText,
  statusLabel,
} from '#lib/ui/approvals.js';
import {
  authorName,
  fullTime,
  type OwnerProfile,
  timeAgo,
} from '#lib/ui/format.js';
import type { ApprovalView } from '#lib/ui/types.js';

interface Props {
  approval: ApprovalView;
  owner?: OwnerProfile | null;
  /** Set while this card's decision is being sent. */
  busy?: boolean;
  /** Message from the last attempt on this card (404, 409, ...). */
  message?: string;
  ondecide?: (approve: boolean) => void;
}

let {
  approval,
  owner = null,
  busy = false,
  message = '',
  ondecide,
}: Props = $props();

const description = $derived(describeApproval(approval));
const failed = $derived(failureText(approval));
const pending = $derived(approval.status === 'pending');
const uid = $derived(`ap-${approval.id}`);
const badge = $derived(
  approval.status === 'approved'
    ? 'smrt-app-shell__badge-ok'
    : approval.status === 'pending' || approval.status === 'unknown'
      ? 'smrt-app-shell__badge-warn'
      : 'smrt-app-shell__badge-bad',
);
</script>

<AssistantApprovalCard presentation={{
  id: approval.id, summary: approvalHeading(approval),
  statusLabel: statusLabel(approval.status), badgeClass: badge,
  pending: pending && !description.refusal, busy, message, ondecide, busyLabel: 'Working…', headingSize: '1.0625rem',
}}>
{#snippet detail()}
  {#each description.lines as line, i (i)}
    <p class:smrt-approval-card__warn={description.destructive && i === description.lines.length - 1}>{line}</p>
  {/each}

  {#if description.keptLabel}<p>Kept record:</p><p class="smrt-approval-card__record" title={description.keptLabel}>{description.keptLabel.length > 90 ? `${description.keptLabel.slice(0, 89)}…` : description.keptLabel}</p>{/if}
  {#if description.labels?.length}
    <p>Records removed:</p>
    <ul>{#each description.labels as label}<li class="smrt-approval-card__record" title={label}>{label.length > 90 ? `${label.slice(0, 89)}…` : label}</li>{/each}</ul>
  {/if}

  {#each description.blocks as block, i (i)}
    <p class="smrt-app-shell__muted" id="{uid}-code-{i}">Code for {block.title}</p>
    <!-- svelte-ignore a11y_no_noninteractive_tabindex (keyboard scrolling of long code) -->
    <pre class="smrt-app-shell__code" tabindex="0" aria-labelledby="{uid}-code-{i}" data-smrt-part="code"><code>{block.code}</code></pre>
  {/each}

  <p class="smrt-app-shell__muted" data-smrt-part="description">
    Asked <time datetime={approval.createdAt} title={fullTime(approval.createdAt)}
      >{timeAgo(approval.createdAt)}</time
    >{#if approval.requestedBy}
      {' by '}{authorName(approval.requestedBy, owner)}{/if}{#if !pending && approval.decidedAt}
      · {statusLabel(approval.status).toLowerCase()}
      <time datetime={approval.decidedAt} title={fullTime(approval.decidedAt)}
        >{timeAgo(approval.decidedAt)}</time
      >{#if approval.decidedBy}
        {' by '}{authorName(approval.decidedBy, owner)}{/if}{/if}
  </p>

  {#if pending && description.refusal && ondecide}
    <Button variant="secondary" disabled={busy} aria-label={`Deny: ${approvalHeading(approval)}`} onclick={() => ondecide?.(false)}>Deny</Button>
  {/if}
  {#if failed}<p class="smrt-app-shell__alert smrt-app-shell__alert-error">{failed}</p>{/if}
  {#if approval.status === 'failed' && approval.action?.kind === 'publish-draft'}
    <Button variant="secondary" href="/changes">Review again</Button>
  {/if}
{/snippet}
</AssistantApprovalCard>

<style>
@layer smrt.reset, smrt.structure, smrt.theme;

@layer smrt.structure {
  .smrt-approval-card__record {
    max-width: 100%;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  p {
    margin: var(--smrt-spacing-sm, 0.5rem) 0;
  }
}

@layer smrt.theme {
  .smrt-approval-card__warn {
    font-weight: 600;
  }
}
</style>
