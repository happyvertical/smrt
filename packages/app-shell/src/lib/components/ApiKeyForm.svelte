<!--
  The API key form on Connect AI's API key screen (welcome step 2 and
  Settings > Assistant): Settings > Inference's own form
  (smrt-inference's InferenceDefaultView, saved through that page's actions),
  so the two never drift (its compact layout). One request saves the service
  and its key and makes it the assistant's engine, or changes nothing and says
  why. Connect AI owns Back; a key that makes the assistant ready calls
  `onready`.
-->
<script lang="ts">
import { InferenceDefaultView } from '@happyvertical/smrt-inference/svelte';
import {
  type ApiKeyChange,
  apiKeySubmission,
  ownAddress,
  showApiKeyProblem,
} from '@happyvertical/smrt-svelte/connect-ai';
import {
  createI18nContext,
  setI18nContext,
  useI18n,
} from '@happyvertical/smrt-ui/i18n';
import { tick } from 'svelte';
import { createLocalizedSettingsClient } from '#lib/ui/settings-client.js';
import { M as ShellM } from '../../i18n/messages.js';
import { localizeStoredMessage } from '../../i18n/stored.js';

interface Props {
  defaults: ComponentProps<typeof InferenceDefaultView>['defaults'];
  providers: ComponentProps<typeof InferenceDefaultView>['providers'];
  /** Whether the assistant can run now (after a save). */
  isReady: () => Promise<boolean>;
  onready: () => void;
}

import type { ComponentProps } from 'svelte';

const { defaults, providers, isReady, onready }: Props = $props();

const i18n = useI18n();
const t = i18n.t;
const { postSetting } = $derived(createLocalizedSettingsClient(t, i18n.locale));
const PATH = '/settings/inference';

let busy = $state(false);
let error = $state<string | null>(null);
let typed = $state(false);
let root = $state<HTMLElement>();
// The form's own alert says a typed key was not saved; here it says why.
const NOT_SAVED = 'inference.interface.the_key_was_not_saved';
setI18nContext(createI18nContext(undefined, i18n)).t = (key, vars) =>
  (key === NOT_SAVED && error && localizeStoredMessage(error, t)) ||
  t(key, vars);
let discovered = $state<
  { service: string; baseUrl: string; models: string[] }[]
>([]);

/** Whether the change was accepted. A refusal says why, beside its field. */
async function save(change: ApiKeyChange): Promise<boolean> {
  if (busy) return false;
  busy = true;
  error = null;
  typed = !!change.key;
  const outcome = await postSetting(
    'connectKey',
    ownAddress(change, defaults),
    {
      path: PATH,
    },
  ).catch(() => ({ ok: false, error: t('ui.connect_ai.key_no_answer') }));
  // Only an accepted key is the engine now: the server switched both at once.
  const ready = outcome.ok && (await isReady().catch(() => false));
  busy = false;
  if (ready) onready();
  else {
    const key = outcome.ok
      ? 'ui.connect_ai.key_not_ready'
      : (outcome as { errorKey?: string }).errorKey;
    if (outcome.ok) typed = false;
    error = key
      ? t(key)
      : (outcome.error ?? ShellM['app_shell.page.the_change_was_refused']);
    await showApiKeyProblem(root, key, tick);
  }
  return outcome.ok;
}
const submission = apiKeySubmission(save);

async function probe(action: string, payload: unknown) {
  const outcome = await postSetting(action, payload, {
    reload: false,
    path: PATH,
  });
  if (!outcome.ok || !outcome.data?.result) {
    return {
      reachable: false,
      detail: outcome.error ?? t(ShellM['app_shell.page.the_probe_failed']),
    };
  }
  return outcome.data.result as { reachable: boolean; detail: string };
}

async function discover(): Promise<void> {
  const outcome = await postSetting(
    'discoverModels',
    {},
    { reload: false, path: PATH },
  );
  discovered = (outcome.data?.discovered as typeof discovered) ?? [];
}
</script>

<div class="smrt-app-shell-apikey__root" bind:this={root} onsubmitcapture={submission.submitting}>
  <InferenceDefaultView
    compact
    {defaults}
    {providers}
    discoveredModels={discovered}
    {busy}
    hostedModeAvailable={false}
    onSaveDefaults={(change) =>
      submission.saveDefaults({
        ...change,
        mode: change.mode === 'byo' ? change.mode : undefined,
        provider: change.provider ?? '',
      })}
    onSaveKey={submission.saveKey}
    onTestConnection={(request) => probe('testConnection', request)}
    onDiscoverModels={discover}
  />
  <p class="smrt-app-shell__alert smrt-app-shell__alert-error" role="alert" hidden={!error || typed}>{localizeStoredMessage(error, t)}</p>
</div>
