<script lang="ts">
import { useI18n } from '@happyvertical/smrt-ui/i18n';
import RecordForm from '#lib/components/RecordForm.svelte';
import RelatedRecords from '#lib/components/RelatedRecords.svelte';
import TransactionDetail from '#lib/components/TransactionDetail.svelte';
import { recordLabel, singularLabel } from '#lib/ui/fields.js';
import { page } from '$app/state';
import { M } from '../../../../i18n/messages.js';
import type { PageProps } from './$types';

let { data }: PageProps = $props();

const description = $derived(data.description);
const info = $derived(description?.models[data.model]);
const { t } = useI18n();
const printHref = $derived.by(() => {
  const lang = page.url.searchParams.get('lang');
  const search = lang ? `?${new URLSearchParams({ lang })}` : '';
  return `${page.url.pathname.replace(/\/$/, '')}/print${search}`;
});
</script>

<svelte:head><title>{info ? recordLabel(info, data.record) : data.model}</title></svelte:head>

{#if description && info}
  <div class="smrt-app-shell__page">
    {#if data.transaction}
      <TransactionDetail document={data.transaction} {printHref} />
    {:else}
      <header class="smrt-app-shell__head">
        <div>
          <h1>{recordLabel(info, data.record)}</h1>
          <p class="smrt-app-shell__sub">{singularLabel(info.label)}</p>
        </div>
      </header>
    {/if}
    {#snippet recordForm()}
      <RecordForm
        model={data.model}
        {description}
        record={data.record}
        references={data.references}
        referenceLinks={data.referenceLinks}
      />
    {/snippet}
    {#if data.transaction}
      <details>
        <summary>{t(M['app_shell.transaction_detail.record_fields'])}</summary>
        {@render recordForm()}
      </details>
    {:else}
      {@render recordForm()}
    {/if}
    <RelatedRecords
      model={data.model}
      {description}
      record={data.record}
      related={data.related}
      references={data.relatedReferences}
      omitRelation={data.transaction?.lineRelationKey}
    />
  </div>
{/if}
