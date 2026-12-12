<script lang="ts">
import { Field, Input, Select } from '@happyvertical/smrt-ui/forms';
import { useI18n } from '@happyvertical/smrt-ui/i18n';
import { Button } from '@happyvertical/smrt-ui/ui';
import {
  translateInferenceText,
  withInferencePresentation,
} from '../../i18n/presentation.js';
import { M } from '../i18n.js';
import { tierLabel } from '../labels.js';

const i18n = useI18n();
const { t } = i18n;

/**
 * The default view of `InferenceSettingsPanel`: the whole screen for a
 * one-provider app. Mode, provider, base URL, key (set / not set, replace),
 * model (with local discovery), Test connection and the default tier.
 *
 * The key lives in its own `<form>`: it is never part of the choices form's
 * data, never held in component state, and the input is cleared as soon as
 * it is handed to `onSaveKey`. The host stores it through smrt-secrets and
 * only ever returns `keySet`.
 */
import { untrack } from 'svelte';
import type {
  InferenceConnectionRequest,
  InferenceDefaultsChange,
  InferenceDefaultsView,
  InferenceDiscoveryView,
  InferenceKeyChange,
  InferenceProviderView,
  InferenceSettingsMode,
  InferenceSettingsTier,
  InferenceTestResultView,
} from '../types.js';
import {
  INFERENCE_SETTINGS_MODES,
  INFERENCE_SETTINGS_TIERS,
} from '../types.js';

interface InferenceDefaultViewProps {
  defaults: InferenceDefaultsView;
  providers: InferenceProviderView[];
  discoveredModels: InferenceDiscoveryView[];
  busy: boolean;
  onSaveDefaults?: (change: InferenceDefaultsChange) => void;
  onSaveKey?: (change: InferenceKeyChange) => void | Promise<void>;
  onTestConnection?: (
    request: InferenceConnectionRequest,
  ) => Promise<InferenceTestResultView>;
  onDiscoverModels?: () => void;
  /** Offer "Hosted by this app" (needs an operator gateway). Default `true`. */
  hostedModeAvailable?: boolean;
  /**
   * The first-run wizard layout: provider, key, a primary Save and a secondary
   * Test connection, with base URL, model and tier behind "More options".
   * Always the bring-your-own-key mode; one Save stores the choices and the key.
   */
  compact?: boolean;
}

const {
  defaults,
  providers,
  discoveredModels,
  busy,
  onSaveDefaults,
  onSaveKey,
  onTestConnection,
  onDiscoverModels,
  hostedModeAvailable = true,
  compact = false,
}: InferenceDefaultViewProps = $props();

const MODE_LABELS: Record<InferenceSettingsMode, string> = {
  byo: M['inference.interface.bring_your_own_key'],
  local: M['inference.interface.local_model_server'],
  hosted: M['inference.interface.hosted_by_this_app'],
  off: M['inference.interface.off'],
};

let mode = $state<InferenceSettingsMode>(untrack(() => defaults.mode ?? 'byo'));
let provider = $state(untrack(() => defaults.provider ?? ''));
let baseUrl = $state(untrack(() => defaults.baseUrl ?? ''));
let model = $state(untrack(() => defaults.model ?? ''));
let defaultTier = $state<InferenceSettingsTier>(
  untrack(() => defaults.defaultTier ?? 'good'),
);
let keySavedFor = $state<string | null>(null);
let keyError = $state<string | null>(null);
let testing = $state(false);
let testResult = $state<InferenceTestResultView | null>(null);

