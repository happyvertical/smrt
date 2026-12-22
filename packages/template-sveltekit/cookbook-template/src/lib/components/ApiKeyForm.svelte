<!--
  The API key form on Connect AI's API key screen: AI settings' own form, saved
  through a page that carries its actions (`path`, else the current page). One
  request saves the service and its key and makes it the AI in use, or changes
  nothing and says why; `onready` runs once it can answer.
-->
<script lang="ts">
import { InferenceDefaultView } from '@happyvertical/smrt-inference/svelte';
import { type ApiKeyChange, apiKeySubmission, type ConnectAiClient, engineReady, ownAddress, showApiKeyProblem } from '@happyvertical/smrt-svelte/connect-ai';
import { postSetting } from '@happyvertical/smrt-template-sveltekit/host/sveltekit-client';
import { createI18nContext, setI18nContext, useI18n } from '@happyvertical/smrt-ui/i18n';
import { type ComponentProps, onMount, tick } from 'svelte';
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
// The form's own alert says a typed key was not saved; here it says why.
const NOT_SAVED = 'inference.interface.the_key_was_not_saved';
let error = $state<string | null>(null);
let typed = $state(false);
setI18nContext(createI18nContext(undefined, words)).t = (key, vars) => (key === NOT_SAVED && error) || t(plain[key] ?? key, vars);
// `other` is the host's `OTHER_KEY_SERVICE`: OpenAI's API at another address.
const OTHER = 'other';
const services = $derived(inference.providers.map((option) => option.id === OTHER ? { ...option, label: t('ui.connect_ai.key_other') } : option));
const ADDRESS_NEEDED = new Error('Address needed');
/** What the form sends, in the settings' terms. */
function stored<T extends { provider?: string; baseUrl?: string }>(change: T): T {
  if (change.provider === OTHER) {
    if (!change.baseUrl) throw ADDRESS_NEEDED;
    return { ...change, provider: 'openai' };
  }
  return ownAddress(change, inference.defaults);
}
const active = new AbortController();
let root = $state<HTMLElement>();
let discovered = $state<{ service: string; baseUrl: string; models: string[] }[]>([]);

/** Whether the change was accepted. A refusal says why, beside its field. */
async function save(change: ApiKeyChange): Promise<boolean> {
  if (busy) return false;
  busy = true;
  error = null;
  typed = !!change.key;
  let problem: string | undefined;
  let accepted = false;
  let connected = false;
  try {
    const outcome = await postSetting('connectKey', stored(change), { reload: false, path });
    accepted = outcome.ok;
    if (accepted) {
      connected = engineReady(await client.state(active.signal));
      if (!connected) problem = 'ui.connect_ai.key_not_ready';
    } else problem = outcome.errorPresentation?.key ?? 'ui.connect_ai.key_not_saved';
  } catch (cause) {
    // No answer at all: the request may still have arrived, so do not guess.
    if (cause !== ADDRESS_NEEDED && !accepted) problem = 'ui.connect_ai.key_no_answer';
    else problem = accepted ? 'ui.connect_ai.key_not_ready' : 'ui.connect_ai.key_address_needed';
  } finally { busy = false; }
  if (active.signal.aborted) return accepted;
  if (connected) await onready();
  else if (problem) {
    error = t(problem);
    if (accepted) typed = false;
    await showApiKeyProblem(root, problem, tick);
  }
  return accepted;
}
const submission = apiKeySubmission(save);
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

<div bind:this={root} onsubmitcapture={submission.submitting}>
  <InferenceDefaultView compact defaults={inference.defaults} providers={services} {busy} discoveredModels={discovered} hostedModeAvailable={false} onSaveDefaults={(change) => submission.saveDefaults({ ...change, mode: change.mode === 'byo' ? change.mode : undefined, provider: change.provider ?? '' })} onSaveKey={submission.saveKey} onTestConnection={(request) => probe('testConnection', request)} onDiscoverModels={discover} />
  {#if busy}<p role="status">{t(M['cookbook.settings.saving'])}</p>{/if}
  {#if error && !typed}<p role="alert">{error}</p>{/if}
</div>

<style>
  [role='alert'] { color: var(--smrt-color-error); }
</style>
