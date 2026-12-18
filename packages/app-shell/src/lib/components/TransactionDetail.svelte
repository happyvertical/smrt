<script lang="ts">
import { useI18n } from '@happyvertical/smrt-ui/i18n';
import type { Snippet } from 'svelte';
import ContextHelpButton from '#lib/components/ContextHelpButton.svelte';
import type { TransactionDocument } from '#lib/ui/transaction-document.js';
import { formatTransactionMoney } from '#lib/ui/transaction-print.js';
import { M } from '../../i18n/messages.js';

interface Props {
  transaction: TransactionDocument;
  actions?: Snippet;
  addLineHref?: string;
}

let { transaction, actions, addLineHref }: Props = $props();
const i18n = useI18n();
const { t } = i18n;
const itemsHeading = $props.id();

const header = $derived(transaction.header);
const heading = $derived(header.counterparty ?? transaction.title);
const reference = $derived(header.reference ?? transaction.title);
// Workbook history names its unnumbered records "Sale N"; keep any
// explicitly mapped document reference verbatim.
const referenceCaption = $derived(
  transaction.archived && !header.reference
    ? reference.replace(/^Sale ([0-9]+)$/, '#$1')
    : reference,
);
const dateFormat = $derived(
  new Intl.DateTimeFormat(i18n.locale, {
    timeZone: 'UTC',
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  }),
);
const status = $derived(
  transaction.postingState === 'draft'
    ? t(M['app_shell.transaction_detail.draft_sale'])
    : transaction.postingState
      ? t(M['app_shell.sale.posted'])
      : header.status,
);
const totals = $derived(transaction.totals);
const displaySubtotal = $derived(
  totals.subtotal &&
    (!totals.total ||
      totals.subtotal.amountMinor !== totals.total.amountMinor ||
      totals.subtotal.currency !== totals.total.currency ||
      totals.subtotal.scale !== totals.total.scale ||
      totals.tax ||
      totals.discount),
);
const numberFormat = $derived(
  new Intl.NumberFormat(i18n.locale, { maximumFractionDigits: 20 }),
);

type Amount = TransactionDocument['totals']['total'];

function lineMoney(value: Amount) {
  if (!value) return '—';
  return formatTransactionMoney(
    value,
    i18n.locale,
    value.currency === (totals.total ?? totals.subtotal)?.currency
      ? 'symbol'
      : 'code',
  );
}

function quantity(value: number | undefined) {
  return value === undefined ? '—' : numberFormat.format(value);
}
</script>

