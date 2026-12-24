<script lang="ts">
import { useI18n as useShellI18n } from '@happyvertical/smrt-ui/i18n';
import {
  feedbackText,
  literalFeedback,
  ownedFeedback,
} from '../../i18n/feedback.js';
import { M as ShellM } from '../../i18n/messages.js';
import { localizeStoredMessage } from '../../i18n/stored.js';

const shellI18n = useShellI18n();
const shellT = shellI18n.t;
const { planReplyBlock, plural } = $derived(
  createLocalizedChanges(shellT, shellI18n.locale),
);
const { keyColumns, reportCell, reportCellHref } = $derived(
  createLocalizedReports(shellT, shellI18n.locale),
);
const {
  announcement,
  foldsReply,
  groupTurns,
  initialState,
  newestReplyId,
  reduce,
  stopNote,
  workingStep,
} = $derived(createLocalizedReducer(shellT, shellI18n.locale));
const {
  AssistantRequestError,
  answerApproval,
  fetchPendingApprovals,
  fetchStatus,
  fetchThread,
  fetchThreads,
  startBlankSetup,
  streamTurn,
  UnavailableError,
} = $derived(createLocalizedAssistantClient(shellT));

import { renderAssistantMarkdown } from '@happyvertical/smrt-chat/svelte';
import { ReportResult } from '@happyvertical/smrt-reports/svelte';
import { onDestroy, onMount, tick, untrack } from 'svelte';
import ApprovalCard from '#lib/components/ApprovalCard.svelte';
import { createLocalizedChanges } from '#lib/ui/changes.js';
import type { OwnerProfile } from '#lib/ui/format.js';
import {
  ASSISTANT_KICKOFF_EVENT,
  ASSISTANT_STATUS_EVENT,
  takeAssistantKickoff,
} from '#lib/ui/layout.js';
import { createLocalizedReports } from '#lib/ui/reports.js';
import type { ApprovalView, ChangesState } from '#lib/ui/types.js';
import { createLocalizedAssistantClient } from './client.js';
import {
  type Action,
  createLocalizedReducer,
  type DockState,
  type Item,
  type StepDefinition,
} from './reducer.js';
import { collectVoiceReply } from './voice.js';

// The assistant's chat column, docked at the right of the page by the layout
// (smrt-svelte's AppShell `panel`, `panelSide="end"`). `open` is the layout's state: the
// panel stays mounted while closed, so a running turn and the thread survive
// a toggle.
let {
  open = true,
  owner = null,
  changes = null,
  definition = { models: {} },
  onapply,
  draft = $bindable(''),
  beginVoiceReply,
  oncancelvoice,
}: {
  open?: boolean;
  draft?: string;
  beginVoiceReply?: () => ((text: string) => void) | undefined;
  oncancelvoice?: () => void;
  owner?: OwnerProfile | null;
  /** The ONE changes state (the layout's): the reply block reads its numbers here. */
  changes?: ChangesState | null;
  /** The app's models (labels, fields): steps read like the changes cards. */
  definition?: StepDefinition;
  /** The owner's Apply click from the block; `applyNow` is which button it was. Throws a plain message to show. */
  onapply?: (applyNow: boolean) => Promise<void>;
} = $props();

let dock = $state<DockState>(initialState);
let views = $state<Record<string, ApprovalView>>({});
let log: HTMLElement | undefined = $state();
let field: HTMLTextAreaElement | undefined = $state();
let controller: AbortController | null = null;
let startingSetup = $state(false);
let setupPending = false;
let loadedOnce = false;
let loading = false;
let chatEpoch = 0; // bumped by New chat: a load in flight must not replace it

const send = (action: Action) => {
  dock = reduce(dock, action);
};

const canSend = $derived(
  dock.availability !== 'unavailable' &&
    !dock.running &&
    !startingSetup &&
    draft.trim().length > 0,
);
const announce = $derived(announcement(dock));
const turns = $derived(groupTurns(dock, definition));
// A turn's steps line: open by the owner's choice; a failed one opens itself.
let stepsOpen = $state<Record<string, boolean>>({});
const lastSteps = $derived(turns.findLast((t) => t.kind === 'steps')?.id);
const block = $derived(planReplyBlock(changes));
// Only the newest block is live; earlier ones in the thread would only repeat it.
const lastBlock = $derived(
  dock.items.findLast((i) => i.kind === 'changes')?.id,
);
// An older long reply folds to a few lines; the newest never does.
const newestReply = $derived(newestReplyId(dock.items));
let unfolded = $state<Record<string, boolean>>({});
let asking = $state(false);
let applying = $state(false);
let applyError = $state('');

