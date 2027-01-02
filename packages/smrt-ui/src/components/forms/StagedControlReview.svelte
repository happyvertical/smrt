<script lang="ts">
import '../../i18n/strings.foundation.js';
import { tick, untrack } from 'svelte';
import { M, useI18n } from '../../i18n/index.js';
import type {
  ControlCommand,
  ControlInteractionRegistry,
  ControlSnapshot,
} from './control-interaction.js';
import {
  executeLocalControlBatch,
  executeLocalControlCommand,
} from './control-interaction.js';
import type { StagedControlReviewLabels } from './staged-control-review.js';

const i18n = useI18n();
const { t } = i18n;

export interface Props {
  /** The control interaction registry tracking staged changes. */
  registry: ControlInteractionRegistry;
  /** Identifier for the form being reviewed. */
  formId: string;
  /** Form element containing the controls; enables auto-refresh on field changes. */
  formElement?: HTMLFormElement | null;
  /** Shows the review summary and list of staged changes. */
  summary?: boolean;
  /** Customized text labels for the review interface. */
  labels?: Partial<StagedControlReviewLabels>;
}

let {
  registry,
  formId,
  formElement = null,
  summary = true,
  labels,
}: Props = $props();
const text = $derived({
  region: t(M['ui.staged_control_review.region']),
  heading: t(M['ui.staged_control_review.heading']),
  description: t(M['ui.staged_control_review.description']),
  proposedBy: t(M['ui.staged_control_review.proposed_by']),
  stagedAt: t(M['ui.staged_control_review.staged_at']),
  before: t(M['ui.staged_control_review.before']),
  after: t(M['ui.staged_control_review.after']),
  redacted: t(M['ui.staged_control_review.redacted']),
  stale: t(M['ui.staged_control_review.stale']),
  invalid: t(M['ui.staged_control_review.invalid']),
  apply: t(M['ui.staged_control_review.apply']),
  discard: t(M['ui.staged_control_review.discard']),
  applyAll: t(M['ui.staged_control_review.apply_all']),
  discardAll: t(M['ui.staged_control_review.discard_all']),
  edit: t(M['ui.staged_control_review.edit']),
  appliedStatus: t(M['ui.staged_control_review.applied_status']),
  discardedStatus: t(M['ui.staged_control_review.discarded_status']),
  ...labels,
});
let snapshots = $state<ControlSnapshot[]>([]);
let drafts = $state<Record<string, string>>({});
/** Choices picked in the review, kept as the option's own value: 42 is not "42". */
let picked = $state<Record<string, string | number>>({});
type FeedbackKind = 'stale' | 'invalid';
let feedback = $state<Record<string, FeedbackKind>>({});
let status = $state<{
  kind: FeedbackKind | 'appliedStatus' | 'discardedStatus' | 'batchStatus';
  completed?: number;
  total?: number;
} | null>(null);
const statusText = $derived.by(() => {
  if (!status) return '';
  if (status.kind !== 'batchStatus') return text[status.kind];
  const { completed, total } = status;
  if (typeof labels?.batchStatus === 'string') {
    return labels.batchStatus.replace(
      /\{\s*(completed|total)\s*\}/g,
      (_match, key: string) =>
        String((key === 'completed' ? completed : total) ?? ''),
    );
  }
  return t(M['ui.staged_control_review.batch_status'], { completed, total });
});
let reviewActivated = $state(false);
let reviewElement = $state<HTMLElement | null>(null);

// One proposal needs no batch controls, so it reviews as a single row.
const compact = $derived(snapshots.length === 1);

const keyOf = (snapshot: ControlSnapshot) =>
  JSON.stringify([
    snapshot.identity.formId,
    snapshot.identity.controlId,
    snapshot.identity.subject?.type ?? null,
    snapshot.identity.subject?.id ?? null,
  ]);

const draftKeyOf = (snapshot: ControlSnapshot) =>
  JSON.stringify([keyOf(snapshot), snapshot.state.staged?.revision ?? null]);

function formatValue(value: unknown): string {
  if (value === undefined) return '';
  if (typeof value === 'string') return value;
  try {
    return JSON.stringify(value);
  } catch {
    return String(value);
  }
}

/** The options to choose from, or none where the control may accept other text. */
function choicesOf(snapshot: ControlSnapshot) {
  return snapshot.metadata.kind === 'combobox'
    ? []
    : (snapshot.metadata.options ?? []);
}

