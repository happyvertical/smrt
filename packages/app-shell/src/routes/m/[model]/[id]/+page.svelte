<script lang="ts">
import { Button } from '@happyvertical/smrt-ui';
import { useI18n } from '@happyvertical/smrt-ui/i18n';
import ContextHelpButton from '#lib/components/ContextHelpButton.svelte';
import RecordForm from '#lib/components/RecordForm.svelte';
import RelatedRecords from '#lib/components/RelatedRecords.svelte';
import TransactionDetail from '#lib/components/TransactionDetail.svelte';
import { can } from '#lib/ui/access.js';
import { ApiError, api } from '#lib/ui/api.js';
import { createLocalizedFields } from '#lib/ui/fields.js';
import { modelHref } from '#lib/ui/menu.js';
import { withRecordReturn } from '#lib/ui/record-return.js';
import { prefilledNewHref, reverseRelations } from '#lib/ui/related.js';
import type { TransactionDocument } from '#lib/ui/transaction-document.js';
import { invalidateAll } from '$app/navigation';
import { M } from '../../../../i18n/messages.js';
import type { PageProps } from './$types';

let { data }: PageProps = $props();

const i18n = useI18n();
const { t } = i18n;
const { recordLabel, singularLabel } = $derived(
  createLocalizedFields(t, i18n.locale),
);
const description = $derived(data.description);
const info = $derived(description?.models[data.model]);
const modelLabel = $derived(info?.label ?? data.model);
const transaction = $derived(data.transaction);
const canPrint = $derived(
  description?.mode === 'live' && transaction?.printable === true,
);
const posting = $derived(description?.salePosting);
const showSaleStatus = $derived(posting?.sale.model === data.model);
const locked = $derived(
  data.saleLocked ||
    data.documentLocked ||
    data.lineLocked ||
    transaction?.postingState === 'posted' ||
    transaction?.postingState === 'historical',
);
const canPost = $derived(
  showSaleStatus &&
    !locked &&
    description?.mode === 'live' &&
    !description.staff,
);
const canIssue = $derived(
  description?.mode === 'live' &&
    !description.staff &&
    !locked &&
    (transaction?.kind === 'invoice' ||
      transaction?.kind === 'purchase-order') &&
    transaction.header.status?.toLowerCase() === 'draft',
);
const canReviewLegacyNumber = $derived(
  description?.mode === 'live' &&
    !description.staff &&
    !transaction?.issued &&
    (transaction?.kind === 'invoice' ||
      transaction?.kind === 'purchase-order') &&
    Boolean(
      transaction.header.reference &&
        transaction.header.date &&
        transaction.header.status,
    ) &&
    transaction.header.status?.toLowerCase() !== 'draft',
);
const lineRelation = $derived(
  transaction?.lineRelationKey && description
    ? reverseRelations(description.models, data.model).find(
        ({ key }) => key === transaction.lineRelationKey,
      )
    : undefined,
);
const addLineHref = $derived(
  lineRelation &&
    description &&
    !locked &&
    can(description, lineRelation.model, 'create') &&
    data.editableLineRelations?.includes(lineRelation.key)
    ? withRecordReturn(
        prefilledNewHref(
          lineRelation.model,
          lineRelation.field,
          data.record.id,
        ),
        data.parentHref,
      )
    : undefined,
);
const baseHref = $derived(modelHref(data.model));
const listHref = $derived(data.returnTo ?? baseHref);
const backLabel = $derived(data.parentOrigin?.label ?? modelLabel);
const recordHref = $derived(
  `${baseHref}/${encodeURIComponent(data.record.id)}`,
);
function printHref(draft = false) {
  const href = `${recordHref}/print${draft ? '?draft=invoice' : ''}`;
  return listHref === baseHref ? href : withRecordReturn(href, listHref);
}
const productTitle = $derived(
  posting?.line.model === data.model
    ? data.referenceLinks?.[posting.line.product]?.label
    : undefined,
);
const title = $derived(
  transaction?.header.counterparty ??
    transaction?.title ??
    productTitle ??
    (info ? recordLabel(info, data.record) : data.model),
);
const printLabels = {
  sale: M['app_shell.transaction_detail.open_sale'],
  order: M['app_shell.transaction_detail.open_order'],
  invoice: M['app_shell.transaction_detail.open_invoice'],
  'purchase-order': M['app_shell.transaction_detail.open_purchase_order'],
} satisfies Record<TransactionDocument['kind'], string>;
let busy = $state(false);
let problem = $state('');
let reviewChanges = $state(false);

async function postSavedSale() {
  busy = true;
  problem = '';
  reviewChanges = false;
  try {
    await api(`/api/shell/sales/${encodeURIComponent(data.record.id)}/post`, {
      method: 'POST',
      target: null,
    });
    await invalidateAll();
  } catch (error) {
    reviewChanges =
      error instanceof ApiError && error.code === 'changes_waiting';
    problem = reviewChanges
      ? t(M['app_shell.sale.changes_waiting'])
      : error instanceof ApiError
        ? error.message
        : t(M['app_shell.sale.retry']);
  } finally {
    busy = false;
  }
}
</script>

<svelte:head><title>{title}</title></svelte:head>