async function applyFromBlock() {
  if (!onapply || !block || applying) return;
  applying = true;
  applyError = '';
  try {
    await onapply(block.applyNow);
  } catch (error) {
    applyError =
      error instanceof Error
        ? error.message
        : shellT(ShellM['app_shell.assistant_panel.could_not_apply_try_again']);
  } finally {
    applying = false;
  }
}

async function loadViews() {
  try {
    const pending = await fetchPendingApprovals();
    const next = { ...views };
    for (const a of pending) next[a.id] = a;
    views = next;
    send({ type: 'pending_approvals', approvals: pending });
  } catch {
    // the cards fall back to their summary
  }
}

// Ignore stale responses when connection changes overlap an initial status check.
let statusRequest = 0;
async function refreshStatus() {
  const request = ++statusRequest;
  try {
    const status = await fetchStatus();
    if (request === statusRequest) {
      setupPending = status.setupPending === true;
      send({ type: 'status', status });
    }
  } catch {
    // Keep the last known status; connection controls report their own failures.
  }
}
onMount(() => {
  const changed = () => void refreshStatus();
  window.addEventListener(ASSISTANT_STATUS_EVENT, changed);
  return () => window.removeEventListener(ASSISTANT_STATUS_EVENT, changed);
});

/**
 * Reopen the owner's most recent thread with its history (any tab, any
 * reload, #5608). Runs once the load succeeds; a failed load tries again at
 * the next open. A chat the owner already started here is never replaced.
 */
let reopening: Promise<void> | null = null;
function reopenLatest(): Promise<void> {
  // A second caller (the open effect while the mount's load runs) waits for
  // the same load, so nothing acts on a thread that has not arrived yet.
  if (loadedOnce) return Promise.resolve();
  reopening ??= loadLatest().finally(() => {
    reopening = null;
  });
  return reopening;
}
async function loadLatest() {
  loading = true;
  const epoch = chatEpoch;
  try {
    const threads = await fetchThreads();
    const latest = threads.reduce<(typeof threads)[number] | undefined>(
      (best, t) => (!best || t.updatedAt > best.updatedAt ? t : best),
      undefined,
    );
    if (latest) {
      const t = await fetchThread(latest.id);
      if (
        epoch === chatEpoch &&
        dock.threadId === null &&
        dock.items.length === 0
      )
        send({ type: 'loaded', threadId: latest.id, messages: t.messages });
    }
    loadedOnce = true;
  } catch {
    // an empty dock is fine; the next open tries again
  } finally {
    loading = false;
  }
  await loadViews();
  scrollDown();
}

onMount(() => void reopenLatest());

// Welcome asks the dock to open the product greeting. The server also
// remembers a pending setup, so a reload between Welcome and the dock can
// finish it without relying on the browser's one-shot signal.
async function kickoff() {
  if (!open || dock.running || dock.threadId || startingSetup) return;
  const requested = takeAssistantKickoff();
  if (!requested && !setupPending) return;
  const epoch = chatEpoch;
  startingSetup = true;
  try {
    const setup = await startBlankSetup();
    setupPending = false;
    if (setup && epoch === chatEpoch) {
      send({
        type: 'loaded',
        threadId: setup.thread.id,
        messages: setup.messages,
      });
      void loadViews();
    }
  } catch {
    // The next opening can retry a pending setup. Typing still works.
  } finally {
    startingSetup = false;
    scrollDown();
  }
}
onMount(() => {
  const ask = () => void activate(false);
  window.addEventListener(ASSISTANT_KICKOFF_EVENT, ask);
  return () => window.removeEventListener(ASSISTANT_KICKOFF_EVENT, ask);
});

async function activate(focus: boolean) {
  await refreshStatus();
  await reopenLatest();
  await tick();
  void kickoff();
  if (focus) field?.focus();
  scrollDown();
}

// The snippet's open state includes the phone tab as well as the desktop dock.
let wasOpen = false;
$effect.pre(() => {
  const closing = wasOpen && !open;
  wasOpen = open;
  if (closing) untrack(() => oncancelvoice?.());
});

let shownBefore = false;
$effect(() => {
  if (!open) return;
  // Only a toggle after the first paint takes focus; opening because the
  // choice was remembered must not steal it from the page.
  const focus = shownBefore;
  shownBefore = true;
  untrack(() => void activate(focus));
});

function scrollDown() {
  void tick().then(() => {
    if (log) log.scrollTop = log.scrollHeight;
  });
}

