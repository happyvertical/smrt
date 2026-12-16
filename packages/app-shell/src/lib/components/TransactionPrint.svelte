<script lang="ts">
import { useI18n } from '@happyvertical/smrt-ui/i18n';
import type { TransactionDocument } from '#lib/ui/transaction-document.js';
import {
  formatTransactionMoney,
  type TransactionPaper,
} from '#lib/ui/transaction-print.js';
import '#lib/ui/transaction-print.css';
import { M } from '../../i18n/messages.js';

let {
  document,
  kind,
  issues,
  paper,
  paperHrefs,
  backHref,
}: {
  document: TransactionDocument | null;
  kind: TransactionDocument['kind'];
  issues: TransactionDocument['issues'];
  paper: TransactionPaper;
  paperHrefs: Record<TransactionPaper, string>;
  backHref: string;
} = $props();

const i18n = useI18n();
const { t } = i18n;
const heading = $derived(t(M[`app_shell.transaction_print.${kind}`]));
const titles = {
  sale: M['app_shell.transaction_print.sale_note'],
  order: M['app_shell.transaction_print.order_note'],
  invoice: M['app_shell.transaction_print.invoice_note'],
  'purchase-order': M['app_shell.transaction_print.purchase_order_note'],
};
const note = $derived(titles[kind]);
const paperSizes = ['a4', 'letter'] as const;
let printError = $state(false);
function displayDate(date?: string) {
  if (!date) return undefined;
  return new Intl.DateTimeFormat(i18n.locale, {
    dateStyle: 'medium',
    timeZone: 'UTC',
  }).format(new Date(`${date}T00:00:00Z`));
}

function money(value?: TransactionDocument['totals']['total']) {
  return value ? formatTransactionMoney(value, i18n.locale) : undefined;
}

const quantity = $derived(
  new Intl.NumberFormat(i18n.locale, { maximumFractionDigits: 20 }),
);

async function print(event: MouseEvent) {
  if (!document?.printable || !event.isTrusted) return;
  printError = false;
  try {
    await window.print();
  } catch {
    printError = true;
  }
}
</script>

<svelte:head>
  <title>{heading}{document?.header.reference ? ` — ${document.header.reference}` : ''}</title>
</svelte:head>

