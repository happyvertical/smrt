<script lang="ts">
import { OperationForm } from '@happyvertical/smrt-svelte/operations';
import type { OperationChoice } from '@happyvertical/smrt-svelte/operations/forms';
import { Alert } from '@happyvertical/smrt-ui/feedback';
import { useI18n } from '@happyvertical/smrt-ui/i18n';
import { PageHeader } from '@happyvertical/smrt-ui/layout';
import { Button, Card } from '@happyvertical/smrt-ui/ui';
import { untrack } from 'svelte';
import { M } from '../../../../lib/i18n/cookbook.js';
import NativeRecordPager from '../../../../lib/native-operations/NativeRecordPager.svelte';
import type { PageProps } from './$types';

const { t } = useI18n();

let { data, form }: PageProps = $props();
let pending = $state(false);
let ready = $state(false);
$effect(() => {
  ready = true;
});
let operationId = $state(untrack(() => form?.operationId ?? data.operationId));
let values = $state<Record<string, string>>(
  untrack(() => form?.values ?? starting()),
);
let selected = $state<Record<string, OperationChoice>>(
  untrack(() => form?.selected ?? data.record?.selected ?? {}),
);
/** The stored sale, or today and the currency used last, all still editable. */
function starting(): Record<string, string> {
  const now = new Date();
  const today = [now.getFullYear(), now.getMonth() + 1, now.getDate()]
    .map((part) => String(part).padStart(2, '0'))
    .join('-');
  return {
    ...Object.fromEntries(
      data.view.fields
        .filter(({ kind, required }) => kind === 'date' && required)
        .map(({ name }) => [name, today]),
    ),
    ...(data.currency ? { currency: data.currency } : {}),
    ...data.record?.values,
  };
}
let route = '';
let lastForm: typeof form;
$effect(() => {
  const next = `${data.view.recipeId}/${data.view.operation}/${data.record?.href ?? ''}`;
  if (route !== next || (form && form !== lastForm)) {
    route = next;
    operationId = form?.operationId ?? data.operationId;
    values = form?.values ?? starting();
    selected = form?.selected ?? data.record?.selected ?? {};
    pending = false;
  }
  lastForm = form;
});
const missing = $derived(data.missing.filter(({ name }) => !selected[name]));
// Everything on one page needs no search or paging.
const longLists = $derived(
  data.view.fields.filter(({ name }) => {
    // Rows of a list share one search, kept under the first row's name.
    const state = data.paging[name];
    return state && (state.more || state.page > 1 || !!state.search);
  }),
);

const saleHref = $derived(
  form?.order
    ? `/m/commerce/Order?record=${encodeURIComponent(form.order)}`
    : undefined,
);
const nextHref = $derived(
  data.next && form?.order
    ? `${data.next.href}?record=${encodeURIComponent(form.order)}`
    : data.next?.href,
);

let notice = $state<HTMLElement>();
// A form post reloads the page, so its answer has to be brought to the reader.
$effect(() => {
  notice?.focus();
});

/** The first submit wins; the page is replaced by its answer. */
function submitting(event: SubmitEvent) {
  if (pending) event.preventDefault();
  else pending = true;
}
</script>

<svelte:head><title>{data.view.title}</title></svelte:head>
<svelte:window onpageshow={(event) => { if (event.persisted) pending = false; }} />

<main class="operation">
  <PageHeader
    title={data.view.title}
    subtitle={data.view.consequence}
    backHref={data.record?.href ?? '/operations'}
    backLabel={t(M[data.record ? 'cookbook.order.view' : 'cookbook.native.back_to_operations'])}
  />
  {#if form?.success}
    <div bind:this={notice} tabindex="-1"><Alert variant="success">{form.success}</Alert></div>
    <div class="actions">
      {#if data.next}<Button href={nextHref}>{data.next.title}</Button>{/if}
      {#if saleHref}<Button href={saleHref} variant={data.next ? 'secondary' : 'primary'}>{t(M['cookbook.order.view'])}</Button>{/if}
      <Button href="/operations" variant={data.next || saleHref ? 'secondary' : 'primary'}>{t(M['cookbook.native.done'])}</Button>
      {#if !data.record}<Button href={`/operations/${encodeURIComponent(data.view.recipeId)}/${encodeURIComponent(data.view.operation)}`} variant="secondary" data-sveltekit-reload>{t(M['cookbook.native.record_another'])}</Button>{/if}
    </div>
  {:else}
    {#if form?.emptyList}<div bind:this={notice} tabindex="-1"><Alert variant="error">{t(M['cookbook.order.no_items'])}</Alert></div>{:else if form?.message}<div bind:this={notice} tabindex="-1"><Alert variant="error">{form.insufficientStock ? t(M['cookbook.native.insufficient_stock']) : form.message}</Alert></div>{/if}
    {#each missing as item (item.name)}
      <Alert variant="info">
        <div class="missing">
          <span>{t(M[item.choose ? 'cookbook.order.none_ready' : 'cookbook.native.missing_reference'], { field: item.label })}</span>
          <Button href={item.href} variant="secondary" size="sm">{t(M[item.choose ? 'cookbook.order.view_list' : 'cookbook.native.add_missing'], { field: item.label })}</Button>
        </div>
      </Alert>
    {/each}
    {#if ready && longLists.length}
      <Card padding="sm">
        <div class="fields">
          {#each longLists as field (field.name)}
            <div class="find">
              <span>{t(M['cookbook.native.find_in'], { field: field.label })}</span>
              <NativeRecordPager scope={field.name} label={t(M['cookbook.native.find_in'], { field: field.label })} state={data.paging[field.name]} />
            </div>
          {/each}
        </div>
      </Card>
    {/if}
    <Card>
      <OperationForm
        view={data.view}
        bind:values
        bind:selected
        {operationId}
        fixedRecord={!!data.record}
        {pending}
        disabled={missing.length > 0}
        rowWords={{
          row: (number) => t(M['cookbook.order.item'], { number }),
          add: t(M['cookbook.order.add_item']),
          remove: t(M['cookbook.order.remove_item']),
        }}
        onsubmit={submitting}
      />
    </Card>
  {/if}
</main>

<style>
@layer smrt.reset, smrt.structure, smrt.theme;

@layer smrt.structure {
  .operation { display: grid; align-content: start; grid-template-columns: minmax(0, 1fr); gap: var(--smrt-spacing-4); max-inline-size: 40rem; padding: var(--smrt-spacing-6); }
  .operation > :global([data-smrt-component='PageHeader']) { margin-block-end: 0; }
  .fields { display: grid; grid-template-columns: minmax(0, 1fr); gap: var(--smrt-spacing-4); max-inline-size: 28rem; }
  .missing { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: var(--smrt-spacing-2) var(--smrt-spacing-4); }
  .find { display: grid; gap: var(--smrt-spacing-1); }
  .actions { display: flex; flex-wrap: wrap; gap: var(--smrt-spacing-2); }
  @media (max-width: 30rem) {
    .operation { padding: var(--smrt-spacing-4); }
  }
}

@layer smrt.theme {
  .find > span { font: var(--smrt-typography-label-large-font); }
  [tabindex='-1']:focus { outline: none; }
}
</style>
