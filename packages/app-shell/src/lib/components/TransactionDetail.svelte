<script lang="ts">
import { useI18n } from '@happyvertical/smrt-ui/i18n';
import type { Snippet } from 'svelte';
import { formatDate } from '#lib/ui/columns.js';
import type { TransactionDocument } from '#lib/ui/transaction-document.js';
import { formatTransactionMoney } from '#lib/ui/transaction-print.js';
import { M } from '../../i18n/messages.js';

interface Props {
  transaction: TransactionDocument;
  modelLabel: string;
  actions?: Snippet;
  addLineHref?: string;
}

let { transaction, modelLabel, actions, addLineHref }: Props = $props();
const i18n = useI18n();
const { t } = i18n;
const itemsHeading = $props.id();

const header = $derived(transaction.header);
const heading = $derived(header.counterparty ?? transaction.title);
const reference = $derived(header.reference ?? transaction.title);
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

<header class="smrt-app-shell__head transaction-header">
  <div class="transaction-identity">
    <p class="smrt-app-shell__muted transaction-reference">{modelLabel}{#if reference !== heading} <span aria-hidden="true">/</span> {reference}{/if}</p>
    <h1>{heading}</h1>
    {#if header.date || status}
      <p class="transaction-meta">
        {#if header.date}<time datetime={header.date}>{formatDate(header.date, i18n.locale)}</time>{/if}
        {#if status}<span class="transaction-status">{status}</span>{/if}
      </p>
    {/if}
  </div>
  {#if actions}<div class="smrt-app-shell__actions">{@render actions()}</div>{/if}
</header>

{#if header.organization || header.organizationAddress || header.counterpartyAddress || header.dueDate || header.terms}
  <dl class="transaction-facts">
    {#if header.organization || header.organizationAddress}
      <div>
        <dt>{t(M['app_shell.transaction_detail.organization'])}</dt>
        <dd>
          {#if header.organization}<div>{header.organization}</div>{/if}
          {#if header.organizationAddress}<div class="transaction-address">{header.organizationAddress}</div>{/if}
        </dd>
      </div>
    {/if}
    {#if header.counterpartyAddress}
      <div>
        <dt>{t(M['app_shell.transaction_detail.address'])}</dt>
        <dd class="transaction-address">{header.counterpartyAddress}</dd>
      </div>
    {/if}
    {#if header.dueDate}
      <div>
        <dt>{t(M['app_shell.transaction_detail.due_date'])}</dt>
        <dd><time datetime={header.dueDate}>{formatDate(header.dueDate, i18n.locale)}</time></dd>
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
  <div class:primary>
    <dt>{label}</dt>
    <dd>{value ? formatTransactionMoney(value, i18n.locale) : '—'}</dd>
  </div>
{/snippet}

<section class="smrt-app-shell__card transaction-card" aria-labelledby={itemsHeading}>
  <header class="transaction-items">
    <h2 id={itemsHeading}>{t(M['app_shell.transaction_detail.items'])}{#if transaction.lines.length} <span class="smrt-app-shell__muted">· {numberFormat.format(transaction.lines.length)}</span>{/if}</h2>
    {#if addLineHref}
      <a class="smrt-app-shell__btn smrt-app-shell__btn-small" href={addLineHref}>{t(M['app_shell.sale.add_item'])}</a>
    {/if}
  </header>
  {#if transaction.lines.length > 0}
    <div class="transaction-table">
      <table class="transaction-lines" aria-labelledby={itemsHeading}>
        <thead>
          <tr>
            <th scope="col">{t(M['app_shell.transaction_detail.item_unit'])}</th>
            <th scope="col" class="transaction-number">{t(M['app_shell.transaction_detail.quantity'])}</th>
            <th scope="col" class="transaction-number">{t(M['app_shell.transaction_detail.unit_price'])}</th>
            <th scope="col" class="transaction-number">{t(M['app_shell.transaction_detail.amount'])}</th>
          </tr>
        </thead>
        <tbody>
          {#each transaction.lines as line, index (line.id)}
            {@const subject = line.subject ?? t(M['app_shell.sale.line'], { number: numberFormat.format(index + 1) })}
            <tr>
              <th scope="row" class="transaction-subject">
                <strong>{subject}</strong>
                {#if line.unit}<small>{line.unit}</small>{/if}
                {#if line.productHref || line.lineHref}
                  <div class="transaction-line-links">
                    {#if line.productHref}
                      <a class="smrt-app-shell__link" href={line.productHref} aria-label={t(M['app_shell.transaction_detail.product_for'], { item: subject })}>{t(M['app_shell.transaction_detail.product'])}</a>
                    {/if}
                    {#if line.lineHref}
                      <a class="smrt-app-shell__link" href={line.lineHref} aria-label={t(M['app_shell.transaction_detail.line_for'], { item: subject })}>{t(M['app_shell.transaction_detail.line'])}</a>
                    {/if}
                  </div>
                {/if}
              </th>
              <td class="transaction-number">{quantity(line.quantity)}</td>
              <td class="transaction-number">{lineMoney(line.unitPrice)}</td>
              <td class="transaction-number">{lineMoney(line.amount)}</td>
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
  <dl class="transaction-totals">
    {#if displaySubtotal}{@render totalRow(t(M['app_shell.transaction_detail.subtotal']), totals.subtotal)}{/if}
    {#if totals.discount}{@render totalRow(t(M['app_shell.transaction_detail.discount']), totals.discount)}{/if}
    {#if totals.tax}{@render totalRow(t(M['app_shell.transaction_detail.tax']), totals.tax)}{/if}
    {@render totalRow(t(transaction.kind === 'sale' ? M['app_shell.sale.total'] : M['app_shell.transaction_detail.total']), totals.total, true)}
  </dl>
  {#if transaction.issues.includes('totals-mismatch')}
    <p class="transaction-note">{t(M['app_shell.transaction_detail.totals_mismatch'])}</p>
  {/if}
  {#if transaction.archived}
    <p class="transaction-note">{t(M['app_shell.transaction_detail.archived_sale'])}</p>
  {/if}
</section>

<style>
@layer smrt.reset, smrt.structure, smrt.theme;

@layer smrt.structure {
  .transaction-header {
    margin-block: var(--smrt-spacing-lg, 1rem);
  }
  .transaction-identity {
    min-inline-size: 0;
    flex: 1 1 18rem;
  }
  .transaction-reference {
    margin: 0 0 var(--smrt-spacing-xs, 0.25rem);
  }
  .transaction-meta {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: var(--smrt-spacing-sm, 0.5rem);
    margin: var(--smrt-spacing-sm, 0.5rem) 0 0;
    color: var(--smrt-color-on-surface-variant);
  }
  .transaction-status {
    border: var(--smrt-hairline);
    border-radius: var(--smrt-radius-full, 100vmax);
    padding: var(--smrt-spacing-xs, 0.25rem) var(--smrt-spacing-sm, 0.5rem);
    font-size: var(--smrt-typography-body-small-size, 0.875rem);
  }
  .transaction-facts {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(min(100%, 12rem), 1fr));
    gap: var(--smrt-spacing-md, 0.75rem);
    margin: 0 0 var(--smrt-spacing-lg, 1rem);
  }
  .transaction-facts dt, .transaction-subject small, .transaction-note {
    color: var(--smrt-color-on-surface-variant);
  }
  .transaction-facts dd {
    margin: 0;
  }
  .transaction-address {
    white-space: pre-line;
  }
  .transaction-card {
    --smrt-transaction-cell-space: clamp(0.25rem, 1vw, var(--smrt-spacing-md, 0.75rem));
    padding: clamp(var(--smrt-spacing-sm, 0.5rem), 2.5vw, var(--smrt-spacing-xl, 1.5rem));
    margin-block-end: var(--smrt-spacing-md, 0.75rem);
  }
  .transaction-items {
    display: flex;
    flex-wrap: wrap;
    justify-content: space-between;
    align-items: center;
    gap: var(--smrt-spacing-sm, 0.5rem);
    margin-block-end: var(--smrt-spacing-sm, 0.5rem);
  }
  .transaction-items h2 {
    margin: 0;
    font-size: var(--smrt-typography-title-large-size, 1.25rem);
  }
  .transaction-table {
    overflow-x: auto;
  }
  .transaction-lines {
    width: 100%;
    border-collapse: collapse;
  }
  .transaction-lines :is(th, td) {
    padding: var(--smrt-spacing-sm, 0.5rem) var(--smrt-transaction-cell-space);
    border-block-end: var(--smrt-hairline);
    vertical-align: top;
    text-align: start;
  }
  .transaction-lines thead {
    color: var(--smrt-color-on-surface-variant);
    font-size: var(--smrt-typography-body-small-size, 0.875rem);
  }
  .transaction-lines .transaction-number {
    text-align: end;
    font-variant-numeric: tabular-nums;
  }
  .transaction-lines td.transaction-number {
    white-space: nowrap;
  }
  .transaction-subject {
    width: 43%;
    font-weight: normal;
  }
  .transaction-subject small {
    display: block;
  }
  .transaction-line-links {
    display: flex;
    flex-wrap: wrap;
    gap: var(--smrt-spacing-xs, 0.25rem) var(--smrt-spacing-md, 0.75rem);
    margin-block-start: var(--smrt-spacing-xs, 0.25rem);
    font-size: var(--smrt-typography-body-small-size, 0.875rem);
  }
  .transaction-line-links a {
    display: inline-flex;
    align-items: center;
    min-block-size: max(1.5rem, var(--smrt-control-target-min, 0rem));
    text-underline-offset: 0.15em;
  }
  .transaction-totals {
    width: min(100%, 22rem);
    margin: var(--smrt-spacing-lg, 1rem) 0 0;
    margin-inline-start: auto;
  }
  .transaction-totals > div {
    display: flex;
    flex-wrap: wrap;
    justify-content: space-between;
    gap: var(--smrt-spacing-xs, 0.25rem) var(--smrt-spacing-sm, 0.5rem);
    margin-block-end: var(--smrt-spacing-xs, 0.25rem);
  }
  .transaction-totals dd {
    margin: 0;
    margin-inline-start: auto;
    text-align: end;
    font-variant-numeric: tabular-nums;
    white-space: nowrap;
  }
  .transaction-totals .primary {
    border-block-start: var(--smrt-hairline-strong);
    padding-block-start: var(--smrt-spacing-sm, 0.5rem);
    font-size: var(--smrt-typography-title-large-size, 1.25rem);
    font-weight: 650;
  }
  .transaction-note {
    border-inline-start: var(--smrt-hairline-strong);
    margin: var(--smrt-spacing-lg, 1rem) 0 0;
    padding-inline-start: var(--smrt-spacing-sm, 0.5rem);
    font-size: var(--smrt-typography-body-small-size, 0.875rem);
  }

  @media (max-width: 35rem) {
    .transaction-lines td.transaction-number {
      font-size: var(--smrt-typography-body-small-size, 0.875rem);
    }
  }
}

@layer smrt.theme {
  .transaction-identity h1 {
    font-size: clamp(
      var(--smrt-typography-headline-small-size, 1.5rem),
      4vw,
      var(--smrt-typography-headline-medium-size, 2rem)
    );
  }
}
</style>
