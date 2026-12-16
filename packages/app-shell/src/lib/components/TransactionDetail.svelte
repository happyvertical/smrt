<script lang="ts">
import { useI18n } from '@happyvertical/smrt-ui/i18n';
import type { Snippet } from 'svelte';
import type { TransactionDocument } from '#lib/ui/transaction-document.js';
import { formatTransactionMoney } from '#lib/ui/transaction-print.js';
import { M } from '../../i18n/messages.js';

let {
  document,
  printHref,
  lineActions,
}: { document: TransactionDocument; printHref: string; lineActions?: Snippet } =
  $props();

const i18n = useI18n();
const { t } = i18n;
const date = $derived(
  new Intl.DateTimeFormat(i18n.locale, {
    dateStyle: 'medium',
    timeZone: 'UTC',
  }),
);
const quantity = $derived(
  new Intl.NumberFormat(i18n.locale, { maximumFractionDigits: 20 }),
);
const parties = $derived([
  {
    label:
      document.kind === 'purchase-order'
        ? M['app_shell.transaction_print.buyer']
        : M['app_shell.transaction_print.from'],
    value: document.header.organization,
  },
  {
    label:
      document.kind === 'purchase-order'
        ? M['app_shell.transaction_print.supplier']
        : M['app_shell.transaction_print.to'],
    value: document.header.counterparty,
  },
]);
const facts = $derived([
  ...parties,
  {
    label: M['app_shell.transaction_print.date'],
    value: document.header.date
      ? date.format(new Date(document.header.date))
      : undefined,
  },
  {
    label: M['app_shell.transaction_print.status'],
    value: document.header.status,
  },
]);
const totals = ['subtotal', 'tax', 'discount', 'total'] as const;

function money(value?: TransactionDocument['totals']['total']) {
  return value ? formatTransactionMoney(value, i18n.locale) : '—';
}
</script>

<header class="smrt-app-shell__head">
  <div>
    <h1>{document.header.reference ?? document.title}</h1>
    <p class="smrt-app-shell__sub">{t(M[`app_shell.transaction_print.${document.kind}`])}</p>
  </div>
  <a class="smrt-app-shell__link" href={printHref}>{t(M['app_shell.transaction_print.preview'])}</a>
</header>

{#if facts.some(({ value }) => value)}
  <dl class="smrt-transaction-detail__facts">
    {#each facts as { label, value } (label)}
      {#if value}
        <div>
          <dt>{t(label)}</dt>
          <dd><bdi>{value}</bdi></dd>
        </div>
      {/if}
    {/each}
  </dl>
{/if}

{#if document.lines.length}
  <div class="smrt-app-shell__tablewrap">
    <table class="smrt-app-shell__table" aria-label={t(M['app_shell.transaction_print.lines'])}>
      <thead>
        <tr>
          <th scope="col">{t(M['app_shell.transaction_print.description'])}</th>
          <th scope="col">{t(M['app_shell.transaction_print.quantity'])}</th>
          <th scope="col">{t(M['app_shell.transaction_print.unit_price'])}</th>
          <th scope="col">{t(M['app_shell.transaction_print.amount'])}</th>
        </tr>
      </thead>
      <tbody>
        {#each document.lines as line (line.id)}
          <tr>
            <th scope="row">
              {#if line.lineHref}
                <a class="smrt-app-shell__link" href={line.lineHref}><bdi>{line.subject ?? '—'}</bdi></a>
              {:else}
                <bdi>{line.subject ?? '—'}</bdi>
              {/if}
            </th>
            <td>{line.quantity === undefined ? '—' : quantity.format(line.quantity)} {line.unit ?? ''}</td>
            <td>{money(line.unitPrice)}</td>
            <td>{money(line.amount)}</td>
          </tr>
        {/each}
      </tbody>
    </table>
  </div>
{/if}

{@render lineActions?.()}

<dl class="smrt-transaction-detail__facts">
  {#each totals as role (role)}
    {#if role === 'total' || document.totals[role]}
      <div>
        <dt>{t(M[`app_shell.transaction_print.${role}`])}</dt>
        <dd><bdi>{money(document.totals[role])}</bdi></dd>
      </div>
    {/if}
  {/each}
</dl>

{#if document.issues.length}
  <ul class="smrt-app-shell__muted">
    {#each document.issues as issue (issue)}
      <li>{t(M[`app_shell.transaction_print.${issue}`])}</li>
    {/each}
  </ul>
{/if}

<style>
@layer smrt.reset, smrt.structure, smrt.theme;

@layer smrt.structure {
  .smrt-transaction-detail__facts {
    display: flex;
    flex-wrap: wrap;
    gap: var(--smrt-spacing-4);
  }
  .smrt-transaction-detail__facts dd {
    margin: 0;
    overflow-wrap: anywhere;
  }
}

@layer smrt.theme {
  .smrt-transaction-detail__facts dt {
    font-weight: 600;
  }
}
</style>
