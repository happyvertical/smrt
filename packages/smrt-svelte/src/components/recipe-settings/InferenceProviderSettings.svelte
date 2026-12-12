<!--
  InferenceProviderSettings: the `inference.settings` recipe's panel. Text
  providers only. Every control calls one operation of the settings list.
-->
<script lang="ts">
import {
  INFERENCE_SETTINGS_OPERATIONS,
  type InferenceProviderTestResult,
  type InferenceSettingsOperationName,
  type InferenceSettingsView,
} from '@happyvertical/smrt-inference/provider-settings/operations';
import { Alert } from '@happyvertical/smrt-ui/feedback';
import { useI18n } from '@happyvertical/smrt-ui/i18n';
import { untrack } from 'svelte';
import { failureMessage, M } from '../../i18n/strings.recipe-settings.js';
import InferenceProviderForm from './InferenceProviderForm.svelte';
import OperationTools from './OperationTools.svelte';
import type { InferenceProviderHost } from './types.js';

export interface Props {
  /** Absent: the panel draws nothing. */
  host?: InferenceProviderHost;
}

const { host }: Props = $props();
const { t } = useI18n();

let view = $state.raw<InferenceSettingsView | null>(null);
let failure = $state<string | null>(null);
let busy = $state(false);
let tested = $state.raw<Record<string, InferenceProviderTestResult>>({});

const allowed = (name: InferenceSettingsOperationName) =>
  host?.can?.(name) === true;

const LEVELS = [
  {
    key: 'mine',
    suffix: 'Mine',
    heading: M['ui.recipe_settings.my_provider'],
  },
  {
    key: 'tenant',
    suffix: 'Tenant',
    heading: M['ui.recipe_settings.organisation'],
  },
] as const;

async function run(
  name: InferenceSettingsOperationName,
  input?: Record<string, unknown>,
) {
  if (!host || busy || !allowed(name)) return;
  busy = true;
  failure = null;
  try {
    const result = await host.call(name, input);
    if (name === 'testMine' || name === 'testTenant') {
      tested = {
        ...tested,
        [name]: result as unknown as InferenceProviderTestResult,
      };
    } else {
      view = result as unknown as InferenceSettingsView;
      if (name !== 'get') {
        tested = {};
        host.onchange?.(name, result);
      }
    }
  } catch (error) {
    failure = t(failureMessage(error));
  } finally {
    busy = false;
  }
}

$effect(() => {
  if (allowed('get')) untrack(() => run('get'));
});
</script>

{#if host}
  <div
    class="smrt-inference-provider-settings__root"
    data-smrt-component="InferenceProviderSettings"
    aria-busy={busy}
  >
    <OperationTools
      group="inference-settings"
      operations={INFERENCE_SETTINGS_OPERATIONS}
      {host}
      {allowed}
      onagentwrite={() => run('get')}
    />
    {#if failure}
      <Alert variant="error">{failure}</Alert>
    {/if}
    {#if view && allowed('get')}
      {#each LEVELS as level (level.key)}
        {#if allowed(`set${level.suffix}`)}
          <InferenceProviderForm
            heading={t(level.heading)}
            providers={view.providers}
            current={view[level.key]}
            {busy}
            tested={tested[`test${level.suffix}`] ?? null}
            onsave={(input) => run(`set${level.suffix}`, input)}
            ontest={allowed(`test${level.suffix}`)
              ? () => run(`test${level.suffix}`)
              : undefined}
            onremove={allowed(`remove${level.suffix}`)
              ? () => run(`remove${level.suffix}`)
              : undefined}
          />
        {/if}
      {/each}
    {:else if !failure}
      <p>{t(M['ui.recipe_settings.loading'])}</p>
    {/if}
  </div>
{/if}

<style>
@layer smrt.reset, smrt.structure, smrt.theme;
@layer smrt.structure {
  .smrt-inference-provider-settings__root {
    display: grid;
    gap: var(--smrt-spacing-4);
  }
}
</style>
