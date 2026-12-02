<script lang="ts">
import { useI18n } from '@happyvertical/smrt-ui/i18n';
import {
  M as B,
  localizeStatus,
  localizeTerm,
} from '../../i18n/component-messages.js';

const i18n = useI18n();
const { t } = i18n;

/**
 * PayoutBatchReview — operator settlement approvals (#1933).
 *
 * One card per payout batch with actions gated by the batch status
 * (`pending → approved → processing → completed | failed`, plus the
 * terminal decline `rejected` from pending/approved): approve, reject
 * (requires a reason), start processing, complete (requires a payment
 * reference), and mark failed (requires a reason). The gating mirrors the
 * CommissionPayout transition guard via the pure `payoutActionsFor`
 * helper.
 */
import { FormGroup, Input } from '@happyvertical/smrt-ui/forms';
import { Badge, Button, Card } from '@happyvertical/smrt-ui/ui';
import { formatCents, formatDate } from '../format.js';
import type { PayoutBatchReviewItemView } from '../types.js';
import { payoutActionsFor, payoutStatusBadgeVariant } from '../types.js';

export interface Props {
  /** Payout batches under operator review. */
  payouts?: PayoutBatchReviewItemView[];
  /** Disable actions while a mutation is in flight. */
  busy?: boolean;
  /** BCP 47 locale for money/date formatting. */
  locale?: string;
  /** Approve a pending batch. */
  onApprove?: (payoutId: string) => void;
  /** Move an approved batch into processing. */
  onMarkProcessing?: (payoutId: string) => void;
  /** Complete a processing batch with the settlement payment reference. */
  onComplete?: (payoutId: string, paymentReference: string) => void;
  /** Mark an approved/processing batch failed with a reason. */
  onFail?: (payoutId: string, reason: string) => void;
  /**
   * Reject a pending/approved batch with a reason (terminal decline —
   * the service releases the batch's membership for a future batch).
   */
  onReject?: (payoutId: string, reason: string) => void;
}

let {
  payouts = [],
  busy = false,
  locale,
  onApprove,
  onMarkProcessing,
  onComplete,
  onFail,
  onReject,
}: Props = $props();

// Per-payout drafts.
let referenceDrafts = $state<Record<string, string>>({});
let failReasonDrafts = $state<Record<string, string>>({});
let rejectReasonDrafts = $state<Record<string, string>>({});

function setReference(payoutId: string, value: string) {
  referenceDrafts = { ...referenceDrafts, [payoutId]: value };
}

function setFailReason(payoutId: string, value: string) {
  failReasonDrafts = { ...failReasonDrafts, [payoutId]: value };
}

function setRejectReason(payoutId: string, value: string) {
  rejectReasonDrafts = { ...rejectReasonDrafts, [payoutId]: value };
}

function complete(payoutId: string) {
  const reference = (referenceDrafts[payoutId] ?? '').trim();
  if (reference !== '') onComplete?.(payoutId, reference);
}

function fail(payoutId: string) {
  const reason = (failReasonDrafts[payoutId] ?? '').trim();
  if (reason !== '') onFail?.(payoutId, reason);
}

function reject(payoutId: string) {
  const reason = (rejectReasonDrafts[payoutId] ?? '').trim();
  if (reason !== '') onReject?.(payoutId, reason);
}

function methodLabel(method: string): string {
  return localizeTerm(method, t);
}
</script>

