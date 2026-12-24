<script lang="ts">
import { useI18n as useShellI18n } from '@happyvertical/smrt-ui/i18n';
import ContextHelpButton from '#lib/components/ContextHelpButton.svelte';
import { M as ShellM } from '../../../../i18n/messages.js';

const shellI18n = useShellI18n();
const shellT = shellI18n.t;

import ComposeSale from '#lib/components/ComposeSale.svelte';
import RecordForm from '#lib/components/RecordForm.svelte';
import { can } from '#lib/ui/access.js';
import { modelHref } from '#lib/ui/menu.js';
import type { PageProps } from './$types';

let { data }: PageProps = $props();

const description = $derived(data.description);
const info = $derived(description?.models[data.model]);
const caption = $derived(
  data.documentDraft
    ? shellT(ShellM[data.documentDraft])
    : description?.salePosting?.sale.model === data.model &&
        (data.inventory || data.addLater)
      ? shellT(ShellM['app_shell.workbook_design.operation_sale'])
      : shellT(ShellM['app_shell.model.create_record'], {
          model: info?.label ?? data.model,
        }),
);
</script>

<svelte:head><title>{caption}</title></svelte:head>

{#if description && info}
  <div class="smrt-app-shell__page">
    <header class="smrt-app-shell__head">
      <div class="smrt-app-shell__heading-label"><h1>{caption}</h1><ContextHelpButton /></div>
    </header>
    {#if data.inventory && description.salePosting && can(description, data.model, 'create')}
      <ComposeSale
        posting={description.salePosting}
        models={description.models}
        inventory={data.inventory}
        references={data.references}
        changes={data.changes ?? null}
      />
    {:else if data.canCreate && can(description, data.model, 'create')}
      {#if data.addLater}
        <p>{shellT(ShellM['app_shell.sale.draft_hint'])}</p>
        <p><a class="smrt-app-shell__link" href={`${modelHref(data.model)}/new`}>{shellT(ShellM['app_shell.sale.add_now'])}</a></p>
      {/if}
      <RecordForm
        model={data.model}
        {description}
      dictationOwner={data.recordDictationScope}
        references={data.references}
        prefill={data.prefill}
        returnTo={data.returnTo}
        openOnCreate={Boolean(data.documentDraft)}
        fixedParent={data.transactionParent}
      />
    {:else if data.parentEntryOnly}
      <p role="status">{shellT(ShellM['app_shell.transaction_detail.open_editable_parent'])}</p>
      <a class="smrt-app-shell__link" href={modelHref(data.model)}>{shellT(ShellM['app_shell.record_form.back_to_list'])}</a>
    {:else}
      <p class="smrt-app-shell__muted" role="status">
        {shellT(ShellM['app_shell.model.read_only'], { model: info.label })}
      </p>
    {/if}
  </div>
{/if}
