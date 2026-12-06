<script lang="ts">
import { useI18n } from '@happyvertical/smrt-ui/i18n';
import { M as B, localizeStatus } from '../../i18n/component-messages.js';

const i18n = useI18n();
const { t } = i18n;

/** Props-only seller, advertiser registration and discount review surface. */
import { Form, FormGroup, Textarea } from '@happyvertical/smrt-ui/forms';
import { Button } from '@happyvertical/smrt-ui/ui';
import { formatCents } from '../format.js';
import type { SellerGovernanceAction, SellerGovernanceView } from '../types.js';
export interface Props {
  /** Host-authorized seller, advertiser lease and exact quote revision to display. */
  view: SellerGovernanceView;
  /** Prevents submitting another action while the host processes a request. */
  busy?: boolean;
  /** Sends an action intent to the host, which must authorize it through the service. */
  onAction?: (action: SellerGovernanceAction) => void;
}
let { view, busy = false, onAction }: Props = $props();
let reason = $state('');
function act(action: SellerGovernanceAction['action']) {
  onAction?.({
    action,
    quoteId: view.quote?.quoteId,
    revision: view.quote?.revision,
    requestId: view.quote?.approval?.requestId,
    leaseId: view.lease?.leaseId,
    reason: reason.trim(),
  });
}
</script>

<section data-smrt-component="SellerGovernancePanel" aria-label={t(B["sales.seller_governance_panel.seller_governance"])}>
  <h3>{view.sellerLabel}</h3>
  <p>{view.authorized ? t(B["sales.seller_governance_panel.authorized_seller"]) : t(B["sales.seller_governance_panel.seller_authorization_required"])}</p>
  <h4>{view.advertiserLabel}</h4>
  {#if view.lease}
    <p>{t(B["sales.seller_governance_panel.registration"])} {view.lease.released ? t(B["sales.seller_governance_panel.released"]) : t(B["sales.seller_governance_panel.expires"])} {new Date(view.lease.expiresAtMs).toISOString()}</p>
    <Button disabled={busy || !view.authorized} onclick={() => act('renew')}>{t(B["sales.seller_governance_panel.renew_registration"])}</Button>
    <Button disabled={busy || !view.authorized} onclick={() => act('release')}>{t(B["sales.seller_governance_panel.release_registration"])}</Button>
  {:else}
    <Button disabled={busy || !view.authorized} onclick={() => act('acquire')}>{t(B["sales.seller_governance_panel.register_advertiser"])}</Button>
  {/if}
  {#if view.quote}
    <p>{t(B["sales.seller_governance_panel.quote_revision"])} {view.quote.revision}: {formatCents(view.quote.totalCents, view.quote.currency, i18n.locale)} ({localizeStatus(view.quote.status,t)})</p>
    <p>{t(B["sales.seller_governance_panel.discount_review"])} {view.quote.approval ? localizeStatus(view.quote.approval.status,t) : t(B["sales.seller_governance_panel.not_requested"])}</p>
    {#if !view.quote.approval && view.quote.status === 'draft'}
      <Button disabled={busy || !view.authorized} onclick={() => act('request')}>{t(B["sales.seller_governance_panel.request_discount_approval"])}</Button>
    {/if}
    {#if view.canReview && view.quote.approval}
      <Form onsubmit={() => {}}>
        <FormGroup label={t(B["sales.seller_governance_panel.review_reason"])} required>
          <Textarea name="discountReviewReason" value={reason} oninput={(event) => { reason = event.currentTarget.value; }} />
        </FormGroup>
        {#if view.quote.approval.status === 'pending'}
          <Button disabled={busy || !reason.trim()} onclick={() => act('approve')}>{t(B["sales.seller_governance_panel.approve"])}</Button>
          <Button disabled={busy || !reason.trim()} onclick={() => act('reject')}>{t(B["sales.seller_governance_panel.reject"])}</Button>
        {:else if view.quote.approval.status === 'approved'}
          <Button disabled={busy || !reason.trim()} onclick={() => act('revoke')}>{t(B["sales.seller_governance_panel.revoke_approval"])}</Button>
        {/if}
      </Form>
    {/if}
    {#if view.quote.status === 'draft'}
      <Button disabled={busy || !view.authorized} onclick={() => act('issue')}>{t(B["sales.seller_governance_panel.issue_quote"])}</Button>
    {:else if view.quote.status === 'issued'}
      <Button disabled={busy || !view.authorized} onclick={() => act('sign')}>{t(B["sales.seller_governance_panel.authorize_signing"])}</Button>
    {/if}
  {/if}
</section>
