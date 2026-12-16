<script lang="ts">
import { CurrencyDisplay } from '@happyvertical/smrt-ui/display';
import { FormGroup, Input } from '@happyvertical/smrt-ui/forms';
import { useI18n } from '@happyvertical/smrt-ui/i18n';
import { Button } from '@happyvertical/smrt-ui/ui';
import { M } from '../../../lib/i18n/cookbook.js';
import SalesActivityNav from '../../../lib/components/SalesActivityNav.svelte';
import type { PageProps } from './$types';

let { data }: PageProps = $props();
const { t } = useI18n();
</script>

<svelte:head><title>{t(M['cookbook.history.title'])}</title></svelte:head>

<main class="history" class:history-document={!!data.sale}>
  {#if data.sale}
    {@const sale = data.sale}
    <nav aria-label={t(M['cookbook.history.title'])}>
      <Button href="/historical-sales" variant="ghost">{t(M['cookbook.history.back'])}</Button>
      <Button onclick={() => window.print()}>{t(M['cookbook.history.print'])}</Button>
    </nav>
    <h1>{t(M['cookbook.history.detail'])}</h1>
    <p>{t(M['cookbook.history.provenance'])}</p>
    <dl>
      <div><dt>{t(M['cookbook.history.date'])}</dt><dd>{sale.soldOn}</dd></div>
      {#if sale.counterparty}<div><dt>{t(M['cookbook.history.buyer'])}</dt><dd>{sale.counterparty}</dd></div>{/if}
      {#if sale.reference}<div><dt>{t(M['cookbook.history.reference'])}</dt><dd>{sale.reference}</dd></div>{/if}
      <div><dt>{t(M['cookbook.history.total'])}</dt><dd>{sale.currency} · <CurrencyDisplay amount={sale.amountMinor} currency={sale.currency} unit="cents" /></dd></div>
    </dl>
    <div class="table-wrap">
      <table>
        <caption>{t(M['cookbook.history.lines'])}</caption>
        <thead><tr>
          <th scope="col">{t(M['cookbook.history.description'])}</th>
          <th scope="col">{t(M['cookbook.workbook.quantity'])}</th>
          <th scope="col">{t(M['cookbook.workbook.unitPrice'])}</th>
          <th scope="col">{t(M['cookbook.history.total'])}</th>
        </tr></thead>
        <tbody>
          {#each sale.lines as row (row.rowKey)}
            <tr>
              <td>{row.description}</td>
              <td>{[row.quantity, row.unit].filter(Boolean).join(' ')}</td>
              <td>{#if row.unitPriceMinor !== null}<CurrencyDisplay amount={row.unitPriceMinor} currency={sale.currency} unit="cents" />{/if}</td>
              <td><CurrencyDisplay amount={row.amountMinor} currency={sale.currency} unit="cents" /></td>
            </tr>
          {/each}
        </tbody>
      </table>
    </div>
  {:else if data.listing}
    {@const listing = data.listing}
    <SalesActivityNav current="history" />
    <h1>{t(M['cookbook.history.title'])}</h1>
    <p>{t(M['cookbook.history.provenance'])}</p>
    <form method="GET" action="/historical-sales">
      <FormGroup label={t(M['cookbook.history.from'])} required><Input name="from" type="date" value={listing.from ?? ''} required /></FormGroup>
      <FormGroup label={t(M['cookbook.history.to'])} required><Input name="to" type="date" value={listing.to ?? ''} required /></FormGroup>
      <Button type="submit">{t(M['cookbook.history.show_period'])}</Button>
    </form>
    {#if listing.report}
      <section>
        <h2>{t(M['cookbook.history.report'])}</h2>
        <p>{listing.report.from} – {listing.report.to}</p>
        {#if listing.report.totals.length}
          <ul>
            {#each listing.report.totals as group (group.currency)}
              <li>{group.currency} · <CurrencyDisplay amount={group.amountMinor} currency={group.currency} unit="cents" /> · {t(M['cookbook.history.sale_and_rows'], { sales: group.saleCount, rows: group.rowCount })}</li>
            {/each}
          </ul>
        {:else}
          <p>{t(M['cookbook.history.empty'])}</p>
        {/if}
      </section>
    {/if}
    {#if listing.sales.length}
      <div class="table-wrap">
        <table>
          <caption>{t(M['cookbook.history.title'])}</caption>
          <thead><tr>
            <th scope="col">{t(M['cookbook.history.date'])}</th>
            <th scope="col">{t(M['cookbook.history.buyer'])}</th>
            <th scope="col">{t(M['cookbook.history.reference'])}</th>
            <th scope="col">{t(M['cookbook.history.total'])}</th>
          </tr></thead>
          <tbody>
            {#each listing.sales as sale (sale.id)}
              <tr>
                <td><a href={'/historical-sales/' + encodeURIComponent(sale.id)} aria-label={t(M['cookbook.history.open_date'], { date: sale.soldOn, buyer: sale.counterparty ?? sale.reference ?? '' })}>{sale.soldOn}</a></td>
                <td>{sale.counterparty ?? ''}</td>
                <td>{sale.reference ?? ''}</td>
                <td>{sale.currency} · <CurrencyDisplay amount={sale.amountMinor} currency={sale.currency} unit="cents" /></td>
              </tr>
            {/each}
          </tbody>
        </table>
      </div>
    {:else if !listing.report}
      <p>{t(M['cookbook.history.empty'])}</p>
    {/if}
    {#if listing.nextHref}<Button href={listing.nextHref} variant="secondary">{t(M['cookbook.history.next'])}</Button>{/if}
  {/if}
</main>

<style>
  .history { display: grid; gap: var(--smrt-spacing-4); margin: var(--smrt-spacing-4); max-inline-size: 64rem; }
  nav, dl, form { display: flex; flex-wrap: wrap; align-items: end; gap: var(--smrt-spacing-3); }
  .history h1, .history h2, .history p, dl, dd { margin: 0; }
  dt { font-weight: 600; }
  table { width: 100%; border-collapse: collapse; }
  caption { text-align: start; font-weight: 600; }
  th, td { padding: var(--smrt-spacing-2) var(--smrt-spacing-3); text-align: start; }
  .table-wrap { overflow-x: auto; }
  @page { margin: 16mm; }
  @media print {
    /* Match the live order document: shell branches must leave print flow. */
    :global(body:has(.history-document) *:not(.history-document):not(.history-document *):not(:has(.history-document))) { display: none !important; }
    :global(html:has(.history-document)) { background: white !important; box-shadow: none !important; }
  :global(body:has(.history-document)),
    :global(body:has(.history-document) *:has(.history-document)) {
      display: block !important; position: static !important;
      inline-size: auto !important; max-inline-size: none !important;
      block-size: auto !important; min-block-size: 0 !important;
      margin: 0 !important; padding: 0 !important;
      overflow: visible !important; transform: none !important;
      contain: none !important;
    background: white !important; box-shadow: none !important;
    }
    nav, form { display: none !important; }
    .history-document { display: block; position: static; margin: 0; max-inline-size: none; color: black; background: white; }
    .history-document > :global(*) { margin-block: 0 5mm; }
    .table-wrap { overflow: visible; }
    table { table-layout: fixed; font-size: 10pt; }
    th, td { overflow-wrap: anywhere; padding: 2mm; vertical-align: top; }
    th:first-child { inline-size: 40%; }
    thead { display: table-header-group; }
    tr { break-inside: avoid; }
  }
</style>
