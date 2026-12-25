<script lang="ts">
/**
 * InvoiceDocument - one printable invoice or credit note
 *
 * Shows exactly the plain data it is given and calculates nothing. It is light
 * on screen and on paper whatever the app's theme.
 */

import { useI18n } from '@happyvertical/smrt-ui/i18n';
import type {
  InvoiceDocumentData,
  InvoiceDocumentLine,
  InvoiceDocumentTax,
} from '../../invoice-document-types.js';
import { M } from '../i18n.js';
import { formatInvoiceMinorUnits } from '../invoice-display.js';

/** Props for the printable invoice. */
export interface Props {
  /** Data from `loadInvoiceDocument`, or the same shape built by the host. */
  document: InvoiceDocumentData;
  /** Paper size used when printing. */
  paper?: 'a4' | 'letter';
}

const { document, paper = 'letter' }: Props = $props();

const i18n = useI18n();
const { t } = i18n;
const METHODS = [
  'cash',
  'check',
  'credit_card',
  'bank_transfer',
  'e_transfer',
  'crypto',
] as const;

const credit = $derived(document.kind === 'credit_note');
const heading = $derived(
  t(
    M[
      credit
        ? 'commerce.invoice_document.credit_note'
        : 'commerce.invoice_document.invoice'
    ],
  ),
);
const otherRegistrations = $derived(
  document.taxRegistrations.filter(
    ({ number }) =>
      !document.taxes.some((tax) => tax.registrationNumber === number),
  ),
);
const lastLine = $derived(document.lines.at(-1));

function money(amountMinor: number) {
  return formatInvoiceMinorUnits(amountMinor, document.currency, i18n.locale);
}

function day(date: string) {
  return new Intl.DateTimeFormat(i18n.locale, {
    dateStyle: 'medium',
    timeZone: 'UTC',
  }).format(new Date(`${date}T00:00:00Z`));
}

function quantity(value: number) {
  return new Intl.NumberFormat(i18n.locale, {
    maximumFractionDigits: 6,
  }).format(value);
}

function taxLabel(tax: InvoiceDocumentTax) {
  const name = tax.name || t(M['commerce.invoice_document.tax']);
  return tax.percent ? `${name} ${tax.percent}%` : name;
}

function method(value: string) {
  const known = METHODS.find((entry) => entry === value);
  return known
    ? t(M[`commerce.invoice_document.method_${known}`])
    : t(M['commerce.invoice_document.payment']);
}
</script>

