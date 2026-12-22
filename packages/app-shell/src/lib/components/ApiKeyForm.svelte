<!--
  The API key form on Connect AI's API key screen (welcome step 2 and
  Settings > Assistant): Settings > Inference's own form
  (smrt-inference's InferenceDefaultView, saved through that page's actions),
  so the two never drift (its compact layout). Connect AI owns
  Back; a saved key that makes the assistant ready calls `onready`.
-->
<script lang="ts">
import { InferenceDefaultView } from '@happyvertical/smrt-inference/svelte';
import { useI18n } from '@happyvertical/smrt-ui/i18n';
import { createLocalizedOnboardingClient } from '#lib/ui/onboarding-client.js';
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
let discovered = $state<
  { service: string; baseUrl: string; models: string[] }[]
>([]);

async function save(action: string, payload: unknown): Promise<void> {
  busy = true;
  error = null;
  const outcome = await postSetting(action, payload, { path: PATH });
  busy = false;
  if (!outcome.ok) {
    error = outcome.error ?? ShellM['app_shell.page.the_change_was_refused'];
    return;
  }
  // The key is saved: now make the API the engine, so the assistant runs on
  // it even when ChatGPT or a local tool was selected. Never before the save,
  // and not when the save failed (returned above).
  try {
    await createLocalizedOnboardingClient(t, i18n.locale).chooseEngine('api');
  } catch (cause) {
    error = cause instanceof Error ? cause.message : String(cause);
    return;
  }
  if (await isReady()) onready();
}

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

<div class="smrt-app-shell-apikey__root">
  <InferenceDefaultView
    compact
    {defaults}
    {providers}
    discoveredModels={discovered}
    {busy}
    hostedModeAvailable={false}
    onSaveDefaults={(change) => save('saveDefaults', change)}
    onSaveKey={(change) => save('saveKey', change)}
    onTestConnection={(request) => probe('testConnection', request)}
    onDiscoverModels={discover}
  />
  <p class="smrt-app-shell__alert smrt-app-shell__alert-error" role="alert" hidden={!error}>{localizeStoredMessage(error, t)}</p>
</div>
