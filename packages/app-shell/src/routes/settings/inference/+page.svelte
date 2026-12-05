<script lang="ts">
import { InferenceSettingsPanel } from '@happyvertical/smrt-inference/svelte';
import { ShellSettingsPage } from '@happyvertical/smrt-svelte/app';
import { postSetting } from '#lib/ui/settings-client.js';
import { goto } from '$app/navigation';
import { page } from '$app/state';
import type { PageProps } from './$types';

let { data }: PageProps = $props();

// Opened from the welcome steps: offer the way back.
const fromWelcome = $derived(page.url.searchParams.get('from') === 'welcome');

let busy = $state(false);
let message = $state<string | null>(null);
let error = $state<string | null>(null);
let discovered = $state<
  { service: string; baseUrl: string; models: string[] }[]
>([]);

// Run one save: busy while pending, then the outcome as a flash.
async function save(action: string, payload: unknown): Promise<void> {
  busy = true;
  message = error = null;
  const outcome = await postSetting(action, payload);
  busy = false;
  if (outcome.ok) message = 'Saved.';
  else error = outcome.error ?? 'The change was refused.';
}

// A probe returns a result instead of saving anything.
async function probe(action: string, payload: unknown) {
  const outcome = await postSetting(action, payload, { reload: false });
  if (!outcome.ok || !outcome.data?.result) {
    return { reachable: false, detail: outcome.error ?? 'The probe failed.' };
  }
  return outcome.data.result as { reachable: boolean; detail: string };
}

async function discover(): Promise<void> {
  const outcome = await postSetting('discoverModels', {}, { reload: false });
  discovered = (outcome.data?.discovered as typeof discovered) ?? [];
}
</script>

<svelte:head>
  <title>Inference · Settings</title>
</svelte:head>

<ShellSettingsPage basePath="/settings" title="Inference">
  {#if fromWelcome}
    <p><a class="smrt-app-shell__link" href="/welcome">Back to the welcome steps</a></p>
  {/if}
  <p class="smrt-app-shell__muted">
    Advanced. Fine-tune the API provider, model and key the assistant uses when
    you chose an API key. To pick what runs the assistant, use
    <a class="smrt-app-shell__link" href="/settings/assistant">Assistant settings</a>.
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
    scope={data.hosted ? 'tenant' : 'app'}
    contextKey={data.tenantId}
    {busy}
    {message}
    {error}
    onSaveDefaults={(change) => save('saveDefaults', change)}
    onSaveKey={(change) => save('saveKey', change)}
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