<section class="smrt-payout-batch-review__root" data-smrt-component="PayoutBatchReview">
  {#if payouts.length === 0}
    <p class="smrt-payout-batch-review__empty" data-smrt-part="empty">{t(B["sales.payout_batch_review.no_payout_batches_to_review"])}</p>
  {:else}
    {#each payouts as payout (payout.id)}
      {@const actions = payoutActionsFor(payout.status)}
      <Card variant="outlined">
        <div class="smrt-payout-batch-review__header" data-smrt-part="header">
          <span class="smrt-payout-batch-review__earner" data-smrt-part="author">{payout.earnerName ?? t(B["sales.payout_batch_review.earner"])}</span>
          <Badge variant={payoutStatusBadgeVariant(payout.status)} size="sm">
            {localizeStatus(payout.status, t)}
          </Badge>
        </div>

        <dl class="smrt-payout-batch-review__facts" data-smrt-part="meta">
          <div class="smrt-payout-batch-review__fact" data-smrt-part="item">
            <dt>{t(B["sales.payout_batch_review.period"])}</dt>
            <dd>
              {formatDate(payout.periodStart, locale ?? i18n.locale)} – {formatDate(payout.periodEnd, locale ?? i18n.locale)}
            </dd>
          </div>
          <div class="smrt-payout-batch-review__fact" data-smrt-part="item">
            <dt>{t(B["sales.payout_batch_review.method"])}</dt>
            <dd>{methodLabel(payout.payoutMethod)}</dd>
          </div>
          <div class="smrt-payout-batch-review__fact" data-smrt-part="item">
            <dt>{t(B["sales.payout_batch_review.commissions"])}</dt>
            <dd>{formatCents(payout.commissionTotalCents, payout.currency, locale ?? i18n.locale)}</dd>
          </div>
          <div class="smrt-payout-batch-review__fact" data-smrt-part="item">
            <dt>{t(B["sales.payout_batch_review.adjustments"])}</dt>
            <dd class:smrt-payout-batch-review__negative={payout.adjustmentTotalCents < 0} data-smrt-part="value">
              {formatCents(payout.adjustmentTotalCents, payout.currency, locale ?? i18n.locale)}
            </dd>
          </div>
          <div class="smrt-payout-batch-review__fact smrt-payout-batch-review__fact--net" data-smrt-part="item">
            <dt>{t(B["sales.payout_batch_review.net"])}</dt>
            <dd class:smrt-payout-batch-review__negative={payout.totalAmountCents < 0} data-smrt-part="value">
              {formatCents(payout.totalAmountCents, payout.currency, locale ?? i18n.locale)}
            </dd>
          </div>
        </dl>

        {#if payout.status === 'completed' && payout.paymentReference}
          <p class="smrt-payout-batch-review__settled" data-smrt-part="message">
            {t(B["sales.payout_batch_review.settled_with_reference"])} <code>{payout.paymentReference}</code>
            {#if payout.paidAt}
              {t(B["sales.payout_batch_review.on"])} {formatDate(payout.paidAt, locale ?? i18n.locale)}
            {/if}
          </p>
        {/if}

        {#if (payout.status === 'failed' || payout.status === 'rejected') && payout.notes}
          <p class="smrt-payout-batch-review__failed-note" data-smrt-part="error">{payout.notes}</p>
        {/if}

        {#if actions.canApprove && onApprove}
          <div class="smrt-payout-batch-review__actions" data-smrt-part="actions">
            <Button
              variant="primary"
              size="sm"
              disabled={busy}
              onclick={() => onApprove?.(payout.id)}
            >
              {t(B["sales.payout_batch_review.approve"])}
            </Button>
          </div>
        {/if}

        {#if actions.canMarkProcessing && onMarkProcessing}
          <div class="smrt-payout-batch-review__actions" data-smrt-part="actions">
            <Button
              variant="secondary"
              size="sm"
              disabled={busy}
              onclick={() => onMarkProcessing?.(payout.id)}
            >
              {t(B["sales.payout_batch_review.start_processing"])}
            </Button>
          </div>
        {/if}

        {#if actions.canComplete && onComplete}
          <div class="smrt-payout-batch-review__actions smrt-payout-batch-review__actions--form" data-smrt-part="actions">
            <FormGroup
              label={t(B["sales.payout_batch_review.payment_reference"])}
              required
              hint={t(B["sales.payout_batch_review.bank_provider_reference_recorded_on_the_completed_batch"])}
            >
              <Input
                value={referenceDrafts[payout.id] ?? ''}
                disabled={busy}
                oninput={(event) =>
                  setReference(
                    payout.id,
                    (event.currentTarget as HTMLInputElement).value,
                  )}
              />
            </FormGroup>
            <Button
              variant="primary"
              size="sm"
              disabled={busy || (referenceDrafts[payout.id] ?? '').trim() === ''}
              onclick={() => complete(payout.id)}
            >
              {t(B["sales.payout_batch_review.complete"])}
            </Button>
          </div>
        {/if}

        {#if actions.canFail && onFail}
          <div class="smrt-payout-batch-review__actions smrt-payout-batch-review__actions--form" data-smrt-part="actions">
            <FormGroup label={t(B["sales.payout_batch_review.failure_reason"])} required>
              <Input
                value={failReasonDrafts[payout.id] ?? ''}
                disabled={busy}
                oninput={(event) =>
                  setFailReason(
                    payout.id,
                    (event.currentTarget as HTMLInputElement).value,
                  )}
              />
            </FormGroup>
            <Button
              variant="danger"
              size="sm"
              disabled={busy || (failReasonDrafts[payout.id] ?? '').trim() === ''}
              onclick={() => fail(payout.id)}
            >
              {t(B["sales.payout_batch_review.mark_failed"])}
            </Button>
          </div>
        {/if}

        {#if actions.canReject && onReject}
          <div class="smrt-payout-batch-review__actions smrt-payout-batch-review__actions--form" data-smrt-part="actions">
            <FormGroup
              label={t(B["sales.payout_batch_review.rejection_reason"])}
              required
              hint={t(B["sales.payout_batch_review.terminal_decline_the_batch_s_rows_return_to_unsettled_for_a_futur"])}
            >
              <Input
                value={rejectReasonDrafts[payout.id] ?? ''}
                disabled={busy}
                oninput={(event) =>
                  setRejectReason(
                    payout.id,
                    (event.currentTarget as HTMLInputElement).value,
                  )}
              />
            </FormGroup>
            <Button
              variant="danger"
              size="sm"
              disabled={busy ||
                (rejectReasonDrafts[payout.id] ?? '').trim() === ''}
              onclick={() => reject(payout.id)}
            >
              {t(B["sales.payout_batch_review.reject"])}
            </Button>
          </div>
        {/if}
      </Card>
    {/each}
  {/if}
</section>

<style>
@layer smrt.reset, smrt.structure, smrt.theme;
@layer smrt.structure {
  .smrt-payout-batch-review__root {
    display: flex;
    flex-direction: column;
    gap: var(--smrt-spacing-4, 1rem);
  }
  .smrt-payout-batch-review__empty {
    margin: 0;
  }
  .smrt-payout-batch-review__header {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: var(--smrt-spacing-2, 0.5rem);
    margin-bottom: var(--smrt-spacing-2, 0.5rem);
  }
  .smrt-payout-batch-review__facts {
    display: flex;
    flex-wrap: wrap;
    gap: var(--smrt-spacing-4, 1rem);
    margin: 0 0 var(--smrt-spacing-2, 0.5rem);
  }
  .smrt-payout-batch-review__fact dd {
    margin: 0;
  }
  .smrt-payout-batch-review__settled {
    margin: 0 0 var(--smrt-spacing-2, 0.5rem);
  }
  .smrt-payout-batch-review__failed-note {
    margin: 0 0 var(--smrt-spacing-2, 0.5rem);
  }
  .smrt-payout-batch-review__actions {
    display: flex;
    align-items: flex-end;
    gap: var(--smrt-spacing-2, 0.5rem);
    margin-top: var(--smrt-spacing-2, 0.5rem);
  }
  .smrt-payout-batch-review__actions--form :global([data-smrt-component="FormGroup"]) {
    margin-bottom: 0;
    flex: 1 1 14rem;
  }
}

@layer smrt.theme {
  .smrt-payout-batch-review__empty {
    color: var(--smrt-color-on-surface-variant);
    font-style: italic;
  }
  .smrt-payout-batch-review__earner {
    font-weight: var(--smrt-typography-weight-semibold, 600);
  }
  .smrt-payout-batch-review__fact dt {
    color: var(--smrt-color-on-surface-variant);
    font-size: var(--smrt-typography-label-medium-size, 0.75rem);
    text-transform: uppercase;
    letter-spacing: 0.04em;
  }
  .smrt-payout-batch-review__fact--net dd {
    font-weight: var(--smrt-typography-weight-bold, 700);
  }
  .smrt-payout-batch-review__negative {
    color: var(--smrt-color-error);
  }
  .smrt-payout-batch-review__failed-note {
    color: var(--smrt-color-error);
  }
  code {
    font-family: var(--smrt-font-family-mono, ui-monospace, monospace);
    font-size: var(--smrt-typography-body-small-size, 0.8125rem);
  }
}

</style>
