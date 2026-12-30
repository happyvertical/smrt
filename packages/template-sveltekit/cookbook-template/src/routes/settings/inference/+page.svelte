<script lang="ts">
import { createConnectAiClient } from '@happyvertical/smrt-svelte/connect-ai';
import InferenceSettingsPage from '@happyvertical/smrt-template-sveltekit/host/InferenceSettingsPage.svelte';
import { Alert } from '@happyvertical/smrt-ui/feedback';
import { useI18n } from '@happyvertical/smrt-ui/i18n';
import { PageHeader } from '@happyvertical/smrt-ui/layout';
import { Badge, Button, Card } from '@happyvertical/smrt-ui/ui';
import { onMount, untrack } from 'svelte';
import { page } from '$app/state';
import AiSettingsScope from '../../../lib/AiSettingsScope.svelte';
import { type AiInUse, aiInUse, selectedMode } from '../../../lib/ai-in-use.js';
import { M } from '../../../lib/i18n/cookbook.js';
import type { PageProps } from './$types';

const { t } = useI18n();
let { data }: PageProps = $props();

// Status only: this page never chooses an AI. Connect AI on Settings does.
const client = createConnectAiClient({ endpoint: '/api/connect-ai' });
let current = $state<AiInUse>();
let checking = $state(false);
let checked = $state(false);
let failed = $state(false);
let latest: AbortController | undefined;

async function check() {
  latest?.abort();
  const mine = new AbortController();
  latest = mine;
  checking = true;
  try {
    const info = await client.state(mine.signal);
    if (mine !== latest) return;
    current = aiInUse(info, data.defaults.mode);
    failed = false;
  } catch {
    if (mine !== latest) return;
    // Never guess from the saved details: they may be for another AI.
    current = undefined;
    failed = true;
  }
  checking = false;
  checked = true;
}
// On arrival, and again when a save has reloaded the page's data.
$effect(() => {
  void data.defaults;
  untrack(() => void check());
});
onMount(() => () => {
  const last = latest;
  latest = undefined;
  last?.abort();
});

const service = $derived(
  data.providers.find((option) => option.id === data.defaults.provider)?.label,
);
const name = $derived.by(() => {
  switch (current?.kind) {
    case 'local':
      return t('ui.connect_ai.local_name');
    case 'built-in':
      return t('ui.connect_ai.builtin_name');
    case 'ollama':
      return 'Ollama';
    case 'server':
      return service ?? t(M['cookbook.settings.ai_server']);
    case 'api-key':
      return service ?? t('ui.connect_ai.key_name');
    case 'chatgpt':
      return t('ui.connect_ai.chatgpt');
    case 'claude-code':
      return t('ui.connect_ai.claude');
    case 'codex':
      return t('ui.connect_ai.codex');
    default:
      return t(M['cookbook.settings.ai_none']);
  }
});
const line = $derived.by(() => {
  if (!current || current.kind === 'none')
    return t(M['cookbook.settings.ai_none_line']);
  if (!current.ready) return t(M['cookbook.settings.ai_not_ready_line']);
  if (['local', 'built-in', 'ollama'].includes(current.kind))
    return t('ui.connect_ai.managed_stays_local');
  return current.kind === 'server'
    ? undefined
    : t(M['cookbook.settings.ai_online']);
});
// Only the saved connection has a model name here.
const model = $derived(
  current && ['ollama', 'server', 'api-key'].includes(current.kind)
    ? data.defaults.model
    : undefined,
);

// The form falls back to "your own key" when no method is saved, and would show
// a saved one that is not in use as selected. It gets the method in use or none.
const mode = $derived(selectedMode(current, data.defaults.mode));
const form = $derived({
  ...data,
  defaults: { ...data.defaults, mode: mode as typeof data.defaults.mode },
});
let chooseFirst = $state(false);
/** With nothing selected there is nothing to save. */
function guard(event: SubmitEvent) {
  chooseFirst = false;
  const target = event.target as HTMLFormElement;
  const methods =
    target.querySelectorAll<HTMLInputElement>('input[name="mode"]');
  if (!methods.length || [...methods].some((method) => method.checked)) return;
  event.preventDefault();
  event.stopPropagation();
  chooseFirst = true;
  methods[0].focus();
}
</script>

<svelte:head><title>{t('ui.connect_ai.compact_advanced')}</title></svelte:head>