function choiceIndex(snapshot: ControlSnapshot, value: unknown): number {
  return choicesOf(snapshot).findIndex((option) => option.value === value);
}

/** The option the menu shows, which is also what Apply sends. */
function menuChoice(snapshot: ControlSnapshot): number {
  const choice = choiceIndex(snapshot, picked[draftKeyOf(snapshot)]);
  // A pick whose option is gone falls back to the proposal.
  return choice >= 0
    ? choice
    : choiceIndex(snapshot, snapshot.state.staged?.value);
}

/** A choice reads as its label: its value is often an id nobody can judge. */
function currentText(snapshot: ControlSnapshot): string {
  const { value } = snapshot.state;
  const choice = choicesOf(snapshot)[choiceIndex(snapshot, value)];
  return choice?.label ?? formatValue(value);
}

/** Text longer than this wraps, so nobody applies words they cannot see. */
const WRAP_LENGTH = 48;

function hasCurrentValue(snapshot: ControlSnapshot): boolean {
  if (snapshot.state.valueRedacted) return true;
  const { value } = snapshot.state;
  if (Array.isArray(value)) return value.length > 0;
  return value !== undefined && value !== null && value !== '';
}

/** Actor ids SMRT itself stamps on agent proposals; they name a transport, not a person. */
const BUILT_IN_AGENT_IDS = new Set(['webmcp', 'assistant']);

function provenanceText(snapshot: ControlSnapshot): string {
  const staged = snapshot.state.staged;
  if (!staged) return '';
  const { actorId, source } = staged.provenance;
  const actor =
    source === 'agent' && (!actorId || BUILT_IN_AGENT_IDS.has(actorId))
      ? t('ui.staged_control_review.agent_actor')
      : (actorId ?? source);
  const custom =
    typeof labels?.proposedBy === 'string' ||
    typeof labels?.stagedAt === 'string';
  if (compact && !custom) {
    return t('ui.staged_control_review.provenance_compact', { actor });
  }
  const date = new Date(staged.stagedAt).toLocaleString(i18n.locale, {
    dateStyle: 'medium',
    timeStyle: 'short',
  });
  return custom
    ? t('ui.staged_control_review.custom_provenance', {
        proposedBy: text.proposedBy,
        stagedAt: text.stagedAt,
        actor,
        date,
      })
    : t('ui.staged_control_review.provenance', { actor, date });
}

/**
 * The words a person sees for a control: its label, or — for a control that
 * registered none — its id made readable (`site_name` → "Site name"). The
 * form id, subject type/id, and other registry addressing never show.
 */
function plainLabel(snapshot: ControlSnapshot): string {
  const label = snapshot.metadata.label?.trim();
  if (label) return label;
  const tail = snapshot.identity.controlId.split('/').at(-1) ?? '';
  const words = tail
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .replace(/[-_.:]+/g, ' ')
    .trim()
    .toLowerCase();
  return words ? words[0].toUpperCase() + words.slice(1) : tail;
}

function actionIdentity(snapshot: ControlSnapshot): string {
  const label = plainLabel(snapshot);
  const sameLabel = snapshots.filter(
    (candidate) => plainLabel(candidate) === label,
  );
  if (sameLabel.length < 2) return label;

  const subject = snapshot.identity.subject;
  const humanIdentity = subject?.label
    ? subject.label
    : subject
      ? `${subject.type}:${subject.id}`
      : snapshot.identity.controlId;
  // The human-readable portion makes repeated field labels understandable, but
  // cannot authorize a control: labels are mutable and user-provided. Append
  // the immutable registry identity in a tagged, structurally delimited form
  // so every review editor and command name remains collision-free.
  return `${label} ${humanIdentity} [identity:${keyOf(snapshot)}]`;
}

