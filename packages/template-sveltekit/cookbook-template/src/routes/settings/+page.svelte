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
import {
  ConnectAi,
  connectAiNavigation,
  createConnectAiClient,
  type ConnectAiState,
} from '@happyvertical/smrt-svelte/connect-ai';
import { OwnerApprovalsSettings } from '@happyvertical/smrt-svelte/settings';
import { Alert } from '@happyvertical/smrt-ui/feedback';
import { Toggle } from '@happyvertical/smrt-ui/forms';
import { useI18n } from '@happyvertical/smrt-ui/i18n';
import { PageHeader } from '@happyvertical/smrt-ui/layout';
import { Button, Card } from '@happyvertical/smrt-ui/ui';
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
// Follows the saved setting; a refused change goes back to it.
let prebuilt = $derived(data.prebuilt.enabled);
async function savePrebuilt(enabled: boolean) {
  if (busy) return;
  busy = true;
  saveFailed = false;
  try {
    const response = await fetch('/api/cookbook/prebuilt', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ enabled, revision: data.prebuilt.revision }) });
    if (response.ok) await invalidateAll();
    else saveFailed = true;
  } catch { saveFailed = true; }
  finally {
    if (saveFailed) prebuilt = data.prebuilt.enabled;
    busy = false;
  }
}
const transport = createAssistantHttpTransport({ endpoint: '/api/assistant' });
const actions = $derived([
  ...(data.hasNativeRecipes ? [{ href: '/operations', label: t(M['cookbook.native.operations']), help: t(M['cookbook.settings.operations_help']) }] : []),
  ...(data.canImportWorkbook ? [{ href: '/workbook', label: t(M['cookbook.workbook.title']), help: t(M['cookbook.settings.workbook_help']) }] : []),
  { href: '/settings/backup', label: t(M['cookbook.backup.title']), help: t(M['cookbook.backup.description']) },
  { href: '/settings/phone-access', label: t(M['cookbook.phone_access.title']), help: t(M['cookbook.phone_access.description']) },
  { href: '/onboarding?restart=1', label: t(M['cookbook.settings.template']), help: t(M['cookbook.settings.template_help']) },
]);
const rowId = (href: string) => `settings${href.replace(/\W+/g, '-')}`;
</script>

<svelte:window onhashchange={aim} />
<svelte:head>
  <title>{shellT(ShellM["template_sveltekit.page.settings_my_app"], { application: appTitle(data, shellT(ShellM["template_sveltekit.layout.my_app"])) })}</title>
</svelte:head>

{#snippet apiKeyForm()}
  <ApiKeyForm inference={data.inference} {client} path="/settings/inference" onready={async () => { await invalidateAll(); ai.screen = 'choices'; }} />
{/snippet}

{#snippet heading(id: string, title: string, line: string)}
  <header class="settings__head">
    <h2 {id}>{title}</h2>
    <p>{line}</p>
  </header>
{/snippet}

<main class="settings">
  <PageHeader title={t(M['cookbook.settings.title'])} subtitle={t(M['cookbook.settings.subtitle'])} />

  <section aria-labelledby="settings-app">
    <Card padding="sm">
      {@render heading('settings-app', t(M['cookbook.settings.app']), t(M['cookbook.settings.app_line']))}
      <ul class="settings__rows">
        {#each actions as action (action.href)}
          <li class="settings__row">
            <p id={rowId(action.href)}>{action.help}</p>
            <Button href={action.href} variant="secondary" size="sm" aria-describedby={rowId(action.href)}>{action.label}</Button>
          </li>
        {/each}
        <li class="settings__row">
          <p>{t(M['cookbook.settings.prebuilt_help'])}</p>
          <Toggle label={shellT(ShellM["template_sveltekit.page.prebuilt_components"])} bind:checked={prebuilt} disabled={busy} onchange={savePrebuilt} />
        </li>
      </ul>
      {#if busy}<p role="status">{t(M['cookbook.settings.saving'])}</p>{/if}
      {#if saveFailed}<Alert variant="error">{shellT(ShellM["template_sveltekit.page.the_setting_could_not_be_saved_refresh_and_try_again"])}</Alert>{/if}
    </Card>
  </section>

  <div id="connect-ai" bind:this={connectAi} style:min-block-size={aimed ? '100dvh' : undefined}>
    <Card padding="sm">
      {@render heading('settings-ai', t(M['cookbook.settings.ai']), t(M['cookbook.settings.ai_line']))}
      <ConnectAi {client} variant="settings" headingId="settings-ai" headingLevel={3} apiKeyHref="/settings/inference" {apiKeyForm} bind:screen={ai.screen} onchange={reportConnection} />
      {#if ai.screen !== 'api-key'}
        <div class="settings__foot"><Button href="/settings/inference" variant="secondary" size="sm">{t('ui.connect_ai.compact_advanced')}</Button></div>
      {/if}
    </Card>
  </div>

  <section aria-labelledby="settings-language">
    <Card padding="sm">
      {@render heading('settings-language', t(M['cookbook.settings.language']), t(M['cookbook.settings.language_line']))}
      <div class="settings__language"><LanguageSwitcher snapshot={data.i18n} enabledLocales={data.languageConfiguration.enabledLocales} /></div>
    </Card>
  </section>

  <Card padding="sm">
    <div class="settings__approvals">
      {@render heading('settings-approvals', t(M['cookbook.approvals.title']), t(M['cookbook.settings.approvals_line']))}
      <OwnerApprovalsSettings approvals={data.approvals} {transport} ondecided={invalidateAll} onsettled={invalidateAll} />
    </div>
  </Card>
</main>

<style>
  @layer smrt.reset, smrt.structure, smrt.theme;

  @layer smrt.structure {
    .settings {
      display: grid;
      grid-template-columns: minmax(0, 1fr);
      gap: var(--smrt-spacing-lg, 1.25rem);
      max-inline-size: 48rem;
      padding: var(--smrt-spacing-xl, 1.5rem);
    }
    .settings h2,
    .settings p {
      margin: 0;
    }
    .settings__head {
      display: grid;
      gap: var(--smrt-spacing-xs, 0.25rem);
      margin-block-end: var(--smrt-spacing-md, 1rem);
    }
    .settings__rows {
      display: grid;
      margin: 0;
      padding: 0;
      list-style: none;
    }
    .settings__row {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      justify-content: space-between;
      gap: var(--smrt-spacing-sm, 0.75rem) var(--smrt-spacing-md, 1rem);
      padding-block: var(--smrt-spacing-sm, 0.75rem);
    }
    .settings__row p {
      flex: 1 1 14rem;
      min-inline-size: 0;
    }
    .settings__foot {
      margin-block-start: var(--smrt-spacing-md, 1rem);
    }
    .settings__language :global(form) {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      gap: var(--smrt-spacing-sm, 0.75rem);
    }
    /* The list's own heading still names it for a screen reader; the card shows one. */
    .settings__approvals :global(section > h2) {
      display: none;
    }
    .settings__approvals :global(section) {
      display: grid;
      grid-template-columns: minmax(0, 1fr);
      gap: var(--smrt-spacing-sm, 0.75rem);
    }
    @media (max-width: 30rem) {
      .settings {
        padding: var(--smrt-spacing-md, 1rem);
      }
    }
  }

  @layer smrt.theme {
    .settings h2 {
      font-size: var(--smrt-typography-title-medium-size);
      font-weight: 600;
    }
    .settings__head p,
    .settings__row p {
      color: var(--smrt-color-on-surface-variant);
    }
    .settings__row {
      border-block-start: var(--smrt-hairline);
    }
  }
</style>
