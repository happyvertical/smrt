<script lang="ts">
import { L } from '../strings.js';
/**
 * ApprovalActions - Status-based action buttons for approval workflow
 * Shows appropriate buttons based on current status
 */

import { useI18n } from '@happyvertical/smrt-ui/i18n';
import { Button } from '@happyvertical/smrt-ui/ui';
import { M } from '../i18n.js';
import type { ApprovalStatus } from '../utils.js';

const i18n = useI18n();
const { t } = i18n;

/** Props for ApprovalActions component */
export interface Props {
  /** Current approval workflow status. */
  status: ApprovalStatus;
  /** Invoked when submitting a draft for approval. */
  onsubmit?: () => void;
  /** Invoked when approving a submitted item. */
  onapprove?: () => void;
  /** Invoked when rejecting a submitted item. */
  onreject?: () => void;
  /** Invoked when editing a draft or rejected item. */
  onedit?: () => void;
  /** Invoked when deleting a draft item. */
  ondelete?: () => void;
  /** Disables buttons and shows loading indicators during processing. */
  loading?: boolean;
  /** Blocks all button interactions. */
  disabled?: boolean;
  /** Arranges buttons horizontally or vertically. */
  layout?: 'horizontal' | 'vertical';
}

let {
  status,
  onsubmit,
  onapprove,
  onreject,
  onedit,
  ondelete,
  loading = false,
  disabled = false,
  layout = 'horizontal',
}: Props = $props();

// Determine which actions are available based on status
const canSubmit = $derived(status === 'draft' && onsubmit);
const canApprove = $derived(status === 'submitted' && onapprove);
const canReject = $derived(status === 'submitted' && onreject);
const canEdit = $derived(
  (status === 'draft' || status === 'rejected') && onedit,
);
const canDelete = $derived(status === 'draft' && ondelete);
</script>

<div class="smrt-approval-actions__root" class:smrt-approval-actions__vertical={layout === 'vertical'} data-smrt-component="ApprovalActions">
  {#if canSubmit}
    <Button variant="primary" onclick={onsubmit} disabled={disabled || loading}>
      {loading ? t(L["projects.ui.submitting"]) : t(L["projects.ui.submit_for_approval"])}
    </Button>
  {/if}

  {#if canApprove}
    <Button variant="primary" onclick={onapprove} disabled={disabled || loading}>
      {loading ? t(L["projects.ui.approving"]) : t(L["projects.ui.approve"])}
    </Button>
  {/if}

  {#if canReject}
    <Button variant="danger" onclick={onreject} disabled={disabled || loading}>
      {t(L["projects.ui.reject"])}
    </Button>
  {/if}

  {#if canEdit}
    <Button variant="secondary" onclick={onedit} disabled={disabled || loading}>
      {t(L["projects.ui.edit"])}
    </Button>
  {/if}

  {#if canDelete}
    <Button variant="danger" onclick={ondelete} disabled={disabled || loading}>
      {t(L["projects.ui.delete"])}
    </Button>
  {/if}

  {#if status === 'approved'}
    <span class="smrt-approval-actions__message smrt-approval-actions__success" data-smrt-part="message">
      {t(M['projects.approval_actions.approved_message'])}
    </span>
  {/if}

  {#if status === 'rejected'}
    <span class="smrt-approval-actions__message smrt-approval-actions__error" data-smrt-part="message">
      {t(M['projects.approval_actions.rejected_message'])}
    </span>
  {/if}
</div>

<style>
@layer smrt.reset, smrt.structure, smrt.theme;
@layer smrt.structure {
  .smrt-approval-actions__root {
    display: flex;
    flex-wrap: wrap;
    gap: 0.75rem;
    align-items: center;
  }
  .smrt-approval-actions__root.smrt-approval-actions__vertical {
    flex-direction: column;
    align-items: stretch;
  }
  .smrt-approval-actions__message {
    padding: 0.5rem 1rem;
  }
}

@layer smrt.theme {
  .smrt-approval-actions__message {
    font-size: var(--smrt-typography-body-medium-size, 0.875rem);
    font-weight: var(--smrt-typography-label-large-weight, 500);
    border-radius: var(--smrt-radius-small);
  }
  .smrt-approval-actions__message.smrt-approval-actions__success {
    background: var(--smrt-color-primary-container);
    color: var(--smrt-color-on-primary-container);
  }
  .smrt-approval-actions__message.smrt-approval-actions__error {
    background: var(--smrt-color-error-container);
    color: var(--smrt-color-on-error-container);
  }
}

</style>