function refresh(): void {
  const nextSnapshots = registry
    .list(formId)
    .filter((snapshot) => snapshot.state.staged !== undefined);
  if (nextSnapshots.length > 0) reviewActivated = true;
  const next = { ...untrack(() => drafts) };
  for (const snapshot of nextSnapshots) {
    const key = draftKeyOf(snapshot);
    if (!(key in next) && !snapshot.state.staged?.valueRedacted) {
      next[key] = formatValue(snapshot.state.staged?.value);
    }
  }
  const live = new Set(nextSnapshots.map(draftKeyOf));
  for (const key of Object.keys(next)) {
    if (!live.has(key)) delete next[key];
  }
  const nextPicked = { ...untrack(() => picked) };
  for (const key of Object.keys(nextPicked)) {
    if (!live.has(key)) delete nextPicked[key];
  }
  const nextFeedback = { ...untrack(() => feedback) };
  for (const key of Object.keys(nextFeedback)) {
    if (!live.has(key)) delete nextFeedback[key];
  }
  snapshots = nextSnapshots;
  drafts = next;
  picked = nextPicked;
  feedback = nextFeedback;
}

$effect(() => {
  refresh();
  return registry.subscribe(() => refresh());
});

$effect(() => {
  if (!formElement) return;
  const element = formElement;
  // Removing a focused input can dispatch change during a Svelte block effect.
  // This DOM event refresh is independent of the block's reactive evaluation.
  const refreshAfterFieldEdit = () => untrack(refresh);
  const refreshAfterReset = () => queueMicrotask(refresh);
  const discardAfterResetGesture = (event: MouseEvent) => {
    const target = event.target;
    if (!(target instanceof Element)) return;
    const resetControl = target.closest<HTMLElement>(
      'button[type="reset"], input[type="reset"]',
    );
    if (!resetControl || !element.contains(resetControl)) return;
    const commands = registry
      .list(formId)
      .filter((snapshot) => snapshot.state.staged)
      .map((snapshot) => ({
        action: 'discard' as const,
        identity: snapshot.identity,
        revision: snapshot.state.staged?.revision,
      }));
    void executeLocalControlBatch(registry, commands, event);
  };
  element.addEventListener('input', refreshAfterFieldEdit);
  element.addEventListener('change', refreshAfterFieldEdit);
  element.addEventListener('reset', refreshAfterReset);
  element.addEventListener('click', discardAfterResetGesture, true);
  return () => {
    element.removeEventListener('input', refreshAfterFieldEdit);
    element.removeEventListener('change', refreshAfterFieldEdit);
    element.removeEventListener('reset', refreshAfterReset);
    element.removeEventListener('click', discardAfterResetGesture, true);
  };
});

// A control can become effectively disabled when an ancestor fieldset changes,
// even though the control's own attributes do not. Refresh the shared registry
// from the shared review component so base and Provider-backed Forms agree on
// the live DOM state. The review surface changes its own action-button state,
// so ignore its mutations to avoid observing our own rendering feedback.
$effect(() => {
  const element = formElement;
  const MutationObserverConstructor =
    element?.ownerDocument.defaultView?.MutationObserver;
  if (!element || !MutationObserverConstructor) return;
  const observer = new MutationObserverConstructor((records) => {
    if (
      records.some(
        ({ target }) =>
          target instanceof Element &&
          !target.closest('[data-staged-control-review]'),
      )
    ) {
      registry.refresh?.(formId);
    }
  });
  observer.observe(element, {
    attributes: true,
    subtree: true,
    attributeFilter: ['disabled', 'readonly'],
  });
  for (
    let ancestor = element.parentElement;
    ancestor;
    ancestor = ancestor.parentElement
  ) {
    if (ancestor instanceof HTMLFieldSetElement) {
      observer.observe(ancestor, {
        attributes: true,
        attributeFilter: ['disabled'],
      });
    }
  }
  return () => observer.disconnect();
});

$effect(() => {
  if (!formElement) return;
  const stagedKeys = new Set(
    snapshots.map((snapshot) =>
      JSON.stringify([
        snapshot.identity.controlId,
        snapshot.identity.subject?.type ?? null,
        snapshot.identity.subject?.id ?? null,
      ]),
    ),
  );
  const controls = formElement.querySelectorAll<HTMLElement>(
    '[data-smrt-control]',
  );
  controls.forEach((control) => {
    const controlKey = JSON.stringify([
      control.dataset.smrtControl ?? '',
      control.dataset.smrtSubjectType ?? null,
      control.dataset.smrtSubjectId ?? null,
    ]);
    if (stagedKeys.has(controlKey)) {
      control.dataset.smrtStaged = 'true';
    } else {
      delete control.dataset.smrtStaged;
    }
  });
  return () => {
    controls.forEach((control) => {
      delete control.dataset.smrtStaged;
    });
  };
});

