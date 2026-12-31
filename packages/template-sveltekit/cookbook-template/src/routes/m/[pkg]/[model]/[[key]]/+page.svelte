<script lang="ts">
import CookbookModelPage from '@happyvertical/smrt-template-sveltekit/host/CookbookModelPage.svelte';
import { DataTable, type DataTableColumn } from '@happyvertical/smrt-ui/data';
import { CurrencyDisplay, StatusBadge } from '@happyvertical/smrt-ui/display';
import { useI18n } from '@happyvertical/smrt-ui/i18n';
import { EmptyState, PageHeader } from '@happyvertical/smrt-ui/layout';
import { Button } from '@happyvertical/smrt-ui/ui';
import { collectionDefinitions } from '@smrt/web';
import { goto } from '$app/navigation';
import { page } from '$app/state';
import SalesActivityNav from '../../../../../lib/components/SalesActivityNav.svelte';
import { M } from '../../../../../lib/i18n/cookbook.js';
import {
  type ListCell,
  listWord,
  readableCode,
} from '../../../../../lib/native-operations/list.js';
import NativeRecordPager from '../../../../../lib/native-operations/NativeRecordPager.svelte';
import type { PageProps } from './$types';
import OrderDocument from './order-detail.svelte';
import ProductPage from './product-detail.svelte';

const i18n = useI18n();
const { t } = i18n;

let { data }: PageProps = $props();

type Row = { id: string; cells: Record<string, ListCell> };
type ViewColumn = NonNullable<
  PageProps['data']['protectedView']
>['columns'][number];
const view = $derived('protectedView' in data ? data.protectedView : null);
const title = $derived.by(() => {
  const key = data.entry.labelKey;
  const translated = key ? t(key) : '';
  return translated && translated !== key ? translated : data.entry.label;
});
const number = $derived(
  new Intl.NumberFormat(i18n.locale, { maximumFractionDigits: 6 }),
);
const kinds = $derived(
  new Map((view?.columns ?? []).map((entry) => [entry.id, entry.kind])),
);
const columns = $derived(
  (view?.columns ?? []).map(
    (entry: ViewColumn): DataTableColumn<Row> => ({
      id: entry.id,
      label: t(M[entry.label as keyof typeof M]),
      accessor: `cells.${entry.id}.text`,
      align:
        entry.kind === 'number' || entry.kind === 'money' ? 'right' : 'left',
    }),
  ),
);
const opens = $derived(!!view && (view.isOrder || view.isProduct));
const recordHref = (id: string) =>
  `${view?.backHref ?? ''}?record=${encodeURIComponent(id)}`;
const word = (kind: string, code: string) => {
  const known = listWord(kind, code);
  return known ? t(M[known]) : readableCode(code);
};
function written(id: string, cell: ListCell | undefined) {
  if (!cell?.text) return '';
  const kind = kinds.get(id);
  if (kind === 'number')
    return (cell.direction ?? '') + number.format(Number(cell.text));
  if (kind === 'reason') return word(kind, cell.text);
  if (kind === 'moment') {
    const at = new Date(cell.text);
    return Number.isNaN(at.getTime())
      ? cell.text
      : new Intl.DateTimeFormat(i18n.locale, { dateStyle: 'medium' }).format(
          at,
        );
  }
  if (kind === 'date') {
    // A stored day is a calendar day, whatever the time zone.
    const day = /^\d{4}-\d{2}-\d{2}/.exec(cell.text)?.[0];
    return day
      ? new Intl.DateTimeFormat(i18n.locale, {
          dateStyle: 'medium',
          timeZone: 'UTC',
        }).format(new Date(`${day}T00:00:00Z`))
      : cell.text;
  }
  return cell.text;
}
</script>

