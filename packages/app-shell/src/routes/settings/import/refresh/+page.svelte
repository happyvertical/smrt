<script lang="ts">
import type { PageProps } from './$types';

let { data }: PageProps = $props();
let source = $state('');
let files: FileList | undefined = $state();
let busy = $state(false);
let message = $state('');
let failure = $state(false);
let review = $state<{
  sales: number;
  items: number;
  revenue: number;
  currency: string;
  scale: number;
}>();
let revenue = $derived(
  review
    ? new Intl.NumberFormat(undefined, {
        style: 'currency',
        currency: review.currency,
      }).format(review.revenue / 10 ** review.scale)
    : '',
);

async function refresh(event: SubmitEvent) {
  event.preventDefault();
  const file = files?.[0];
  if (!file || !source || busy) return;
  busy = true;
  message = '';
  failure = false;
  review = undefined;
  try {
    const response = await fetch(
      `/api/shell/import/refresh?source=${encodeURIComponent(source)}`,
      {
        method: 'POST',
        headers: {
          'content-type':
            'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        },
        body: file,
      },
    );
    const result = await response.json();
    if (!response.ok) {
      failure = true;
      message = result.error || 'The workbook could not be refreshed.';
    } else if (result.status === 'unchanged') {
      message = 'This workbook has no new sales.';
    } else if (result.status === 'review') {
      review = result;
    }
  } catch {
    failure = true;
    message = 'The workbook could not be refreshed. Try again.';
  } finally {
    busy = false;
  }
}
</script>

<svelte:head><title>Refresh workbook sales</title></svelte:head>
<div class="smrt-app-shell__page" data-smrt-component="AppShellWorkbookRefresh">
  <header class="smrt-app-shell__head" data-smrt-part="header"><h1>Refresh workbook sales</h1></header>
  {#if data.sources.length}
    <form onsubmit={refresh} class="smrt-app-shell__card" data-smrt-part="panel">
      <label>
        Approved workbook
        <select required bind:value={source} disabled={busy || !!review}>
          <option value="">Choose a workbook</option>
          {#each data.sources as item (item.id)}
            <option value={item.id}>{item.label} ({item.sheet})</option>
          {/each}
        </select>
      </label>
      <label>
        Updated workbook
        <input type="file" required accept=".xlsx" bind:files disabled={busy || !!review} />
      </label>
      <p>Keep the original rows in order and add new sales below them.</p>
      <button class="smrt-app-shell__btn smrt-app-shell__btn-primary" disabled={busy || !!review}>
        {busy ? 'Checking workbook…' : 'Check for new sales'}
      </button>
      {#if message}<p role={failure ? 'alert' : 'status'}>{message}</p>{/if}
      {#if review}
        <div role="status">
          <p>{review.sales} new {review.sales === 1 ? 'sale' : 'sales'}, {review.items} {review.items === 1 ? 'item' : 'items'}, {revenue} in added revenue.</p>
          <a href="/changes">Review changes before applying</a>
        </div>
      {/if}
    </form>
  {:else}
    <p>Approved workbook sales imports that support a refresh will appear here.</p>
  {/if}
</div>
