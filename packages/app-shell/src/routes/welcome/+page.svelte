<script lang="ts">
import {
  formatLocalizedNumber,
  useI18n as useShellI18n,
} from '@happyvertical/smrt-ui/i18n';
import { IMPORT_MAX_BYTES } from '#lib/import-limits.js';
import { M as ShellM } from '../../i18n/messages.js';
import { localizeStoredMessage } from '../../i18n/stored.js';

const shellI18n = useShellI18n();
const shellT = shellI18n.t;
const { completeFresh, OnboardingError, skipOnboarding } = $derived(
  createLocalizedOnboardingClient(shellT, shellI18n.locale),
);

import { Stepper } from '@happyvertical/smrt-ui';
// First-run welcome: 1. connect your AI, 2. how to start. Shown to the owner
// until it is finished or skipped; reachable any time from Settings.
import { type ComponentProps, tick } from 'svelte';
import ApiKeyForm from '#lib/components/ApiKeyForm.svelte';
import AppearancePicker from '#lib/components/AppearancePicker.svelte';
import ConnectAi from '#lib/components/ConnectAi.svelte';
import { ASSISTANT_OPEN_EVENT } from '#lib/ui/layout.js';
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
let step = $state<1 | 2 | 3>(
  requestedStep === '3' ? 3 : requestedStep === '2' ? 2 : 1,
);
const totalSteps = 3;
// Step 2 shows the API key form in place of the choices.
let keyForm = $state(false);
// Step 1: the owner has chosen a look, so Skip reads Continue.
// The engine connected when this step opened (undefined until the first report).
let seenConnection: string | null | undefined;
let dragging = $state(false);
let fileInput: HTMLInputElement | undefined = $state();
let busy = $state(false);
let error = $state('');
let heading: HTMLHeadingElement | undefined = $state();

async function go(to: 1 | 2 | 3) {
  step = to;
  error = '';
  await tick();
  heading?.focus();
}