{#snippet row(label: string, amountMinor: number, note?: string)}
  <div class="smrt-invoice-document__row" data-smrt-part="row">
    <dt>{label}{#if note}<span class="smrt-invoice-document__note">{note}</span>{/if}</dt>
    <dd>{money(amountMinor)}</dd>
  </div>
{/snippet}

{#snippet item(line: InvoiceDocumentLine)}
  <!-- svelte-ignore a11y_no_redundant_roles (some browsers drop table roles when the phone layout changes display) -->
  <tr role="row">
    <td role="cell">
      <bdi>{line.description}</bdi>
      {#if line.discountMinor !== 0}<span class="smrt-invoice-document__note">{t(M['commerce.invoice_document.discount'], { amount: money(line.discountMinor) })}</span>{/if}
    </td>
    <td role="cell">{quantity(line.quantity)}</td>
    <td role="cell">{money(line.unitPriceMinor)}</td>
    <td role="cell">{money(line.amountMinor)}</td>
  </tr>
{/snippet}

<article class="smrt-invoice-document__root" data-paper={paper} data-smrt-component="InvoiceDocument" aria-label={`${heading} ${document.number}`}>
  <header class="smrt-invoice-document__heading">
    <div class="smrt-invoice-document__seller" data-smrt-part="seller">
      {#if document.seller?.legalName}<p class="smrt-invoice-document__name">{document.seller.legalName}</p>{/if}
      {#if document.seller?.address}<p>{document.seller.address}</p>{/if}
      {#if document.seller?.email}<p>{document.seller.email}</p>{/if}
      {#if document.seller?.phone}<p>{document.seller.phone}</p>{/if}
      {#each otherRegistrations as registration, index (index)}
        <p>{t(M['commerce.invoice_document.registration_named'], { label: registration.label, number: registration.number })}</p>
      {/each}
    </div>
    <div class="smrt-invoice-document__title">
      <h1>{heading}</h1>
      {#if document.state === 'draft'}<p class="smrt-invoice-document__state">{t(M['commerce.invoice_document.draft'])}</p>{/if}
      {#if document.state === 'cancelled'}<p class="smrt-invoice-document__state">{t(M['commerce.invoice_document.cancelled'])}</p>{/if}
      <dl class="smrt-invoice-document__facts" data-smrt-part="facts">
        {#if document.number}<dt>{t(M['commerce.invoice_document.number'])}</dt><dd>{document.number}</dd>{/if}
        {#if document.issueDate}<dt>{t(M['commerce.invoice_document.date'])}</dt><dd>{day(document.issueDate)}</dd>{/if}
        {#if !credit && document.dueDate}<dt>{t(M['commerce.invoice_document.due'])}</dt><dd>{day(document.dueDate)}</dd>{/if}
        {#if document.reference}<dt>{t(M['commerce.invoice_document.reference'])}</dt><dd>{document.reference}</dd>{/if}
        {#if document.creditedInvoiceNumber}<dt>{t(M['commerce.invoice_document.credited_invoice'])}</dt><dd>{document.creditedInvoiceNumber}</dd>{/if}
      </dl>
    </div>
  </header>

  <section class="smrt-invoice-document__party" data-smrt-part="bill-to">
    <h2>{t(M['commerce.invoice_document.bill_to'])}</h2>
    <p class="smrt-invoice-document__name">{document.billTo.name}</p>
    {#if document.billTo.address}<p>{document.billTo.address}</p>{/if}
    {#if document.billTo.email}<p>{document.billTo.email}</p>{/if}
    {#if document.billTo.phone}<p>{document.billTo.phone}</p>{/if}
    {#if document.billTo.taxNumber}<p>{t(M['commerce.invoice_document.customer_tax_number'], { number: document.billTo.taxNumber })}</p>{/if}
  </section>

  <div class="smrt-invoice-document__items">
    <!-- svelte-ignore a11y_no_redundant_roles (some browsers drop table roles when the phone layout changes display) -->
    <table role="table">
      <colgroup>
        <col />
        <col class="smrt-invoice-document__quantity" />
        <col class="smrt-invoice-document__price" />
        <col class="smrt-invoice-document__price" />
      </colgroup>
      <thead role="rowgroup">
        <tr role="row">
          <th role="columnheader" scope="col">{t(M['commerce.invoice_document.description'])}</th>
          <th role="columnheader" scope="col">{t(M['commerce.invoice_document.quantity'])}</th>
          <th role="columnheader" scope="col">{t(M['commerce.invoice_document.unit_price'])}</th>
          <th role="columnheader" scope="col">{t(M['commerce.invoice_document.amount'])}</th>
        </tr>
      </thead>
      <tbody role="rowgroup">
        {#each document.lines.slice(0, -1) as line, index (index)}{@render item(line)}{/each}
      </tbody>
      <tbody role="rowgroup" class="smrt-invoice-document__closing">
        {#if lastLine}{@render item(lastLine)}{/if}
        <tr role="row">
          <td role="cell" colspan="4" class="smrt-invoice-document__totals-cell">
            <dl class="smrt-invoice-document__totals" data-smrt-part="totals">
              {@render row(t(M['commerce.invoice_document.subtotal']), document.subtotalMinor)}
              {#each document.taxes as tax, index (index)}
                {@render row(taxLabel(tax), tax.amountMinor, tax.registrationNumber ? t(M['commerce.invoice_document.registration'], { number: tax.registrationNumber }) : undefined)}
              {:else}
                {@render row(t(M['commerce.invoice_document.tax']), document.taxMinor)}
              {/each}
              <div class="smrt-invoice-document__row smrt-invoice-document__strong" data-smrt-part="row">
                <dt>{t(M['commerce.invoice_document.total'], { currency: document.currency })}</dt>
                <dd>{money(document.totalMinor)}</dd>
              </div>
              {#if !credit}
                {#each document.payments as payment, index (index)}
                  {@render row(method(payment.method), -payment.amountMinor, payment.date ? day(payment.date) : undefined)}
                {:else}
                  {#if document.paidMinor > 0}{@render row(t(M['commerce.invoice_document.payment']), -document.paidMinor)}{/if}
                {/each}
                {#if document.creditedMinor > 0}{@render row(t(M['commerce.invoice_document.credits']), -document.creditedMinor)}{/if}
                {#if document.holdbackMinor > 0}{@render row(t(M['commerce.invoice_document.holdback']), -document.holdbackMinor)}{/if}
                {#if document.state !== 'cancelled'}
                  <div class="smrt-invoice-document__row smrt-invoice-document__strong" data-smrt-part="balance">
                    <dt>{t(M['commerce.invoice_document.balance_due'])}</dt>
                    <dd>{money(document.balanceDueMinor)}</dd>
                  </div>
                {/if}
              {/if}
            </dl>
            {#if document.pricesIncludeTax}<p class="smrt-invoice-document__note">{t(M['commerce.invoice_document.includes_tax'])}</p>{/if}
          </td>
        </tr>
      </tbody>
    </table>
  </div>

  {#if !credit && document.balanceDueMinor > 0 && document.seller?.paymentInstructions}
    <section class="smrt-invoice-document__text" data-smrt-part="payment-instructions">
      <h2>{t(M['commerce.invoice_document.how_to_pay'])}</h2>
      <p>{document.seller.paymentInstructions}</p>
    </section>
  {/if}
  {#if document.terms}
    <section class="smrt-invoice-document__text" data-smrt-part="terms">
      <h2>{t(M['commerce.invoice_document.terms'])}</h2>
      <p>{document.terms}</p>
    </section>
  {/if}
  {#if document.message}
    <section class="smrt-invoice-document__text" data-smrt-part="message">
      <p>{document.message}</p>
    </section>
  {/if}
</article>

<style>
@layer smrt.reset, smrt.structure, smrt.theme;
@layer smrt.structure {
  @page smrt-invoice-a4 {
    size: A4 portrait;
    margin: 14mm;
  }
  @page smrt-invoice-letter {
    size: letter portrait;
    margin: 0.55in;
  }

  .smrt-invoice-document__root {
    box-sizing: border-box;
    inline-size: 100%;
    max-inline-size: 8.5in;
    margin-inline: auto;
    padding: clamp(1rem, 4.7vw, 14mm);
  }
  .smrt-invoice-document__root[data-paper='a4'] {
    max-inline-size: 210mm;
  }
  .smrt-invoice-document__root :where(h1, h2, p, dl, dd) {
    margin: 0;
  }
  .smrt-invoice-document__root :is(p, dd) {
    white-space: pre-line;
    overflow-wrap: anywhere;
  }
  .smrt-invoice-document__heading {
    display: flex;
    flex-wrap: wrap;
    justify-content: space-between;
    align-items: flex-start;
    gap: 1em 2em;
    padding-block-end: 1.2em;
  }
  .smrt-invoice-document__seller {
    flex: 1 1 16em;
    min-inline-size: 0;
  }
  .smrt-invoice-document__title {
    min-inline-size: 0;
  }
  .smrt-invoice-document__facts {
    display: grid;
    grid-template-columns: auto minmax(0, 1fr);
    gap: 0.2em 1em;
    margin-block-start: 0.6em;
  }
  .smrt-invoice-document__party,
  .smrt-invoice-document__items,
  .smrt-invoice-document__text {
    margin-block-start: 1.4em;
  }
  .smrt-invoice-document__root table {
    inline-size: 100%;
  }
  .smrt-invoice-document__root :is(th, td) {
    padding: 0.5em 0.42em;
  }
  .smrt-invoice-document__root tr > :first-child {
    padding-inline-start: 0;
    overflow-wrap: anywhere;
  }
  .smrt-invoice-document__root tr > :last-child {
    padding-inline-end: 0;
  }
  .smrt-invoice-document__root tr > :not(:first-child) {
    white-space: nowrap;
  }
  .smrt-invoice-document__quantity {
    inline-size: 12%;
  }
  .smrt-invoice-document__price {
    inline-size: 19%;
  }
  .smrt-invoice-document__root td.smrt-invoice-document__totals-cell {
    padding: 0;
  }
  .smrt-invoice-document__totals {
    inline-size: min(100%, 26em);
    margin-block-start: 1em;
    margin-inline-start: auto;
  }
  .smrt-invoice-document__row {
    display: grid;
    grid-template-columns: minmax(0, 1fr) auto;
    gap: 1em;
    padding-block: 0.32em;
  }
  .smrt-invoice-document__row dd {
    white-space: nowrap;
  }
  .smrt-invoice-document__note {
    display: block;
  }

  @media screen {
    .smrt-invoice-document__items {
      overflow-x: auto;
    }
  }
  /* Phones: each description gets its own row above its three numbers. The
     explicit table roles keep the table readable to screen readers. */
  @media screen and (max-width: 36rem) {
    .smrt-invoice-document__root :is(table, thead, tbody) {
      display: block;
    }
    .smrt-invoice-document__root colgroup {
      display: none;
    }
    .smrt-invoice-document__root tr {
      display: grid;
      grid-template-columns: 3fr 4fr 4fr;
    }
    .smrt-invoice-document__root tr > :first-child {
      grid-column: 1 / -1;
      padding-inline: 0;
      padding-block-end: 0;
      overflow-wrap: break-word;
    }
    .smrt-invoice-document__root tr > :nth-child(2) {
      padding-inline-start: 0;
    }
  }

  @media print {
    :global(html:has(.smrt-invoice-document__root)),
    :global(body:has(.smrt-invoice-document__root)) {
      block-size: auto;
      margin: 0;
      overflow: visible;
    }
    .smrt-invoice-document__root {
      page: smrt-invoice-letter;
      max-inline-size: none;
      padding: 0;
    }
    .smrt-invoice-document__root[data-paper='a4'] {
      page: smrt-invoice-a4;
      max-inline-size: none;
    }
    .smrt-invoice-document__root thead {
      display: table-header-group;
    }
    /* Let earlier lines flow, then keep the last line with the totals. */
    .smrt-invoice-document__closing,
    .smrt-invoice-document__root tr,
    .smrt-invoice-document__heading,
    .smrt-invoice-document__party,
    .smrt-invoice-document__text {
      break-inside: avoid;
    }
    .smrt-invoice-document__root h2 {
      break-after: avoid;
    }
  }
}

@layer smrt.theme {
  @page smrt-invoice-a4 {
    @bottom-right {
      content: counter(page) ' / ' counter(pages);
      font: 9pt system-ui, sans-serif;
    }
  }
  @page smrt-invoice-letter {
    @bottom-right {
      content: counter(page) ' / ' counter(pages);
      font: 9pt system-ui, sans-serif;
    }
  }
  .smrt-invoice-document__root table {
    border-collapse: collapse;
  }
  .smrt-invoice-document__root {
    color-scheme: only light;
    background: Canvas;
    color: CanvasText;
    font: var(--smrt-typography-body-medium-font);
    font-family: var(--smrt-font-family, system-ui, sans-serif);
    line-height: 1.45;
    font-variant-numeric: tabular-nums;
  }
  .smrt-invoice-document__root h1 {
    font-family: inherit;
    font-size: 1.9em;
    font-weight: var(--smrt-typography-weight-semibold, 600);
    line-height: 1.15;
    color: CanvasText;
  }
  .smrt-invoice-document__root h2 {
    font-family: inherit;
    font-size: 1em;
    font-weight: var(--smrt-typography-weight-semibold, 600);
    line-height: inherit;
    color: CanvasText;
  }
  .smrt-invoice-document__name,
  .smrt-invoice-document__state,
  .smrt-invoice-document__strong,
  .smrt-invoice-document__root thead th {
    font-weight: var(--smrt-typography-weight-semibold, 600);
  }
  .smrt-invoice-document__root :is(th, td) {
    vertical-align: top;
    text-align: start;
  }
  .smrt-invoice-document__root tr > :not(:first-child),
  .smrt-invoice-document__row dd {
    text-align: end;
  }
  .smrt-invoice-document__heading,
  .smrt-invoice-document__root thead th {
    border-block-end: 1.5px solid CanvasText;
  }
  .smrt-invoice-document__root tbody td {
    border-block-end: 1px solid GrayText;
  }
  .smrt-invoice-document__root td.smrt-invoice-document__totals-cell {
    border: 0;
  }
  .smrt-invoice-document__strong {
    border-block-start: 1.5px solid CanvasText;
  }
  .smrt-invoice-document__note {
    font-size: 0.875em;
    font-weight: var(--smrt-typography-weight-normal, 400);
  }

  @media screen and (max-width: 36rem) {
    .smrt-invoice-document__root tr > :first-child {
      border-block-end: 0;
    }
    .smrt-invoice-document__root tr > :nth-child(2) {
      text-align: start;
    }
  }
  @media print {
    :global(html:has(.smrt-invoice-document__root)),
    :global(body:has(.smrt-invoice-document__root)) {
      color-scheme: only light;
      background: Canvas;
      color: CanvasText;
    }
    .smrt-invoice-document__root {
      font-size: 10pt;
    }
  }
}
</style>