function editedValue(snapshot: ControlSnapshot): unknown {
  const staged = snapshot.state.staged;
  if (!staged || staged.valueRedacted) return staged?.value;
  const key = draftKeyOf(snapshot);
  // While the menu shows, its choice applies; a text box applies its own text.
  if (choiceIndex(snapshot, staged.value) >= 0)
    return choicesOf(snapshot)[menuChoice(snapshot)].value;
  const draft = drafts[key] ?? '';
  const original = staged.value;
  if (typeof original === 'number') {
    if (draft.trim().length === 0) throw new Error('invalid_number');
    const number = Number(draft);
    if (!Number.isFinite(number)) throw new Error('invalid_number');
    return number;
  }
  if (typeof original === 'boolean') {
    if (draft !== 'true' && draft !== 'false') {
      throw new Error('invalid_boolean');
    }
    return draft === 'true';
  }
  if (original === null) return JSON.parse(draft);
  if (original !== null && typeof original === 'object')
    return JSON.parse(draft);
  return draft;
}

function failureStatus(reason?: string): FeedbackKind {
  return reason === 'staged_value_stale' || reason === 'stale_revision'
    ? 'stale'
    : 'invalid';
}

function setFeedback(snapshot: ControlSnapshot, message: FeedbackKind): void {
  feedback = { ...feedback, [draftKeyOf(snapshot)]: message };
}

function clearFeedback(snapshot: ControlSnapshot): void {
  const key = draftKeyOf(snapshot);
  if (!(key in feedback)) return;
  const next = { ...feedback };
  delete next[key];
  feedback = next;
}

function commandFor(
  snapshot: ControlSnapshot,
  action: 'apply' | 'discard',
): ControlCommand {
  const revision = snapshot.state.staged?.revision;
  if (action === 'discard')
    return { action, identity: snapshot.identity, revision };
  return {
    action,
    identity: snapshot.identity,
    revision,
    value: editedValue(snapshot),
    reviewedValueIsCanonical: true,
  };
}

function controlFor(snapshot: ControlSnapshot): HTMLElement | undefined {
  return Array.from(
    formElement?.querySelectorAll<HTMLElement>('[data-smrt-control]') ?? [],
  ).find(
    (control) =>
      control.dataset.smrtControl === snapshot.identity.controlId &&
      (control.dataset.smrtSubjectType ?? undefined) ===
        snapshot.identity.subject?.type &&
      (control.dataset.smrtSubjectId ?? undefined) ===
        snapshot.identity.subject?.id,
  );
}

async function restoreReviewFocus(
  removed: ControlSnapshot,
  removedIndex: number,
): Promise<void> {
  const originalControl = controlFor(removed);
  await tick();
  const focusOriginalControl = async () => {
    const focused = await registry.execute(
      { action: 'focus', identity: removed.identity },
      { source: 'user' },
    );
    const registryFocusedOriginal =
      focused.ok &&
      document.activeElement instanceof HTMLElement &&
      document.activeElement !== document.body &&
      formElement?.contains(document.activeElement) === true &&
      reviewElement?.contains(document.activeElement) !== true;
    if (registryFocusedOriginal) return;
    const directControl =
      originalControl &&
      !originalControl.matches(':disabled') &&
      originalControl.matches(
        'button, input:not([type="hidden"]), select, textarea, [tabindex]:not([tabindex="-1"])',
      )
        ? originalControl
        : undefined;
    const focusableSelector =
      'button:not(:disabled), input:not([type="hidden"]):not(:disabled), select:not(:disabled), textarea:not(:disabled), [tabindex]:not([tabindex="-1"])';
    const candidates = [
      ...(directControl ? [directControl] : []),
      ...Array.from(
        originalControl?.querySelectorAll<HTMLElement>(focusableSelector) ?? [],
      ),
      ...Array.from(
        formElement?.querySelectorAll<HTMLElement>(focusableSelector) ?? [],
      ),
    ];
    for (const candidate of candidates) {
      candidate.focus();
      if (
        document.activeElement === candidate ||
        candidate.contains(document.activeElement)
      ) {
        return;
      }
    }
  };
  if (
    !registry
      .list(formId)
      .some((snapshot) => snapshot.state.staged !== undefined)
  ) {
    await focusOriginalControl();
    return;
  }
  const items = reviewElement?.querySelectorAll<HTMLElement>(
    '[data-staged-review-item]',
  );
  const target = items?.[Math.min(removedIndex, Math.max(0, items.length - 1))];
  const nextAction = target?.querySelector<HTMLButtonElement>(
    'button:not(:disabled)',
  );
  const fallback = reviewElement?.querySelector<HTMLButtonElement>(
    '.batch-actions button:not(:disabled)',
  );
  if (nextAction ?? fallback) {
    (nextAction ?? fallback)?.focus();
    return;
  }
  await focusOriginalControl();
}

