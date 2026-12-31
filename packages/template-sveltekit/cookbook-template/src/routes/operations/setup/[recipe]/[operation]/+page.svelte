<script lang="ts">
import { Alert } from '@happyvertical/smrt-ui/feedback';
import { Form, FormGroup, Input, Select } from '@happyvertical/smrt-ui/forms';
import { useI18n } from '@happyvertical/smrt-ui/i18n';
import { PageHeader } from '@happyvertical/smrt-ui/layout';
import { Button, Card } from '@happyvertical/smrt-ui/ui';
import { M } from '../../../../../lib/i18n/cookbook.js';
import type { PageProps } from './$types';

const { t } = useI18n();
let { data, form }: PageProps = $props();

let busy = $state(false);
let editing = $state(false);
let notice = $state<HTMLElement>();
const review = $derived(editing ? undefined : form?.review);
const problem = $derived(
  form?.invalidField
    ? t(M['cookbook.native.setup_invalid'], { field: form.invalidField })
    : form?.message
      ? form.message
      : form?.reviewAgain
        ? t(M['cookbook.native.setup_review_again'])
        : form?.unavailable
          ? t(M['cookbook.native.setup_unavailable'])
          : '',
);

const back = $derived(data.record?.href ?? '/operations/review');
/** The change stays on its product through each step. */
const step = (name: string) =>
  `?/${name}${data.record ? `&record=${encodeURIComponent(data.record.id)}` : ''}`;
const shown = (name: string) =>
  form?.values?.[name] ?? data.record?.values[name] ?? '';

// A form post reloads the page, so its answer has to be brought to the reader.
$effect(() => {
  notice?.focus();
});

/** The first submit wins; the page is replaced by its answer. */
function submitting(event: SubmitEvent) {
  if (busy) event.preventDefault();
  else busy = true;
}
</script>

<svelte:head><title>{data.view.title}</title></svelte:head>
<svelte:window onpageshow={(event) => { if (event.persisted) busy = false; }} />

<main class="setup">
  <PageHeader
    title={data.view.title}
    subtitle={data.view.consequence}
    backHref={back}
    backLabel={t(M[data.record ? 'cookbook.product.view' : 'cookbook.native.setup_back'])}
  />
  {#if form?.success}
    <div bind:this={notice} tabindex="-1"><Alert variant="success">{form.success}</Alert></div>
    <div class="actions"><Button href={back}>{t(M['cookbook.native.done'])}</Button></div>
  {:else if review}
    <Card>
      <div class="stack">
        <h2>{t(M['cookbook.native.setup_check'])}</h2>
        <dl>
          {#each review.fields as field (field.name)}
            <div><dt>{field.label}</dt><dd>{field.value}</dd></div>
          {/each}
        </dl>
        <Form action={step('approve')} method="POST" preventDefault={false} stagedReview={false} onsubmit={submitting}>
          <Input name="revision" type="hidden" value={review.revision} interaction={false} />
          <Input name="digest" type="hidden" value={review.digest} interaction={false} />
          <Input name="input" type="hidden" value={review.input} interaction={false} />
          <div class="actions">
            <Button type="submit" loading={busy}>{t(M['cookbook.native.setup_confirm'])}</Button>
            <Button variant="ghost" disabled={busy} onclick={() => { editing = true; }}>{t(M['cookbook.native.setup_change'])}</Button>
          </div>
        </Form>
      </div>
    </Card>
  {:else}
    {#if problem}
      <div bind:this={notice} tabindex="-1"><Alert variant="error">{problem}</Alert></div>
    {/if}
    <Card>
      <Form action={step('preview')} method="POST" preventDefault={false} stagedReview={false} onsubmit={submitting}>
        <div class="stack fields">
          <Input name="operationId" type="hidden" value={form?.operationId ?? data.operationId} interaction={false} />
          {#each data.view.fields as field (field.name)}
            <FormGroup label={field.label} required={field.required}>
              {#if data.record && field.name === data.view.record}
                <span class="fixed">{data.record.name}</span>
                <Input name={field.name} type="hidden" value={data.record.id} interaction={false} />
              {:else if field.kind === 'select'}
                <Select name={field.name} required={field.required} value={shown(field.name)}>
                  <option value="">{t(M['cookbook.native.choose_option'])}</option>
                  {#each field.options ?? [] as option (option.id)}
                    <option value={option.id}>{option.label}</option>
                  {/each}
                </Select>
              {:else}
                <Input name={field.name} type={field.kind} required={field.required} value={shown(field.name)} maxlength={field.maxLength} />
              {/if}
            </FormGroup>
          {/each}
          <div class="actions">
            <Button type="submit" loading={busy}>{t(M['cookbook.native.setup_review'])}</Button>
          </div>
        </div>
      </Form>
    </Card>
  {/if}
</main>

<style>
@layer smrt.reset, smrt.structure, smrt.theme;

@layer smrt.structure {
  .setup { display: grid; align-content: start; grid-template-columns: minmax(0, 1fr); gap: var(--smrt-spacing-4); max-inline-size: 40rem; padding: var(--smrt-spacing-6); }
  .setup > :global([data-smrt-component='PageHeader']) { margin-block-end: 0; }
  .stack { display: grid; grid-template-columns: minmax(0, 1fr); gap: var(--smrt-spacing-4); }
  .fields { max-inline-size: 28rem; }
  .actions { display: flex; flex-wrap: wrap; gap: var(--smrt-spacing-2); }
  h2, dl, dd { margin: 0; }
  dl { display: grid; gap: var(--smrt-spacing-2); }
  dl > div { display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 1fr); gap: var(--smrt-spacing-3); }
  dt, dd, .fixed { overflow-wrap: anywhere; }
  @media (max-width: 30rem) {
    .setup { padding: var(--smrt-spacing-4); }
  }
}

@layer smrt.theme {
  h2 { font: var(--smrt-typography-title-medium-font); }
  dt { color: var(--smrt-color-on-surface-variant); }
  [tabindex='-1']:focus { outline: none; }
}
</style>
