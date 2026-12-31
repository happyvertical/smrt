<!--
  The API key form on Connect AI's API key screen: AI settings' own form, saved
  through a page that carries its actions (`path`, else the current page). One
  request saves the service and its key and makes it the AI in use, or changes
  nothing and says why; `onready` runs once it can answer.
-->
<script lang="ts">
import { InferenceDefaultView } from '@happyvertical/smrt-inference/svelte';
import {
  type ApiKeyChange,
  type ApiKeyModel,
  apiKeySubmission,
  type ConnectAiClient,
  engineReady,
  ownAddress,
  showApiKeyProblem,
} from '@happyvertical/smrt-svelte/connect-ai';
import { postSetting } from '@happyvertical/smrt-template-sveltekit/host/sveltekit-client';
import { Field, Select } from '@happyvertical/smrt-ui/forms';
import {
  createI18nContext,
  setI18nContext,
  useI18n,
} from '@happyvertical/smrt-ui/i18n';
import { Button } from '@happyvertical/smrt-ui/ui';
import { type ComponentProps, onMount, tick } from 'svelte';
import { M } from '../i18n/cookbook.js';

type FormProps = ComponentProps<typeof InferenceDefaultView>;
let {
  inference,
  client,
  path,
  busy = $bindable(false),
  onready,
}: {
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
  'inference.interface.the_key_is_stored_on_the_server_and_only_ever_sent_to_this_provider_s_endpoint':
    'ui.connect_ai.key_stored',
};
// The form's own alert says a typed key was not saved; here it says why.
const NOT_SAVED = 'inference.interface.the_key_was_not_saved';
let error = $state<string | null>(null);
let typed = $state(false);
setI18nContext(createI18nContext(undefined, words)).t = (key, vars) =>
  (key === NOT_SAVED && error) || t(plain[key] ?? key, vars);
// `other` is the host's `OTHER_KEY_SERVICE`: OpenAI's API at another address.
const OTHER = 'other';
const services = $derived(
  inference.providers.map((option) =>
    option.id === OTHER
      ? { ...option, label: t('ui.connect_ai.key_other') }
      : option,
  ),
);
const ADDRESS_NEEDED = new Error('Address needed');
/** What the form sends, in the settings' terms. */
function stored<T extends { provider?: string; baseUrl?: string }>(
  change: T,
): T {
  if (change.provider === OTHER) {
    if (!change.baseUrl) throw ADDRESS_NEEDED;
    return { ...change, provider: 'openai' };
  }
  return ownAddress(change, inference.defaults);
}
const active = new AbortController();
let root = $state<HTMLElement>();
// A service that needs a model says which ones this key may use. The typed key
// waits here, on this page only, until one is chosen or the person goes back.
let waiting = $state.raw<{ change: ApiKeyChange; models: ApiKeyModel[] }>();
let model = $state('');
let discovered = $state<
  { service: string; baseUrl: string; models: string[] }[]
>([]);