async function finish() {
  busy = true;
  error = '';
  try {
    await completeFresh();
    // Land in the shell with the assistant open and ready to use.
    await invalidateAll();
    await goto('/');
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
  if (!file || busy) return;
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
  busy = true;
  try {
    await completeFresh();
    const response = await fetch('/api/shell/import', {
      method: 'POST',
      headers: {
        'content-type':
          'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      },
      body: file,
    });
    const body = await response.json().catch(() => ({}));
    if (!response.ok)
      throw new Error(
        body.error ??
          shellT(ShellM['app_shell.page.the_import_could_not_start']),
      );
    await invalidateAll();
    await goto('/import');
  } catch (e) {
    error =
      e instanceof Error
        ? e.message
        : ShellM['app_shell.page.the_import_could_not_start_please_try_again'];
  } finally {
    busy = false;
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

<main id="smrt-admin-shell-main" tabindex="-1" class="smrt-app-shell__page smrt-app-shell-welcome__welcome">
  <header class="smrt-app-shell-welcome__head">
      <Stepper
        label={shellT(ShellM['app_shell.welcome.steps'])}
        current={String(step)}
        steps={[
          { id: '1', label: shellT(ShellM['app_shell.welcome.step_look']) },
          { id: '2', label: shellT(ShellM['app_shell.welcome.step_connect']) },
          { id: '3', label: shellT(ShellM['app_shell.welcome.step_start']) },
        ]}
        onselect={(id) => go(Number(id) as 1 | 2 | 3)}
      />
      <div class="smrt-app-shell-welcome__row">
      <h1 tabindex="-1" bind:this={heading}>
        {step === 1 ? shellT(ShellM["app_shell.page.choose_a_look"]) : step === 2 ? (keyForm ? shellT(ShellM["app_shell.welcome.use_key_title"]) : shellT(ShellM["app_shell.page.connect_your_ai"])) : shellT(ShellM["app_shell.page.how_do_you_want_to_start"])}
      </h1>

      </div>
  </header>

  {#if step === 1}
    <section class="smrt-app-shell__card" aria-labelledby="look-intro">
      <p id="look-intro">{shellT(ShellM["app_shell.appearance.intro"])}</p>
      <AppearancePicker />
    </section>
  {:else if step === 2}
    <section class="smrt-app-shell__card" aria-labelledby="connect-intro">
      {#if keyForm && data?.inference}
        <ApiKeyForm
          defaults={data.inference.defaults}
          providers={data.inference.providers}
          isReady={async () =>
            (await createLocalizedOnboardingClient(shellT, shellI18n.locale)
              .createShellConnectAiClient({})
              .state()).configured}
          onready={() => {
            keyForm = false;
            void go(3);
          }}
        />
      {:else}
        <p id="connect-intro">
          {#if hosted}
            {shellT(ShellM["app_shell.page.the_assistant_builds_and_changes_your_app_for_you_it_runs_on_your_own_api_k"])}
          {:else}
            {shellT(ShellM["app_shell.page.pick_one_to_get_started"])}
          {/if}
        </p>
        <ConnectAi
          onUseApiKey={data?.inference ? () => (keyForm = true) : undefined}
          onchange={(info, ok) => {
            if (info.hosted) hostedSeen = true;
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
      {/if}
    </section>
  {:else if !hosted}
    <section
      class="smrt-app-shell__card smrt-app-shell-welcome__drop"
      class:smrt-app-shell-welcome__drop-over={dragging}
      aria-label={shellT(ShellM["app_shell.welcome.drop_zone_label"])}
      ondragover={(event) => { event.preventDefault(); dragging = true; }}
      ondragleave={() => { dragging = false; }}
      ondrop={(event) => { event.preventDefault(); dragging = false; void importFile(event.dataTransfer?.files[0]); }}
    >
      <p class="smrt-app-shell-welcome__drop-text">
        {dragging ? shellT(ShellM["app_shell.welcome.drop_to_import"]) : shellT(ShellM["app_shell.welcome.drop_a_spreadsheet"])}
      </p>
      <button type="button" class="smrt-app-shell__btn" onclick={() => fileInput?.click()} disabled={busy}>{shellT(ShellM["app_shell.welcome.choose_file"])}</button>
      <input
        bind:this={fileInput}
        class="smrt-app-shell__sr-only"
        type="file"
        tabindex="-1"
        aria-hidden="true"
        accept=".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
        disabled={busy}
        onchange={(event) => {
          const input = event.currentTarget;
          void importFile(input.files?.[0]);
          input.value = '';
        }}
      />
    </section>
  {/if}

  <div class="smrt-app-shell-welcome__footer">
    {#if step === 2 && keyForm}
      <button type="button" class="smrt-app-shell__btn smrt-app-shell-welcome__back" onclick={() => (keyForm = false)} disabled={busy}><span aria-hidden="true" class="smrt-app-shell-welcome__arrow">←</span> {shellT(ShellM["app_shell.page.back"])}</button>
    {/if}
    {#if step === 1}
      <button type="button" class="smrt-app-shell__btn smrt-app-shell__btn-primary" onclick={() => go(2)} disabled={busy}>{shellT(ShellM["app_shell.welcome.continue"])} <span aria-hidden="true" class="smrt-app-shell-welcome__arrow">→</span></button>
    {:else if step === 3}
      <p class="smrt-app-shell__muted smrt-app-shell-welcome__note">{shellT(ShellM["app_shell.welcome.import_later"])}</p>
      <button type="button" class="smrt-app-shell__btn smrt-app-shell__btn-primary" onclick={finish} disabled={busy}>{busy ? shellT(ShellM["app_shell.page.starting"]) : shellT(ShellM["app_shell.welcome.start_fresh"])} <span aria-hidden="true" class="smrt-app-shell-welcome__arrow">→</span></button>
    {:else}
      <button type="button" class="smrt-app-shell__btn" onclick={skip} disabled={busy}>{shellT(ShellM["app_shell.page.skip_for_now"])}</button>
    {/if}
  </div>

  <p class="smrt-app-shell__alert smrt-app-shell__alert-error" role="alert" hidden={!error}>{localizeStoredMessage(error,shellT)}</p>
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
    border: 0.125rem dashed var(--smrt-color-outline-variant);
    text-align: center;
  }
  .smrt-app-shell-welcome__drop-over {
    border-color: var(--smrt-color-primary);
    background: var(--smrt-color-primary-container);
    color: var(--smrt-color-on-primary-container);
  }
  .smrt-app-shell-welcome__drop-text {
    margin: 0;
    font-size: 1.125rem;
  }
  .smrt-app-shell-welcome__note {
    margin: 0;
    margin-inline-end: auto;
    align-self: center;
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
}
</style>
