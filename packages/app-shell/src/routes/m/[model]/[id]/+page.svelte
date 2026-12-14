<script lang="ts">
import { useI18n } from '@happyvertical/smrt-ui/i18n';
import RecordForm from '#lib/components/RecordForm.svelte';
import RelatedRecords from '#lib/components/RelatedRecords.svelte';
import { ApiError, api } from '#lib/ui/api.js';
import { recordLabel, singularLabel } from '#lib/ui/fields.js';
import { invalidateAll } from '$app/navigation';
import { M } from '../../../../i18n/messages.js';
import type { PageProps } from './$types';

let { data }: PageProps = $props();

const description = $derived(data.description);
const info = $derived(description?.models[data.model]);
const posting = $derived(description?.salePosting);
const showSaleStatus = $derived(posting?.sale.model === data.model);
const { t } = useI18n();
let busy = $state(false);
let problem = $state('');

async function postSavedSale() {
  busy = true;
  problem = '';
  try {
    await api(`/api/shell/sales/${encodeURIComponent(data.record.id)}/post`, {
      method: 'POST',
      target: null,
    });
    await invalidateAll();
  } catch (error) {
    problem =
      error instanceof ApiError ? error.message : t(M['app_shell.sale.retry']);
  } finally {
    busy = false;
  }
}
</script>

<svelte:head><title>{info ? recordLabel(info, data.record) : data.model}</title></svelte:head>

{#if description && info}
  <div class="smrt-app-shell__page">
    <header class="smrt-app-shell__head">
      <div>
        <h1>{recordLabel(info, data.record)}</h1>
        <p class="smrt-app-shell__sub">{singularLabel(info.label)}</p>
      </div>
    </header>
    <RecordForm
      model={data.model}
      {description}
      record={data.record}
      references={data.references}
      referenceLinks={data.referenceLinks}
      locked={data.saleLocked}
    />
    <RelatedRecords
      model={data.model}
      {description}
      record={data.record}
      related={data.related}
      references={data.relatedReferences}
      lockedRelation={showSaleStatus && data.saleLocked && posting
        ? { model: posting.line.model, field: posting.line.sale } : undefined}
    />
    {#if showSaleStatus && data.saleLocked}
      <p role="status">{t(M['app_shell.sale.posted'])}</p>
    {:else if showSaleStatus && description.mode === 'live' && !description.staff}
      {#if problem}
        <p role="alert" class="smrt-app-shell__alert smrt-app-shell__alert-error">{problem}</p>
      {/if}
      <button type="button" class="smrt-app-shell__btn smrt-app-shell__btn-primary" disabled={busy} onclick={postSavedSale}>
        {busy ? t(M['app_shell.sale.posting']) : t(M['app_shell.sale.post'])}
      </button>
    {/if}
  </div>
{/if}
