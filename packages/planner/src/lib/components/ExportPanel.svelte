<script lang="ts">
import type { PlannerDisplayMessage } from '../i18n/stock.js';
import { plannerErrorMessage } from '../i18n/stock.js';
import { M } from '../i18n/strings.js';
import type { PlannerPresenter } from '../i18n/translate.js';
import { usePlannerI18n } from '../i18n/use-planner-i18n.js';

const i18n = usePlannerI18n();
// Executable examples and syntax remain unchanged in every language.
const syntax = {
  kitchenCommand: 'smrt kitchen',
  kitchenFragment: '#kitchen=…',
  applyCommand: 'smrt cookbook apply',
  cliName: 'smrt',
};

import { Button, Card, Chip, Disclosure } from '@happyvertical/smrt-ui';
import { Alert, ConfirmDialog } from '@happyvertical/smrt-ui/feedback';
import { Textarea } from '@happyvertical/smrt-ui/forms';
import { onMount, tick } from 'svelte';
import type { BrowserAssistantTransport } from '../assistant/transport.ts';
import { describeCookbook, summarizeCookbook } from '../cookbook/describe.ts';
import {
  downloadCookbookFile,
  exportFileName,
  exportFileSize,
  formatSize,
  serializeCookbook,
} from '../cookbook/file.ts';
import {
  applyCommand,
  appNameFor,
  buildAgentPrompt,
} from '../cookbook/prompt.ts';
import { cookbookStore } from '../cookbook/store.svelte.ts';
import type { Cookbook } from '../cookbook/types.ts';
import { parseCookbookText } from '../cookbook/validate.ts';
import { kitchenState } from '../kitchen/state.svelte.ts';
import { getLibraryCookbook } from '../library/index.ts';
import { libraryState } from '../library/state.svelte.ts';
import type {
  ExportData,
  PlannerController,
} from '../planner/commands/index.ts';
import { capturePlannerExport } from '../planner/export-context.ts';
import { plannerController } from '../planner/instance.ts';
import type { PlannerExportAction } from '../planner/types.ts';
import CopyButton from './CopyButton.svelte';
import ProjectControls from './ProjectControls.svelte';

/**
 * The Export tab, top to bottom: the host's build action when there is one,
 * what the cookbook holds, a card with the prompt that hands it to a coding
 * agent, a card with the file download and the command the file needs (and
 * Send to kitchen when a kitchen is listening), and, apart from those, Import
 * and Reset.
 */
interface Props {
  /** Replaces `navigator.clipboard.writeText` (tests). */
  write?: (text: string) => Promise<void>;
  exportAction?: PlannerExportAction;
  controller?: PlannerController;
  nativeAssistant?: BrowserAssistantTransport;
  onreset?: () => void;
  resetDisabledReason?: string;
}

let {
  write,
  exportAction,
  controller = plannerController,
  nativeAssistant,
  onreset,
  resetDisabledReason,
}: Props = $props();
let actionPending = $state(false);
let assistantBusy = $state(false);
let actionError = $state<PlannerDisplayMessage>('');
onMount(() =>
  nativeAssistant?.subscribeConversation(() => {
    assistantBusy = nativeAssistant?.busy ?? false;
  }),
);
function downloadCurrent() {
  const result = controller.run({ name: 'export_cookbook', input: {} });
  if (result.ok) downloadCookbookFile(result.data as ExportData);
  else actionError = result.error.message;
}
async function runExportAction() {
  if (!exportAction || actionPending) return;
  actionError = '';
  actionPending = true;
  try {
    await exportAction.run(capturePlannerExport(controller, nativeAssistant));
  } catch (cause) {
    actionError = plannerErrorMessage(cause, {
      key: M[
        'planner.copy.the_export_action_could_not_finish_try_again_bb5b4b'
      ],
    });
  } finally {
    actionPending = false;
  }
}