async function submit(again?: string) {
  const text = again ?? draft.trim();
  if (
    !text ||
    dock.running ||
    startingSetup ||
    dock.availability === 'unavailable'
  )
    return;
  if (again === undefined) draft = '';
  oncancelvoice?.();
  const speak = beginVoiceReply?.();
  const voiceReply = speak ? collectVoiceReply(speak) : undefined;
  send({ type: 'send', text });
  controller = new AbortController();
  const mine = controller;
  const epoch = chatEpoch;
  const isCurrent = () => epoch === chatEpoch && controller === mine;
  try {
    await streamTurn(
      { message: text, threadId: dock.threadId, signal: mine.signal },
      (event) => {
        if (!isCurrent()) return;
        send({ type: 'event', event });
        voiceReply?.event(event);
        if (event.type === 'approval_required') void loadViews();
        scrollDown();
      },
    );
    if (isCurrent() && !mine.signal.aborted) voiceReply?.finish();
  } catch (error) {
    if (!isCurrent()) return;
    if (error instanceof UnavailableError)
      send({
        type: 'unavailable',
        message: error.message,
        ...(error.action ? { action: error.action } : {}),
      });
    else
      send({
        type: 'note',
        tone: 'error',
        text: error instanceof AssistantRequestError ? error.message : '',
        feedback:
          error instanceof AssistantRequestError
            ? (error.feedback ?? literalFeedback(error.message))
            : ownedFeedback(
                ShellM['app_shell.assistant_panel.something_went_wrong'],
              ),
      });
  } finally {
    if (isCurrent()) {
      if (mine.signal.aborted)
        send({
          type: 'note',
          tone: 'info',
          text: shellT(ShellM['app_shell.assistant_panel.stopped']),
        });
      else {
        const note = stopNote(dock.stop);
        if (note && dock.stop !== 'aborted')
          send({ type: 'note', tone: 'info', text: note });
      }
      send({ type: 'ended' });
      controller = null;
      scrollDown();
    }
  }
}

function stop() {
  oncancelvoice?.();
  controller?.abort();
}

function newChat() {
  oncancelvoice?.();
  stop();
  chatEpoch += 1;
  loadedOnce = true; // a new chat is not replaced by the last thread
  send({ type: 'reset' });
  stepsOpen = {};
  unfolded = {};
  void loadViews();
  field?.focus();
}

async function decide(
  item: Extract<Item, { kind: 'approval' }>,
  approve: boolean,
) {
  send({ type: 'approval_busy', approvalId: item.approvalId, busy: true });
  try {
    const out = await answerApproval(item.approvalId, approve);
    send({
      type: 'approval_result',
      approvalId: item.approvalId,
      state: out.status,
      message:
        out.status === 'failed' || out.status === 'unknown'
          ? (out.error ??
            shellT(ShellM['app_shell.assistant_panel.it_could_not_be_applied']))
          : '',
    });
  } catch (error) {
    send({
      type: 'approval_result',
      approvalId: item.approvalId,
      state: null,
      message:
        error instanceof Error
          ? error.message
          : shellT(
              ShellM['app_shell.assistant_panel.could_not_send_your_answer'],
            ),
    });
  }
}

function view(item: Extract<Item, { kind: 'approval' }>): ApprovalView {
  const known = views[item.approvalId];
  const status = item.state === 'timeout' ? 'pending' : item.state;
  return known
    ? { ...known, status }
    : {
        id: item.approvalId,
        status,
        summary: item.summary,
        preview: item.preview,
        action: null,
        requestedBy: '',
        decidedBy: '',
        decidedAt: '',
        result: null,
        createdAt: '',
      };
}

function onKey(event: KeyboardEvent) {
  if (event.key === 'Enter' && !event.shiftKey && !event.isComposing) {
    event.preventDefault();
    void submit();
  }
}

onDestroy(() => controller?.abort());
</script>