{#snippet value(text?: string)}
  {#if text !== undefined}<bdi>{text}</bdi>{:else}{t(M['app_shell.transaction_print.missing'])}{/if}
{/snippet}

<main class="smrt-transaction-print__preview" data-paper={paper}>
  <header class="smrt-transaction-print__tools">
    <a href={backHref}>{t(M['app_shell.transaction_print.back'])}</a>
    {#if document?.printable}
      <nav aria-label={t(M['app_shell.transaction_print.paper'])}>
        <span>{t(M['app_shell.transaction_print.paper'])}</span>
        {#each paperSizes as size (size)}
          {@const label = t(M[`app_shell.transaction_print.${size}`])}
          <a href={paperHrefs[size]} aria-current={paper === size ? 'true' : undefined}>{label}</a>
        {/each}
      </nav>
      <button type="button" onclick={print}>{t(M['app_shell.transaction_print.action'])}</button>
      {#if printError}
        <p role="alert">{t(M['app_shell.transaction_print.browser_failure'])}</p>
      {/if}
    {/if}
  </header>

  {#if document?.printable}
    {@const { header, lines, totals } = document}
    {@const purchasing = kind === 'purchase-order'}
    <article class="smrt-transaction-print__sheet" aria-label={heading}>
      <header class="smrt-transaction-print__heading">
        <div>
          <h1>{heading}</h1>
          {#if note}<p>{t(note)}</p>{/if}
        </div>
        <dl>
          <dt>{t(M['app_shell.transaction_print.reference'])}</dt>
          <dd class="smrt-transaction-print__reference">{@render value(header.reference)}</dd>
          <dt>{t(M['app_shell.transaction_print.date'])}</dt>
          <dd>{@render value(displayDate(header.date))}</dd>
          {#if header.status}
            <dt>{t(M['app_shell.transaction_print.status'])}</dt>
            <dd>{@render value(header.status)}</dd>
          {/if}
        </dl>
      </header>

      <dl class="smrt-transaction-print__parties">
        <div>
          <dt>{t(M[purchasing ? 'app_shell.transaction_print.buyer' : 'app_shell.transaction_print.from'])}</dt>
          <dd>{@render value(header.organization)}</dd>
          {#if header.organizationAddress}<dd>{@render value(header.organizationAddress)}</dd>{/if}
        </div>
        <div>
          <dt>{t(M[purchasing ? 'app_shell.transaction_print.supplier' : 'app_shell.transaction_print.to'])}</dt>
          <dd>{@render value(header.counterparty)}</dd>
          {#if header.counterpartyAddress}<dd>{@render value(header.counterpartyAddress)}</dd>{/if}
        </div>
      </dl>
      {#if kind === 'invoice' || header.dueDate || header.terms}
        <dl class="smrt-transaction-print__terms">
          {#if kind === 'invoice' || header.dueDate}
            <div>
              <dt>{t(M['app_shell.transaction_print.due'])}</dt>
              <dd>{@render value(displayDate(header.dueDate))}</dd>
            </div>
          {/if}
          <div>
            <dt>{t(M['app_shell.transaction_print.terms'])}</dt>
            <dd>{@render value(header.terms)}</dd>
          </div>
        </dl>
      {/if}

      <div class="smrt-transaction-print__items">
        <table aria-label={t(M['app_shell.transaction_print.lines'])}>
          <colgroup>
            <col />
            <col class="smrt-transaction-print__qty" />
            <col class="smrt-transaction-print__price" />
            <col class="smrt-transaction-print__price" />
          </colgroup>
          <thead>
            <tr>
              <th scope="col">{t(M['app_shell.transaction_print.description'])}</th>
              <th scope="col">{t(M['app_shell.transaction_print.quantity'])}</th>
              <th scope="col">{t(M['app_shell.transaction_print.unit_price'])}</th>
              <th scope="col">{t(M['app_shell.transaction_print.amount'])}</th>
            </tr>
          </thead>
          <tbody>
            {#each lines as line (line.id)}
              <tr>
                <th scope="row">{@render value(line.subject)}</th>
                <td>
                  {@render value(line.quantity === undefined ? undefined : quantity.format(line.quantity))}
                  {#if line.unit}<bdi class="smrt-transaction-print__unit">{line.unit}</bdi>{/if}
                </td>
                <td>{@render value(money(line.unitPrice))}</td>
                <td>{@render value(money(line.amount))}</td>
              </tr>
            {/each}
          </tbody>
        </table>
      </div>

      <dl class="smrt-transaction-print__totals">
        {#if totals.subtotal}
          <div>
            <dt>{t(M['app_shell.transaction_print.subtotal'])}</dt>
            <dd>{@render value(money(totals.subtotal))}</dd>
          </div>
        {/if}
        <div>
          <dt>{t(M['app_shell.transaction_print.tax'])}</dt>
          <dd>{@render value(money(totals.tax))}</dd>
        </div>
        {#if totals.discount}
          <div>
            <dt>{t(M['app_shell.transaction_print.discount'])}</dt>
            <dd>{@render value(money(totals.discount))}</dd>
          </div>
        {/if}
        <div class="smrt-transaction-print__total">
          <dt>{t(M['app_shell.transaction_print.total'])}</dt>
          <dd>{@render value(money(totals.total))}</dd>
        </div>
      </dl>
    </article>
  {:else}
    <section class="smrt-transaction-print__blocked">
      <h1>{t(M['app_shell.transaction_print.blocked'])}</h1>
      {#if issues.length}
        <ul>
          {#each issues as issue (issue)}
            <li>{t(M[`app_shell.transaction_print.${issue}`])}</li>
          {/each}
        </ul>
      {/if}
    </section>
  {/if}
</main>
