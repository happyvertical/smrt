<script lang="ts">
import { M as ShellM } from '@happyvertical/smrt-template-sveltekit/host/i18n';
import { useI18n as useShellI18n } from '@happyvertical/smrt-ui/i18n';

const shellI18n = useShellI18n();
const shellT = shellI18n.t;

import type { InferenceSettingsPageData } from '@happyvertical/smrt-inference/server';
import { InferenceSettingsPanel } from '@happyvertical/smrt-inference/svelte';
import { ShellSettingsPage } from '@happyvertical/smrt-svelte/app';
import {
  ownAddress,
  serviceAwaitingKey,
} from '@happyvertical/smrt-svelte/connect-ai';
import type { createCookbookHost } from '@happyvertical/smrt-template-sveltekit/host/server';
import {
  postSetting,
  type SettingErrorPresentation,
} from '@happyvertical/smrt-template-sveltekit/host/sveltekit-client';
import { goto } from '$app/navigation';
import { page } from '$app/state';

let {
  data,
}: {
  data: InferenceSettingsPageData & {
    assistant?: Awaited<
      ReturnType<
        ReturnType<typeof createCookbookHost>['assistantSettings']['read']
      >
    >;
  };
} = $props();

let busy = $state(false);
let saved = $state(false);
let refused = $state(false);
let rawError = $state<string | null>(null);
let errorPresentation = $state<SettingErrorPresentation | undefined>();
const message = $derived(
  saved
    ? shellT(ShellM['template_sveltekit.inference_settings_page.saved'])
    : null,
);
const error = $derived(
  refused
    ? shellT(
        ShellM[
          'template_sveltekit.inference_settings_page.the_change_was_refused'
        ],
      )
    : errorPresentation && shellI18n.hasMessage(errorPresentation.key)
      ? shellT(errorPresentation.key, errorPresentation.variables)
      : rawError,
);
let discovered = $state<
  { service: string; baseUrl: string; models: string[] }[]
>([]);

// Run one save: busy while pending, then the outcome as a flash.
async function save(action: string, payload: unknown) {
  busy = true;
  saved = refused = false;
  rawError = null;
  errorPresentation = undefined;
  const outcome = await postSetting(action, payload);
  busy = false;
  if (outcome.ok) saved = true;
  else if (outcome.error !== undefined) {
    rawError = outcome.error;
    errorPresentation = outcome.errorPresentation;
  } else refused = true;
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
        outcome.error ??
        shellT(
          ShellM['template_sveltekit.inference_settings_page.the_probe_failed'],
        ),
    };
  }
  return outcome.data.result as {
    reachable: boolean;
    detail: string;
  };
}

async function discover(): Promise<void> {
  const outcome = await postSetting('discoverModels', {}, { reload: false });
  discovered = (outcome.data?.discovered as typeof discovered) ?? [];
}
</script>

<svelte:head>
  <title>{shellT(ShellM["template_sveltekit.inference_settings_page.assistant_settings"])}</title>
</svelte:head>

<ShellSettingsPage basePath="/settings" title={shellT(ShellM["template_sveltekit.inference_settings_page.assistant"])}>
  <!-- The owner edits the whole app (app scope); a member without the
       permission reads it, and the server refuses their writes. -->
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
    appEditable={data.canEdit}
    scope="app"
    contextKey={data.tenantId}
    {busy}
    {message}
    {error}
    onSaveDefaults={async (chosen) => {
      const change = chosen.mode === 'byo' ? ownAddress(chosen, data.defaults) : chosen;
      const outcome = await save('saveDefaults', change);
      service.saved(change, outcome.errorPresentation?.key);
    }}
    onSaveKey={data.canEdit ? async (change) => {
      const { ok } = await save('saveKey', service.withKey(ownAddress(change, data.defaults)));
      // A refusal has to throw: only then does the panel not call the key saved.
      if (!ok) throw new Error('The key was not saved.');
      service.done();
    } : undefined}
    onTestConnection={data.canEdit ? (request) => probe('testConnection', request) : undefined}
    onDiscoverModels={discover}
    onSaveTier={(change) => save('saveTier', change)}
    onSaveDefaultTier={(change) => save('saveDefaultTier', change)}
    onSaveAlias={(change) => save('saveAlias', change)}
    onTestCandidate={data.canEdit ? (candidate) => probe('testCandidate', candidate) : undefined}
    onSaveFusion={(change) => save('saveFusion', change)}
    onSaveTranscripts={data.canEdit
      ? (change) => save('saveTranscripts', change)
      : undefined}
    assistant={data.assistant ?? null}
    onSaveAssistant={(change) =>
      save('saveAssistant', { ...change, revision: data.assistant?.revision ?? null })}
    onResetAssistant={() =>
      save('resetAssistant', { revision: data.assistant?.revision ?? null })}
    onUsageGroupBy={(by) =>
      goto(`${page.url.pathname}?by=${by.join(',')}`, {
        reset: false,
        replaceState: true,
      })}
  />
</ShellSettingsPage>
