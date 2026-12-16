<script lang="ts">
import { Form, FormGroup, Input, Select } from '@happyvertical/smrt-ui/forms';
import { useI18n } from '@happyvertical/smrt-ui/i18n';
import { Button } from '@happyvertical/smrt-ui/ui';
import { M } from '../../../../../lib/i18n/cookbook.js';
import type { PageProps } from './$types';

const { t } = useI18n();
let { data, form }: PageProps = $props();
</script>

<main class="setup">
  <Button href="/operations/review">{t(M['cookbook.native.setup_back'])}</Button>
  <h1>{data.view.title}</h1>
  <p>{data.view.consequence}</p>
  {#if form?.success}
    <p role="status">{form.success}</p>
    <Button href="/operations/review">{t(M['cookbook.native.done'])}</Button>
  {:else if form?.review}
    <dl>
      {#each form.review.fields as field (field.name)}
        <div><dt>{field.label}</dt><dd>{field.value}</dd></div>
      {/each}
    </dl>
    <Form action="?/approve" method="POST" preventDefault={false} stagedReview={false}>
      <Input name="revision" type="hidden" value={form.review.revision} interaction={false} />
      <Input name="digest" type="hidden" value={form.review.digest} interaction={false} />
      <Input name="input" type="hidden" value={form.review.input} interaction={false} />
      <Button type="submit">{t(M['cookbook.native.setup_confirm'])}</Button>
    </Form>
  {:else}
    {#if form?.invalidField}
      <p role="alert">{t(M['cookbook.native.setup_invalid'], { field: form.invalidField })}</p>
    {:else if form?.message}
      <p role="alert">{form.message}</p>
    {:else if form?.reviewAgain}
      <p role="alert">{t(M['cookbook.native.setup_review_again'])}</p>
    {:else if form?.unavailable}
      <p role="alert">{t(M['cookbook.native.setup_unavailable'])}</p>
    {/if}
    <Form action="?/preview" method="POST" preventDefault={false} stagedReview={false}>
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
              <Input name={field.name} type={field.kind} required={field.required} value={form?.values?.[field.name] ?? ''} maxlength={field.maxLength} />
            {/if}
          </FormGroup>
        {/each}
        <Button type="submit">{t(M['cookbook.native.setup_review'])}</Button>
      </div>
    </Form>
  {/if}
</main>

<style>
  .setup { display: grid; justify-items: start; gap: var(--smrt-spacing-4); margin: var(--smrt-spacing-4); }
  .fields, dl { display: grid; gap: var(--smrt-spacing-3); max-inline-size: 32rem; }
  dd { margin-inline-start: 0; }
</style>
