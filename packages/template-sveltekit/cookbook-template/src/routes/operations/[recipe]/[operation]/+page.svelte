<script lang="ts">
import { Alert } from '@happyvertical/smrt-ui/feedback';
import { Checkbox, Form, FormGroup, Input, Select } from '@happyvertical/smrt-ui/forms';
import { useI18n } from '@happyvertical/smrt-ui/i18n';
import { PageHeader } from '@happyvertical/smrt-ui/layout';
import { Button, Card } from '@happyvertical/smrt-ui/ui';
import { untrack } from 'svelte';
import { M } from '../../../../lib/i18n/cookbook.js';
import NativeRecordPager from '../../../../lib/native-operations/NativeRecordPager.svelte';
import { type NativeOperationChoice, removeRowField } from '../../../../lib/native-operations/forms.js';
import type { PageProps } from './$types';

const { t } = useI18n();

let { data, form }: PageProps = $props();
let pending = $state(false);
let ready = $state(false);
$effect(() => { ready = true; });
let operationId = $state(untrack(() => form?.operationId ?? data.operationId));
let values = $state<Record<string, string>>(untrack(() => form?.values ?? starting()));
let selected = $state<Record<string, NativeOperationChoice>>(untrack(() => form?.selected ?? data.record?.selected ?? {}));
/** The stored sale, or today and the currency used last, all still editable. */
function starting(): Record<string, string> {
  const now = new Date();
  const today = [now.getFullYear(), now.getMonth() + 1, now.getDate()].map((part) => String(part).padStart(2, '0')).join('-');
  return {
    ...Object.fromEntries(data.view.fields.filter(({ kind, required }) => kind === 'date' && required).map(({ name }) => [name, today])),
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
const longLists = $derived(data.view.fields.filter(({ name }) => {
  // Rows of a list share one search, kept under the first row's name.
  const state = data.paging[name];
  return state && (state.more || state.page > 1 || !!state.search);
}));

/** Fields outside the list, then each row of it. */
type Field = (typeof data.view.fields)[number];
const single = $derived(data.view.fields.filter(({ row }) => row === undefined));
const rows = $derived(Array.from({ length: data.view.rows ?? 0 }, (_, row) => data.view.fields.filter((field) => field.row === row)));
const saleHref = $derived(form?.order ? `/m/commerce/Order?record=${encodeURIComponent(form.order)}` : undefined);
const nextHref = $derived(data.next && form?.order ? `${data.next.href}?record=${encodeURIComponent(form.order)}` : data.next?.href);

let notice = $state<HTMLElement>();
// A form post reloads the page, so its answer has to be brought to the reader.
$effect(() => { notice?.focus(); });

/** The first submit wins; the page is replaced by its answer. */
function submitting(event: SubmitEvent) {
  if (pending) event.preventDefault();
  else pending = true;
}
</script>

{#snippet entry(field: Field)}
  {@const required = field.required && !(field.row !== undefined && values[removeRowField(field.row)] === 'on')}
  <FormGroup label={field.label} {required}>
    {#if data.record && field.name === data.view.record}
      <span class="fixed">{selected[field.name]?.label}</span>
      <Input name={field.name} type="hidden" value={values[field.name] ?? ''} interaction={false} />
    {:else if field.kind === 'select'}
      <Select name={field.name} {required} value={values[field.name] ?? ''} onchange={(event) => {
        values[field.name] = event.currentTarget.value;
        if (field.widget !== 'reference') return;
        const id = event.currentTarget.value;
        const hit = field.options?.find((option) => option.id === id);
        if (hit) selected[field.name] = hit;
        else if (!id) delete selected[field.name];
      }}>
        <option value="">{t(M['cookbook.native.choose_option'])}</option>
        {#if selected[field.name] && !field.options?.some((option) => option.id === selected[field.name].id)}
          <option value={selected[field.name].id}>{selected[field.name].label}</option>
        {/if}
        {#each field.options ?? [] as option (option.id)}
          <option value={option.id}>{option.label}</option>
        {/each}
      </Select>
    {:else}
      <Input name={field.name} type={field.kind === 'money' ? 'text' : field.kind} inputmode={field.kind === 'money' ? 'decimal' : undefined} {required} value={values[field.name] ?? ''} oninput={(event) => { values[field.name] = event.currentTarget.value; }} maxlength={field.maxLength} step={field.kind === 'number' ? 'any' : undefined} />
    {/if}
  </FormGroup>
{/snippet}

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
      <Form method="POST" preventDefault={false} stagedReview={false} onsubmit={submitting}>
        <div class="fields">
          <Input name="operationId" type="hidden" value={operationId} interaction={false} />
          {#each single as field (field.name)}{@render entry(field)}{/each}
          {#each rows as fields, row (row)}
            {@const extra = rows.length > 1 && row === rows.length - 1}
            <fieldset class="row">
              <legend>{extra ? t(M['cookbook.order.add_item']) : t(M['cookbook.order.item'], { number: row + 1 })}</legend>
              {#each fields as field (field.name)}{@render entry(field)}{/each}
              {#if !extra}
                <Checkbox name={removeRowField(row)} value="on" label={t(M['cookbook.order.remove_item'])} checked={values[removeRowField(row)] === 'on'} onchange={(event) => { values[removeRowField(row)] = event.currentTarget.checked ? 'on' : ''; }} />
              {/if}
            </fieldset>
          {/each}
          <div class="actions"><Button type="submit" loading={pending} disabled={missing.length > 0}>{data.view.title}</Button></div>
        </div>
      </Form>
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
  .row { display: grid; gap: var(--smrt-spacing-4); min-inline-size: 0; margin: 0; padding: var(--smrt-spacing-4); border: var(--smrt-hairline, 1px solid currentColor); border-radius: var(--smrt-radius-medium); }
  .fixed { overflow-wrap: anywhere; }
  .actions { display: flex; flex-wrap: wrap; gap: var(--smrt-spacing-2); }
  @media (max-width: 30rem) {
    .operation { padding: var(--smrt-spacing-4); }
  }
}

@layer smrt.theme {
  .row > legend { padding-inline: var(--smrt-spacing-1); font: var(--smrt-typography-label-large-font); }
  .find > span { font: var(--smrt-typography-label-large-font); }
  [tabindex='-1']:focus { outline: none; }
}
</style>