{#snippet postProblem()}
  {#if problem}
    <p role="alert" class="smrt-app-shell__alert smrt-app-shell__alert-error">
      {problem}
      {#if reviewChanges}
        <a class="smrt-app-shell__link" href="/changes">{t(M['app_shell.sale.review_changes'])}</a>
      {/if}
    </p>
  {/if}
{/snippet}

{#snippet postSale()}
  <Button type="button" disabled={busy} onclick={postSavedSale}>
    {busy ? t(M['app_shell.sale.posting']) : t(M['app_shell.sale.post'])}
  </Button>
{/snippet}

{#if description && info}
  <div class="smrt-app-shell__page">
    {#snippet genericHeading()}
      <header class="smrt-app-shell__head">
        <div>
          <div class="smrt-app-shell__heading-label"><h1>{title}</h1><ContextHelpButton /></div>
          <p class="smrt-app-shell__sub">{singularLabel(modelLabel)}</p>
        </div>
      </header>
    {/snippet}
    {#snippet transactionHeading()}
      <header class="smrt-app-shell__head"><div class="smrt-app-shell__heading-label"><h1>{title}</h1><ContextHelpButton /></div></header>
    {/snippet}
    {#snippet transactionActions()}
      {#if transaction && canPrint && transaction.kind === 'sale' && !description?.staff && transaction.postingState !== 'draft'}
        <Button href={printHref(true)} data-sveltekit-reload>{t(M['app_shell.transaction_detail.prepare_invoice'])}</Button>
      {/if}
      {#if transaction && canPrint}
        {@const label = t(printLabels[transaction.kind])}
        <a class="smrt-app-shell__btn smrt-app-shell__detail-print" href={printHref()} aria-label={label} title={label} data-sveltekit-reload>
          <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
            <path d="M6 9V3h12v6M6 18H4a2 2 0 0 1-2-2v-5a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2v5a2 2 0 0 1-2 2h-2M6 14h12v7H6zM7 12h.01" />
          </svg>
        </a>
      {/if}
      {#if canIssue}
        <Button href="{recordHref}/issue" data-sveltekit-reload>
          {t(transaction?.kind === 'invoice'
            ? M['app_shell.transaction_issue.invoice']
            : M['app_shell.transaction_issue.purchase_order'])}
        </Button>
      {/if}
      {#if canReviewLegacyNumber}
        <a class="smrt-app-shell__btn" href="{recordHref}/legacy-number" data-sveltekit-reload>
          {t(M['app_shell.legacy_number.title'])}
        </a>
      {/if}
      {#if canPost}{@render postSale()}{/if}
    {/snippet}
    {#snippet transactionDetails()}
      {#if transaction}
        <TransactionDetail
          {transaction}
          {addLineHref}
          actions={canPrint || canPost || canIssue || canReviewLegacyNumber ? transactionActions : undefined}
        />
        {@render postProblem()}
      {/if}
    {/snippet}
    <a class="smrt-app-shell__link smrt-app-shell__transaction-back" href={data.parentOrigin?.href ?? listHref} aria-label={t(M['app_shell.transaction_detail.back'], { model: backLabel })}>
      <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m15 18-6-6 6-6" /></svg>
      {backLabel}
    </a>
    {#if !transaction}{@render genericHeading()}{/if}
    <RecordForm
      model={data.model}
      {description}
      dictationOwner={data.recordDictationScope}
      record={data.record}
      references={data.references}
      referenceLinks={data.referenceLinks}
      {locked}
      listHref={data.parentOrigin?.href ?? listHref}
      listBackLabel={null}
      readDetails={transaction ? transactionDetails : undefined}
      editHeading={transaction ? transactionHeading : undefined}
    />
    <RelatedRecords
      model={data.model}
      {description}
      record={data.record}
      related={data.related}
      references={data.relatedReferences}
      excludedRelationKey={transaction?.lineRelationKey}
      parentEntryOnlyModels={data.transactionLineModels}
      internalWorkbookSourceModels={data.internalWorkbookSourceModels}
      editableLineRelations={data.editableLineRelations}
      parentHref={data.parentHref}
      lockedRelation={showSaleStatus && locked && posting
        ? { model: posting.line.model, field: posting.line.sale } : undefined}
    />
    {#if !transaction}
      {#if showSaleStatus && locked}
        <p role="status">{t(M['app_shell.sale.posted'])}</p>
      {:else if canPost}
        {@render postProblem()}
        {@render postSale()}
      {/if}
    {/if}
  </div>
{/if}

<style>
@layer smrt.reset, smrt.structure, smrt.theme;

@layer smrt.structure {
  .smrt-app-shell__transaction-back {
    display: inline-flex;
    align-items: center;
    gap: var(--smrt-spacing-xs, 0.25rem);
    min-block-size: max(1.5rem, var(--smrt-control-target-min, 0rem));
    padding-inline: var(--smrt-spacing-xs, 0.25rem) var(--smrt-spacing-sm, 0.5rem);
    margin-block-end: var(--smrt-spacing-sm, 0.5rem);
  }
  .smrt-app-shell__detail-print {
    padding-inline: var(--smrt-spacing-sm, 0.5rem);
  }
}
@layer smrt.theme {
  .smrt-app-shell__transaction-back {
    color: var(--smrt-color-on-surface-variant);
    text-decoration: none;
    font-weight: var(--smrt-typography-weight-semibold);
    border-radius: var(--smrt-control-radius);
  }
  .smrt-app-shell__transaction-back:hover {
    background: var(--smrt-surface-control);
    color: var(--smrt-color-on-surface);
  }
}
</style>