async function applyOne(
  snapshot: ControlSnapshot,
  event: MouseEvent,
): Promise<void> {
  const removedIndex = snapshots.findIndex(
    (candidate) => keyOf(candidate) === keyOf(snapshot),
  );
  try {
    const result = await executeLocalControlCommand(
      registry,
      commandFor(snapshot, 'apply'),
      event,
    );
    status = {
      kind: result.ok ? 'appliedStatus' : failureStatus(result.reason),
    };
    if (result.ok) {
      clearFeedback(snapshot);
      await restoreReviewFocus(snapshot, removedIndex);
    } else {
      setFeedback(snapshot, failureStatus(result.reason));
    }
  } catch {
    status = { kind: 'invalid' };
    setFeedback(snapshot, 'invalid');
  }
}

async function discardOne(
  snapshot: ControlSnapshot,
  event: MouseEvent,
): Promise<void> {
  const removedIndex = snapshots.findIndex(
    (candidate) => keyOf(candidate) === keyOf(snapshot),
  );
  const result = await executeLocalControlCommand(
    registry,
    commandFor(snapshot, 'discard'),
    event,
  );
  status = {
    kind: result.ok ? 'discardedStatus' : failureStatus(result.reason),
  };
  if (result.ok) {
    clearFeedback(snapshot);
    await restoreReviewFocus(snapshot, removedIndex);
  } else {
    setFeedback(snapshot, failureStatus(result.reason));
  }
}

async function applyAll(event: MouseEvent): Promise<void> {
  const total = snapshots.length;
  const commands: ControlCommand[] = [];
  const commandSnapshots: ControlSnapshot[] = [];
  for (const snapshot of snapshots) {
    if (
      snapshot.state.disabled ||
      snapshot.state.readonly ||
      snapshot.state.staged?.stale
    ) {
      setFeedback(snapshot, snapshot.state.staged?.stale ? 'stale' : 'invalid');
      continue;
    }
    if (snapshot.state.staged?.valid === false) {
      setFeedback(snapshot, 'invalid');
      continue;
    }
    try {
      commands.push(commandFor(snapshot, 'apply'));
      commandSnapshots.push(snapshot);
    } catch {
      setFeedback(snapshot, 'invalid');
    }
  }
  const batch = await executeLocalControlBatch(registry, commands, event);
  const completedSnapshots: ControlSnapshot[] = [];
  for (const [index, result] of batch.results.entries()) {
    const snapshot = commandSnapshots[index];
    if (!snapshot) continue;
    if (result.ok) {
      clearFeedback(snapshot);
      completedSnapshots.push(snapshot);
    } else {
      setFeedback(snapshot, failureStatus(result.reason));
    }
  }
  const completed = batch.results.filter((result) => result.ok).length;
  status = { kind: 'batchStatus', completed, total };
  if (completedSnapshots[0]) await restoreReviewFocus(completedSnapshots[0], 0);
}

async function discardAll(event: MouseEvent): Promise<void> {
  const total = snapshots.length;
  const eligible: ControlSnapshot[] = [];
  for (const snapshot of snapshots) {
    if (snapshot.state.staged?.stale) {
      setFeedback(snapshot, 'stale');
    } else if (snapshot.state.staged?.valid === false) {
      setFeedback(snapshot, 'invalid');
    } else {
      eligible.push(snapshot);
    }
  }
  const batch = await executeLocalControlBatch(
    registry,
    eligible.map((snapshot) => commandFor(snapshot, 'discard')),
    event,
  );
  const completedSnapshots: ControlSnapshot[] = [];
  for (const [index, result] of batch.results.entries()) {
    const snapshot = eligible[index];
    if (!snapshot) continue;
    if (result.ok) {
      clearFeedback(snapshot);
      completedSnapshots.push(snapshot);
    } else {
      setFeedback(snapshot, failureStatus(result.reason));
    }
  }
  const completed = batch.results.filter((result) => result.ok).length;
  status = { kind: 'batchStatus', completed, total };
  if (completedSnapshots[0]) await restoreReviewFocus(completedSnapshots[0], 0);
}
</script>

