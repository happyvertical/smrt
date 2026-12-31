<script lang="ts">
import {
  formatLocalizedNumber,
  useI18n as useShellI18n,
} from '@happyvertical/smrt-ui/i18n';
import { IMPORT_MAX_BYTES } from '#lib/import-limits.js';
import { submitWorkbookRequest } from '#lib/ui/import.js';
import { M as ShellM } from '../../i18n/messages.js';
import { localizeStoredMessage } from '../../i18n/stored.js';

const shellI18n = useShellI18n();
const shellT = shellI18n.t;
const { changesApi } = $derived(
  createLocalizedChanges(shellT, shellI18n.locale),
);
const {
  completeFresh,
  completeBlank,
  completeTemplate,
  OnboardingError,
  skipOnboarding,
} = $derived(createLocalizedOnboardingClient(shellT, shellI18n.locale));

import { connectAiNavigation } from '@happyvertical/smrt-svelte/connect-ai';
import { Progress, Stepper } from '@happyvertical/smrt-ui';
// First-run welcome: 1. connect your AI, 2. how to start. Shown to the owner
// until it is finished or skipped; reachable any time from Settings.
import { type ComponentProps, onMount, tick, untrack } from 'svelte';
import ApiKeyForm from '#lib/components/ApiKeyForm.svelte';
import AppearancePicker from '#lib/components/AppearancePicker.svelte';
import ConnectAi from '#lib/components/ConnectAi.svelte';
import TemplatePicker from '#lib/components/TemplatePicker.svelte';
import type { TemplateSummary } from '#lib/templates/catalog.js';
import type { AccentSwatch } from '#lib/ui/accent.js';
import { addWelcomeTemplate } from '#lib/ui/add-template.js';
import { createLocalizedChanges } from '#lib/ui/changes.js';
import {
  ASSISTANT_OPEN_EVENT,
  requestAssistantKickoff,
} from '#lib/ui/layout.js';
import { createLocalizedOnboardingClient } from '#lib/ui/onboarding-client.js';
import { goto, invalidateAll } from '$app/navigation';
import { page } from '$app/state';

// Hosted (cloud): your own API key only, and no spreadsheet start (the
// desktop's workbook import is refused there).
const {
  data,
}: {
  data?: {
    hosted?: boolean;
    accent?: AccentSwatch | null;
    templates?: TemplateSummary[];
    pendingTemplate?: string | null;
    publishedTemplateAttempt?: string | null;
    changes?: { count: number } | null;
    inference?: {
      defaults: ComponentProps<typeof ApiKeyForm>['defaults'];
      providers: ComponentProps<typeof ApiKeyForm>['providers'];
    } | null;
  };
} = $props();
let hostedSeen = $state(false);
const hosted = $derived(data?.hosted === true || hostedSeen);

// 1. choose a look, 2. connect your AI, 3. how to start.
const requestedStep = page.url.searchParams.get('step');
const pendingTemplate = untrack(() => data?.pendingTemplate ?? null);
const publishedTemplateAttempt = untrack(
  () => data?.publishedTemplateAttempt ?? null,
);
const initialTemplate = untrack(() =>
  data?.templates?.some(({ id }) => id === pendingTemplate)
    ? pendingTemplate
    : null,
);
let step = $state<1 | 2 | 3>(
  requestedStep === '2' ? 2 : requestedStep === '3' || pendingTemplate ? 3 : 1,
);
const totalSteps = 3;
// The open Connect AI screen is `?ai=` in the address, beside the step it
// belongs to, so a reload returns to both. Leaving step 2 closes it.
const ai = connectAiNavigation(() => {
  const url = new URL(page.url.href);
  url.searchParams.set('step', String(untrack(() => step)));
  return url;
}, goto);
// Step 1: the owner has chosen a look, so Skip reads Continue.
// The engine connected when this step opened (undefined until the first report).
let seenConnection: string | null | undefined;
// Step 3: the three ways to start, and the sub-view one of them opens.
let startView = $state<'options' | 'import' | 'template' | 'resume'>(
  publishedTemplateAttempt
    ? 'resume'
    : initialTemplate
      ? 'template'
      : 'options',
);
// Whether an AI is connected (null until known). Importing and starting
// blank need it; a template, or the product's starter, does not.
let aiConnected = $state<boolean | null>(null);
let needAi = $state(false);
let templateSelected = $state<string | null>(initialTemplate);
let appliedTemplate: { id: string; attempt: string } | undefined;
let dragging = $state(false);
let fileInput: HTMLInputElement | undefined = $state();
let workbookStart = $state<{ name: string; navigationFailed?: boolean }>();
let busy = $state(false);
let error = $state('');
let reviewTemplateChanges = $state(false);
let heading: HTMLHeadingElement | undefined = $state();