let fileInput: HTMLInputElement | undefined = $state();
let promptBox: ReturnType<typeof Textarea> | undefined = $state();
let commandLine: HTMLElement | undefined = $state();
/** A validated import waiting for the visitor's confirmation. */
let pending = $state<Cookbook | null>(null);
/** What reading the pending import dropped (invalid page customisations). */
let pendingDropped = $state<string[]>([]);
let pendingDroppedPresenters = $state<PlannerPresenter[]>([]);
let error = $state<PlannerDisplayMessage>('');
let notice = $state<PlannerDisplayMessage>('');
let promptNotice = $state<PlannerDisplayMessage>('');
let commandNotice = $state<PlannerDisplayMessage>('');

// A file is named for the cookbook's own name, else the library cookbook last
// applied, else a generic name.
const libraryName = $derived(
  getLibraryCookbook(libraryState.active ?? '')?.name,
);

const current = $derived(cookbookStore.snapshot());
const summary = $derived(
  describeCookbook(current, i18n.t, i18n.locale, i18n.hasMessage),
);
const fileName = $derived(exportFileName(current.name ?? libraryName));
const fileSize = $derived(
  formatSize(exportFileSize(current), i18n.locale, i18n.t),
);
const appName = $derived(appNameFor(current, libraryName));
const prompt = $derived(
  buildAgentPrompt(current, { fallbackName: libraryName }),
);
const command = $derived(applyCommand(fileName, appName));

const COPY_BY_HAND = {
  key: M[
    'planner.copy.copying_is_not_available_here_the_text_is_selected_pres_30bd23'
  ],
};

async function promptCopyFailed() {
  await tick();
  const element = promptBox?.getElement();
  element?.focus();
  element?.select();
  promptNotice = COPY_BY_HAND;
}

function commandCopyFailed() {
  if (commandLine) {
    const selection = window.getSelection();
    selection?.removeAllRanges();
    selection?.selectAllChildren(commandLine);
  }
  commandNotice = COPY_BY_HAND;
}

async function choose(event: Event & { currentTarget: HTMLInputElement }) {
  const input = event.currentTarget;
  const file = input.files?.[0];
  error = '';
  notice = '';
  if (!file) return;
  try {
    const text = await file.text();
    const presenters: PlannerPresenter[] = [];
    const result = parseCookbookText(text, {
      onDrop: (present) => presenters.push(present),
    });
    if (result.ok) {
      pending = result.cookbook;
      pendingDropped = result.dropped ?? [];
      pendingDroppedPresenters = presenters;
    } else
      error = {
        present: (t) => {
          const localized = parseCookbookText(text, { translate: t });
          return localized.ok ? result.error : localized.error;
        },
      };
  } catch {
    error = { key: M['planner.copy.the_file_could_not_be_read_f60f47'] };
  }
  // Allow choosing the same file again.
  input.value = '';
}

function confirmImport() {
  if (pending) {
    cookbookStore.replace(pending);
    const imported = pending;
    const dropped = [...pendingDropped];
    const presenters = [...pendingDroppedPresenters];
    notice = {
      present: (t, locale) =>
        t(M['planner.copy.imported_value1_value2_1fe733'], {
          value1: summarizeCookbook(imported, t, locale),
          value2: dropped.length
            ? t(M['planner.copy.not_imported_value1_77dd96'], {
                value1: dropped
                  .map((line, i) => presenters[i]?.(t, locale) ?? line)
                  .join(' '),
              })
            : '',
        }),
    };
  }
  pending = null;
  pendingDropped = [];
  pendingDroppedPresenters = [];
}
</script>