// A desktop host has no gateway to be hosted by: hide the choice unless it is
// already the saved mode, so the group is never left with nothing selected.
const modeOptions = $derived(
  INFERENCE_SETTINGS_MODES.filter(
    (option) =>
      option !== 'hosted' || hostedModeAvailable || defaults.mode === 'hosted',
  ),
);
const needsProvider = $derived(mode === 'byo' || mode === 'local');
const visibleProviders = $derived(
  mode === 'local' ? providers.filter((option) => option.local) : providers,
);
const selected = $derived(providers.find((option) => option.id === provider));
const keySet = $derived(
  keySavedFor === provider ||
    (defaults.keySet === true && (defaults.provider ?? '') === provider),
);
const discovered = $derived(
  discoveredModels.flatMap((entry) =>
    entry.models.map((id) => ({ id, service: entry.service })),
  ),
);

function connectionRequest(): InferenceConnectionRequest {
  const request: InferenceConnectionRequest = {};
  if (selected?.kind === 'preset') request.preset = selected.id;
  else if (provider) request.provider = provider;
  if (baseUrl.trim()) request.baseUrl = baseUrl.trim();
  if (model.trim()) request.model = model.trim();
  return request;
}

function saveChoices(event: SubmitEvent): void {
  event.preventDefault();
  if (!onSaveDefaults) return;
  const change: InferenceDefaultsChange = { mode, defaultTier };
  if (needsProvider) {
    if (provider) change.provider = provider;
    if (baseUrl.trim()) change.baseUrl = baseUrl.trim();
    if (model.trim()) change.model = model.trim();
  }
  onSaveDefaults(change);
}

async function saveKey(event: SubmitEvent): Promise<void> {
  event.preventDefault();
  const form = event.currentTarget as HTMLFormElement;
  const input = form.elements.namedItem('apiKey') as HTMLInputElement | null;
  const key = input?.value ?? '';
  // Clear first: the value must not survive in the DOM whatever happens next.
  if (input) input.value = '';
  keyError = null;
  if (!onSaveKey || !provider || !key.trim()) return;
  const savedFor = provider;
  const change: InferenceKeyChange = { provider: savedFor, key };
  if (selected?.kind === 'preset') change.preset = selected.id;
  if (baseUrl.trim()) change.baseUrl = baseUrl.trim();
  try {
    await onSaveKey(change);
    keySavedFor = savedFor;
  } catch {
    keyError = M['inference.interface.the_key_was_not_saved'];
  }
}

let moreOpen = $state(false);
let compactKey = $state('');

async function saveCompact(event: SubmitEvent): Promise<void> {
  event.preventDefault();
  keyError = null;
  const key = compactKey;
  if (!provider || (!key.trim() && !keySet)) return;
  // Clear first: the typed key must not outlive this call in component state.
  compactKey = '';
  if (onSaveDefaults) {
    const change: InferenceDefaultsChange = {
      mode: 'byo',
      defaultTier,
      provider,
    };
    if (baseUrl.trim()) change.baseUrl = baseUrl.trim();
    if (model.trim()) change.model = model.trim();
    await (onSaveDefaults(change) as void | Promise<void>);
  }
  if (!key.trim() || !onSaveKey) return;
  const change: InferenceKeyChange = { provider, key };
  if (selected?.kind === 'preset') change.preset = selected.id;
  if (baseUrl.trim()) change.baseUrl = baseUrl.trim();
  try {
    await onSaveKey(change);
    keySavedFor = provider;
  } catch {
    keyError = M['inference.interface.the_key_was_not_saved'];
  }
}

async function testConnection(): Promise<void> {
  if (!onTestConnection) return;
  testing = true;
  testResult = null;
  try {
    testResult = await onTestConnection(connectionRequest());
  } catch {
    testResult = withInferencePresentation(
      {
        reachable: false,
        detail: M['inference.interface.the_test_could_not_run'],
      },
      'detail',
      (t) => t(M['inference.interface.the_test_could_not_run']),
    );
  } finally {
    testing = false;
  }
}
</script>