async function refreshAi() {
  try {
    const state = await createLocalizedOnboardingClient(
      shellT,
      shellI18n.locale,
    )
      .createShellConnectAiClient({})
      .state();
    aiConnected = state.configured === true;
  } catch {
    aiConnected = false;
  }
}

onMount(() => void refreshAi());

async function go(to: 1 | 2 | 3) {
  step = to;
  ai.screen = 'choices';
  error = '';
  needAi = false;
  startView = 'options';
  templateSelected = null;
  if (to === 3) void refreshAi();
  await tick();
  heading?.focus();
}

// The product's starters (templates that turn its packages on): offered by
// name on this step, ahead of the general ways of starting.
const starters = $derived(
  (data?.templates ?? []).filter(({ recipes }) => recipes?.length),
);

async function chooseStarter(id: string) {
  error = '';
  needAi = false;
  startView = 'template';
  templateSelected = id;
  // The option that had focus is gone: move it to the step's heading.
  await tick();
  heading?.focus();
}

// Choosing a way to start. Importing and starting blank use the assistant,
// so with none connected say so, with a way back to step 2, instead of
// failing quietly. A template is ready-made: it needs no assistant.
async function choose(view: 'import' | 'template' | 'blank') {
  error = '';
  // Not known yet is not "none connected": wait for the answer first.
  // The options are disabled meanwhile, so no second choice overtakes it.
  if (view !== 'template' && aiConnected === null) {
    busy = true;
    try {
      await refreshAi();
    } finally {
      busy = false;
    }
  }
  if (view !== 'template' && aiConnected !== true) {
    needAi = true;
    return;
  }
  needAi = false;
  if (view === 'blank') void finish(true);
  else startView = view;
}

// A template from the catalog: added as one change waiting, checked, then
// applied (the same reviewable, undoable path as any change), and the app opens.
function backToStart() {
  if (startView === 'template' && templateSelected && !error) {
    templateSelected = null;
  } else {
    startView = 'options';
    templateSelected = null;
  }
  error = '';
}

async function applyTemplate(id: string, publishedAttempt?: string) {
  if (busy) return;
  busy = true;
  error = '';
  reviewTemplateChanges = false;
  try {
    const attempt =
      publishedAttempt ??
      (await addWelcomeTemplate(
        id,
        changesApi,
        appliedTemplate?.id === id ? appliedTemplate.attempt : undefined,
      ));
    appliedTemplate = { id, attempt };
    await completeTemplate(attempt);
    if (aiConnected === null) await refreshAi();
    await invalidateAll();
    await goto('/');
    // With no AI connected there is no assistant to open: the app opens on
    // what the template made.
    if (aiConnected === true)
      window.dispatchEvent(new CustomEvent(ASSISTANT_OPEN_EVENT));
  } catch (e) {
    error =
      e instanceof OnboardingError || (e instanceof Error && e.message)
        ? e.message
        : shellT(ShellM['app_shell.welcome.template_failed']);
    reviewTemplateChanges = await changesApi
      .get()
      .then(({ data }) => data.count > 0)
      .catch(() => false);
  } finally {
    busy = false;
  }
}

async function finish(kickoff = false) {
  busy = true;
  error = '';
  try {
    if (kickoff) await completeBlank();
    else await completeFresh();
    // Land in the shell with the assistant open and ready to use.
    await invalidateAll();
    await goto('/');
    if (kickoff) requestAssistantKickoff();
    // The layout is already mounted: ask it to open the chat column (it keeps
    // that choice for this owner).
    window.dispatchEvent(new CustomEvent(ASSISTANT_OPEN_EVENT));
  } catch (e) {
    error =
      e instanceof OnboardingError
        ? e.message
        : ShellM['app_shell.page.something_went_wrong'];
  } finally {
    busy = false;
  }
}