{#snippet quietMeta(short: string, full: string)}
  <span title={full}>
    <span aria-hidden="true">{short}</span>
    <span class="smrt-app-shell__sr-only">{full}</span>
  </span>
{/snippet}

<header class="smrt-app-shell__head smrt-app-shell__transaction-header">
  <div class="smrt-app-shell__transaction-identity">
    <div class="smrt-app-shell__heading-label"><h1>{heading}</h1><ContextHelpButton /></div>
    {#if reference !== heading || header.date || status || transaction.archived}
      <div class="smrt-app-shell__transaction-meta">
        {#if reference !== heading}<span>{referenceCaption}</span>{/if}
        {#if header.date}<time datetime={header.date}>{dateFormat.format(new Date(header.date))}</time>{/if}
        {#if status}
          {#if transaction.postingState === 'posted' || transaction.postingState === 'historical'}
            {@render quietMeta(t(M['app_shell.transaction_detail.meta_posted']), status)}
          {:else}<span>{status}</span>{/if}
        {/if}
        {#if transaction.archived}
          {@render quietMeta(t(M['app_shell.transaction_detail.meta_imported']), t(M['app_shell.transaction_detail.archived_sale']))}
        {/if}
      </div>
    {/if}
  </div>
  {#if actions}<div class="smrt-app-shell__actions">{@render actions()}</div>{/if}
</header>

{#if header.organization || header.organizationAddress || header.counterpartyAddress || header.dueDate || header.terms}
  <dl class="smrt-app-shell__transaction-facts">
    {#if header.organization || header.organizationAddress}
      <div>
        <dt>{t(M['app_shell.transaction_detail.organization'])}</dt>
        <dd>
          {#if header.organization}<div>{header.organization}</div>{/if}
          {#if header.organizationAddress}<div class="smrt-app-shell__transaction-address">{header.organizationAddress}</div>{/if}
        </dd>
      </div>
    {/if}
    {#if header.counterpartyAddress}
      <div>
        <dt>{t(M['app_shell.transaction_detail.address'])}</dt>
        <dd class="smrt-app-shell__transaction-address">{header.counterpartyAddress}</dd>
      </div>
    {/if}
    {#if header.dueDate}
      <div>
        <dt>{t(M['app_shell.transaction_detail.due_date'])}</dt>
        <dd><time datetime={header.dueDate}>{dateFormat.format(new Date(header.dueDate))}</time></dd>
      </div>
    {/if}
    {#if header.terms}
      <div>
        <dt>{t(M['app_shell.transaction_detail.terms'])}</dt>
        <dd>{header.terms}</dd>
      </div>
    {/if}
  </dl>
{/if}

{#snippet totalRow(label: string, value: Amount, primary = false)}
  <div class:smrt-app-shell__transaction-primary={primary}>
    <dt>{label}</dt>
    <dd>{value ? formatTransactionMoney(value, i18n.locale, 'symbol') : '—'}</dd>
  </div>
{/snippet}

<section class="smrt-app-shell__card smrt-app-shell__transaction-card" aria-labelledby={itemsHeading}>
  <header class="smrt-app-shell__transaction-items" class:smrt-app-shell__sr-only={!addLineHref && transaction.lines.length > 0}>
    <h2 id={itemsHeading}>{t(M['app_shell.transaction_detail.items'])}</h2>
    {#if addLineHref}
      <a class="smrt-app-shell__btn smrt-app-shell__btn-small" href={addLineHref}>{t(M['app_shell.sale.add_item'])}</a>
    {/if}
  </header>
  {#if transaction.lines.length > 0}
    <div class="smrt-app-shell__transaction-table">
      <table class="smrt-app-shell__transaction-lines" aria-labelledby={itemsHeading}>
        <thead>
          <tr>
            <th scope="col">{t(M['app_shell.transaction_detail.item_unit'])}</th>
            <th scope="col" class="smrt-app-shell__transaction-number">{t(M['app_shell.transaction_detail.quantity'])}</th>
            <th scope="col" class="smrt-app-shell__transaction-number">{t(M['app_shell.transaction_detail.unit_price'])}</th>
            <th scope="col" class="smrt-app-shell__transaction-number">{t(M['app_shell.transaction_detail.amount'])}</th>
          </tr>
        </thead>
        <tbody>
          {#each transaction.lines as line, index (line.id)}
            {@const subject = line.subject ?? t(M['app_shell.sale.line'], { number: numberFormat.format(index + 1) })}
            <tr>
              <th scope="row" class="smrt-app-shell__transaction-subject">
                <div class="smrt-app-shell__transaction-line-links">
                  <div>
                    {#if line.productHref}
                      <a class="smrt-app-shell__link smrt-app-shell__transaction-product" href={line.productHref} title={t(M['app_shell.transaction_detail.product_for'], { item: subject })}>{subject}</a>
                    {:else}
                      <strong>{subject}</strong>
                    {/if}
                    {#if line.unit}<small>{line.unit}</small>{/if}
                  </div>
                  {#if line.lineHref}
                    {@const label = t(M['app_shell.transaction_detail.line_for'], { item: subject })}
                    <a class="smrt-app-shell__link smrt-app-shell__transaction-line" href={line.lineHref} aria-label={label} title={label}>
                      <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m9 18 6-6-6-6" /></svg>
                    </a>
                  {/if}
                </div>
              </th>
              <td class="smrt-app-shell__transaction-number">{quantity(line.quantity)}</td>
              <td class="smrt-app-shell__transaction-number">{lineMoney(line.unitPrice)}</td>
              <td class="smrt-app-shell__transaction-number">{lineMoney(line.amount)}</td>
            </tr>
          {/each}
        </tbody>
      </table>
    </div>
  {/if}
  {#if transaction.issues.includes('lines-unavailable')}
    <p class="smrt-app-shell__muted">{t(M['app_shell.transaction_detail.lines_unavailable'])}</p>
  {:else if transaction.issues.includes('too-many-lines')}
    <p class="smrt-app-shell__muted">{t(M['app_shell.transaction_detail.too_many_lines'])}</p>
  {:else if transaction.lines.length === 0}
    <p class="smrt-app-shell__muted">{t(M['app_shell.transaction_detail.no_items'])}</p>
  {/if}
  <dl class="smrt-app-shell__transaction-totals">
    {#if displaySubtotal}{@render totalRow(t(M['app_shell.transaction_detail.subtotal']), totals.subtotal)}{/if}
    {#if totals.discount}{@render totalRow(t(M['app_shell.transaction_detail.discount']), totals.discount)}{/if}
    {#if totals.tax}{@render totalRow(t(M['app_shell.transaction_detail.tax']), totals.tax)}{/if}
    {@render totalRow(t(transaction.kind === 'sale' ? M['app_shell.sale.total'] : M['app_shell.transaction_detail.total']), totals.total, true)}
  </dl>
  {#if transaction.issues.includes('totals-mismatch')}
    <p class="smrt-app-shell__transaction-note">{t(M['app_shell.transaction_detail.totals_mismatch'])}</p>
  {/if}
</section>

<style>
@layer smrt.reset, smrt.structure, smrt.theme;

@layer smrt.structure {
  .smrt-app-shell__transaction-header {
    margin-block: var(--smrt-spacing-sm, 0.5rem) var(--smrt-spacing-lg, 1rem);
  }
  .smrt-app-shell__transaction-identity {
    min-inline-size: 0;
    flex: 1 1 18rem;
  }
  .smrt-app-shell__transaction-meta {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: var(--smrt-spacing-sm, 0.5rem);
    margin-block-start: var(--smrt-spacing-xs, 0.25rem);
  }
  .smrt-app-shell__transaction-meta > :not(:first-child) {
    padding-inline-start: var(--smrt-spacing-sm, 0.5rem);
  }
  .smrt-app-shell__transaction-facts {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(min(100%, 12rem), 1fr));
    gap: var(--smrt-spacing-md, 0.75rem);
    margin: 0 0 var(--smrt-spacing-lg, 1rem);
  }
  .smrt-app-shell__transaction-facts dd {
    margin: 0;
  }
  .smrt-app-shell__transaction-address {
    white-space: pre-line;
  }
  .smrt-app-shell__transaction-card {
    --smrt-transaction-cell-space: clamp(0.25rem, 1vw, var(--smrt-spacing-md, 0.75rem));
    padding: clamp(var(--smrt-spacing-sm, 0.5rem), 2.5vw, var(--smrt-spacing-xl, 1.5rem));
    margin-block-end: var(--smrt-spacing-md, 0.75rem);
  }
  .smrt-app-shell__transaction-items {
    display: flex;
    flex-wrap: wrap;
    justify-content: space-between;
    align-items: center;
    gap: var(--smrt-spacing-sm, 0.5rem);
    margin-block-end: var(--smrt-spacing-sm, 0.5rem);
  }
  .smrt-app-shell__transaction-items h2 {
    margin: 0;
  }
  .smrt-app-shell__transaction-table {
    overflow-x: auto;
  }
  .smrt-app-shell__transaction-lines {
    width: 100%;
  }
  .smrt-app-shell__transaction-lines :is(th, td) {
    padding: var(--smrt-spacing-sm, 0.5rem) var(--smrt-transaction-cell-space);
  }
  .smrt-app-shell__transaction-lines td.smrt-app-shell__transaction-number {
    white-space: nowrap;
  }
  .smrt-app-shell__transaction-subject {
    width: 43%;
  }
  .smrt-app-shell__transaction-subject small {
    display: block;
  }
  .smrt-app-shell__transaction-line-links {
    display: flex;
    align-items: center;
    gap: var(--smrt-spacing-xs, 0.25rem);
  }
  .smrt-app-shell__transaction-product {
    display: inline-flex;
    align-items: center;
    min-block-size: max(1.75rem, var(--smrt-control-target-min, 0rem));
  }
  .smrt-app-shell__transaction-line {
    display: inline-grid;
    place-items: center;
    flex: none;
    min-inline-size: max(2rem, var(--smrt-control-target-min, 0rem));
    min-block-size: max(2rem, var(--smrt-control-target-min, 0rem));
  }
  .smrt-app-shell__transaction-totals {
    width: min(100%, 22rem);
    margin: var(--smrt-spacing-lg, 1rem) 0 0;
    margin-inline-start: auto;
  }
  .smrt-app-shell__transaction-totals > div {
    display: flex;
    flex-wrap: wrap;
    justify-content: space-between;
    gap: var(--smrt-spacing-xs, 0.25rem) var(--smrt-spacing-sm, 0.5rem);
    margin-block-end: var(--smrt-spacing-xs, 0.25rem);
  }
  .smrt-app-shell__transaction-totals dd {
    margin: 0;
    margin-inline-start: auto;
    padding-inline-end: var(--smrt-transaction-cell-space);
    white-space: nowrap;
  }
  .smrt-app-shell__transaction-totals .smrt-app-shell__transaction-primary {
    padding-block-start: var(--smrt-spacing-sm, 0.5rem);
  }
  .smrt-app-shell__transaction-note {
    margin: var(--smrt-spacing-lg, 1rem) 0 0;
    padding-inline-start: var(--smrt-spacing-sm, 0.5rem);
  }
}

@layer smrt.theme {
  .smrt-app-shell__transaction-identity h1 {
    font-size: clamp(
      var(--smrt-typography-headline-small-size, 1.5rem),
      4vw,
      var(--smrt-typography-headline-medium-size, 2rem)
    );
  }

  .smrt-app-shell__transaction-meta {
    color: var(--smrt-color-on-surface-variant);
  }
  .smrt-app-shell__transaction-meta > :not(:first-child) {
    border-inline-start: var(--smrt-hairline);
  }
  .smrt-app-shell__transaction-facts dt, .smrt-app-shell__transaction-subject small, .smrt-app-shell__transaction-note {
    color: var(--smrt-color-on-surface-variant);
  }
  .smrt-app-shell__transaction-items h2 {
    font-size: var(--smrt-typography-title-large-size, 1.25rem);
  }
  .smrt-app-shell__transaction-lines {
    border-collapse: collapse;
  }
  .smrt-app-shell__transaction-lines :is(th, td) {
    border-block-end: var(--smrt-hairline);
    vertical-align: top;
    text-align: start;
  }
  .smrt-app-shell__transaction-lines thead {
    color: var(--smrt-color-on-surface-variant);
    font-size: var(--smrt-typography-body-small-size, 0.875rem);
  }
  .smrt-app-shell__transaction-lines .smrt-app-shell__transaction-number {
    text-align: end;
    font-variant-numeric: tabular-nums;
  }
  .smrt-app-shell__transaction-subject {
    font-weight: normal;
  }
  .smrt-app-shell__transaction-product {
    color: var(--smrt-color-on-surface);
    font-weight: var(--smrt-typography-weight-semibold);
    text-decoration-color: var(--smrt-color-outline);
    text-underline-offset: 0.15em;
  }
  .smrt-app-shell__transaction-line {
    color: var(--smrt-color-on-surface-variant);
    border-radius: var(--smrt-control-radius);
  }
  .smrt-app-shell__transaction-line:hover {
    background: var(--smrt-surface-control);
  }
  .smrt-app-shell__transaction-totals dd {
    text-align: end;
    font-variant-numeric: tabular-nums;
  }
  .smrt-app-shell__transaction-totals .smrt-app-shell__transaction-primary {
    border-block-start: var(--smrt-hairline-strong);
    font-size: var(--smrt-typography-title-large-size, 1.25rem);
    font-weight: 650;
  }
  .smrt-app-shell__transaction-note {
    border-inline-start: var(--smrt-hairline-strong);
    font-size: var(--smrt-typography-body-small-size, 0.875rem);
  }
  @media (max-width: 35rem) {
    .smrt-app-shell__transaction-lines td.smrt-app-shell__transaction-number {
      font-size: var(--smrt-typography-body-small-size, 0.875rem);
    }
  }
}
</style>
