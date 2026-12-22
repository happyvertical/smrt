<script lang="ts">
import { useI18n as useShellI18n } from '@happyvertical/smrt-ui/i18n';
import { M as ShellM } from '../../lib/i18n/cookbook.js';
import {M} from '../../lib/i18n/cookbook.js';
import { appTitle } from '../../lib/app-title.js';
const shellI18n = useShellI18n();
const shellT = shellI18n.t;

import {
  createAssistantHttpTransport,
} from '@happyvertical/smrt-chat/svelte';
import { ShellSettingsPage } from '@happyvertical/smrt-svelte/app';
import {
  ConnectAi,
  connectAiNavigation,
  createConnectAiClient,
  type ConnectAiState,
} from '@happyvertical/smrt-svelte/connect-ai';
import { OwnerApprovalsSettings } from '@happyvertical/smrt-svelte/settings';
import { signOut } from '@happyvertical/smrt-template-sveltekit/host/sveltekit-client';
import { Toggle } from '@happyvertical/smrt-ui/forms';
import { useI18n } from '@happyvertical/smrt-ui/i18n';
import { Button } from '@happyvertical/smrt-ui/ui';
import { goto, invalidateAll } from '$app/navigation';
import { page } from '$app/state';
import ApiKeyForm from '../../lib/components/ApiKeyForm.svelte';
import LanguageSwitcher from '#lib/i18n/LanguageSwitcher.svelte';
import { onMount, tick, untrack } from 'svelte';
import type { PageProps } from './$types';

let { data }: PageProps = $props();

const { t } = useI18n();
// The same gating as onboarding: the managed local model route is always
// mounted; detected local servers need the desktop host (workbook services).
const client = createConnectAiClient({ endpoint: '/api/connect-ai', localServers: untrack(() => data.workbookAvailable), managedLocalModel: true, builtInModel: true });
const ai = connectAiNavigation(() => page.url, goto);
// The assistant pane is drawn from the page's data: load it again when an AI
// is connected, replaced, stopped or lost, not on every status read.
let connection: string | undefined;
function reportConnection(info: ConnectAiState, ready: boolean) {
  const next = JSON.stringify([ready, info.selection ?? null]);
  if (connection !== undefined && connection !== next) void invalidateAll();
  connection = next;
}
// "/settings#connect-ai" opens at Connect AI. Its choices load after the page
// has scrolled, so keep room for it to stay at the top.
let connectAi = $state<HTMLElement>();
let aimed = $state(false);
async function aim() {
  aimed = location.hash === '#connect-ai';
  await tick();
  if (aimed) connectAi?.scrollIntoView();
}
onMount(aim);
let busy = $state(false);
let saveFailed = $state(false);
const transport = createAssistantHttpTransport({ endpoint: '/api/assistant' });
</script>

<svelte:window onhashchange={aim} />
<svelte:head>
  <title>{shellT(ShellM["template_sveltekit.page.settings_my_app"], { application: appTitle(data, shellT(ShellM["template_sveltekit.layout.my_app"])) })}</title>
</svelte:head>

{#snippet apiKeyForm()}
  <ApiKeyForm inference={data.inference} {client} path="/settings/inference" onready={async () => { await invalidateAll(); ai.screen = 'choices'; }} />
{/snippet}

<!-- Appearance, account, and layout; preferences persist through the shell storageKey. -->
<ShellSettingsPage onSignOut={signOut}>
  <LanguageSwitcher snapshot={data.i18n} enabledLocales={data.languageConfiguration.enabledLocales} />
  {#if data.hasNativeRecipes}<Button href="/operations">{t(M['cookbook.native.operations'])}</Button>{/if}
  {#if data.canImportWorkbook}<Button href="/workbook">{t(M['cookbook.workbook.title'])}</Button>{/if}
  <OwnerApprovalsSettings approvals={data.approvals} {transport} ondecided={invalidateAll} onsettled={invalidateAll} />
  <Button href="/onboarding?restart=1">{t(M['cookbook.settings.template'])}</Button>
  <div id="connect-ai" bind:this={connectAi} style:min-block-size={aimed ? '100dvh' : undefined}><ConnectAi {client} variant="settings" apiKeyHref="/settings/inference" {apiKeyForm} bind:screen={ai.screen} onchange={reportConnection} /></div>
  <Toggle label={shellT(ShellM["template_sveltekit.page.prebuilt_components"])} checked={data.prebuilt.enabled} disabled={busy} onchange={async enabled => {
    busy = true;
    saveFailed = false;
    try {
      const response = await fetch('/api/cookbook/prebuilt', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ enabled, revision: data.prebuilt.revision }) });
      if (!response.ok) {
        saveFailed = true;
        return;
      }
      await invalidateAll();
    } catch { saveFailed = true; }
    finally { busy = false; }
  }} />
  {#if saveFailed}<p role="alert">{shellT(ShellM["template_sveltekit.page.the_setting_could_not_be_saved_refresh_and_try_again"])}</p>{/if}
</ShellSettingsPage>