<svelte:head>{#if view || ('productDetail' in data && data.productDetail)}<title>{title}</title>{/if}</svelte:head>

{#if 'orderDetail' in data && data.orderDetail}
  <OrderDocument detail={data.orderDetail} backHref={data.backHref} tasks={data.orderTasks} turnOnHref={data.turnOnHref} recordingOff={data.recordingOff} />
{:else if 'productDetail' in data && data.productDetail}
  <ProductPage detail={data.productDetail} backHref={data.backHref} unitHref={data.unitHref} />
{:else if view}
  {@const primary = view.setupLink ?? view.tasks[0]}
  <main class="protected-view" data-smrt-component="ProtectedRecordList">
    <PageHeader {title}>
      {#snippet actions()}
        {#if view.hidden}<Button href={view.hidden.href} variant="ghost">{t(M[view.hidden.only ? 'cookbook.product.show_active' : 'cookbook.product.show_hidden'])}</Button>{/if}
        {#each view.tasks.slice(1) as task (task.href)}<Button href={task.href} variant="secondary">{task.title}</Button>{/each}
        {#if primary}<Button href={primary.href}>{primary.title}</Button>{/if}
      {/snippet}
    </PageHeader>
    {#if view.historyLink}<SalesActivityNav current="live" />{/if}
    {#if view.paging.searchable && (view.rows.length || view.paging.search)}
      <NativeRecordPager part="search" label={t(M['cookbook.list.search'], { list: title })} state={view.paging} />
    {/if}
    {#if view.rows.length && columns.length}
      <DataTable
        data={view.rows as Row[]}
        {columns}
        rowKey={(row: Row) => row.id}
        caption={title}
        phoneLayout="cards"
        hoverable
        onRowClick={opens ? (row: Row) => { void goto(recordHref(row.id)); } : undefined}
      >
        {#snippet cell({ row, column }: { row: Row; column: DataTableColumn<Row> })}
          {@const entry = row.cells[column.id]}
          {@const kind = kinds.get(column.id)}
          {#if opens && column.id === (view?.isOrder ? 'reference' : 'name')}
            <a class="record-link" href={recordHref(row.id)}>{entry?.text}</a>
          {:else if entry?.amount !== undefined && entry.currency}
            <CurrencyDisplay amount={entry.amount} currency={entry.currency} unit="cents" />
          {:else if (kind === 'status' || kind === 'state') && entry?.text}
            <StatusBadge status={entry.text} label={word(kind, entry.text)} case="as-is" size="sm" />
          {:else}{written(column.id, entry)}{/if}
        {/snippet}
      </DataTable>
      <NativeRecordPager part="pages" label={title} state={view.paging} />
    {:else if view.paging.search}
      <EmptyState icon="search" title={t(M['cookbook.list.no_match'], { search: view.paging.search })} />
    {:else}
      <EmptyState
        title={t(M['cookbook.list.empty'], { list: title })}
        description={view.turnOnHref ? t(M['cookbook.list.turn_on_help']) : primary ? t(M['cookbook.list.empty_help']) : undefined}
        actionLabel={view.turnOnHref ? t(M['cookbook.list.turn_on']) : primary?.title}
        actionHref={view.turnOnHref ?? primary?.href}
      />
    {/if}
  </main>
{:else}
  <CookbookModelPage {data} {collectionDefinitions} creating={page.url.searchParams.get('new') === '1'} />
{/if}

<style>
  .protected-view { display: grid; align-content: start; gap: var(--smrt-spacing-4); padding: var(--smrt-spacing-6); min-inline-size: 0; }
  /* The page title already says it; the table keeps it for screen readers. */
  .protected-view :global(caption) { position: absolute; inline-size: 1px; block-size: 1px; overflow: hidden; clip-path: inset(50%); white-space: nowrap; }
  :global([data-smrt-component='CookbookModelPage'] caption) { position: absolute; inline-size: 1px; block-size: 1px; overflow: hidden; clip-path: inset(50%); white-space: nowrap; }
  .record-link { color: inherit; font-weight: 600; text-underline-offset: 0.2em; }
  @media (max-width: 40rem) { .protected-view { padding: var(--smrt-spacing-4); } }
</style>
