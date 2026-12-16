<script lang="ts">
import { useI18n } from '@happyvertical/smrt-ui/i18n';
import RecordForm from '#lib/components/RecordForm.svelte';
import RelatedRecords from '#lib/components/RelatedRecords.svelte';
import TransactionDetail from '#lib/components/TransactionDetail.svelte';
import { can } from '#lib/ui/access.js';
import { recordLabel, singularLabel } from '#lib/ui/fields.js';
import {
  filteredHref,
  prefilledNewHref,
  reverseRelations,
} from '#lib/ui/related.js';
import { page } from '$app/state';
import { M } from '../../../../i18n/messages.js';
import type { PageProps } from './$types';

let { data }: PageProps = $props();

const description = $derived(data.description);
const info = $derived(description?.models[data.model]);
const { t } = useI18n();
const lineRelation = $derived.by(() => {
  const key = data.transaction?.lineRelationKey;
  if (!description || !key) return;
  return reverseRelations(description.models, data.model).find(
    (relation) =>
      relation.key === key &&
      (!description.staff || description.access?.[relation.model]?.read),
  );
});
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
      <TransactionDetail document={data.transaction} {printHref}>
        {#snippet lineActions()}
          {#if lineRelation}
            <div class="smrt-app-shell__actions">
              {#if can(description, lineRelation.model, 'create')}
                <a class="smrt-app-shell__btn smrt-app-shell__btn-small" href={prefilledNewHref(lineRelation.model, lineRelation.field, data.record.id)}>
                  {t(M['app_shell.related_records.add'])} {singularLabel(lineRelation.modelLabel).toLowerCase()}
                </a>
              {/if}
              <a class="smrt-app-shell__link" href={filteredHref(lineRelation.model, lineRelation.field, data.record.id)}>
                {t(M['app_shell.related_records.see_all'])} {lineRelation.modelLabel.toLowerCase()}
              </a>
            </div>
          {/if}
        {/snippet}
      </TransactionDetail>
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
