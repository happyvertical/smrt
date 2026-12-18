<script lang="ts">
import { useI18n } from '@happyvertical/smrt-ui/i18n';
import { onMount } from 'svelte';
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
  backLabel,
  onBack,
  onPaperChange,
}: {
  document: TransactionDocument | null;
  kind: TransactionDocument['kind'];
  issues: TransactionDocument['issues'];
  paper: TransactionPaper;
  paperHrefs?: Record<TransactionPaper, string>;
  backHref: string;
  backLabel?: string;
  onBack?: () => void;
  onPaperChange?: (paper: TransactionPaper) => void;
} = $props();

const i18n = useI18n();
const { t } = i18n;
const heading = $derived(
  t(
    document?.issued && (kind === 'invoice' || kind === 'purchase-order')
      ? M[`app_shell.transaction_print.issued-${kind}`]
      : M[`app_shell.transaction_print.${kind}`],
  ),
);
const titles = {
  sale: M['app_shell.transaction_print.sale_note'],
  order: M['app_shell.transaction_print.order_note'],
  invoice: undefined,
  'purchase-order': undefined,
};
const note = $derived(titles[kind]);
const paperSizes = ['a4', 'letter'] as const;
let printError = $state(false);
let nativePrint = $state(false);

onMount(() => {
  nativePrint =
    '__TAURI_INTERNALS__' in window && /^Mac/.test(navigator.platform);
});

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
  if (!document?.printable || nativePrint || !event.isTrusted) return;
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

{#snippet item(line: TransactionDocument['lines'][number])}
  <tr>
    <th scope="row">{@render value(line.subject)}</th>
    <td>
      {@render value(line.quantity === undefined ? undefined : quantity.format(line.quantity))}
      {#if line.unit}<bdi class="smrt-app-shell__transaction-print__unit">{line.unit}</bdi>{/if}
    </td>
    <td>{@render value(money(line.unitPrice))}</td>
    <td>{@render value(money(line.amount))}</td>
  </tr>
{/snippet}

<main class="smrt-app-shell__transaction-print" data-paper={paper}>
  <div class="smrt-app-shell__transaction-print__tools">
    {#if onBack}
      <button type="button" class="smrt-app-shell__transaction-print__tool-secondary" onclick={onBack}>
        {backLabel ?? t(M['app_shell.transaction_print.back'])}
      </button>
    {:else}
      <a href={backHref} data-sveltekit-reload>{t(M['app_shell.transaction_print.back'])}</a>
    {/if}
    {#if document?.printable}
      <nav aria-label={t(M['app_shell.transaction_print.paper'])}>
        <span>{t(M['app_shell.transaction_print.paper'])}</span>
        {#each paperSizes as size (size)}
          {@const label = t(M[`app_shell.transaction_print.${size}`])}
          {#if onPaperChange}
            <button type="button" class="smrt-app-shell__transaction-print__tool-secondary" aria-pressed={paper === size} onclick={() => onPaperChange?.(size)}>{label}</button>
          {:else if paperHrefs}
            <a href={paperHrefs[size]} data-sveltekit-reload aria-current={paper === size ? 'true' : undefined}>{label}</a>
          {/if}
        {/each}
      </nav>
      {#if nativePrint}
        <p>{t(M['app_shell.transaction_print.native_action'])}</p>
      {:else}
        <button type="button" onclick={print}>{t(M['app_shell.transaction_print.action'])}</button>
      {/if}
      {#if printError}
        <p role="alert">{t(M['app_shell.transaction_print.browser_failure'])}</p>
      {/if}
    {/if}
  </div>

  {#if document?.printable}
    {@const { header, lines, totals } = document}
    {@const lastLine = lines.at(-1)}
    {@const purchasing = kind === 'purchase-order'}
    <article class="smrt-app-shell__transaction-print__sheet" aria-label={heading}>
      <header class="smrt-app-shell__transaction-print__heading">
        <div>
          <h1>{heading}</h1>
          {#if document.archived}<p>{t(M['app_shell.transaction_print.archived'])}</p>{/if}
          {#if note}<p>{t(note)}</p>{/if}
        </div>
        <dl>
          <dt>{t(M['app_shell.transaction_print.reference'])}</dt>
          <dd class="smrt-app-shell__transaction-print__reference">{@render value(header.reference)}</dd>
          <dt>{t(M['app_shell.transaction_print.date'])}</dt>
          <dd>{@render value(displayDate(header.date))}</dd>
          {#if header.status}
            <dt>{t(M['app_shell.transaction_print.status'])}</dt>
            <dd>{@render value(header.status)}</dd>
          {/if}
        </dl>
      </header>

      <dl class="smrt-app-shell__transaction-print__parties">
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
        <dl class="smrt-app-shell__transaction-print__terms">
          {#if kind === 'invoice' || header.dueDate}
            <div>
              <dt>{t(M[purchasing ? 'app_shell.transaction_print.delivery' : 'app_shell.transaction_print.due'])}</dt>
              <dd>{@render value(displayDate(header.dueDate))}</dd>
            </div>
          {/if}
          <div>
            <dt>{t(M['app_shell.transaction_print.terms'])}</dt>
            <dd>{@render value(header.terms)}</dd>
          </div>
        </dl>
      {/if}

      <div class="smrt-app-shell__transaction-print__items">
        <table aria-label={t(M['app_shell.transaction_print.lines'])}>
          <colgroup>
            <col />
            <col class="smrt-app-shell__transaction-print__qty" />
            <col class="smrt-app-shell__transaction-print__price" />
            <col class="smrt-app-shell__transaction-print__price" />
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
            {#each lines.slice(0, -1) as line (line.id)}
              {@render item(line)}
            {/each}
          </tbody>
          <tbody class="smrt-app-shell__transaction-print__closing">
            {#if lastLine}{@render item(lastLine)}{/if}
            <tr>
              <td colspan="4" class="smrt-app-shell__transaction-print__totals-cell">
                <dl class="smrt-app-shell__transaction-print__totals">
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
                  <div class="smrt-app-shell__transaction-print__total">
                    <dt>{t(M['app_shell.transaction_print.total'])}</dt>
                    <dd>{@render value(money(totals.total))}</dd>
                  </div>
                </dl>
              </td>
            </tr>
          </tbody>
        </table>
      </div>
    </article>
  {:else}
    <section class="smrt-app-shell__transaction-print__blocked">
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
