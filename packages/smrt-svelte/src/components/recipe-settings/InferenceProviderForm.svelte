<!--
  One level (your own, or the organisation's) of the provider settings. The key
  field is write-only: it starts empty and is cleared on submit.
-->
<script lang="ts">
import type {
  InferenceProviderChoice,
  InferenceProviderTestResult,
  InferenceProviderView,
} from '@happyvertical/smrt-inference/provider-settings/operations';
import { Form, Input, Select } from '@happyvertical/smrt-ui/forms';
import { useI18n } from '@happyvertical/smrt-ui/i18n';
import { Button, Card } from '@happyvertical/smrt-ui/ui';
import { untrack } from 'svelte';
import { M } from '../../i18n/strings.recipe-settings.js';

export interface Props {
  heading: string;
  providers: InferenceProviderChoice[];
  current: InferenceProviderView | null;
  busy: boolean;
  tested: InferenceProviderTestResult | null;
  onsave?: (input: Record<string, unknown>) => void;
  ontest?: () => void;
  onremove?: () => void;
}

const {
  heading,
  providers,
  current,
  busy,
  tested,
  onsave,
  ontest,
  onremove,
}: Props = $props();
const { t } = useI18n();
const uid = $props.id();

let provider = $state('');
let model = $state('');
let baseUrl = $state('');
let apiKey = $state('');

const choice = $derived(providers.find((entry) => entry.id === provider));
// A stored key stays only with the provider and address it was saved for.
const keyKept = $derived(
  !!current?.hasApiKey &&
    current.provider === provider &&
    (!choice?.baseUrls || (baseUrl || choice.baseUrls[0]) === current.baseUrl),
);
const keyRequired = $derived(!!choice?.requiresApiKey && !keyKept);

$effect(() => {
  const stored = current;
  untrack(() => {
    provider =
      providers.find((entry) => entry.id === stored?.provider)?.id ??
      providers[0]?.id ??
      '';
    model = stored?.model ?? '';
    baseUrl = stored?.baseUrl ?? '';
    apiKey = '';
  });
});

function submit() {
  if (!onsave || busy || current?.managed) return;
  const input: Record<string, unknown> = { provider, model: model.trim() };
  if (choice?.baseUrls) input.baseUrl = baseUrl || choice.baseUrls[0];
  if (apiKey) input.apiKey = apiKey.trim();
  apiKey = '';
  onsave(input);
}
</script>

<Card>
  <Form onsubmit={submit} stagedReview={false}>
    <div
      class="smrt-inference-provider-form__root"
      data-smrt-component="InferenceProviderForm"
    >
      <h3>{heading}</h3>
      <p>
        {#if current?.provider}
          {current.hasApiKey
            ? t(M['ui.recipe_settings.key_stored'])
            : t(M['ui.recipe_settings.no_key'])}
        {:else}
          {t(M['ui.recipe_settings.not_set'])}
        {/if}
        {#if current?.managed}{t(M['ui.recipe_settings.managed'])}{/if}
        {#if current?.provider && !current.usable}{t(M['ui.recipe_settings.unusable'])}{/if}
        {#if current?.off}{t(M['ui.recipe_settings.off'])}{/if}
      </p>
      {#if !onsave}
        <p>{t(M['ui.recipe_settings.read_only'])}</p>
      {/if}
      {#if !onsave || current?.managed}
        {#if current?.provider}
          <dl class="smrt-inference-provider-form__values">
            <dt>{t(M['ui.recipe_settings.provider'])}</dt>
            <dd>
              {providers.find((entry) => entry.id === current.provider)?.label ?? current.provider}
            </dd>
            {#if current.baseUrl}
              <dt>{t(M['ui.recipe_settings.base_url'])}</dt>
              <dd>{current.baseUrl}</dd>
            {/if}
            {#if current.model}
              <dt>{t(M['ui.recipe_settings.model'])}</dt>
              <dd>{current.model}</dd>
            {/if}
          </dl>
        {/if}
      {:else}
        <label for="{uid}-provider">{t(M['ui.recipe_settings.provider'])}</label>
        <Select id="{uid}-provider" bind:value={provider} disabled={busy}>
          {#each providers as entry (entry.id)}
            <option value={entry.id}>{entry.label}</option>
          {/each}
        </Select>
        {#if choice?.baseUrls}
          <label for="{uid}-url">{t(M['ui.recipe_settings.base_url'])}</label>
          <Select id="{uid}-url" bind:value={baseUrl} disabled={busy}>
            {#each choice.baseUrls as url (url)}
              <option value={url}>{url}</option>
            {/each}
          </Select>
        {/if}
        <label for="{uid}-model">{t(M['ui.recipe_settings.model'])}</label>
        <Input
          id="{uid}-model"
          bind:value={model}
          required
          autocomplete="off"
          disabled={busy}
        />
        <label for="{uid}-key">
          {keyKept
            ? t(M['ui.recipe_settings.api_key'])
            : t(M['ui.recipe_settings.new_api_key'])}
        </label>
        <Input
          id="{uid}-key"
          type="password"
          bind:value={apiKey}
          autocomplete="off"
          interaction={false}
          required={keyRequired}
          disabled={busy}
        />
      {/if}
      <div class="smrt-inference-provider-form__actions">
        {#if onsave && !current?.managed}
          <Button type="submit" disabled={busy || !model.trim()}>
            {t(M['ui.recipe_settings.save'])}
          </Button>
        {/if}
        {#if ontest && current?.provider}
          <Button variant="secondary" disabled={busy} onclick={ontest}>
            {t(M['ui.recipe_settings.test'])}
          </Button>
        {/if}
        {#if onremove && current && !current.managed}
          <Button variant="secondary" disabled={busy} onclick={onremove}>
            {t(M['ui.recipe_settings.remove'])}
          </Button>
        {/if}
      </div>
      {#if tested}
        <p role="status">
          {tested.reachable
            ? t(M['ui.recipe_settings.reachable'])
            : t(M['ui.recipe_settings.unreachable'])}
          {tested.status ? `HTTP ${tested.status}` : ''}
        </p>
      {/if}
    </div>
  </Form>
</Card>

<style>
@layer smrt.reset, smrt.structure, smrt.theme;
@layer smrt.structure {
  .smrt-inference-provider-form__root {
    display: grid;
    gap: var(--smrt-spacing-2);
  }
  .smrt-inference-provider-form__values {
    display: grid;
    grid-template-columns: auto minmax(0, 1fr);
    gap: var(--smrt-spacing-2);
    overflow-wrap: anywhere;
  }
  .smrt-inference-provider-form__values dd {
    margin: 0;
  }
  .smrt-inference-provider-form__actions {
    display: flex;
    flex-wrap: wrap;
    gap: var(--smrt-spacing-2);
  }
}
</style>
