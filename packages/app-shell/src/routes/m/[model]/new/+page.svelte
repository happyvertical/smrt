<script lang="ts">
import { useI18n as useShellI18n } from '@happyvertical/smrt-ui/i18n';
import { M as ShellM } from '../../../../i18n/messages.js';

const shellI18n = useShellI18n();
const shellT = shellI18n.t;
const { singularLabel } = $derived(
  createLocalizedFields(shellT, shellI18n.locale),
);

import RecordForm from '#lib/components/RecordForm.svelte';
import { can } from '#lib/ui/access.js';
import { createLocalizedFields } from '#lib/ui/fields.js';
import type { PageProps } from './$types';

let { data }: PageProps = $props();

const description = $derived(data.description);
const info = $derived(description?.models[data.model]);
</script>

<svelte:head><title>{shellT(ShellM["app_shell.page.new"])} {info ? singularLabel(info.label).toLowerCase() : data.model}</title></svelte:head>

{#if description && info}
  <div class="smrt-app-shell__page">
    <header class="smrt-app-shell__head">
      <h1>{shellT(ShellM["app_shell.page.new"])} {singularLabel(info.label).toLowerCase()}</h1>
    </header>
    {#if can(description, data.model, 'create')}
      <RecordForm
        model={data.model}
        {description}
        references={data.references}
        prefill={data.prefill}
        returnTo={data.returnTo}
      />
    {:else}
      <p class="smrt-app-shell__muted" role="status">{shellT(ShellM["app_shell.page.you_can_look_at"])} {info.label.toLowerCase()} {shellT(ShellM["app_shell.page.but_not_add_to_them_ask_the_owner_if_you_need_to"])}</p>
    {/if}
  </div>
{/if}
