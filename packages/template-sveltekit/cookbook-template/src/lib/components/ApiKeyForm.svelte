<!--
  The API key form on Connect AI's API key screen: AI settings' own form, saved
  through a page that carries its actions (`path`, else the current page). A
  saved key becomes the AI in use; `onready` runs once it can answer.
-->
<script lang="ts">
import { InferenceDefaultView } from '@happyvertical/smrt-inference/svelte';
import { type ConnectAiClient, engineReady } from '@happyvertical/smrt-svelte/connect-ai';
import { postSetting } from '@happyvertical/smrt-template-sveltekit/host/sveltekit-client';
import { useI18n } from '@happyvertical/smrt-ui/i18n';
import { type ComponentProps, onMount } from 'svelte';
import { M } from '../i18n/cookbook.js';

type FormProps = ComponentProps<typeof InferenceDefaultView>;
let { inference, client, path, busy = $bindable(false), onready }: {
  inference: Pick<FormProps, 'defaults' | 'providers'>;
  client: ConnectAiClient;
  path?: string;
  busy?: boolean;
  onready: () => void | Promise<void>;
} = $props();
const { t } = useI18n();
const active = new AbortController();
let error = $state<string | null>(null);
let discovered = $state<{ service: string; baseUrl: string; models: string[] }[]>([]);

async function save(action: string, payload: unknown) {
  if (busy) return;
  busy = true;
  error = null;
  let connected = false;
  try {
    const outcome = await postSetting(action, payload, { reload: false, path });
    if (!outcome.ok) throw new Error(outcome.error ?? t(M['cookbook.onboarding.error']));
    const state = await client.state(active.signal);
    if (state.apiReady) {
      await client.choose('api', active.signal, state.apiLocalRevision);
      connected = engineReady(await client.state(active.signal));
    }
  } catch (cause) {
    if (!active.signal.aborted) error = cause instanceof Error ? cause.message : t(M['cookbook.onboarding.error']);
  } finally { busy = false; }
  if (connected && !active.signal.aborted) await onready();
}
async function probe(action: string, payload: unknown) {
  const outcome = await postSetting(action, payload, { reload: false, path });
  return outcome.ok && outcome.data?.result ? outcome.data.result as { reachable: boolean; detail: string } : { reachable: false, detail: outcome.error ?? t(M['cookbook.onboarding.error']) };
}
async function discover() {
  const outcome = await postSetting('discoverModels', {}, { reload: false, path });
  discovered = (outcome.data?.discovered as typeof discovered) ?? [];
}
onMount(() => () => active.abort());
</script>

<div>
  <InferenceDefaultView compact defaults={inference.defaults} providers={inference.providers} {busy} discoveredModels={discovered} hostedModeAvailable={false} onSaveDefaults={(change) => save('saveDefaults', change)} onSaveKey={(change) => save('saveKey', change)} onTestConnection={(request) => probe('testConnection', request)} onDiscoverModels={discover} />
  {#if error}<p role="alert">{error}</p>{/if}
</div>

<style>
  [role='alert'] { color: var(--smrt-color-error); }
</style>