// Hand a dropped or chosen workbook to the importer the Import page uses: the
// same endpoint and the same file type and size limits.
async function importFile(file: File | undefined) {
  if (!file || busy || workbookStart) return;
  error = '';
  if (!file.name.toLowerCase().endsWith('.xlsx')) {
    error = ShellM['app_shell.page.choose_an_excel_workbook_saved_as_xlsx'];
    return;
  }
  if (file.size > IMPORT_MAX_BYTES) {
    error =
      ShellM[
        'app_shell.page.this_workbook_is_larger_than_25_mb_save_a_smaller_workbook_and_try_again'
      ];
    return;
  }
  workbookStart = { name: file.name };
  try {
    await completeFresh();
    const response = await submitWorkbookRequest('/api/shell/import', {
      method: 'POST',
      headers: {
        'content-type':
          'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        'x-file-name': encodeURIComponent(file.name),
      },
      body: file,
    });
    if (!response) {
      workbookStart = undefined;
      return;
    }
    if (!response.ok) {
      const body = await response.json().catch(() => ({}));
      throw new Error(
        body.error ??
          shellT(ShellM['app_shell.page.the_import_could_not_start']),
      );
    }
  } catch (e) {
    workbookStart = undefined;
    error =
      e instanceof Error
        ? e.message
        : ShellM['app_shell.page.the_import_could_not_start_please_try_again'];
    return;
  }

  try {
    await invalidateAll();
    await goto('/import');
  } catch {
    // The workbook is already saved. Open its job without uploading again.
    workbookStart = { name: file.name, navigationFailed: true };
  }
}

async function skip() {
  busy = true;
  try {
    await skipOnboarding();
    await invalidateAll();
    await goto('/');
  } catch (e) {
    error =
      e instanceof OnboardingError
        ? e.message
        : ShellM['app_shell.page.something_went_wrong'];
  } finally {
    busy = false;
  }
}
</script>

<svelte:head><title>{shellT(ShellM["app_shell.page.welcome"])}</title></svelte:head>

