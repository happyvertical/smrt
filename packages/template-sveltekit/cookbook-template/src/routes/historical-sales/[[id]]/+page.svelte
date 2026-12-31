<script lang="ts">
import { DataTable, type DataTableColumn } from '@happyvertical/smrt-ui/data';
import { CurrencyDisplay } from '@happyvertical/smrt-ui/display';
import { FormGroup, Input } from '@happyvertical/smrt-ui/forms';
import { useI18n } from '@happyvertical/smrt-ui/i18n';
import { EmptyState, PageHeader } from '@happyvertical/smrt-ui/layout';
import { Button } from '@happyvertical/smrt-ui/ui';
import { goto } from '$app/navigation';
import SalesActivityNav from '../../../lib/components/SalesActivityNav.svelte';
import { M } from '../../../lib/i18n/cookbook.js';
import type { PageProps } from './$types';

let { data }: PageProps = $props();
const i18n = useI18n();
const { t } = i18n;

type Sale = NonNullable<PageProps['data']['listing']>['sales'][number];
type Line = NonNullable<PageProps['data']['sale']>['lines'][number];
const saleHref = (id: string) => '/historical-sales/' + encodeURIComponent(id);
// A stored day is a calendar day, whatever the time zone.
function day(value: string) {
  const at = new Date(`${value.slice(0, 10)}T00:00:00Z`);
  return Number.isNaN(at.getTime())
    ? value
    : new Intl.DateTimeFormat(i18n.locale, {
        dateStyle: 'medium',
        timeZone: 'UTC',
      }).format(at);
}
/** A column nobody filled in is left out rather than shown empty. */
const saleColumns = $derived.by((): DataTableColumn<Sale>[] => {
  const sales = data.listing?.sales ?? [];
  return [
    { id: 'soldOn', label: t(M['cookbook.history.date']), accessor: 'soldOn' },
    ...(sales.some(({ counterparty }) => counterparty)
      ? [
          {
            id: 'counterparty',
            label: t(M['cookbook.history.buyer']),
            accessor: 'counterparty',
          },
        ]
      : []),
    ...(sales.some(({ reference }) => reference)
      ? [
          {
            id: 'reference',
            label: t(M['cookbook.history.reference']),
            accessor: 'reference',
          },
        ]
      : []),
    {
      id: 'total',
      label: t(M['cookbook.history.total']),
      accessor: 'amountMinor',
      align: 'right',
    },
  ];
});
const lineColumns = $derived<DataTableColumn<Line>[]>([
  {
    id: 'description',
    label: t(M['cookbook.history.description']),
    accessor: 'description',
  },
  {
    id: 'quantity',
    label: t(M['cookbook.workbook.quantity']),
    accessor: 'quantity',
    align: 'right',
  },
  {
    id: 'price',
    label: t(M['cookbook.workbook.unitPrice']),
    accessor: 'unitPriceMinor',
    align: 'right',
  },
  {
    id: 'amount',
    label: t(M['cookbook.history.total']),
    accessor: 'amountMinor',
    align: 'right',
  },
]);
</script>


<svelte:head><title>{t(M['cookbook.history.title'])}</title></svelte:head>

