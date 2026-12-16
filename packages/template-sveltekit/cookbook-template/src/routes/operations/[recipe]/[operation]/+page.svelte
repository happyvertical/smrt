<script lang="ts">
import { useI18n } from '@happyvertical/smrt-ui/i18n';
import { M } from '../../../../lib/i18n/cookbook.js';
import { Form, FormGroup, Input, Select } from '@happyvertical/smrt-ui/forms';
import { Button } from '@happyvertical/smrt-ui/ui';
import type { PageProps } from './$types';

const { t } = useI18n();

let { data, form }: PageProps = $props();
let pending = $state(false);
const missingReference = $derived(data.view.fields.some((field) => field.required && field.options?.length === 0));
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
    <Form method="POST" preventDefault={false} stagedReview={false} onsubmit={() => { pending = true; }}>
      <div class="fields">
        <Input name="operationId" type="hidden" value={form?.operationId ?? data.operationId} interaction={false} />
        {#each data.view.fields as field (field.name)}
          <FormGroup label={field.label} required={field.required}>
            {#if field.kind === 'select'}
              <Select name={field.name} required={field.required} value={form?.values?.[field.name] ?? ''}>
                <option value="">{t(M['cookbook.native.choose_option'])}</option>
                {#each field.options ?? [] as option (option.id)}
                  <option value={option.id}>{option.label}</option>
                {/each}
              </Select>
            {:else}
              <Input name={field.name} type={field.kind} required={field.required} value={form?.values?.[field.name] ?? ''} maxlength={field.maxLength} step={field.kind === 'number' ? 'any' : undefined} />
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