{#if summary && snapshots.length > 0}
  <section
    bind:this={reviewElement}
    class="smrt-staged-control-review__root"
    class:smrt-staged-control-review__compact={compact}
    data-staged-control-review
    aria-label={text.region} data-smrt-component="StagedControlReview"
  >
    {#if !compact}
    <header>
      <div>
        <h2>{text.heading}</h2>
        <p>{text.description}</p>
      </div>
      <div class="smrt-staged-control-review__batch-actions" data-smrt-part="actions">
        <button type="button" onclick={applyAll}>{text.applyAll}</button>
        <button type="button" class="smrt-staged-control-review__secondary" onclick={discardAll}>{text.discardAll}</button>
      </div>
    </header>
    {/if}

    <ul>
      {#each snapshots as snapshot (keyOf(snapshot))}
        {@const staged = snapshot.state.staged}
        {@const label = plainLabel(snapshot)}
        {@const actionName = actionIdentity(snapshot)}
        <li data-staged-review-item class:smrt-staged-control-review__stale={staged?.stale} class:smrt-staged-control-review__invalid={staged?.valid === false} data-smrt-part="item">
          <div class="smrt-staged-control-review__proposal-heading" data-smrt-part="header">
            <div><strong>{label}</strong>{#if snapshot.identity.subject?.label}<span class="smrt-staged-control-review__subject" data-smrt-part="meta">{snapshot.identity.subject.label}</span>{/if}</div>
            <span>{provenanceText(snapshot)}</span>
          </div>
          <dl>
            {#if hasCurrentValue(snapshot)}
            <div><dt>{text.before}</dt><dd>{snapshot.state.valueRedacted ? text.redacted : currentText(snapshot)}</dd></div>
            {/if}
            <div class="smrt-staged-control-review__proposed">
              <dt>{text.after}</dt>
              <dd>
                {#if staged?.valueRedacted}
                  {text.redacted}
                {:else if typeof staged?.value === 'boolean'}
                  <input
                    type="checkbox"
                    aria-label={typeof labels?.edit === 'string' ? t('ui.staged_control_review.custom_action', {action:text.edit, field:actionName}) : t('ui.staged_control_review.edit_field', {field:actionName})}
                    checked={(drafts[draftKeyOf(snapshot)] ?? 'false') === 'true'}
                    onchange={(event) => {
                      drafts = {
                        ...drafts,
                        [draftKeyOf(snapshot)]: String(event.currentTarget.checked),
                      };
                    }}
                    onkeydown={(event) => {
                      if (event.key === 'Enter') event.preventDefault();
                    }}
                  />
                {:else if choiceIndex(snapshot, staged?.value) >= 0}
                  <select
                    aria-label={typeof labels?.edit === 'string' ? t('ui.staged_control_review.custom_action', {action:text.edit, field:actionName}) : t('ui.staged_control_review.edit_field', {field:actionName})}
                    value={String(menuChoice(snapshot))}
                    onchange={(event) => {
                      const choice = choicesOf(snapshot)[Number(event.currentTarget.value)];
                      if (choice) picked = { ...picked, [draftKeyOf(snapshot)]: choice.value };
                    }}
                  >
                    {#each choicesOf(snapshot) as option, index (index)}
                      <option value={String(index)} disabled={option.disabled}>{option.label}</option>
                    {/each}
                  </select>
                {:else if typeof staged?.value === 'string' && (staged.value.includes('\n') || staged.value.length > WRAP_LENGTH)}
                  {@const singleLine = !staged.value.includes('\n')}
                  <textarea
                    rows="2"
                    aria-label={typeof labels?.edit === 'string' ? t('ui.staged_control_review.custom_action', {action:text.edit, field:actionName}) : t('ui.staged_control_review.edit_field', {field:actionName})}
                    value={drafts[draftKeyOf(snapshot)] ?? ''}
                    oninput={(event) => {
                      drafts = { ...drafts, [draftKeyOf(snapshot)]: event.currentTarget.value };
                    }}
                    onkeydown={(event) => {
                      if (singleLine && event.key === 'Enter') event.preventDefault();
                    }}
                  ></textarea>
                {:else}
                  <input
                    aria-label={typeof labels?.edit === 'string' ? t('ui.staged_control_review.custom_action', {action:text.edit, field:actionName}) : t('ui.staged_control_review.edit_field', {field:actionName})}
                    value={drafts[draftKeyOf(snapshot)] ?? ''}
                    oninput={(event) => {
                      drafts = { ...drafts, [draftKeyOf(snapshot)]: event.currentTarget.value };
                    }}
                    onkeydown={(event) => {
                      if (event.key === 'Enter') event.preventDefault();
                    }}
                  />
                {/if}
              </dd>
            </div>
          </dl>
          {#if staged?.stale}<p class="smrt-staged-control-review__problem" data-smrt-part="error" role="alert">{text.stale}</p>{/if}
          {#if staged?.valid === false}<p class="smrt-staged-control-review__problem" data-smrt-part="error" role="alert">{text.invalid}</p>{/if}
          {#if feedback[draftKeyOf(snapshot)]}<p class="smrt-staged-control-review__problem" data-smrt-part="error" role="alert">{text[feedback[draftKeyOf(snapshot)]]}</p>{/if}
          <div class="smrt-staged-control-review__item-actions" data-smrt-part="actions">
            <button
              type="button"
              aria-label={typeof labels?.apply === 'string' ? t('ui.staged_control_review.custom_action', {action:text.apply, field:actionName}) : t('ui.staged_control_review.apply_field', {field:actionName})}
              disabled={staged?.stale || snapshot.state.disabled || snapshot.state.readonly}
              onclick={(event) => applyOne(snapshot, event)}
            >{text.apply}</button>
            <button type="button" class="smrt-staged-control-review__secondary" aria-label={typeof labels?.discard === 'string' ? t('ui.staged_control_review.custom_action', {action:text.discard, field:actionName}) : t('ui.staged_control_review.discard_field', {field:actionName})} onclick={(event) => discardOne(snapshot, event)}>{text.discard}</button>
          </div>
        </li>
      {/each}
    </ul>
  </section>
{/if}

{#if summary && reviewActivated}
  <p class="smrt-staged-control-review__status smrt-staged-control-review__visually-hidden" role="status" aria-live="polite" aria-atomic="true" data-smrt-component="StagedControlReview">{statusText}</p>
{/if}

<style>
@layer smrt.reset, smrt.structure, smrt.theme;
@layer smrt.structure {
  .smrt-staged-control-review__root {
    margin-block-start: var(--smrt-spacing-5, 1.25rem);
    padding: var(--smrt-spacing-4, 1rem);
    /* An app with a sticky header sets this to the header's height. */
    scroll-margin-block-start: var(--smrt-staged-control-review-scroll-margin, var(--smrt-spacing-4));
  }
  header, .smrt-staged-control-review__proposal-heading, .smrt-staged-control-review__batch-actions, .smrt-staged-control-review__item-actions {
    display: flex;
    align-items: center;
    gap: var(--smrt-spacing-2, .5rem);
  }
  header {
    justify-content: space-between;
    align-items: flex-start;
    gap: var(--smrt-spacing-4, 1rem);
  }
  h2, p {
    margin: 0;
  }
  .smrt-staged-control-review__proposal-heading strong, .smrt-staged-control-review__proposal-heading .smrt-staged-control-review__subject {
    display: block;
  }
  ul {
    display: grid;
    gap: var(--smrt-spacing-3, .75rem);
    padding: 0;
    list-style: none;
  }
  li {
    padding: var(--smrt-spacing-3, .75rem);
  }
  .smrt-staged-control-review__proposal-heading {
    justify-content: space-between;
  }
  dl {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: var(--smrt-spacing-3, .75rem);
  }
  dd {
    margin: .25rem 0 0;
    overflow-wrap: anywhere;
  }
  input, select, textarea {
    width: 100%;
    box-sizing: border-box;
    padding: .4rem .5rem;
  }
  textarea {
    field-sizing: content;
    max-height: 16rem;
    resize: vertical;
  }
  input[type="checkbox"] {
    width: auto;
  }
  button {
    min-height: 2.25rem;
    padding: .4rem .75rem;
    cursor: pointer;
  }
  button:disabled {
    cursor: not-allowed;
  }
  .smrt-staged-control-review__item-actions {
    margin-block-start: var(--smrt-spacing-3, .75rem);
  }
  .smrt-staged-control-review__problem {
    margin-block-start: var(--smrt-spacing-2, .5rem);
  }
  .smrt-staged-control-review__compact {
    margin-block-start: var(--smrt-spacing-3, .75rem);
    padding: var(--smrt-spacing-3, .75rem);
  }
  .smrt-staged-control-review__compact ul {
    margin: 0;
  }
  .smrt-staged-control-review__compact li {
    display: flex;
    flex-wrap: wrap;
    align-items: flex-end;
    gap: var(--smrt-spacing-2, .5rem);
    padding: 0;
  }
  .smrt-staged-control-review__compact .smrt-staged-control-review__proposal-heading {
    flex: 1 0 100%;
    flex-flow: row wrap;
    justify-content: flex-start;
    align-items: baseline;
  }
  .smrt-staged-control-review__compact dl {
    flex: 1 1 12rem;
    grid-template-columns: minmax(0, 1fr);
    gap: var(--smrt-spacing-2, .5rem);
    margin: 0;
  }
  .smrt-staged-control-review__compact dd {
    margin: 0;
  }
  .smrt-staged-control-review__compact dl > div:not(.smrt-staged-control-review__proposed) {
    display: flex;
    gap: var(--smrt-spacing-2, .5rem);
  }
  .smrt-staged-control-review__compact .smrt-staged-control-review__item-actions {
    margin: 0;
  }
  .smrt-staged-control-review__compact .smrt-staged-control-review__problem {
    flex: 1 0 100%;
    order: 1;
    margin: 0;
  }
  .smrt-staged-control-review__visually-hidden, .smrt-staged-control-review__compact .smrt-staged-control-review__proposed dt {
    position: absolute;
    width: 1px;
    height: 1px;
    padding: 0;
    margin: -1px;
    overflow: hidden;
    clip: rect(0, 0, 0, 0);
    white-space: nowrap;
  }
  @media (max-width: 40rem) {
    header, .smrt-staged-control-review__proposal-heading {
      align-items: stretch;
      flex-direction: column;
    }
    dl {
      grid-template-columns: 1fr;
    }
  }
}

@layer smrt.theme {
  .smrt-staged-control-review__root {
    color: var(--smrt-color-on-surface);
    background: var(--smrt-color-surface-container-low);
    border: var(--smrt-hairline);
    border-inline-start: 4px solid var(--smrt-color-tertiary);
    border-radius: var(--smrt-radius-medium, .5rem);
  }
  h2 {
    font: var(--smrt-typography-title-medium-font, 600 1rem/1.4 system-ui);
  }
  header p, .smrt-staged-control-review__proposal-heading span, dt {
    color: var(--smrt-color-on-surface-variant);
    font-size: .875rem;
  }
  li {
    background: var(--smrt-color-surface);
    border: var(--smrt-hairline);
    border-radius: var(--smrt-radius-small, .375rem);
  }
  .smrt-staged-control-review__compact li {
    background: none;
    border: 0;
  }
  li.smrt-staged-control-review__stale, li.smrt-staged-control-review__invalid {
    border-color: var(--smrt-color-error);
  }
  dt {
    font-weight: 600;
  }
  input, select, textarea {
    color: inherit;
    background: var(--smrt-color-surface);
    border: var(--smrt-hairline-strong);
    border-radius: var(--smrt-radius-small, .375rem);
  }
  button {
    color: var(--smrt-color-on-primary);
    background: var(--smrt-color-primary);
    border: 1px solid transparent;
    border-radius: var(--smrt-radius-small, .375rem);
  }
  button.smrt-staged-control-review__secondary {
    color: var(--smrt-color-primary);
    background: transparent;
    border-color: var(--smrt-hairline-strong-color);
  }
  button:focus-visible, input:focus-visible, select:focus-visible, textarea:focus-visible {
    outline: var(--smrt-focus-ring-width) solid var(--smrt-focus-ring-color);
    outline-offset: var(--smrt-focus-ring-offset);
  }
  button:disabled {
    opacity: .55;
  }
  .smrt-staged-control-review__problem {
    color: var(--smrt-color-error);
  }
  .smrt-staged-control-review__visually-hidden {
    border: 0;
  }
  :global([data-smrt-staged='true']) {
    outline: 3px solid var(--smrt-color-tertiary);
    outline-offset: 3px;
  }
}

</style>
