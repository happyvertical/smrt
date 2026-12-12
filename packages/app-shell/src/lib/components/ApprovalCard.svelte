<script lang="ts">
import { Alert } from '@happyvertical/smrt-ui/feedback';
import { useI18n as useShellI18n } from '@happyvertical/smrt-ui/i18n';
import type { OwnerProfile } from '#lib/ui/format.js';
import { M as ShellM } from '../../i18n/messages.js';

const shellI18n = useShellI18n();
const shellT = shellI18n.t;
const { approvalHeading, describeApproval, failureText, statusLabel } =
  $derived(createLocalizedApprovals(shellT, shellI18n.locale));
const { authorName, fullTime, timeAgo } = $derived(
  createLocalizedFormat(shellT, shellI18n.locale),
);

import { AssistantApprovalCard } from '@happyvertical/smrt-chat/svelte';
import { Button } from '@happyvertical/smrt-ui';
import { createLocalizedApprovals } from '#lib/ui/approvals.js';
import { createLocalizedFormat } from '#lib/ui/format.js';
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
  pending: pending && !description.refusal, busy, message, ondecide, busyLabel: shellT(ShellM["app_shell.approval_card.working"]), headingSize: '1.0625rem',
}}>
{#snippet detail()}
  {#each description.lines as line, i (i)}
    <p class:smrt-approval-card__warn={description.destructive && i === description.lines.length - 1}>{line}</p>
  {/each}

  {#if description.keptLabel}<p>{shellT(ShellM["app_shell.approval_card.kept_record"])}</p><p class="smrt-approval-card__record" title={description.keptLabel}>{description.keptLabel.length > 90 ? `${description.keptLabel.slice(0, 89)}…` : description.keptLabel}</p>{/if}
  {#if description.labels?.length}
    <p>{shellT(ShellM["app_shell.approval_card.records_removed"])}</p>
    <ul>{#each description.labels as label}<li class="smrt-approval-card__record" title={label}>{label.length > 90 ? `${label.slice(0, 89)}…` : label}</li>{/each}</ul>
  {/if}

  {#each description.blocks as block, i (i)}
    <p class="smrt-app-shell__muted" id="{uid}-code-{i}">{shellT(ShellM["app_shell.approval_card.code_for"])} {block.title}</p>
    <!-- svelte-ignore a11y_no_noninteractive_tabindex (keyboard scrolling of long code) -->
    <pre class="smrt-app-shell__code" tabindex="0" aria-labelledby="{uid}-code-{i}" data-smrt-part="code"><code>{block.code}</code></pre>
  {/each}

  <p class="smrt-app-shell__muted" data-smrt-part="description">
    {shellT(ShellM["app_shell.approval_card.asked"])} <time datetime={approval.createdAt} title={fullTime(approval.createdAt)}
      >{timeAgo(approval.createdAt)}</time
    >{#if approval.requestedBy}
      {shellT(ShellM['app_shell.attribution.by'])}{authorName(approval.requestedBy, owner)}{/if}{#if !pending && approval.decidedAt}
      · {statusLabel(approval.status).toLowerCase()}
      <time datetime={approval.decidedAt} title={fullTime(approval.decidedAt)}
        >{timeAgo(approval.decidedAt)}</time
      >{#if approval.decidedBy}
        {shellT(ShellM['app_shell.attribution.by'])}{authorName(approval.decidedBy, owner)}{/if}{/if}
  </p>

  {#if pending && description.refusal && ondecide}
    <Button variant="secondary" disabled={busy} aria-label={shellT(ShellM["app_shell.approvalcard.deny_ec3620"], { value1: approvalHeading(approval) })} onclick={() => ondecide?.(false)}>{shellT(ShellM["app_shell.approval_card.deny"])}</Button>
  {/if}
  {#if failed}<Alert variant="error" role={null} class="smrt-app-shell__notice">{failed}</Alert>{/if}
  {#if approval.status === 'failed' && approval.action?.kind === 'publish-draft'}
    <Button variant="secondary" href="/changes">{shellT(ShellM["app_shell.approval_card.review_again"])}</Button>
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
