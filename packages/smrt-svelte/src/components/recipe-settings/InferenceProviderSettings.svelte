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
  /** Absent: the panel draws nothing. Replace on principal/context changes. */
  host?: InferenceProviderHost;
}

const { host }: Props = $props();
const { t } = useI18n();

let loaded = $state.raw<{
  host: InferenceProviderHost;
  view: InferenceSettingsView;
} | null>(null);
const view = $derived(loaded?.host === host ? (loaded?.view ?? null) : null);
let hostRevision = 0;
let failure = $state<string | null>(null);
let busy = $state(false);
let tested = $state.raw<Record<string, InferenceProviderTestResult>>({});

const allowed = (name: InferenceSettingsOperationName) =>
  host?.can?.(name) ?? true;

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
  const activeHost = host;
  if (!activeHost || busy) return;
  const revision = hostRevision;
  const isCurrent = () => activeHost === host && revision === hostRevision;
  busy = true;
  failure = null;
  if (name === 'get') {
    loaded = null;
    tested = {};
  }
  try {
    const result = await activeHost.call(name, input);
    if (!isCurrent()) return;
    if (name === 'testMine' || name === 'testTenant') {
      tested = {
        ...tested,
        [name]: result as unknown as InferenceProviderTestResult,
      };
    } else {
      loaded = {
        host: activeHost,
        view: result as unknown as InferenceSettingsView,
      };
      if (name !== 'get') {
        tested = {};
        activeHost.onchange?.(name, result);
      }
    }
  } catch (error) {
    if (isCurrent()) failure = t(failureMessage(error));
  } finally {
    if (isCurrent()) busy = false;
  }
}

$effect(() => {
  const currentHost = host;
  untrack(() => {
    hostRevision++;
    loaded = null;
    tested = {};
    failure = null;
    busy = false;
    if (currentHost) void run('get');
  });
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
      onagentwrite={() => run('get')}
    />
    {#if failure}
      <Alert variant="error">{failure}</Alert>
    {/if}
    {#if view}
      {#each LEVELS as level (level.key)}
        <InferenceProviderForm
          heading={t(level.heading)}
          providers={view.providers}
          current={view[level.key]}
          {busy}
          tested={tested[`test${level.suffix}`] ?? null}
          onsave={allowed(`set${level.suffix}`)
            ? (input) => run(`set${level.suffix}`, input)
            : undefined}
          ontest={allowed(`test${level.suffix}`)
            ? () => run(`test${level.suffix}`)
            : undefined}
          onremove={allowed(`remove${level.suffix}`)
            ? () => run(`remove${level.suffix}`)
            : undefined}
        />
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