<main class="history" class:history-document={!!data.sale}>
  {#if data.sale}
    {@const sale = data.sale}
    <nav aria-label={t(M['cookbook.history.title'])}>
      <Button href="/historical-sales" variant="ghost">{t(M['cookbook.history.back'])}</Button>
      <Button variant="secondary" onclick={() => window.print()}>{t(M['cookbook.history.print'])}</Button>
    </nav>
    <PageHeader title={sale.counterparty || t(M['cookbook.history.detail'])} subtitle={t(M['cookbook.history.provenance'])} />
    <dl>
      <div><dt>{t(M['cookbook.history.date'])}</dt><dd>{day(sale.soldOn)}</dd></div>
      {#if sale.reference}<div><dt>{t(M['cookbook.history.reference'])}</dt><dd>{sale.reference}</dd></div>{/if}
      <div><dt>{t(M['cookbook.history.total'])}</dt><dd class="total"><CurrencyDisplay amount={sale.amountMinor} currency={sale.currency} unit="cents" /> <small>{sale.currency}</small></dd></div>
    </dl>
    <DataTable data={sale.lines} columns={lineColumns} rowKey={(row: Line) => row.rowKey} caption={t(M['cookbook.history.lines'])} phoneLayout="cards">
      {#snippet cell({ row, column }: { row: Line; column: DataTableColumn<Line> })}
        {#if column.id === 'description'}{row.description}
        {:else if column.id === 'quantity'}{[row.quantity, row.unit].filter(Boolean).join(' ')}
        {:else if column.id === 'price'}{#if row.unitPriceMinor !== null}<CurrencyDisplay amount={row.unitPriceMinor} currency={data.sale!.currency} unit="cents" />{/if}
        {:else}<CurrencyDisplay amount={row.amountMinor} currency={data.sale!.currency} unit="cents" />{/if}
      {/snippet}
    </DataTable>
  {:else if data.listing}
    {@const listing = data.listing}
    {@const filtered = !!(listing.from || listing.to)}
    <PageHeader title={t(M['cookbook.history.title'])} subtitle={t(M['cookbook.history.provenance'])} />
    <SalesActivityNav current="history" />
    {#if listing.sales.length || filtered}
      <form method="GET" action="/historical-sales">
        <FormGroup label={t(M['cookbook.history.from'])}><Input name="from" type="date" value={listing.from ?? ''} required /></FormGroup>
        <FormGroup label={t(M['cookbook.history.to'])}><Input name="to" type="date" value={listing.to ?? ''} required /></FormGroup>
        <Button type="submit" variant="secondary">{t(M['cookbook.history.show_period'])}</Button>
        {#if filtered}<Button href="/historical-sales" variant="ghost">{t(M['cookbook.history.show_all'])}</Button>{/if}
      </form>
    {/if}
    {#if listing.report?.totals.length}
      <section class="totals" aria-label={t(M['cookbook.history.report'])}>
        {#each listing.report.totals as group (group.currency)}
          <div>
            <strong><CurrencyDisplay amount={group.amountMinor} currency={group.currency} unit="cents" /></strong>
            <span>{group.currency} · {t(M['cookbook.history.sale_and_rows'], { sales: group.saleCount, rows: group.rowCount })}</span>
          </div>
        {/each}
      </section>
    {/if}
    {#if listing.sales.length}
      <DataTable data={listing.sales} columns={saleColumns} rowKey={(row: Sale) => row.id} caption={t(M['cookbook.history.title'])} phoneLayout="cards" hoverable onRowClick={(row: Sale) => { void goto(saleHref(row.id)); }}>
        {#snippet cell({ row, column }: { row: Sale; column: DataTableColumn<Sale> })}
          {#if column.id === 'soldOn'}
            <a class="record-link" href={saleHref(row.id)} aria-label={t(M['cookbook.history.open_date'], { date: day(row.soldOn), buyer: row.counterparty ?? row.reference ?? '' })}>{day(row.soldOn)}</a>
          {:else if column.id === 'total'}
            <CurrencyDisplay amount={row.amountMinor} currency={row.currency} unit="cents" />
          {:else}{column.id === 'counterparty' ? row.counterparty ?? '' : row.reference ?? ''}{/if}
        {/snippet}
      </DataTable>
    {:else}
      <EmptyState title={t(M[filtered ? 'cookbook.history.empty' : 'cookbook.history.none'])} description={filtered ? undefined : t(M['cookbook.history.none_help'])} actionLabel={filtered ? undefined : t(M['cookbook.history.import'])} actionHref={filtered ? undefined : '/workbook'} />
    {/if}
    {#if listing.nextHref}<div><Button href={listing.nextHref} variant="secondary">{t(M['cookbook.history.next'])}</Button></div>{/if}
  {/if}
</main>

<style>
  .history { display: grid; align-content: start; gap: var(--smrt-spacing-4); padding: var(--smrt-spacing-6); min-inline-size: 0; }
  nav, form { display: flex; flex-wrap: wrap; align-items: end; gap: var(--smrt-spacing-3); }
  dl { display: flex; flex-wrap: wrap; gap: var(--smrt-spacing-6); margin: 0; }
  dd { margin: 0; font-weight: 600; }
  dt, .totals span, small { color: var(--smrt-color-on-surface-variant); }
  .totals { display: flex; flex-wrap: wrap; gap: var(--smrt-spacing-4); }
  .totals div { display: grid; gap: var(--smrt-spacing-1); padding: var(--smrt-spacing-4); border: 1px solid var(--smrt-color-outline-variant); border-radius: var(--smrt-radius-medium, 0.5rem); }
  .totals strong { font-size: 1.5rem; }
  /* The page title already says it; the table keeps it for screen readers. */
  .history:not(.history-document) :global(caption) { position: absolute; inline-size: 1px; block-size: 1px; overflow: hidden; clip-path: inset(50%); white-space: nowrap; }
  .record-link { color: inherit; font-weight: 600; text-underline-offset: 0.2em; }
  @media (max-width: 40rem) { .history { padding: var(--smrt-spacing-4); } }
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
    .history-document :global(table) { table-layout: fixed; font-size: 10pt; }
    .history-document :global(:is(th, td)) { overflow-wrap: anywhere; padding: 2mm; vertical-align: top; }
    .history-document :global(th:first-child) { inline-size: 40%; }
    .history-document :global(thead) { display: table-header-group; }
    .history-document :global(tr) { break-inside: avoid; }
  }
</style>
