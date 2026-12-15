<script lang="ts">
import { useI18n } from '@happyvertical/smrt-ui/i18n';
import BusinessSettingsForm from '#lib/components/BusinessSettingsForm.svelte';
import { api } from '#lib/ui/api.js';
import { goto } from '$app/navigation';
import type { BusinessSettingsPatch } from '../../../engine/business-settings.js';
import { M } from '../../../i18n/messages.js';
import { localizeStoredMessage } from '../../../i18n/stored.js';
import type { PageProps } from './$types';

let { data }: PageProps = $props();
const { t } = useI18n();
let busy = $state(false);
let error = $state('');

async function submit(patch: BusinessSettingsPatch) {
  if (busy) return;
  error = '';
  if (!Object.keys(patch).length) return;
  busy = true;
  try {
    await api('/api/shell/business-settings', {
      method: 'POST',
      target: null,
      body: { expectedRevision: data.revision, patch },
    });
    await goto('/changes', { invalidateAll: true });
  } catch (cause) {
    error =
      cause instanceof Error
        ? cause.message
        : M['app_shell.business_settings.settings_invalid'];
  } finally {
    busy = false;
  }
}
</script>

<svelte:head><title>{t(M['app_shell.business_settings.title'])}</title></svelte:head>
<div class="smrt-app-shell__page" data-smrt-component="BusinessSettings">
  <header class="smrt-app-shell__head">
    <h1>{t(M['app_shell.business_settings.title'])}</h1>
    <p>{t(M['app_shell.business_settings.description'])}</p>
  </header>
  {#if error}<p role="alert">{localizeStoredMessage(error, t)}</p>{/if}
  {#key data.revision}
    <BusinessSettingsForm values={data.values} {busy} onsubmit={submit} />
  {/key}
</div>
