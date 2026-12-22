<!--
  The API key form on Connect AI's API key screen: AI settings' own form, saved
  through a page that carries its actions (`path`, else the current page). A
  saved key becomes the AI in use; `onready` runs once it can answer.
-->
<script lang="ts">
import { InferenceDefaultView } from '@happyvertical/smrt-inference/svelte';
import { type ConnectAiClient, engineReady } from '@happyvertical/smrt-svelte/connect-ai';
import { postSetting } from '@happyvertical/smrt-template-sveltekit/host/sveltekit-client';
import { createI18nContext, setI18nContext, useI18n } from '@happyvertical/smrt-ui/i18n';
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
const words = useI18n();
const { t } = words;
// The shared form's own words are for AI settings; here they are plain ones.
const plain: Record<string, string> = {
  'inference.interface.provider': 'ui.connect_ai.key_service',
  'inference.interface.choose_a_provider': 'ui.connect_ai.key_choose',
  'inference.interface.base_url': 'ui.connect_ai.key_address',
  'inference.interface.the_key_is_stored_on_the_server_and_only_ever_sent_to_this_provider_s_endpoint': 'ui.connect_ai.key_stored',
};
setI18nContext(createI18nContext(undefined, words)).t = (key, vars) => t(plain[key] ?? key, vars);
// `other` is the host's `OTHER_KEY_SERVICE`: OpenAI's API at another address.
const OTHER = 'other';
const services = $derived(inference.providers.map((option) => option.id === OTHER ? { ...option, label: t('ui.connect_ai.key_other') } : option));
/** What the form sends, in the settings' terms. */
function stored<T extends { provider?: string; baseUrl?: string }>(change: T): T {
  if (change.provider === OTHER) {
    if (!change.baseUrl) throw new Error(t('ui.connect_ai.key_address_needed'));
    return { ...change, provider: 'openai' };
  }
  // An address saved for one service must never receive another one's key.
  return change.baseUrl && change.baseUrl === inference.defaults.baseUrl && change.provider !== inference.defaults.provider
    ? { ...change, baseUrl: undefined }
    : change;
}
const active = new AbortController();
let error = $state<string | null>(null);
let discovered = $state<{ service: string; baseUrl: string; models: string[] }[]>([]);

async function save(action: string, change: { provider?: string; baseUrl?: string }) {
  if (busy) return;
  busy = true;
  error = null;
  let connected = false;
  try {
    const outcome = await postSetting(action, stored(change), { reload: false, path });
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
async function probe(action: string, request: { provider?: string; baseUrl?: string }) {
  if (request.provider === OTHER && !request.baseUrl) return { reachable: false, detail: t('ui.connect_ai.key_address_needed') };
  const outcome = await postSetting(action, stored(request), { reload: false, path });
  return outcome.ok && outcome.data?.result ? outcome.data.result as { reachable: boolean; detail: string } : { reachable: false, detail: outcome.error ?? t(M['cookbook.onboarding.error']) };
}
async function discover() {
  const outcome = await postSetting('discoverModels', {}, { reload: false, path });
  discovered = (outcome.data?.discovered as typeof discovered) ?? [];
}
onMount(() => () => active.abort());
</script>

<div>
  <InferenceDefaultView compact defaults={inference.defaults} providers={services} {busy} discoveredModels={discovered} hostedModeAvailable={false} onSaveDefaults={(change) => save('saveDefaults', change)} onSaveKey={(change) => save('saveKey', change)} onTestConnection={(request) => probe('testConnection', request)} onDiscoverModels={discover} />
  {#if error}<p role="alert">{error}</p>{/if}
</div>

<style>
  [role='alert'] { color: var(--smrt-color-error); }
</style>