{#if compact}
<div class="smrt-inference-default-view__root" data-testid="inference-default-view" data-smrt-component="InferenceDefaultView" data-variant="compact">
  <form class="smrt-inference-default-view__form" onsubmit={saveCompact} autocomplete="off" data-testid="inference-choices-form">
    <Field label={t(M["inference.interface.provider"])}>
      <Select name="provider" bind:value={provider} disabled={busy}>
        <option value="">{t(M["inference.interface.choose_a_provider"])}</option>
        {#each providers as option (option.id)}
          <option value={option.id}>{option.label}</option>
        {/each}
      </Select>
    </Field>
    {#if provider && (selected?.requiresApiKey ?? true)}
      <Field label={keySet ? t(M["inference.interface.replace_key"]) : t(M["inference.interface.api_key_label"])} hint={t(M["inference.interface.the_key_is_stored_on_the_server_and_only_ever_sent_to_this_provider_s_endpoint"])}>
        <Input name="apiKey" type="password" autocomplete="off" spellcheck={false} bind:value={compactKey} disabled={busy || !onSaveKey} />
      </Field>
    {/if}
    <button type="button" class="smrt-inference-default-view__more" aria-expanded={moreOpen} onclick={() => (moreOpen = !moreOpen)}>
      {t(M["inference.interface.more_options"])}
    </button>
    {#if moreOpen}
      <div class="smrt-inference-default-view__more-body">
        <Field label={t(M["inference.interface.base_url"])}>
          <Input name="baseUrl" type="url" bind:value={baseUrl} placeholder={selected?.baseUrl ?? t(M["inference.interface.provider_default"])} disabled={busy} />
        </Field>
        <Field label={t(M["inference.interface.model"])}>
          <Input name="model" bind:value={model} disabled={busy} />
        </Field>
        <Field label={t(M["inference.interface.default_tier_label"])}>
          <Select name="defaultTier" bind:value={defaultTier} disabled={busy}>
            {#each INFERENCE_SETTINGS_TIERS as tier (tier)}
              <option value={tier}>{tierLabel(tier, t)}</option>
            {/each}
          </Select>
        </Field>
      </div>
    {/if}
    <div class="smrt-inference-default-view__actions" data-smrt-part="actions">
      <Button type="submit" variant="primary" disabled={busy || !provider || (!keySet && !compactKey.trim())}>{t(M["inference.interface.save"])}</Button>
      {#if onTestConnection}
        <Button type="button" variant="secondary" onclick={testConnection} disabled={busy || testing || !provider}>
          {testing ? t(M["inference.interface.testing"]) : t(M["inference.interface.test_connection"])}
        </Button>
      {/if}
    </div>
    {#if testResult}
      <p class="smrt-inference-default-view__result" role="status" class:smrt-inference-default-view__result-ok={testResult.reachable} data-testid="inference-test-result">
        {testResult.reachable ? t(M["inference.interface.connected"]) : testResult.skipped ? t(M["inference.interface.not_tested"]) : t(M["inference.interface.test_failed"])}:
        {translateInferenceText(testResult.detail, t, testResult, "detail")}
      </p>
    {/if}
    {#if keyError}
      <p class="smrt-inference-default-view__result" role="alert">{t(keyError)}</p>
    {/if}
  </form>
</div>
{:else}
<div class="smrt-inference-default-view__root" data-testid="inference-default-view" data-smrt-component="InferenceDefaultView">
  <form class="smrt-inference-default-view__form" data-smrt-part="field" onsubmit={saveChoices} data-testid="inference-choices-form">
    <fieldset class="smrt-inference-default-view__modes" data-smrt-part="list" disabled={busy}>
      <legend>{t(M["inference.interface.inference"])}</legend>
      {#each modeOptions as option (option)}
        <label class="smrt-inference-default-view__radio" data-smrt-part="control">
          <input type="radio" name="mode" value={option} bind:group={mode} />
          {t(MODE_LABELS[option])}
        </label>
      {/each}
    </fieldset>

    {#if needsProvider}
      <label class="smrt-inference-default-view__field" data-smrt-part="field">
        <span>{t(M["inference.interface.provider"])}</span>
        <select name="provider" bind:value={provider} disabled={busy}>
          <option value="">{t(M["inference.interface.choose_a_provider"])}</option>
          {#each visibleProviders as option (option.id)}
            <option value={option.id}>{option.label}</option>
          {/each}
        </select>
      </label>

      <label class="smrt-inference-default-view__field" data-smrt-part="field">
        <span>{t(M["inference.interface.base_url"])}</span>
        <input
          name="baseUrl"
          type="url"
          bind:value={baseUrl}
          placeholder={selected?.baseUrl ?? t(M["inference.interface.provider_default"])}
          disabled={busy}
        />
      </label>

      <label class="smrt-inference-default-view__field" data-smrt-part="field">
        <span>{t(M["inference.interface.model"])}</span>
        <input
          name="model"
          bind:value={model}
          list="isp-discovered-models"
          disabled={busy}
        />
        <datalist id="isp-discovered-models">
          {#each discovered as found (`${found.service}:${found.id}`)}
            <option value={found.id}>{found.service}</option>
          {/each}
        </datalist>
      </label>
      {#if onDiscoverModels}
        <button type="button" class="smrt-inference-default-view__link" data-smrt-part="action" onclick={() => onDiscoverModels?.()} disabled={busy}>
          {t(M["inference.interface.find_local_models"])}
        </button>
      {/if}
    {/if}

    <label class="smrt-inference-default-view__field" data-smrt-part="field">
      <span>{t(M["inference.interface.default_tier"])}</span>
      <select name="defaultTier" bind:value={defaultTier} disabled={busy}>
        {#each INFERENCE_SETTINGS_TIERS as tier (tier)}
          <option value={tier}>{tierLabel(tier, t)}</option>
        {/each}
      </select>
    </label>

    <div class="smrt-inference-default-view__actions" data-smrt-part="actions">
      <button type="submit" disabled={busy || !onSaveDefaults}>{t(M["inference.interface.save"])}</button>
      {#if needsProvider && onTestConnection}
        <button
          type="button"
          onclick={testConnection}
          disabled={busy || testing || !provider}
        >
          {testing ? t(M["inference.interface.testing"]) : t(M["inference.interface.test_connection"])}
        </button>
      {/if}
    </div>
    {#if testResult}
      <p
        class="smrt-inference-default-view__result" data-smrt-part="message"
        class:smrt-inference-default-view__result-ok={testResult.reachable}
        role="status"
        data-testid="inference-test-result"
      >
        {testResult.reachable ? t(M["inference.interface.connected"]) : testResult.skipped ? t(M["inference.interface.not_tested"]) : t(M["inference.interface.test_failed"])}:
        {translateInferenceText(testResult.detail, t, testResult, "detail")}
      </p>
    {/if}
  </form>

  {#if needsProvider && provider && (selected?.requiresApiKey ?? true)}
    <!-- Remount on a provider or endpoint change: a typed key never carries
         over to another endpoint. -->
    {#key `${provider}\n${baseUrl.trim()}`}
    <form class="smrt-inference-default-view__key" data-smrt-part="panel" onsubmit={saveKey} autocomplete="off" data-testid="inference-key-form">
      <span class="smrt-inference-default-view__key-status" data-smrt-part="meta" data-testid="inference-key-status">
        {t(M["inference.interface.api_key"])} {keySet ? t(M["inference.interface.set"]) : t(M["inference.interface.not_set"])}
      </span>
      <label class="smrt-inference-default-view__field" data-smrt-part="field">
        <span>{keySet ? t(M["inference.interface.replace_key"]) : t(M["inference.interface.add_key"])}</span>
        <input
          name="apiKey"
          type="password"
          autocomplete="off"
          spellcheck="false"
          disabled={busy || !onSaveKey}
        />
      </label>
      <button type="submit" disabled={busy || !onSaveKey}>
        {keySet ? t(M["inference.interface.replace_key"]) : t(M["inference.interface.save_key"])}
      </button>
      <p class="smrt-inference-default-view__hint" data-smrt-part="description">
        {t(M["inference.interface.the_key_is_stored_on_the_server_and_only_ever_sent_to_this_provider_s_endpoint"])}
      </p>
      {#if keyError}
        <p class="smrt-inference-default-view__result" data-smrt-part="message" role="alert">{t(keyError)}</p>
      {/if}
    </form>
    {/key}
  {/if}
</div>
{/if}

<style>
@layer smrt.reset, smrt.structure, smrt.theme;
@layer smrt.structure {
  .smrt-inference-default-view__root { min-inline-size: 0; overflow-wrap: anywhere; }
  .smrt-inference-default-view__root :global(input), .smrt-inference-default-view__root :global(select), .smrt-inference-default-view__root :global(textarea) { max-inline-size: 100%; min-inline-size: 0; box-sizing: border-box; }
  .smrt-inference-default-view__root :global(button) { white-space: normal; overflow-wrap: anywhere; }

  .smrt-inference-default-view__root {
    display: flex;
    flex-direction: column;
    gap: 1rem;
  }
  .smrt-inference-default-view__form,
  .smrt-inference-default-view__key {
    display: flex;
    flex-direction: column;
    gap: 0.75rem;
  }
  .smrt-inference-default-view__modes {
    display: flex;
    flex-wrap: wrap;
    gap: 0.75rem;
    padding: 0;
    margin: 0;
  }
  .smrt-inference-default-view__modes legend {
    margin-bottom: 0.25rem;
  }
  .smrt-inference-default-view__radio {
    display: flex;
    align-items: center;
    gap: 0.375rem;
  }
  .smrt-inference-default-view__field {
    display: flex;
    flex-direction: column;
    gap: 0.25rem;
  }
  .smrt-inference-default-view__field input,
  .smrt-inference-default-view__field select {
    padding: 0.4rem 0.5rem;
  }
  .smrt-inference-default-view__actions {
    display: flex;
    gap: 0.5rem;
  }
  .smrt-inference-default-view__link {
    align-self: flex-start;
  }
  .smrt-inference-default-view__more-body {
    display: flex;
    flex-direction: column;
    gap: var(--smrt-spacing-3, 0.75rem);
  }
  .smrt-inference-default-view__hint,
  .smrt-inference-default-view__result {
    margin: 0;
  }
  .smrt-inference-default-view__more {
    align-self: flex-start;
    padding: 0;
    cursor: pointer;
  }
}

@layer smrt.theme {
  .smrt-inference-default-view__more {
    border: 0;
    background: none;
    color: var(--smrt-color-primary);
    font: inherit;
    font-size: 0.875rem;
    text-decoration: underline;
  }
  .smrt-inference-default-view__more:focus-visible {
    outline: medium solid var(--smrt-color-primary);
    outline-offset: 0.125rem;
  }
  .smrt-inference-default-view__modes {
    border: none;
  }
  .smrt-inference-default-view__modes legend {
    font-weight: 600;
  }
  .smrt-inference-default-view__field {
    font-size: 0.875rem;
  }
  .smrt-inference-default-view__field input,
  .smrt-inference-default-view__field select {
    border: var(--smrt-hairline);
    border-radius: 0.375rem;
    background: var(--smrt-color-surface);
    color: inherit;
    font: inherit;
  }
  .smrt-inference-default-view__key-status {
    font-weight: 600;
  }
  .smrt-inference-default-view__hint,
  .smrt-inference-default-view__result {
    font-size: 0.8125rem;
    color: var(--smrt-color-on-surface-variant);
  }
  .smrt-inference-default-view__result-ok {
    color: var(--smrt-color-success, inherit);
  }
}

</style>