<main class="ai-settings">
  <PageHeader
    title={t('ui.connect_ai.compact_advanced')}
    subtitle={t(M['cookbook.settings.ai_subtitle'])}
    parents={[{ href: '/settings', label: t(M['cookbook.settings.title']) }]}
  />

  <section aria-labelledby="ai-in-use" aria-busy={checking} data-testid="ai-in-use" data-kind={current?.kind}>
    <Card padding="sm">
      <h2 id="ai-in-use">{t(M['cookbook.settings.ai_now'])}</h2>
      {#if current}
        <div class="ai-settings__row">
          <div class="ai-settings__text">
            <p class="ai-settings__name">
              <strong>{name}</strong>
              {#if current.kind !== 'none'}
                <Badge size="sm" variant={current.ready ? 'success' : 'warning'}>{t(current.ready ? M['cookbook.settings.ai_ready'] : M['cookbook.settings.ai_not_ready'])}</Badge>
              {/if}
            </p>
            {#if model}<p class="ai-settings__muted">{t(M['cookbook.settings.ai_model'], { model })}</p>{/if}
            {#if line}<p class="ai-settings__muted">{line}</p>{/if}
          </div>
          <Button href="/settings#connect-ai" variant="secondary" size="sm">{t(current.kind === 'none' ? 'ui.connect_ai.title' : 'ui.connect_ai.simple_change')}</Button>
        </div>
      {:else if failed}
        <Alert variant="error">
          {t(M['cookbook.settings.ai_unknown'])}
          {#snippet action()}<Button variant="secondary" size="sm" loading={checking} onclick={check}>{t('ui.connect_ai.retry')}</Button>{/snippet}
        </Alert>
      {:else}
        <p role="status">{t(M['cookbook.settings.ai_checking'])}</p>
      {/if}
    </Card>
  </section>

  {#if (data.onboarding && !data.onboarding.completed) || page.url.searchParams.get('returnTo') === 'onboarding'}
    <div><Button href="/onboarding" variant="secondary" size="sm">{t(M['cookbook.onboarding.return'])}</Button></div>
  {/if}

  <!-- Drawn once the AI in use is known (or cannot be): the form keeps the method it starts with. -->
  {#if checked}
    <section class="ai-settings__more" aria-labelledby="ai-more" onsubmitcapture={guard}>
      <h2 id="ai-more">{t(M['cookbook.settings.ai_more'])}</h2>
      {#if current && current.kind !== 'none' && !mode}<p class="ai-settings__muted" data-testid="ai-unselected">{t(M['cookbook.settings.ai_unselected'])}</p>{/if}
      {#if chooseFirst}<Alert variant="error">{t(M['cookbook.settings.ai_choose_first'])}</Alert>{/if}
      <AiSettingsScope><InferenceSettingsPage data={form} /></AiSettingsScope>
    </section>
  {/if}
</main>

<style>
  @layer smrt.reset, smrt.structure, smrt.theme;

  @layer smrt.structure {
    .ai-settings {
      display: grid;
      grid-template-columns: minmax(0, 1fr);
      gap: var(--smrt-spacing-lg, 1.25rem);
      max-inline-size: 48rem;
      padding: var(--smrt-spacing-xl, 1.5rem);
    }
    .ai-settings h2,
    .ai-settings p {
      margin: 0;
    }
    .ai-settings__more {
      display: grid;
      grid-template-columns: minmax(0, 1fr);
      gap: var(--smrt-spacing-md, 1rem);
    }
    .ai-settings__row {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      justify-content: space-between;
      gap: var(--smrt-spacing-sm, 0.75rem) var(--smrt-spacing-md, 1rem);
      margin-block-start: var(--smrt-spacing-sm, 0.75rem);
    }
    .ai-settings__text {
      display: grid;
      flex: 1 1 14rem;
      gap: var(--smrt-spacing-xs, 0.25rem);
      min-inline-size: 0;
      overflow-wrap: anywhere;
    }
    .ai-settings__name {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      gap: var(--smrt-spacing-xs, 0.25rem) var(--smrt-spacing-sm, 0.75rem);
    }
    /* The shared settings page brings its own heading and margins; this page has them. */
    .ai-settings__more :global([data-smrt-component='ShellSettingsPage']) {
      max-width: none;
      padding: 0;
    }
    /* One choice per line: the shared form runs them together. */
    .ai-settings__more :global(label:has(> input:is([type='checkbox'], [type='radio']))) {
      display: flex;
      align-items: baseline;
      gap: var(--smrt-spacing-sm, 0.75rem);
      padding-block: var(--smrt-spacing-xs, 0.25rem);
    }
    .ai-settings__more :global([data-smrt-component='ShellSettingsPage'] > header) {
      display: none;
    }
    @media (max-width: 30rem) {
      .ai-settings {
        padding: var(--smrt-spacing-md, 1rem);
      }
    }
  }

  @layer smrt.theme {
    .ai-settings h2 {
      font-size: var(--smrt-typography-title-medium-size);
      font-weight: 600;
    }
    .ai-settings__muted {
      color: var(--smrt-color-on-surface-variant);
    }
  }
</style>
