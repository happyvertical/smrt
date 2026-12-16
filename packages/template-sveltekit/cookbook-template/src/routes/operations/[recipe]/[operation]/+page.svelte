<script lang="ts">
import { useI18n } from '@happyvertical/smrt-ui/i18n';
import { M } from '../../../../lib/i18n/cookbook.js';
import { Form, FormGroup, Input, Select } from '@happyvertical/smrt-ui/forms';
import { Button } from '@happyvertical/smrt-ui/ui';
import { untrack } from 'svelte';
import NativeRecordPager from '../../../../lib/native-operations/NativeRecordPager.svelte';
import type { NativeOperationChoice } from '../../../../lib/native-operations/forms.js';
import type { PageProps } from './$types';

const { t } = useI18n();

let { data, form }: PageProps = $props();
let pending = $state(false);
let ready = $state(false);
$effect(() => { ready = true; });
let operationId = $state(untrack(() => form?.operationId ?? data.operationId));
let values = $state<Record<string, string>>(untrack(() => form?.values ?? {}));
let selected = $state<Record<string, NativeOperationChoice>>(untrack(() => form?.selected ?? {}));
let route = '';
let lastForm: typeof form;
$effect(() => {
  const next = `${data.view.recipeId}/${data.view.operation}`;
  if (route !== next || (form && form !== lastForm)) {
    route = next;
    operationId = form?.operationId ?? data.operationId;
    values = form?.values ?? {};
    selected = form?.selected ?? {};
    pending = false;
  }
  lastForm = form;
});
const missingReference = $derived(data.view.fields.some((field) =>
  field.required && field.options?.length === 0 && !selected[field.name],
));
</script>

<main class="operation">
  <Button href="/operations">{t(M['cookbook.native.operations'])}</Button>
  <h1>{data.view.title}</h1>
  <p>{data.view.consequence}</p>
  {#if form?.success}
    <p role="status">{form.success}</p>
    <Button href="/operations">{t(M['cookbook.native.done'])}</Button>
  {:else}
    {#if missingReference}<p>{t(M['cookbook.native.missing_references'])}</p>{/if}
    {#if form?.message}<p role="alert">{form.message}</p>{/if}
    {#each data.view.fields as field (field.name)}
      {#if ready && data.paging[field.name]}
        <NativeRecordPager scope={field.name} label={field.label} state={data.paging[field.name]} />
      {/if}
    {/each}
    <Form method="POST" preventDefault={false} stagedReview={false} onsubmit={() => { pending = true; }}>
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
              <Input name={field.name} type={field.kind} required={field.required} value={values[field.name] ?? ''} oninput={(event) => { values[field.name] = event.currentTarget.value; }} maxlength={field.maxLength} step={field.kind === 'number' ? 'any' : undefined} />
            {/if}
          </FormGroup>
        {/each}
        <Button type="submit" disabled={missingReference || pending}>{data.view.title}</Button>
      </div>
    </Form>
  {/if}
</main>

<style>
  .operation { display: grid; justify-items: start; gap: var(--smrt-spacing-4); margin: var(--smrt-spacing-4); }
  .fields { display: grid; gap: var(--smrt-spacing-3); max-inline-size: 32rem; }
</style>
