<script lang="ts">
import { useI18n as useShellI18n } from '@happyvertical/smrt-ui/i18n';
import { M as ShellM } from '../../../i18n/messages.js';
import { localizeStoredMessage } from '../../../i18n/stored.js';

const shellI18n = useShellI18n();
const shellT = shellI18n.t;
const { postSetting } = $derived(
  createLocalizedSettingsClient(shellT, shellI18n.locale),
);

import { InferenceSettingsPanel } from '@happyvertical/smrt-inference/svelte';
import { ShellSettingsPage } from '@happyvertical/smrt-svelte/app';
import {
  ownAddress,
  serviceAwaitingKey,
} from '@happyvertical/smrt-svelte/connect-ai';
import ModelReview from '#lib/assistant/ModelReview.svelte';
import { createLocalizedSettingsClient } from '#lib/ui/settings-client.js';
import { goto } from '$app/navigation';
import { page } from '$app/state';
import type { PageProps } from './$types';

let { data, form }: PageProps = $props();

// Opened from the welcome steps: offer the way back.
const fromWelcome = $derived(page.url.searchParams.get('from') === 'welcome');

let busy = $state(false);
let message = $state<string | null>(null);
let error = $state<string | null>(null);
let discovered = $state<
  { service: string; baseUrl: string; models: string[] }[]
>([]);

// Run one save: busy while pending, then the outcome as a flash.
async function save(action: string, payload: unknown) {
  busy = true;
  message = error = null;
  const outcome = await postSetting(action, payload);
  busy = false;
  if (outcome.ok) message = ShellM['app_shell.page.saved'];
  else error = outcome.error ?? ShellM['app_shell.page.the_change_was_refused'];
  return outcome;
}

const service = serviceAwaitingKey<{ provider?: string; baseUrl?: string }>();

// A probe returns a result instead of saving anything.
async function probe(action: string, payload: unknown) {
  const outcome = await postSetting(action, payload, { reload: false });
  if (!outcome.ok || !outcome.data?.result) {
    return {
      reachable: false,
      detail:
        outcome.error ?? shellT(ShellM['app_shell.page.the_probe_failed']),
    };
  }
  return outcome.data.result as { reachable: boolean; detail: string };
}

async function discover(): Promise<void> {
  const outcome = await postSetting('discoverModels', {}, { reload: false });
  discovered = (outcome.data?.discovered as typeof discovered) ?? [];
}
</script>

<svelte:head>
  <title>{shellT(ShellM["app_shell.page.inference_settings"])}</title>
</svelte:head>

<ShellSettingsPage basePath="/settings" title={shellT(ShellM["app_shell.page.inference"])}>
  {#if page.url.searchParams.has('modelReview') || form?.modelReviewOutcome}
    <ModelReview review={data.modelReview} outcome={form?.modelReviewOutcome} />
  {/if}
  {#if fromWelcome}
    <p><a class="smrt-app-shell__link" href="/welcome">{shellT(ShellM["app_shell.page.back_to_the_welcome_steps"])}</a></p>
  {/if}
  <p class="smrt-app-shell__muted">
    {shellT(ShellM["app_shell.page.advanced_finetune_the_api_provider_model_and_key_the_assistant_uses_when_yo"])}
    <a class="smrt-app-shell__link" href="/settings/assistant">{shellT(ShellM["app_shell.page.assistant_settings_label"])}</a>.
  </p>
  <!-- The owner is the only person here: the key they save is the one the
       assistant uses on its next turn. The page never receives a key back. -->
  <InferenceSettingsPanel
    defaults={data.defaults}
    providers={data.providers}
    discoveredModels={discovered}
    tiers={data.tiers}
    defaultTier={data.defaultTier}
    aliases={data.aliases}
    fusions={data.fusions}
    usage={data.usage}
    historyCostBasisCaption={shellT('inference.prompt_history.recorded_cost_basis')}
    onHistory={data.canEdit ? async (request) => {
      const response = await fetch('/api/inference/history', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(request) });
      if (!response.ok) throw new Error('History unavailable');
      return response.json();
    } : undefined}
    onCompare={data.canEdit ? async (request) => {
      const response = await fetch('/api/inference/compare', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(request) });
      if (!response.ok) throw new Error('Comparison unavailable');
      return response.json();
    } : undefined}
    transcriptHref={(filters) => `/api/inference/transcripts?${new URLSearchParams(Object.entries(filters).filter((entry): entry is [string, string] => typeof entry[1] === 'string'))}`}

    transcripts={data.transcripts}
    appEditable={data.canEdit && !data.hosted}
    hostedModeAvailable={data.hosted}
    scope={data.hosted ? 'tenant' : 'app'}
    contextKey={data.tenantId}
    {busy}
    message={localizeStoredMessage(message,shellT)}
    error={localizeStoredMessage(error,shellT)}
    onSaveDefaults={async (chosen) => {
      const change = chosen.mode === 'byo' ? ownAddress(chosen, data.defaults) : chosen;
      service.saved(change, (await save('saveDefaults', change)).errorKey);
    }}
    onSaveKey={async (change) => {
      const { ok } = await save('saveKey', service.withKey(ownAddress(change, data.defaults)));
      // A refusal has to throw: only then does the panel not call the key saved.
      if (!ok) throw new Error('The key was not saved.');
      service.done();
    }}
    onTestConnection={(request) => probe('testConnection', request)}
    onDiscoverModels={discover}
    onSaveTier={(change) => save('saveTier', change)}
    onSaveDefaultTier={(change) => save('saveDefaultTier', change)}
    onSaveAlias={(change) => save('saveAlias', change)}
    onTestCandidate={(candidate) => probe('testCandidate', candidate)}
    onSaveFusion={(change) => save('saveFusion', change)}
    onSaveTranscripts={(change) => save('saveTranscripts', change)}
    onUsageGroupBy={(by) =>
      goto(`${page.url.pathname}?by=${by.join(',')}`, {
        reset: false,
        replaceState: true,
      })}
  />
</ShellSettingsPage>