/** Whether the change was accepted. A refusal says why, beside its field. */
async function save(change: ApiKeyChange): Promise<boolean> {
  if (busy) return false;
  busy = true;
  error = null;
  let choice: typeof waiting;
  typed = !!change.key;
  let problem: string | undefined;
  let accepted = false;
  let connected = false;
  try {
    const outcome = await postSetting('connectKey', stored(change), {
      reload: false,
      path,
    });
    accepted = outcome.ok;
    if (accepted) {
      connected = engineReady(await client.state(active.signal));
      if (!connected) problem = 'ui.connect_ai.key_not_ready';
    } else {
      problem = outcome.errorPresentation?.key ?? 'ui.connect_ai.key_not_saved';
      if (problem === 'ui.connect_ai.key_model_needed') {
        const listed = await postSetting('listModels', stored(change), {
          reload: false,
          path,
        });
        const models = listed.ok
          ? (listed.data?.models as ApiKeyModel[] | undefined)
          : undefined;
        if (models?.length) {
          model = '';
          choice = { change, models };
        } else problem = listed.errorPresentation?.key ?? problem;
      }
    }
  } catch (cause) {
    // No answer at all: the request may still have arrived, so do not guess.
    if (cause !== ADDRESS_NEEDED && !accepted)
      problem = 'ui.connect_ai.key_no_answer';
    else
      problem = accepted
        ? 'ui.connect_ai.key_not_ready'
        : 'ui.connect_ai.key_address_needed';
  } finally {
    busy = false;
  }
  if (active.signal.aborted) return accepted;
  waiting = choice;
  if (waiting) {
    await tick();
    root?.querySelector<HTMLElement>('[name="keyModel"]')?.focus();
    return true; // Not a refusal: the form has nothing to report.
  }
  if (connected) await onready();
  else if (problem) {
    error = t(problem);
    if (accepted) typed = false;
    await showApiKeyProblem(root, problem, tick);
  }
  return accepted;
}
async function useModel(event: SubmitEvent) {
  event.preventDefault();
  if (!waiting || !model) return;
  // This form has no alert of its own: a refusal shows below.
  if (!(await save({ ...waiting.change, model }))) typed = false;
}
async function back() {
  waiting = undefined;
  await tick();
  root?.querySelector<HTMLElement>('[name="apiKey"]')?.focus();
}
const submission = apiKeySubmission(save);
async function probe(
  action: string,
  request: { provider?: string; baseUrl?: string },
) {
  if (request.provider === OTHER && !request.baseUrl)
    return { reachable: false, detail: t('ui.connect_ai.key_address_needed') };
  const outcome = await postSetting(action, stored(request), {
    reload: false,
    path,
  });
  return outcome.ok && outcome.data?.result
    ? (outcome.data.result as { reachable: boolean; detail: string })
    : {
        reachable: false,
        detail: outcome.error ?? t(M['cookbook.onboarding.error']),
      };
}
async function discover() {
  const outcome = await postSetting(
    'discoverModels',
    {},
    { reload: false, path },
  );
  discovered = (outcome.data?.discovered as typeof discovered) ?? [];
}
onMount(() => () => {
  active.abort();
  waiting = undefined;
});
</script>

<div bind:this={root}>
  {#if waiting}
    <form class="model" onsubmit={useModel}>
      <h4>{t('ui.connect_ai.key_model_title')}</h4>
      <p>{t('ui.connect_ai.key_model_note')}</p>
      <Field label={t('ui.connect_ai.key_model_label')}>
        <Select name="keyModel" bind:value={model} disabled={busy}>
          <option value="">{t('ui.connect_ai.key_model_title')}</option>
          {#each waiting.models as option (option.id)}<option value={option.id}>{option.label}</option>{/each}
        </Select>
      </Field>
      <div class="actions">
        <Button type="submit" disabled={busy || !model}>{t('ui.connect_ai.key_model_use')}</Button>
        <Button variant="secondary" disabled={busy} onclick={back}>{t('ui.connect_ai.key_model_back')}</Button>
      </div>
    </form>
  {/if}
  <div hidden={!!waiting} onsubmitcapture={submission.submitting}>
  <InferenceDefaultView compact defaults={inference.defaults} providers={services} {busy} discoveredModels={discovered} hostedModeAvailable={false} onSaveDefaults={(change) => submission.saveDefaults({ ...change, mode: change.mode === 'byo' ? change.mode : undefined, provider: change.provider ?? '' })} onSaveKey={submission.saveKey} onTestConnection={(request) => probe('testConnection', request)} onDiscoverModels={discover} />
  </div>
  {#if busy}<p role="status">{t(M['cookbook.settings.saving'])}</p>{/if}
  {#if error && !typed}<p role="alert">{error}</p>{/if}
</div>

<style>
  .model { display: grid; gap: 16px; }
  .model h4, .model p { margin: 0; }
  .model h4 { font-size: 1rem; }
  .actions { display: flex; flex-wrap: wrap; gap: 8px; }
  [role='alert'] { color: var(--smrt-color-error); }
</style>
