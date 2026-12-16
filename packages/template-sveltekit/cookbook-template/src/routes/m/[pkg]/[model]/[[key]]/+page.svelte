<script lang="ts">
import NativeRecordPager from '../../../../../lib/native-operations/NativeRecordPager.svelte';
import OrderDocument from './order-detail.svelte';
import SalesActivityNav from '../../../../../lib/components/SalesActivityNav.svelte';
import { useI18n } from '@happyvertical/smrt-ui/i18n';
import { M } from '../../../../../lib/i18n/cookbook.js';
import CookbookModelPage from '@happyvertical/smrt-template-sveltekit/host/CookbookModelPage.svelte';
import { CurrencyDisplay } from '@happyvertical/smrt-ui/display';
import { Button } from '@happyvertical/smrt-ui/ui';
import { collectionDefinitions } from '@smrt/web';
import type { PageProps } from './$types';

const { t } = useI18n();

let { data }: PageProps = $props();
</script>

{#if 'orderDetail' in data && data.orderDetail}
  <OrderDocument detail={data.orderDetail} backHref={data.backHref} />
{:else if data.protectedView}
  <main class="protected-view">
    <h1>{data.entry.label}</h1>
    {#if data.protectedView.historyLink}<SalesActivityNav current="live" />{/if}
    <Button href="/operations">{t(M['cookbook.native.operations'])}</Button>
    {#if data.protectedView.setupLink}<Button href={data.protectedView.setupLink.href}>{data.protectedView.setupLink.title}</Button>{/if}
    <NativeRecordPager label={t(M['cookbook.native.search_records'])} state={data.protectedView.paging} />
    {#if data.protectedView.rows.length && data.protectedView.columns.length}
      <div class="table-scroll">
        <table aria-label={data.entry.label}>
          <thead><tr>{#each data.protectedView.columns as title (title)}<th scope="col">{title}</th>{/each}{#if data.protectedView.isOrder}<th scope="col">{t(M['cookbook.order.actions'])}</th>{/if}</tr></thead>
          <tbody>
            {#each data.protectedView.rows as row (row.id)}
              <tr>{#each row.values as cell}
                <td>{#if 'amount' in cell && cell.amount !== undefined && cell.currency}<CurrencyDisplay amount={cell.amount} currency={cell.currency} unit="cents" />{:else}{cell.text}{/if}</td>
              {/each}{#if data.protectedView.isOrder}<td><a href={`${data.protectedView.backHref}?record=${encodeURIComponent(row.id)}`}>{t(M['cookbook.order.open'])}</a></td>{/if}</tr>
            {/each}
          </tbody>
        </table>
      </div>
    {:else}<p>{t(M['cookbook.native.no_records'])}</p>{/if}
  </main>
{:else}
  <CookbookModelPage {data} {collectionDefinitions} />
{/if}

<style>
  .protected-view { display: grid; justify-items: start; gap: var(--smrt-spacing-4); margin: var(--smrt-spacing-4); }
  .table-scroll { max-inline-size: 100%; overflow-x: auto; }
  table { border-collapse: collapse; }
  th, td { text-align: start; padding: var(--smrt-spacing-2) var(--smrt-spacing-3); }
</style>