<div class="smrt-export-panel__root" data-smrt-component="ExportPanel">
  <div class="smrt-export-panel__intro" data-smrt-part="header">
    <h2>{i18n.t(M["planner.copy.export_366489"])}</h2>
    <p class="smrt-export-panel__meta" data-smrt-part="meta">{i18n.t(M["planner.copy.your_recipes_theme_layout_and_customised_pages_travel_t_953840"])}</p>
  </div>

  {#if exportAction}
    <div class="smrt-export-panel__build-step" data-export-actions="primary" data-smrt-part="panel">
      <h3>{i18n.t(M["planner.copy.build_your_app_7005f0"])}</h3>
      <p class="smrt-export-panel__meta" data-smrt-part="meta">{i18n.t(M["planner.copy.continue_with_your_current_plan_de3d2b"])}</p>
      <div class="smrt-export-panel__actions" data-smrt-part="actions">
        <Button disabled={actionPending || assistantBusy} onclick={runExportAction}>{exportAction.label}</Button>
      </div>
    </div>
  {/if}
  {#if actionError}<Alert variant="error" title={i18n.t(M["planner.copy.export_action_failed_64ad65"])}>{i18n.message(actionError)}</Alert>{/if}
  {#if exportAction && assistantBusy}<p class="smrt-export-panel__meta" data-smrt-part="meta" role="status">{i18n.t(M["planner.copy.wait_for_the_assistant_to_finish_or_stop_it_before_cont_f9f316"])}</p>{/if}

  <section class="smrt-export-panel__block" aria-labelledby="summary-heading" data-export-section="summary" data-smrt-part="panel">
    <h3 id="summary-heading">{i18n.t(M["planner.copy.in_this_cookbook_6b0c1a"])}</h3>
    {#if summary.length}
      <dl class="smrt-export-panel__summary" data-smrt-part="summary">
        {#each summary as line (line.id)}
          <dt>{line.label}</dt>
          <dd>
            {#if line.chips}
              <ul class="smrt-export-panel__chips" data-smrt-part="list">
                {#each line.chips as chip, i (`${chip}:${i}`)}
                  <li><Chip label={chip} size="sm" /></li>
                {/each}
              </ul>
            {:else}
              {line.text}
            {/if}
          </dd>
        {/each}
      </dl>
    {:else}
      <p class="smrt-export-panel__quiet" data-smrt-part="empty">{i18n.t(M["planner.copy.nothing_customised_yet_add_recipes_or_apply_a_cookbook__889bd8"])}</p>
    {/if}
  </section>

  <Card padding="sm" role="group" aria-labelledby="prompt-heading" data-export-section="prompt">
    <div class="smrt-export-panel__card-body" data-smrt-part="body">
      <h3 id="prompt-heading">{i18n.t(M["planner.copy.copy_prompt_ffc64b"])}</h3>
      <p class="smrt-export-panel__meta" data-smrt-part="meta" id="prompt-note">
        {i18n.t(M["planner.copy.paste_it_into_claude_code_codex_or_another_coding_agent_8b7b65"])} <code>{appName}</code> {i18n.t(M["planner.copy.with_the_smrt_cli_7dbe6d"])} {prompt.version} {i18n.t(M["planner.copy.and_starts_it_about_95225a"])} {formatSize(prompt.bytes, i18n.locale, i18n.t)}.
      </p>
      <div class="smrt-export-panel__actions" data-smrt-part="actions">
        <CopyButton
          text={() => prompt.text}
          label={i18n.t(M["planner.copy.copy_prompt_ffc64b"])}
          variant={exportAction ? 'secondary' : 'primary'}
          {write}
          oncopied={() => (promptNotice = { key: M["planner.copy.prompt_copied_76091b"] })}
          onfail={promptCopyFailed}
        />
      </div>
      <Textarea
        bind:this={promptBox}
        class="smrt-export-panel__prompt"
        value={prompt.text}
        readonly
        rows={7}
        spellcheck={false}
        wrap="soft"
        aria-label={i18n.t(M["planner.copy.prompt_for_your_coding_agent_c921d4"])}
        aria-describedby="prompt-note"
        interaction={false}
      />
      <p class="smrt-export-panel__notice" data-smrt-part="status" role="status" aria-live="polite">{i18n.message(promptNotice)}</p>
    </div>
  </Card>

  <Card padding="sm" role="group" aria-labelledby="file-heading" data-export-section="file">
    <div class="smrt-export-panel__card-body" data-smrt-part="body">
      <h3 id="file-heading">{i18n.t(M["planner.copy.download_cookbook_99c088"])}</h3>
      <p class="smrt-export-panel__meta" data-smrt-part="meta">
        {i18n.t(M["planner.copy.download_writes_7e974c"])} <code>{fileName}</code> ({fileSize}{i18n.t(M["planner.copy.to_make_the_app_from_it_yourself_run_this_where_the_fil_10dd43"])}
      </p>
      <div class="smrt-export-panel__command" data-smrt-part="actions">
        <code bind:this={commandLine} data-export-command>{command}</code>
        <CopyButton
          text={() => command}
          label={i18n.t(M["planner.copy.copy_command_9a01fe"])}
          variant="secondary"
          {write}
          oncopied={() => (commandNotice = { key: M["planner.copy.command_copied_35e1ed"] })}
          onfail={commandCopyFailed}
        />
      </div>
      <p class="smrt-export-panel__notice" data-smrt-part="status" role="status" aria-live="polite">{i18n.message(commandNotice)}</p>
      <div class="smrt-export-panel__actions" data-export-actions="download" data-smrt-part="actions">
        <Button variant={exportAction ? 'secondary' : 'primary'} onclick={downloadCurrent}>{i18n.t(M["planner.copy.download_cookbook_99c088"])}</Button>
        {#if kitchenState.config}
          <Button
            variant="secondary"
            disabled={kitchenState.status === 'sending'}
            onclick={() => kitchenState.send(cookbookStore.snapshot())}
          >{kitchenState.status === 'sending' ? i18n.t(M["planner.copy.sending_to_kitchen_6ae72f"]) : i18n.t(M["planner.copy.send_to_kitchen_7b6618"])}</Button>
        {/if}
      </div>
      <Disclosure title={i18n.t(M["planner.copy.preview_json_4ad2f6"])}>
        <pre class="smrt-export-panel__json" data-smrt-part="panel">{serializeCookbook(current)}</pre>
      </Disclosure>
    </div>
  </Card>

  {#if kitchenState.needsLink}
    <Alert variant="info" title={i18n.t(M["planner.copy.send_to_kitchen_needs_its_link_63c8f1"])}>
      {i18n.t(M["planner.copy.the_kitchen_is_running_but_this_page_was_opened_without_805f36"])} <code>{syntax.kitchenCommand}</code> {i18n.t(M["planner.copy.printed_it_ends_in_d67ae3"])}
      <code>{syntax.kitchenFragment}</code>{i18n.t(M["planner.copy.or_download_the_cookbook_and_run_93a725"])}
      <code>{syntax.applyCommand}</code> {i18n.t(M["planner.copy.on_the_file_003ea7"])}
    </Alert>
  {/if}
  {#if kitchenState.tokenInConfig}
    <Alert variant="warning" title={i18n.t(M["planner.copy.send_to_kitchen_is_off_23e459"])}>
      {i18n.t(M["planner.copy.this_version_of_3da2a7"])} <code>{syntax.kitchenCommand}</code> {i18n.t(M["planner.copy.puts_its_one_time_token_in_a_file_other_programs_on_thi_9c836c"])} <code>{syntax.cliName}</code> {i18n.t(M["planner.copy.cli_or_download_the_cookbook_and_run_8a13f1"])}
      <code>{syntax.applyCommand}</code> {i18n.t(M["planner.copy.on_the_file_003ea7"])}
    </Alert>
  {/if}
  {#if kitchenState.outcome}
    <div class="smrt-export-panel__kitchen" role="status" aria-live="polite" data-smrt-part="status">
      {#if kitchenState.outcome.ok}
        <Alert variant="success" title={i18n.t(M["planner.copy.sent_to_the_kitchen_40740d"])}>
          {kitchenState.outcome.result.mode === 'update' ? i18n.t(M["planner.copy.updated_3a5ecc"]) : i18n.t(M["planner.copy.created_d70b9e"])} {i18n.t(M["planner.copy.the_project_059df4"])}{kitchenState.outcome.result.dir ? i18n.t(M["planner.copy.in_value1_935a17"], { value1: kitchenState.outcome.result.dir }) : ''}.
          {#if kitchenState.outcome.result.nextSteps.length}
            {i18n.t(M["planner.copy.next_in_your_terminal_d3c1ab"])}
            <ul>
              {#each kitchenState.outcome.result.nextSteps as step (step)}
                <li><code>{step}</code></li>
              {/each}
            </ul>
          {/if}
        </Alert>
      {:else}
        <Alert variant="error" title={i18n.t(M["planner.copy.the_kitchen_could_not_use_this_cookbook_c96aa4"])}>
          <ul>
            {#each kitchenState.outcome.errors as message, index (message)}
              <li>{kitchenState.errorPresentation?.[index] ? i18n.t(kitchenState.errorPresentation[index].key, kitchenState.errorPresentation[index].vars) : message}</li>
            {/each}
          </ul>
        </Alert>
      {/if}
    </div>
  {/if}

  <section class="smrt-export-panel__block smrt-export-panel__replace" aria-label={i18n.t(M["planner.copy.import_or_reset_project_cd271e"])} data-export-section="replace" data-smrt-part="panel">
    <Disclosure title={i18n.t(M["planner.copy.import_or_reset_project_cd271e"])}>
      <p class="smrt-export-panel__meta" data-smrt-part="meta">
        {i18n.t(M["planner.copy.both_replace_everything_listed_above_download_a_copy_fi_7d5571"])}
      </p>
      <div class="smrt-export-panel__actions" data-export-actions="replace" data-smrt-part="actions">
        <Button variant="secondary" onclick={() => fileInput?.click()}>{i18n.t(M["planner.copy.import_cookbook_ec8ea7"])}</Button>

      </div>
      <p class="smrt-export-panel__meta" data-smrt-part="meta">
        {i18n.t(M["planner.copy.import_swaps_this_cookbook_for_one_from_a_file_reset_pr_cdc6ec"])}
      </p>
      <ProjectControls resetOnly {controller} {nativeAssistant} {onreset} {resetDisabledReason} />
      <input
        bind:this={fileInput}
        type="file"
        accept="application/json,.json"
        hidden
        aria-label={i18n.t(M["planner.copy.cookbook_file_cd6cfa"])}
        onchange={choose}
      />
      {#if error}
        <Alert variant="error" title={i18n.t(M["planner.copy.import_failed_0a26f4"])}>{i18n.message(error)}</Alert>
      {/if}
      <p class="smrt-export-panel__notice" data-smrt-part="status" role="status" aria-live="polite">{i18n.message(notice)}</p>
    </Disclosure>
  </section>
</div>

<ConfirmDialog
  open={pending !== null}
  title={i18n.t(M["planner.copy.replace_the_current_cookbook_7909ea"])}
  message={pending
    ? i18n.t(M["planner.copy.importing_replaces_value1_with_value2_3a3118"], { value1: summarizeCookbook(current, i18n.t, i18n.locale), value2: summarizeCookbook(pending, i18n.t, i18n.locale) })
    : ''}
  confirmLabel={i18n.t(M["planner.copy.replace_95e154"])}
  destructive
  onconfirm={confirmImport}
  oncancel={() => (pending = null)}
/>

<style>
@layer smrt.reset, smrt.structure, smrt.theme;
@layer smrt.structure {
  .smrt-export-panel__root {
    display: grid;
    gap: var(--smrt-spacing-5);
    min-inline-size: 0;
  }
  h2,
  h3,
  p,
  dl,
  dd,
  pre {
    margin: 0;
  }
  .smrt-export-panel__intro, .smrt-export-panel__build-step, .smrt-export-panel__card-body {
    display: grid;
    gap: var(--smrt-spacing-3);
    min-inline-size: 0;
  }
  .smrt-export-panel__build-step {
    padding: var(--smrt-spacing-4);
  }
  .smrt-export-panel__root :global([data-smrt-component='Card']) {
    min-inline-size: 0;
  }
  .smrt-export-panel__block {
    display: grid;
    gap: var(--smrt-spacing-3);
    min-inline-size: 0;
  }
  .smrt-export-panel__notice:empty {
    display: none;
  }
  .smrt-export-panel__summary {
    display: grid;
    grid-template-columns: max-content minmax(0, 1fr);
    gap: var(--smrt-spacing-2) var(--smrt-spacing-4);
    align-items: baseline;
  }
  dt {
    white-space: nowrap;
  }
  .smrt-export-panel__chips {
    display: flex;
    flex-wrap: wrap;
    gap: var(--smrt-spacing-2);
    margin: 0;
    padding: 0;
    list-style: none;
  }
  .smrt-export-panel__actions {
    display: flex;
    flex-wrap: wrap;
    gap: var(--smrt-spacing-2);
  }
  /* The prompt: monospace, wrapped so it fits any width, scrolls vertically. */
  .smrt-export-panel__root :global(.smrt-export-panel__prompt) {
    white-space: pre-wrap;
    overflow-wrap: anywhere;
    overflow: auto;
    max-block-size: 20rem;
    resize: none;
  }
  code {
    overflow-wrap: anywhere;
  }
  .smrt-export-panel__command {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: var(--smrt-spacing-2) var(--smrt-spacing-3);
  }
  .smrt-export-panel__command code {
    flex: 1 1 16rem;
    min-inline-size: 0;
    padding: var(--smrt-spacing-2) var(--smrt-spacing-3);
  }
  .smrt-export-panel__json {
    max-block-size: 20rem;
    overflow: auto;
    padding: var(--smrt-spacing-3);
    white-space: pre-wrap;
    overflow-wrap: anywhere;
  }
  /* Import and Reset: set apart from the actions above. */
  .smrt-export-panel__replace {
    padding-block-start: var(--smrt-spacing-4);
  }
  /* Phones: one control per row, the summary in one column. */
  @media (max-width: 30rem) {
    .smrt-export-panel__summary {
      grid-template-columns: minmax(0, 1fr);
    }
    .smrt-export-panel__actions,
    .smrt-export-panel__command {
      flex-direction: column;
      align-items: stretch;
    }
    /* In a column the 16rem flex-basis would set the height, not the width. */
    .smrt-export-panel__command code {
      flex: 0 0 auto;
    }
    .smrt-export-panel__actions > :global([data-smrt-component='Button']),
    .smrt-export-panel__command > :global([data-smrt-component='Button']) {
      inline-size: 100%;
    }
  }
}

@layer smrt.theme {
  h2 {
    font: var(--smrt-typography-title-medium-font);
  }
  h3 {
    font: var(--smrt-typography-title-small-font);
  }
  .smrt-export-panel__build-step {
    border: var(--smrt-hairline);
    border-radius: var(--smrt-control-radius);
    background: var(--smrt-surface-sunken);
  }
  .smrt-export-panel__meta,
  .smrt-export-panel__notice,
  .smrt-export-panel__quiet {
    color: var(--smrt-color-on-surface-variant);
  }
  dt {
    font-weight: var(--smrt-typography-weight-semibold);
  }
  /* The prompt: monospace, wrapped so it fits any width, scrolls vertically. */
  .smrt-export-panel__root :global(.smrt-export-panel__prompt) {
    font-family: var(--smrt-font-family-mono, ui-monospace, monospace);
  }
  code {
    font-family: var(--smrt-font-family-mono, ui-monospace, monospace);
  }
  .smrt-export-panel__command code {
    border: var(--smrt-hairline);
    border-radius: var(--smrt-control-radius);
    background: var(--smrt-surface-sunken);
  }
  .smrt-export-panel__json {
    border: var(--smrt-hairline);
    border-radius: var(--smrt-control-radius);
    background: var(--smrt-surface-sunken);
    font-family: var(--smrt-font-family-mono, ui-monospace, monospace);
    font-size: var(--smrt-typography-body-small-size);
  }
  /* Import and Reset: set apart from the actions above. */
  .smrt-export-panel__replace {
    border-block-start: var(--smrt-hairline);
  }
  /* Forced colours: the command and preview boxes keep a visible edge. */
  @media (forced-colors: active) {
    .smrt-export-panel__build-step,
    .smrt-export-panel__root :global([data-smrt-component='Card']),
    .smrt-export-panel__command code,
    .smrt-export-panel__json {
      border-color: CanvasText;
    }
  }
}

</style>