{#snippet keyForm()}
  {#if data?.inference}
    <ApiKeyForm
      defaults={data.inference.defaults}
      providers={data.inference.providers}
      isReady={async () =>
        (await createLocalizedOnboardingClient(shellT, shellI18n.locale)
          .createShellConnectAiClient({})
          .state()).configured}
      onready={() => void go(3)}
    />
  {/if}
{/snippet}

<main id="smrt-admin-shell-main" tabindex="-1" class="smrt-app-shell__page smrt-app-shell-welcome__welcome">
  <header class="smrt-app-shell-welcome__head">
      <Stepper
        label={shellT(ShellM['app_shell.welcome.steps'])}
        current={String(step)}
        skippedLabel={shellT(ShellM['app_shell.welcome.skipped'])}
        steps={[
          { id: '1', label: shellT(ShellM['app_shell.welcome.step_look']), disabled: !!workbookStart },
          {
            id: '2',
            label: shellT(ShellM['app_shell.welcome.step_connect']),
            // Passed without an AI connected: not done.
            skipped: step > 2 && aiConnected === false,
            disabled: !!workbookStart,
          },
          { id: '3', label: shellT(ShellM['app_shell.welcome.step_start']), disabled: !!workbookStart },
        ]}
        onselect={(id) => go(Number(id) as 1 | 2 | 3)}
      />
      <div class="smrt-app-shell-welcome__row">
      <h1 tabindex="-1" bind:this={heading}>
        {step === 1 ? shellT(ShellM["app_shell.page.choose_a_look"]) : step === 2 ? shellT(ShellM["app_shell.page.connect_your_ai"]) : startView === 'import' ? shellT(ShellM["app_shell.welcome.option_import_title"]) : startView === 'template' ? shellT(ShellM["app_shell.welcome.option_template_title"]) : shellT(ShellM["app_shell.page.how_do_you_want_to_start"])}
      </h1>

      </div>
  </header>

  {#if step === 3 && (startView === 'options' || startView === 'resume') && pendingTemplate && publishedTemplateAttempt}
    <p>{shellT(ShellM["app_shell.page.applied_your_app_is_live"])}</p>
    <button
      type="button"
      class="smrt-app-shell__btn smrt-app-shell__btn-primary"
      onclick={() => applyTemplate(pendingTemplate, publishedTemplateAttempt)}
      disabled={busy}
    >{shellT(ShellM["app_shell.welcome.continue"])}</button>
  {/if}

  {#if step === 1}
    <section class="smrt-app-shell__card" aria-labelledby="look-intro">
      <p id="look-intro">{shellT(ShellM["app_shell.appearance.intro"])}</p>
      <AppearancePicker accent={data?.accent ?? null} />
    </section>
    {#if !hosted}
      <!-- First: a person with a backup needs none of the steps. -->
      <p><a href="/settings/backup">{shellT(ShellM['app_shell.backup.from_backup'])}</a></p>
    {/if}
  {:else if step === 2}
    <section class="smrt-app-shell__card" aria-label={shellT(ShellM["app_shell.page.connect_your_ai"])}>
      {#if ai.screen === 'choices'}
        <p>
          {#if hosted}
            {shellT(ShellM["app_shell.page.the_assistant_builds_and_changes_your_app_for_you_it_runs_on_your_own_api_k"])}
          {:else}
            {shellT(ShellM["app_shell.page.pick_one_to_get_started"])}
          {/if}
        </p>
      {/if}
      <ConnectAi
        apiKeyForm={data?.inference ? keyForm : undefined}
        bind:screen={ai.screen}
        onchange={(info, ok) => {
          if (info.hosted) hostedSeen = true;
          // The footer follows the connection as it completes or is removed.
          aiConnected = ok;
          // A pick-one step: once a choice finishes connecting, move on. The
          // first report only records what was already connected (coming
          // back here shows it, and Change picks again).
          const key = ok ? info.engine : null;
          if (seenConnection === undefined) seenConnection = key;
          else if (key && key !== seenConnection) {
            seenConnection = key;
            void go(3);
          } else if (!key) seenConnection = null;
        }}
      />
    </section>
  {:else if startView === 'import'}
    <section
      class="smrt-app-shell__card smrt-app-shell-welcome__drop"
      class:smrt-app-shell-welcome__drop-over={dragging}
      aria-label={shellT(ShellM["app_shell.welcome.drop_zone_label"])}
      ondragover={(event) => { event.preventDefault(); dragging = !workbookStart; }}
      ondragleave={() => { dragging = false; }}
      ondrop={(event) => { event.preventDefault(); dragging = false; void importFile(event.dataTransfer?.files[0]); }}
    >
      <p class="smrt-app-shell-welcome__drop-text">
        {#if !workbookStart}
          {dragging ? shellT(ShellM["app_shell.welcome.drop_to_import"]) : shellT(ShellM["app_shell.welcome.drop_a_spreadsheet"])}
        {/if}
        <span role="status">
          {#if workbookStart}
            {shellT(ShellM[workbookStart.navigationFailed ? 'app_shell.welcome.import_file_accepted' : 'app_shell.welcome.starting_import_file'], { name: workbookStart.name })}
          {/if}
        </span>
      </p>
      {#if workbookStart?.navigationFailed}
        <a class="smrt-app-shell__btn smrt-app-shell__btn-primary" href="/import" data-sveltekit-reload>{shellT(ShellM['app_shell.welcome.open_import'])}</a>
      {:else}
        {#if workbookStart}
          <Progress label={shellT(ShellM['app_shell.page.import_progress'])} />
        {/if}
        <button type="button" class="smrt-app-shell__btn" onclick={() => fileInput?.click()} disabled={busy || !!workbookStart}>{shellT(ShellM["app_shell.welcome.choose_file"])}</button>
      {/if}
      <input
        bind:this={fileInput}
        class="smrt-app-shell__sr-only"
        type="file"
        tabindex="-1"
        aria-hidden="true"
        accept=".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
        disabled={busy || !!workbookStart}
        onchange={(event) => {
          const input = event.currentTarget;
          void importFile(input.files?.[0]);
          input.value = '';
        }}
      />
    </section>
    {#if !workbookStart}
      <p class="smrt-app-shell__muted">{shellT(ShellM["app_shell.welcome.import_later"])}</p>
    {/if}
  {:else if startView === 'template'}
    <section class="smrt-app-shell__card" aria-labelledby="template-intro">
      <p id="template-intro">{shellT(ShellM["app_shell.welcome.template_intro"])}</p>
      <TemplatePicker templates={data?.templates ?? []} bind:selected={templateSelected} {busy} onadd={applyTemplate} />
    </section>
  {:else if startView === 'options'}
    <section aria-label={shellT(ShellM["app_shell.welcome.options_label"])}>
      <div class="smrt-app-shell-welcome__options">
        {#each starters as starter (starter.id)}
          <button type="button" class="smrt-app-shell-welcome__option" onclick={() => chooseStarter(starter.id)} disabled={busy}>
            <strong>{starter.name}</strong>
            <span>{starter.description}</span>
          </button>
        {/each}
        {#if !hosted}
          <button type="button" class="smrt-app-shell-welcome__option" onclick={() => choose('import')} disabled={busy}>
            <strong>{shellT(ShellM["app_shell.welcome.option_import_title"])}</strong>
            <span>{shellT(ShellM["app_shell.welcome.option_import_line"])}</span>
          </button>
        {/if}
        <button type="button" class="smrt-app-shell-welcome__option" onclick={() => choose('template')} disabled={busy}>
          <strong>{shellT(ShellM["app_shell.welcome.option_template_title"])}</strong>
          <span>{shellT(ShellM["app_shell.welcome.option_template_line"])}</span>
        </button>
        <button type="button" class="smrt-app-shell-welcome__option" onclick={() => choose('blank')} disabled={busy}>
          <strong>{shellT(ShellM["app_shell.welcome.option_blank_title"])}</strong>
          <span>{shellT(ShellM["app_shell.welcome.option_blank_line"])}</span>
        </button>
      </div>
      {#if needAi}
        <p class="smrt-app-shell-welcome__need-ai" role="status">
          {shellT(ShellM["app_shell.welcome.need_ai"])}
          <button type="button" class="smrt-app-shell__btn" onclick={() => go(2)}>{shellT(ShellM["app_shell.welcome.go_connect"])}</button>
        </p>
      {/if}
    </section>
  {/if}

  <div class="smrt-app-shell-welcome__footer">
    {#if step === 2 && ai.screen === 'choices'}
      <button type="button" class="smrt-app-shell__btn smrt-app-shell-welcome__back" onclick={() => go(1)} disabled={busy}><span aria-hidden="true" class="smrt-app-shell-welcome__arrow">←</span> {shellT(ShellM["app_shell.page.back"])}</button>
    {/if}
    {#if step === 1}
      <button type="button" class="smrt-app-shell__btn smrt-app-shell__btn-primary" onclick={() => go(2)} disabled={busy}>{shellT(ShellM["app_shell.welcome.continue"])} <span aria-hidden="true" class="smrt-app-shell-welcome__arrow">→</span></button>
    {:else if step === 3}
      {#if startView !== 'options'}
        <button type="button" class="smrt-app-shell__btn smrt-app-shell-welcome__back" onclick={backToStart} disabled={busy || !!workbookStart}><span aria-hidden="true" class="smrt-app-shell-welcome__arrow">←</span> {shellT(ShellM["app_shell.page.back"])}</button>
      {:else if aiConnected === false && !publishedTemplateAttempt}
        <!-- Reached without an AI: the way out to an empty app is here. A
             template that is already live is finished, not skipped. -->
        <button type="button" class="smrt-app-shell__btn" onclick={skip} disabled={busy}>{shellT(ShellM["app_shell.page.skip_for_now"])}</button>
      {/if}
    {:else if aiConnected === true}
      <button type="button" class="smrt-app-shell__btn smrt-app-shell__btn-primary" onclick={() => go(3)} disabled={busy}>{shellT(ShellM["app_shell.welcome.continue"])} <span aria-hidden="true" class="smrt-app-shell-welcome__arrow">→</span></button>
    {:else}
      <!-- Skipping the AI still leaves a way to start: the next step. -->
      <button type="button" class="smrt-app-shell__btn" onclick={() => go(3)} disabled={busy}>{shellT(ShellM["app_shell.page.skip_for_now"])}</button>
    {/if}
  </div>

  <p class="smrt-app-shell__alert smrt-app-shell__alert-error" role="alert" hidden={!error}>{localizeStoredMessage(error,shellT)}</p>
  {#if step === 3 && (reviewTemplateChanges || (data?.changes?.count && (startView === 'template' || pendingTemplate)))}
    <a class="smrt-app-shell__btn" href="/changes">{shellT(ShellM["app_shell.page.changes_waiting"])}</a>
  {/if}
</main>

<style>
@layer smrt.reset, smrt.structure, smrt.theme;

@layer smrt.structure {
  .smrt-app-shell-welcome__welcome {
    max-inline-size: 40rem;
  }
  .smrt-app-shell-welcome__head {
    display: grid;
    gap: var(--smrt-spacing-6, 1.5rem);
    margin-block-end: var(--smrt-spacing-6, 1.5rem);
  }
  .smrt-app-shell-welcome__row {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: var(--smrt-spacing-sm, 0.5rem) var(--smrt-spacing-md, 0.75rem);
  }
  .smrt-app-shell-welcome__footer {
    display: flex;
    flex-wrap: wrap;
    justify-content: flex-end;
    gap: var(--smrt-spacing-sm, 0.5rem);
    margin-block-start: var(--smrt-spacing-md, 0.75rem);
  }
  /* Back sits bottom-left, Skip / Continue bottom-right, on one row. */
  .smrt-app-shell-welcome__back {
    margin-inline-end: auto;
  }
  .smrt-app-shell-welcome__drop {
    display: grid;
    justify-items: center;
    gap: var(--smrt-spacing-md, 0.75rem);
    padding-block: var(--smrt-spacing-8, 2.5rem);
  }
  .smrt-app-shell-welcome__drop-text {
    margin: 0;
    overflow-wrap: anywhere;
  }
  .smrt-app-shell-welcome__options {
    display: grid;
    gap: var(--smrt-spacing-3, 0.75rem);
  }
  .smrt-app-shell-welcome__option {
    display: grid;
    gap: var(--smrt-spacing-1, 0.25rem);
    padding: var(--smrt-spacing-4, 1rem);
    cursor: pointer;
  }
  .smrt-app-shell-welcome__option:disabled {
    opacity: 0.6;
    cursor: not-allowed;
  }
  .smrt-app-shell-welcome__need-ai {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: var(--smrt-spacing-3, 0.75rem);
    margin: var(--smrt-spacing-3, 0.75rem) 0 0;
  }
  .smrt-app-shell-welcome__arrow {
    display: inline-block;
  }
  .smrt-app-shell-welcome__arrow:dir(rtl) {
    transform: scaleX(-1);
  }
  .smrt-app-shell-welcome__row > h1 {
    margin: 0;
    flex: 1 1 12rem;
  }
  .smrt-app-shell-welcome__actions {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: var(--smrt-spacing-sm, 0.5rem) var(--smrt-spacing-md, 0.75rem);
    margin-block-start: var(--smrt-spacing-md, 0.75rem);
  }
  fieldset {
    margin: 0;
    padding: 0;
    display: grid;
    gap: var(--smrt-spacing-sm, 0.5rem);
  }
}

@layer smrt.theme {
  fieldset {
    border: 0;
  }
  h1:focus {
    outline: none;
  }
  .smrt-app-shell-welcome__drop {
    border: 0.125rem dashed var(--smrt-color-outline-variant);
    text-align: center;
  }
  .smrt-app-shell-welcome__drop-over {
    border-color: var(--smrt-color-primary);
    background: var(--smrt-color-primary-container);
    color: var(--smrt-color-on-primary-container);
  }
  .smrt-app-shell-welcome__drop-text {
    font-size: 1.125rem;
  }
  .smrt-app-shell-welcome__option {
    border: 0.0625rem solid var(--smrt-color-outline-variant);
    border-radius: var(--smrt-radius-md);
    background: var(--smrt-color-surface);
    color: var(--smrt-color-on-surface);
    font: inherit;
    text-align: start;
  }
  .smrt-app-shell-welcome__option > span {
    color: var(--smrt-color-on-surface-variant);
  }
  .smrt-app-shell-welcome__option:hover:not(:disabled) {
    border-color: var(--smrt-color-primary);
  }
  .smrt-app-shell-welcome__option:focus-visible {
    outline: medium solid var(--smrt-color-primary);
    outline-offset: 0.125rem;
  }
  .smrt-app-shell-welcome__need-ai {
    color: var(--smrt-color-on-surface);
  }
}
</style>