<div id="assistant-panel" class="smrt-assistant-panel__panel">
  <header class="smrt-assistant-panel__bar">
    <h2>{shellT(ShellM["app_shell.assistant_panel.assistant_label"])}</h2>
    <div class="smrt-assistant-panel__bar-actions">
      <button type="button" class="smrt-app-shell__btn" onclick={newChat} disabled={dock.items.length === 0 && !dock.running}>{shellT(ShellM["app_shell.assistant_panel.new_chat"])}</button>
    </div>
  </header>

  <!-- svelte-ignore a11y_no_noninteractive_tabindex (keyboard scrolling of the conversation) -->
  <div
    class="smrt-assistant-panel__log"
    bind:this={log}
    role="log"
    aria-label={shellT(ShellM["app_shell.assistant_panel.conversation"])}
    aria-busy={dock.running || startingSetup}
    tabindex="0"
  >
    {#if dock.availability === 'unavailable'}
      <div class="smrt-app-shell__alert smrt-app-shell__alert-warn" role="status">
        <strong>{shellT(ShellM["app_shell.assistant_panel.the_assistant_is_off_sentence"])}</strong>
        {localizeStoredMessage(dock.unavailableMessage,shellT)}
        <a href={dock.unavailableAction?.href ?? '/settings/inference'}>{localizeStoredMessage(dock.unavailableAction?.label,shellT) || shellT(ShellM["app_shell.assistant_panel.open_inference_settings"])}</a>
      </div>
    {:else if dock.items.length === 0 && dock.availability === 'ready'}
      <p class="smrt-app-shell__muted smrt-assistant-panel__hint">
        {shellT(ShellM["app_shell.assistant_panel.tell_me_what_you_want_to_keep_track_of_or_what_to_change_in_your_app"])}
      </p>
    {/if}

    {#each turns as item (item.id)}
      {#if item.kind === 'user'}
        <p class="smrt-assistant-panel__msg smrt-assistant-panel__user"><span class="smrt-assistant-panel__sr-only">{shellT(ShellM["app_shell.assistant_panel.you"])} </span>{item.text}</p>
      {:else if item.kind === 'setup'}
        <p class="smrt-assistant-panel__setup">
          <strong>{shellT(ShellM['app_shell.assistant_panel.setup.label'])}</strong>
          {shellT(ShellM['app_shell.assistant_panel.setup.question'])}
        </p>
      {:else if item.kind === 'assistant'}
        {@const folds = item.id !== newestReply && foldsReply(item.text)}
        {@const folded = folds && !unfolded[item.id]}
        <div id={`reply-${item.id}`} class="smrt-assistant-panel__reply smrt-assistant-panel__markdown" class:smrt-assistant-panel__folded={folded} inert={folded}><span class="smrt-assistant-panel__sr-only">{shellT(ShellM["app_shell.assistant_panel.assistant"])} </span>{@html renderAssistantMarkdown(item.text)}</div>
        {#if folds}
          <button type="button" class="smrt-assistant-panel__more" aria-expanded={!folded} aria-controls={`reply-${item.id}`} onclick={() => (unfolded = { ...unfolded, [item.id]: folded })}>{folded ? shellT(ShellM["app_shell.assistant_panel.show_more"]) : shellT(ShellM["app_shell.assistant_panel.show_less"])}</button>
        {/if}
      {:else if item.kind === 'steps'}
        {@const open = stepsOpen[item.id] ?? item.failed}
        <button
          type="button"
          class="smrt-assistant-panel__steps"
          class:smrt-assistant-panel__err={item.failed}
          aria-expanded={open}
          aria-controls={`steps-${item.id}`}
          data-testid={item.live ? 'assistant-working' : undefined}
          onclick={() => (stepsOpen = { ...stepsOpen, [item.id]: !open })}
        >
          {#if item.live}<span class="smrt-assistant-panel__dots" aria-hidden="true"><i></i><i></i><i></i></span>{:else}<span aria-hidden="true">{item.failed ? '!' : '✓'}</span>{/if}
          <span>{item.line}</span>
          <span class="smrt-assistant-panel__chev" aria-hidden="true">{open ? '▾' : '▸'}</span>
        </button>
        {#if open}
          <ul id={`steps-${item.id}`} class="smrt-assistant-panel__steplist">
            {#each item.rows as row (row.id)}
              <li class:smrt-assistant-panel__err={row.state === 'error'} title={row.state === 'error' ? row.label : undefined}>
                {#if !row.narration}<span aria-hidden="true">{row.state === 'running' ? '…' : row.state === 'ok' ? '✓' : '!'}</span>{/if}
                <span>{row.failures > 1 ? shellT(ShellM["app_shell.assistant_panel.repeated_step"], { label: row.label, count: row.failures }) : row.label}{#if row.detail !== undefined}<span class="smrt-assistant-panel__step-detail">{row.detail}</span>{/if}</span>
                {#if !row.narration && row.state !== 'ok'}<span class="smrt-assistant-panel__sr-only">{row.state === 'running' ? shellT(ShellM['app_shell.assistant.running']) : shellT(ShellM["app_shell.assistant_panel.did_not_work"])}</span>{/if}
              </li>
            {/each}
          </ul>
        {/if}
        {#if item.failed && item.retry && item.id === lastSteps}
          <div class="smrt-assistant-panel__oops" role="alert">
            <span>{item.rows.findLast((r) => !r.narration)?.label ?? shellT(ShellM["app_shell.assistant_panel.something_didnt_work"])}</span>
            <button type="button" class="smrt-app-shell__btn" disabled={dock.running} onclick={() => void submit(item.retry)}>{shellT(ShellM["app_shell.assistant_panel.try_again"])}</button>
          </div>
        {/if}
      {:else if item.kind === 'report'}
        {#if item.report}
          {@const shown = keyColumns(item.report.result, undefined, item.asked)}
          <div class="smrt-assistant-panel__result" role="group" aria-label={shellT(ShellM["app_shell.assistantpanel.report_9378d5"], { value1: shown.result.title })}>
            <p class="smrt-assistant-panel__result-h">{shown.result.title}</p>
            <ReportResult result={shown.result} fit formatCell={reportCell} cellHref={reportCellHref} />
            {#if shown.hidden > 0 || item.report.href}
              <p class="smrt-assistant-panel__result-f">
                {#if shown.hidden > 0}<span class="smrt-app-shell__muted">{plural(shown.hidden, 'more column')}</span>{/if}
                {#if item.report.href}<a href={item.report.href}>{shellT(ShellM["app_shell.assistant_panel.open_report"])}</a>{/if}
              </p>
            {/if}
          </div>
        {:else if item.href}<a href={item.href}>{shellT(ShellM["app_shell.assistant_panel.open_report"])}</a>{/if}
      {:else if item.kind === 'model-review'}
        <a class="smrt-app-shell__btn" href={item.href}>{shellT(ShellM['app_shell.model_review.review'])}</a>
      {:else if item.kind === 'changes'}
        {#if item.id === lastBlock && block}
          <div class="smrt-assistant-panel__block" role="group" aria-label={block.label} data-testid="changes-block">
            <p class="smrt-assistant-panel__block-h">
              <span class="smrt-assistant-panel__count" aria-hidden="true">{block.count}</span>
              <span>{shellT(ShellM[block.count===1?'app_shell.count.waiting_label_one':'app_shell.count.waiting_label_other'])}</span>
              {#if block.questions > 0}<button type="button" class="smrt-assistant-panel__q" aria-expanded={asking} aria-controls="assistant-block-questions" onclick={() => (asking = !asking)}>{plural(block.questions, 'question')}<span aria-hidden="true">{asking ? '▴' : '▾'}</span></button>{/if}
            </p>
            <ul class="smrt-assistant-panel__block-list">
              {#each block.lines as line, i (i)}<li>{line}</li>{/each}
              {#if block.more > 0}<li class="smrt-app-shell__muted">{shellT(ShellM["app_shell.assistant_panel.and"])} {block.more} {shellT(ShellM["app_shell.assistant_panel.more"])}</li>{/if}
            </ul>
            {#if block.questions > 0 && asking}
              <div id="assistant-block-questions" class="smrt-assistant-panel__ask">
                {#each block.questionTexts as text, i (i)}<p>{text}</p>{/each}
                <a href="/changes">{shellT(ShellM["app_shell.assistant_panel.answer_in_review"])}</a>
              </div>
            {/if}
            <div class="smrt-assistant-panel__block-a">
              {#if block.applyNow}
                <button type="button" class="smrt-app-shell__btn smrt-app-shell__btn-primary" disabled={applying || !block.canApply} onclick={applyFromBlock}>{shellT(ShellM["app_shell.assistant_panel.apply_now"])}</button>
                <a class="smrt-app-shell__btn" href="/changes">{shellT(ShellM["app_shell.assistant_panel.review"])}</a>
              {:else if block.lead === 'review'}
                <a class="smrt-app-shell__btn smrt-app-shell__btn-primary" href="/changes">{shellT(ShellM["app_shell.assistant_panel.review"])}</a>
                <button type="button" class="smrt-app-shell__btn" disabled={applying || !block.canApply} onclick={applyFromBlock}>{shellT(ShellM["app_shell.assistant_panel.apply"])}</button>
              {:else}
                <button type="button" class="smrt-app-shell__btn smrt-app-shell__btn-primary" disabled={applying} onclick={applyFromBlock}>{shellT(ShellM["app_shell.assistant_panel.apply"])}</button>
                <a class="smrt-app-shell__btn" href="/changes">{shellT(ShellM["app_shell.assistant_panel.review"])}</a>
              {/if}
            </div>
            {#if applyError}<p class="smrt-app-shell__alert smrt-app-shell__alert-error" role="alert">{applyError}</p>{/if}
          </div>
        {/if}
      {:else if item.kind === 'approval'}
        <div class="smrt-assistant-panel__card">
          <ApprovalCard
            approval={view(item)}
            {owner}
            busy={item.busy}
            message={item.message}
            ondecide={item.state === 'pending' || item.state === 'timeout'
              ? (approve) => decide(item, approve)
              : undefined}
          />
          {#if item.detached && item.state === 'pending'}
            <p class="smrt-app-shell__muted">{shellT(ShellM["app_shell.assistant_panel.this_was_asked_earlier_approve_it_to_apply_it_now"])}</p>
          {/if}
        </div>
      {:else}
        <p class="smrt-app-shell__alert {item.tone === 'error' ? 'smrt-app-shell__alert-error' : ''}" role={item.tone === 'error' ? 'alert' : 'status'}>{item.feedback ? feedbackText(item.feedback, shellT) : localizeStoredMessage(item.text, shellT)}{#if item.action} <a class="smrt-app-shell__link" href={item.action.href}>{localizeStoredMessage(item.action.label,shellT)}</a>{/if}</p>
      {/if}
    {/each}
    {#if dock.running && !turns.some((t) => t.kind === 'steps' && t.live)}
      <p class="smrt-assistant-panel__working" data-testid="assistant-working"><span class="smrt-assistant-panel__dots" aria-hidden="true"><i></i><i></i><i></i></span><span>{workingStep(dock)}…</span></p>
    {/if}
  </div>

  <div class="smrt-assistant-panel__sr-only" aria-live="polite" role="status">{announce}</div>

  <form class="smrt-assistant-panel__compose" onsubmit={(e) => { e.preventDefault(); void submit(); }}>
    <label class="smrt-assistant-panel__sr-only" for="assistant-input">{shellT(ShellM["app_shell.assistant_panel.message_the_assistant"])}</label>
    <textarea
      id="assistant-input"
      class="smrt-app-shell__input"
      bind:this={field}
      bind:value={draft}
      rows="2"
      maxlength="8000"
      placeholder={dock.availability === 'unavailable' ? shellT(ShellM["app_shell.assistant_panel.the_assistant_is_off"]) : shellT(ShellM["app_shell.assistant_panel.ask_me_to_build_or_change_something"])}
      disabled={dock.availability === 'unavailable'}
      onkeydown={onKey}
    ></textarea>
    {#if dock.running}
      <button type="button" class="smrt-app-shell__btn" onclick={stop}>{shellT(ShellM["app_shell.assistant_panel.stop"])}</button>
    {:else}
      <button type="submit" class="smrt-app-shell__btn smrt-app-shell__btn-primary" disabled={!canSend}>{shellT(ShellM["app_shell.assistant_panel.send"])}</button>
    {/if}
  </form>
</div>

<style>
@layer smrt.reset, smrt.structure, smrt.theme;

@layer smrt.structure {
  .smrt-assistant-panel__working {
    display: flex;
    align-items: center;
    gap: 0.5rem;
    margin: 0;
  }
  .smrt-assistant-panel__dots {
    display: inline-flex;
    gap: 0.2rem;
  }
  .smrt-assistant-panel__dots i {
    width: 0.35rem;
    height: 0.35rem;
  }
  /* Fills the docked column the layout gives it; the column owns the edge,
  width and resizing. Surface roles retain alpha in translucent presets;
  the dock owns the backdrop treatment, so these nested regions need no blur. */
  .smrt-assistant-panel__panel {
    display: flex;
    flex-direction: column;
    flex: 1;
    min-block-size: 0;
    block-size: 100%;
    overflow: hidden;
  }
  .smrt-assistant-panel__bar {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: var(--smrt-spacing-sm, 0.5rem);
    padding: var(--smrt-spacing-sm, 0.5rem) var(--smrt-spacing-md, 0.75rem);
  }
  .smrt-assistant-panel__bar h2 {
    margin: 0;
  }
  .smrt-assistant-panel__bar-actions {
    display: flex;
    gap: var(--smrt-spacing-xs, 0.25rem);
  }
  .smrt-assistant-panel__log {
    flex: 1;
    min-block-size: 0;
    overflow-y: auto;
    padding: var(--smrt-spacing-md, 0.75rem);
    display: flex;
    flex-direction: column;
    gap: var(--smrt-spacing-sm, 0.5rem);
    overflow-wrap: anywhere;
  }
  /* The log is the only scroller: nothing in it shrinks into a box of its own. */
  .smrt-assistant-panel__log > * {
    flex: none;
  }
  .smrt-assistant-panel__msg {
    margin: 0;
    padding: var(--smrt-spacing-xs, 0.25rem) var(--smrt-spacing-md, 0.75rem);
    white-space: pre-wrap;
    max-inline-size: 90%;
  }
  .smrt-assistant-panel__setup {
    margin: 0;
  }
  .smrt-assistant-panel__setup strong {
    display: block;
  }
  /* A reply is plain text as tall as its words: no bubble, no scroll box. */
  .smrt-assistant-panel__reply {
    min-inline-size: 0;
    white-space: normal;
  }
  .smrt-assistant-panel__markdown :global(table) {
    inline-size: 100%;
    table-layout: auto;
  }
  .smrt-assistant-panel__folded {
    max-block-size: 10.5rem;
    overflow: hidden;
  }
  .smrt-assistant-panel__more {
    align-self: flex-start;
    margin: 0;
    padding: 0.1rem 0;
    cursor: pointer;
  }
  .smrt-assistant-panel__markdown :global(:is(p, ul, ol, pre, table)) {
    margin: 0 0 var(--smrt-spacing-xs, 0.25rem);
  }
  .smrt-assistant-panel__markdown :global(:is(p, ul, ol, pre, table):last-child) {
    margin-bottom: 0;
  }
  .smrt-assistant-panel__markdown :global(:is(th, td)) {
    padding: 0.2rem 0.5rem;
  }
  .smrt-assistant-panel__user {
    align-self: flex-end;
  }
  .smrt-assistant-panel__steps {
    display: inline-flex;
    align-items: center;
    gap: 0.4rem;
    align-self: flex-start;
    max-inline-size: 100%;
    margin: 0;
    padding: 0.15rem 0.35rem;
    cursor: pointer;
  }
  .smrt-assistant-panel__steplist {
    display: grid;
    gap: 0.3rem;
    margin: 0 0 0 0.3rem;
    padding: 0.1rem 0 0.1rem 0.8rem;
    list-style: none;
  }
  .smrt-assistant-panel__steplist li {
    display: flex;
    align-items: baseline;
    gap: 0.45rem;
  }
  .smrt-assistant-panel__step-detail {
    display: block;
    overflow-wrap: anywhere;
  }
  .smrt-assistant-panel__oops {
    display: flex;
    align-items: center;
    gap: 0.5rem;
  }
  .smrt-assistant-panel__hint {
    margin: 0;
  }
  .smrt-assistant-panel__result {
    min-inline-size: 0;
  }
  .smrt-assistant-panel__result-h {
    margin: 0;
    padding: 0.55rem 0.75rem;
  }
  .smrt-assistant-panel__result-f {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: 0.5rem;
    margin: 0;
    padding: 0.45rem 0.75rem;
  }
  .smrt-assistant-panel__block {
    display: grid;
    gap: 0.5rem;
    padding: 0.75rem;
    align-self: stretch;
  }
  .smrt-assistant-panel__block-h {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 0.5rem;
    margin: 0;
  }
  .smrt-assistant-panel__count,
  .smrt-assistant-panel__q {
    padding: 0 0.5rem;
  }
  .smrt-assistant-panel__q {
    margin-inline-start: auto;
    display: inline-flex;
    align-items: center;
    gap: 0.25rem;
    cursor: pointer;
  }
  .smrt-assistant-panel__ask {
    display: grid;
    gap: 0.25rem;
  }
  .smrt-assistant-panel__ask p {
    margin: 0;
  }
  .smrt-assistant-panel__block-list {
    margin: 0;
    padding-inline-start: 1.1rem;
  }
  .smrt-assistant-panel__block-a {
    display: flex;
    flex-wrap: wrap;
    gap: 0.5rem;
  }
  .smrt-assistant-panel__card :global(.smrt-app-shell__card) {
    margin: 0;
  }
  .smrt-assistant-panel__compose {
    display: flex;
    gap: var(--smrt-spacing-sm, 0.5rem);
    align-items: flex-end;
    padding: var(--smrt-spacing-sm, 0.5rem) var(--smrt-spacing-md, 0.75rem);
  }
  .smrt-assistant-panel__compose textarea {
    flex: 1;
    resize: none;
    min-inline-size: 0;
  }
  .smrt-assistant-panel__sr-only {
    position: absolute;
    inline-size: 1px;
    block-size: 1px;
    margin: -1px;
    padding: 0;
    overflow: hidden;
    clip-path: inset(50%);
    white-space: nowrap;
  }
}

@layer smrt.theme {
  .smrt-assistant-panel__dots i {
    border-radius: 50%;
    background: currentColor;
    animation: smrt-assistant-pulse 1s infinite ease-in-out;
  }
  .smrt-assistant-panel__dots i:nth-child(2) { animation-delay: 0.15s; }
  .smrt-assistant-panel__dots i:nth-child(3) { animation-delay: 0.3s; }
  @keyframes smrt-assistant-pulse { 0%, 80%, 100% { opacity: 0.25; } 40% { opacity: 1; } }
  @media (prefers-reduced-motion: reduce) { .smrt-assistant-panel__dots i { animation: none; } }
  /* Fills the docked column the layout gives it; the column owns the edge,
  width and resizing. Surface roles retain alpha in translucent presets;
  the dock owns the backdrop treatment, so these nested regions need no blur. */
  .smrt-assistant-panel__panel {
    background: var(--smrt-surface-panel);
    color: var(--smrt-color-on-surface, inherit);
  }
  .smrt-assistant-panel__bar {
    border-block-end: var(--smrt-hairline);
  }
  .smrt-assistant-panel__bar h2 {
    font-size: var(--smrt-typography-title-medium-size);
  }
  .smrt-assistant-panel__msg {
    border-radius: var(--smrt-radius-md, 0.5rem);
  }
  .smrt-assistant-panel__user {
    background: var(--smrt-color-primary-container, rgb(128 128 128 / 0.2));
    color: var(--smrt-color-on-primary-container, inherit);
  }
  .smrt-assistant-panel__more,
  .smrt-assistant-panel__steps,
  .smrt-assistant-panel__q {
    border: 0;
    font: inherit;
  }
  .smrt-assistant-panel__more,
  .smrt-assistant-panel__steps {
    background: none;
  }
  .smrt-assistant-panel__steps {
    text-align: start;
  }
  .smrt-assistant-panel__folded {
    mask-image: linear-gradient(currentColor 60%, transparent);
  }
  .smrt-assistant-panel__more {
    color: var(--smrt-color-primary);
    font-size: var(--smrt-typography-body-medium-size);
    font-weight: var(--smrt-typography-weight-semibold);
  }
  .smrt-assistant-panel__result {
    border: var(--smrt-hairline);
    border-radius: var(--smrt-radius-medium);
    background: var(--smrt-surface-raised);
  }
  .smrt-assistant-panel__result-h {
    font-size: var(--smrt-typography-body-medium-size);
    font-weight: var(--smrt-typography-weight-semibold);
  }
  .smrt-assistant-panel__result-f {
    border-block-start: var(--smrt-hairline);
    font-size: var(--smrt-typography-body-small-size);
  }
  .smrt-assistant-panel__block {
    border: var(--smrt-hairline);
    border-radius: var(--smrt-radius-medium);
    background: var(--smrt-surface-control);
  }
  .smrt-assistant-panel__count,
  .smrt-assistant-panel__q {
    border-radius: var(--smrt-radius-full);
    background: var(--smrt-color-primary-container, rgb(128 128 128 / 0.2));
    color: var(--smrt-color-on-primary-container, inherit);
  }
  .smrt-assistant-panel__steps,
  .smrt-assistant-panel__steplist {
    color: var(--smrt-color-on-surface-variant);
    font-size: var(--smrt-typography-body-small-size);
  }
  .smrt-assistant-panel__steps:hover {
    background: color-mix(
      in srgb,
      currentColor calc(var(--smrt-state-hover) * 100%),
      transparent
    );
    border-radius: var(--smrt-radius-md, 0.5rem);
  }
  .smrt-assistant-panel__steplist {
    border-inline-start: 0.125rem solid var(--smrt-color-outline-variant, currentColor);
  }
  .smrt-assistant-panel__err {
    color: var(--smrt-color-error);
  }
  .smrt-assistant-panel__compose {
    border-block-start: var(--smrt-hairline);
  }
  .smrt-assistant-panel__sr-only {
    border: 0;
  }
  .smrt-assistant-panel__markdown :global(table) {
    border-collapse: collapse;
    font-size: var(--smrt-typography-body-small-size);
  }
  .smrt-assistant-panel__markdown :global(:is(th, td)) {
    border: 1px solid var(--smrt-color-outline-variant, currentColor);
    text-align: start;
  }
  .smrt-assistant-panel__markdown :global(th) {
    font-weight: var(--smrt-typography-weight-semibold);
  }
  .smrt-assistant-panel__block-h {
    font-weight: var(--smrt-typography-weight-semibold);
  }
  .smrt-assistant-panel__count,
  .smrt-assistant-panel__q {
    font-size: var(--smrt-typography-body-small-size);
  }
}
</style>
