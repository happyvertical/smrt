<script lang="ts">
import { Alert } from '@happyvertical/smrt-ui/feedback';
import { Form, FormGroup, Input, Select } from '@happyvertical/smrt-ui/forms';
import { useI18n } from '@happyvertical/smrt-ui/i18n';
import { PageHeader } from '@happyvertical/smrt-ui/layout';
import { Button, Card } from '@happyvertical/smrt-ui/ui';
import { untrack } from 'svelte';
import { M } from '../../../../lib/i18n/cookbook.js';
import NativeRecordPager from '../../../../lib/native-operations/NativeRecordPager.svelte';
import type { NativeOperationChoice } from '../../../../lib/native-operations/forms.js';
import type { PageProps } from './$types';

const { t } = useI18n();

let { data, form }: PageProps = $props();
let pending = $state(false);
let ready = $state(false);
$effect(() => { ready = true; });
let operationId = $state(untrack(() => form?.operationId ?? data.operationId));
let values = $state<Record<string, string>>(untrack(() => form?.values ?? starting()));
let selected = $state<Record<string, NativeOperationChoice>>(untrack(() => form?.selected ?? {}));
/** Today, and the currency used last, both still editable. */
function starting(): Record<string, string> {
  const now = new Date();
  const today = [now.getFullYear(), now.getMonth() + 1, now.getDate()].map((part) => String(part).padStart(2, '0')).join('-');
  return {
    ...Object.fromEntries(data.view.fields.filter(({ kind, required }) => kind === 'date' && required).map(({ name }) => [name, today])),
    ...(data.currency ? { currency: data.currency } : {}),
  };
}
let route = '';
let lastForm: typeof form;
$effect(() => {
  const next = `${data.view.recipeId}/${data.view.operation}`;
  if (route !== next || (form && form !== lastForm)) {
    route = next;
    operationId = form?.operationId ?? data.operationId;
    values = form?.values ?? starting();
    selected = form?.selected ?? {};
    pending = false;
  }
  lastForm = form;
});
const missing = $derived(data.missing.filter(({ name }) => !selected[name]));
// Everything on one page needs no search or paging.
const longLists = $derived(data.view.fields.filter(({ name }) => {
  const state = data.paging[name];
  return state && (state.more || state.page > 1 || !!state.search);
}));

let notice = $state<HTMLElement>();
// A form post reloads the page, so its answer has to be brought to the reader.
$effect(() => { notice?.focus(); });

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
    backHref="/operations"
    backLabel={t(M['cookbook.native.back_to_operations'])}
  />
  {#if form?.success}
    <div bind:this={notice} tabindex="-1"><Alert variant="success">{form.success}</Alert></div>
    <div class="actions">
      {#if data.next}<Button href={data.next.href}>{data.next.title}</Button>{/if}
      <Button href="/operations" variant={data.next ? 'secondary' : 'primary'}>{t(M['cookbook.native.done'])}</Button>
      <Button href={`/operations/${encodeURIComponent(data.view.recipeId)}/${encodeURIComponent(data.view.operation)}`} variant="secondary" data-sveltekit-reload>{t(M['cookbook.native.record_another'])}</Button>
    </div>
  {:else}
    {#if form?.message}<div bind:this={notice} tabindex="-1"><Alert variant="error">{form.insufficientStock ? t(M['cookbook.native.insufficient_stock']) : form.message}</Alert></div>{/if}
    {#each missing as item (item.name)}
      <Alert variant="info">
        <div class="missing">
          <span>{t(M['cookbook.native.missing_reference'], { field: item.label })}</span>
          <Button href={item.href} variant="secondary" size="sm">{t(M['cookbook.native.add_missing'], { field: item.label })}</Button>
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
          {#each data.view.fields as field (field.name)}
            <FormGroup label={field.label} required={field.required}>
              {#if field.kind === 'select'}
                <Select name={field.name} required={field.required} value={values[field.name] ?? ''} onchange={(event) => {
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
                <Input name={field.name} type={field.kind === 'money' ? 'text' : field.kind} inputmode={field.kind === 'money' ? 'decimal' : undefined} required={field.required} value={values[field.name] ?? ''} oninput={(event) => { values[field.name] = event.currentTarget.value; }} maxlength={field.maxLength} step={field.kind === 'number' ? 'any' : undefined} />
              {/if}
            </FormGroup>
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
