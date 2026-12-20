<!--
  ProjectQuestionCard: one question with every action on it. Each control calls
  one client method, which is one registry operation: answer, retryEffect,
  dismiss, reopen, assign, history (and get, to reload after a conflict).
-->
<script lang="ts">
import { Alert } from '@happyvertical/smrt-ui/feedback';
import {
  Form,
  FormGroup,
  Input,
  Radio,
  RadioGroup,
  Select,
  Textarea,
} from '@happyvertical/smrt-ui/forms';
import { useI18n } from '@happyvertical/smrt-ui/i18n';
import { Badge, Button, Disclosure } from '@happyvertical/smrt-ui/ui';
import { untrack } from 'svelte';
import {
  createAnswerKeys,
  errorCode,
  OTHER_OPTION_ID,
  recommendedOption,
} from './actions.js';
import { useProjectQuestionsHost } from './host.js';
import ProjectQuestionMediaPreview from './ProjectQuestionMediaPreview.svelte';
import {
  actorLabel,
  errorLabel,
  formatWhen,
  historyLabel,
  statusLabel,
} from './presentation.js';
import { safeQuestionHref } from './safe-url.js';
import { Q } from './strings.js';
import type {
  ProjectQuestionHistoryEntry,
  ProjectQuestionOperationName,
  ProjectQuestionRecord,
  ProjectQuestionsHost,
} from './types.js';

export interface Props {
  /** The record to show; a newer one replaces what the card holds. */
  question: ProjectQuestionRecord;
  /** Overrides the context set by `setProjectQuestionsHost`. */
  host?: ProjectQuestionsHost;
  /** Heading level of the prompt. */
  headingLevel?: 2 | 3 | 4;
  /** Called when a local write starts and settles. */
  onwriting?: (active: boolean) => void;
  /** Called after a write, or after a reload that found a newer version. */
  onchange?: (
    question: ProjectQuestionRecord,
    operation: ProjectQuestionOperationName,
  ) => void;
}

const {
  question,
  host: hostProp,
  headingLevel = 3,
  onchange,
  onwriting,
}: Props = $props();

const i18n = useI18n();
const { t } = i18n;
const resolveHost = useProjectQuestionsHost(() => hostProp);
const host = $derived(resolveHost());
const answerKey = createAnswerKeys();
const uid = $props.id();

// The newest version this card knows: replaced when the parent sends another.
let record = $derived(question);
let busy = $state(false);
// Only the code is shown: a server message can carry a host callback's text.
let failure = $state('');
let selected = $state('');
let text = $state('');
let note = $state('');
let ownerChoice = $state('');
let historyOpen = $state(false);
let history = $state<ProjectQuestionHistoryEntry[] | null>(null);

const ownerKey = (owner: { type: string; id: string } | null) =>
  owner ? `${owner.type}:${owner.id}` : '';

const recordId = $derived(record.id);
const revision = $derived(record.revision);
// Drafts belong to one question; history to one revision.
$effect(() => {
  recordId;
  untrack(() => {
    selected = '';
    text = '';
    note = '';
    failure = '';
    historyOpen = false;
  });
});
$effect(() => {
  recordId;
  revision;
  untrack(() => {
    history = null;
    ownerChoice = ownerKey(record.owner);
    if (historyOpen) void loadHistory();
  });
});

const allowed = (operation: ProjectQuestionOperationName) =>
  !!host && (host.can?.(operation, record) ?? true);
const open = $derived(record.status === 'open');
const pending = $derived(open || record.status === 'deferred');
const reopenable = $derived(
  record.status === 'answered' ||
    record.status === 'dismissed' ||
    record.status === 'deferred',
);
const other = $derived(selected === OTHER_OPTION_ID);
const textRequired = $derived(!record.options.length || other);
const canSubmit = $derived(
  (!record.options.length || !!selected) && (!textRequired || !!text.trim()),
);
const recommended = $derived(recommendedOption(record));
const target = $derived(host?.describeTarget?.(record.target));
const targetHref = $derived(safeQuestionHref(target?.href));
const waitingLink = $derived(safeQuestionHref(record.waiting?.link));
const followUp = $derived(record.effect);

/** Run one write. Resolves true when it succeeded. */
async function run(
  operation: ProjectQuestionOperationName,
  call: (
    client: ProjectQuestionsHost['client'],
  ) => Promise<{ question: ProjectQuestionRecord }>,
): Promise<boolean> {
  const active = host;
  if (!active || busy) return false;
  const id = record.id;
  busy = true;
  failure = '';
  onwriting?.(true);
  try {
    const result = await call(active.client);
    if (record.id !== id) return false;
    record = result.question;
    active.onchange?.(result.question, operation);
    onchange?.(result.question, operation);
    return true;
  } catch (error) {
    if (record.id !== id) return false;
    const code = errorCode(error);
    failure = code;
    if (code === 'conflict') await reload(active, id);
    return false;
  } finally {
    busy = false;
    onwriting?.(false);
  }
}

async function reload(active: ProjectQuestionsHost, id: string) {
  try {
    const result = await active.client.get({ questionId: id });
    if (record.id !== id) return;
    record = result.question;
    onchange?.(result.question, 'get');
  } catch {
    // The conflict message stays; the next action reports the current state.
  }
}

function answer(selectedOptionId: string | undefined, answerText: string) {
  const command = {
    questionId: record.id,
    expectedRevision: record.revision,
    ...(selectedOptionId ? { selectedOptionId } : {}),
    ...(answerText ? { answer: answerText } : {}),
  };
  const requestKey = answerKey(command);
  return run('answer', (client) => client.answer({ ...command, requestKey }));
}

async function submitAnswer(event: SubmitEvent) {
  event.preventDefault();
  if (!canSubmit) return;
  if (await answer(selected || undefined, text.trim())) text = '';
}

async function dismiss(event: SubmitEvent) {
  event.preventDefault();
  const reason = note.trim();
  if (!reason) return;
  const done = await run('dismiss', (client) =>
    client.dismiss({
      questionId: record.id,
      expectedRevision: record.revision,
      note: reason,
    }),
  );
  if (done) note = '';
}

function reopen() {
  return run('reopen', (client) =>
    client.reopen({
      questionId: record.id,
      expectedRevision: record.revision,
    }),
  );
}

function assign() {
  const choice = host?.owners?.find((entry) => ownerKey(entry) === ownerChoice);
  return run('assign', (client) =>
    client.assign({
      questionId: record.id,
      expectedRevision: record.revision,
      owner: choice ? { type: choice.type, id: choice.id } : null,
    }),
  );
}

function retryEffect() {
  return run('retryEffect', (client) =>
    client.retryEffect({ questionId: record.id }),
  );
}

async function loadHistory() {
  const active = host;
  if (!active) return;
  const id = record.id;
  const at = record.revision;
  try {
    const result = await active.client.history({ questionId: id });
    if (record.id === id && record.revision === at) history = result.entries;
  } catch (error) {
    if (record.id === id) failure = errorCode(error);
  }
}
</script>

<article class="smrt-project-question__root" data-smrt-component="ProjectQuestionCard" data-question-id={record.id}>
  <header>
    <svelte:element this={`h${headingLevel}`} class="smrt-project-question__prompt">
      {record.prompt}
    </svelte:element>
    <Badge variant="neutral" size="sm">{statusLabel(t, record.status)}</Badge>
  </header>
  <p class="smrt-project-question__meta">
    {#if target}
      {#if targetHref}<a href={targetHref}>{target.label}</a>{:else}<span>{target.label}</span>{/if}
    {/if}
    {#if record.askedBy}
      <span>{t(Q['projects.questions.asked_by'], { actor: actorLabel(t, host, record.askedBy) })}</span>
    {/if}
    {#if record.owner}
      <span>{t(Q['projects.questions.owner'], { owner: actorLabel(t, host, record.owner) })}</span>
    {/if}
    {#if record.askedAt}<time datetime={record.askedAt}>{formatWhen(record.askedAt, i18n.locale)}</time>{/if}
  </p>

  {#if record.waiting}
    <div class="smrt-project-question__waiting">
      <p>{record.waiting.brief}</p>
      <p><strong>{t(Q['projects.questions.recommendation'])}</strong> {record.waiting.recommendation}</p>
      {#if waitingLink}
        <a href={waitingLink} target={waitingLink.startsWith('/') ? undefined : '_blank'} rel="noopener noreferrer">
          {t(Q['projects.questions.open_link'])}
        </a>
      {/if}
    </div>
  {/if}

  {#if record.contextReferences.length}
    <ul class="smrt-project-question__context" aria-label={t(Q['projects.questions.context'])}>
      {#each record.contextReferences as reference, index (index)}
        {@const href = reference.kind === 'url' ? safeQuestionHref(reference.ref) : null}
        <li>
          {#if href}
            <a {href} target={href.startsWith('/') ? undefined : '_blank'} rel="noopener noreferrer">{reference.label || reference.ref}</a>
          {:else}
            {reference.label || reference.ref}
          {/if}
        </li>
      {/each}
    </ul>
  {/if}

  {#if record.status === 'answered'}
    <div class="smrt-project-question__recorded">
      <strong>{t(Q['projects.questions.recorded_answer'])}</strong>
      <p>{record.answer}</p>
      {#if record.answerMedia}
        <ProjectQuestionMediaPreview media={record.answerMedia} question={record} {host} />
      {/if}
    </div>
  {/if}

  {#if failure}
    <Alert variant={failure === 'conflict' ? 'warning' : 'error'}>
      <span>{errorLabel(t, failure)}</span>
    </Alert>
  {/if}

  {#if followUp && followUp.status !== 'done'}
    <Alert variant={followUp.status === 'failed' ? 'error' : 'info'}>
      <span>
        {t(
          followUp.status === 'failed'
            ? Q['projects.questions.effect_failed']
            : followUp.running
              ? Q['projects.questions.effect_running']
              : Q['projects.questions.effect_pending'],
        )}
      </span>
      {#if !followUp.running && allowed('retryEffect')}
        <Button type="button" variant="secondary" size="sm" disabled={busy} onclick={retryEffect}>
          {t(Q['projects.questions.effect_retry'])}
        </Button>
      {/if}
    </Alert>
  {/if}

  {#if open && allowed('answer')}
    {#if recommended}
      <div class="smrt-project-question__quick">
        <Button type="button" disabled={busy} onclick={() => answer(recommended.id, '')}>
          {t(Q['projects.questions.accept_recommendation'], { label: recommended.label })}
        </Button>
      </div>
    {/if}
    <Form onsubmit={submitAnswer}>
      {#if record.options.length}
        <RadioGroup
          name={`choice-${uid}`}
          label={t(Q['projects.questions.your_choice'])}
          bind:value={selected}
          disabled={busy}
        >
          {#each record.options as option (option.id)}
            <div class="smrt-project-question__choice">
              <Radio
                value={option.id}
                label={option.id === OTHER_OPTION_ID
                  ? t(Q['projects.questions.other'])
                  : option.recommended
                    ? `${option.label} (${t(Q['projects.questions.recommended'])})`
                    : option.label}
              />
              {#if option.description && option.description !== option.label}
                <small>{option.description}</small>
              {/if}
              {#if option.media}
                <ProjectQuestionMediaPreview media={option.media} question={record} {host} />
              {/if}
            </div>
          {/each}
        </RadioGroup>
      {/if}
      <FormGroup
        id={`answer-${uid}`}
        label={t(textRequired ? Q['projects.questions.answer'] : Q['projects.questions.details_optional'])}
        required={textRequired}
      >
        <Textarea bind:value={text} rows={3} maxlength={10000} required={textRequired} disabled={busy} />
      </FormGroup>
      <div>
        <Button type="submit" variant={recommended ? 'secondary' : 'primary'} disabled={busy || !canSubmit}>
          {t(Q['projects.questions.save_answer'])}
        </Button>
      </div>
    </Form>
  {/if}

  {#if reopenable && allowed('reopen')}
    <div>
      <Button type="button" variant="secondary" disabled={busy} onclick={reopen}>
        {t(Q['projects.questions.reopen'])}
      </Button>
    </div>
  {/if}

  {#if pending && host?.owners?.length && allowed('assign')}
    <div class="smrt-project-question__assign">
      <FormGroup id={`owner-${uid}`} label={t(Q['projects.questions.assign_to'])}>
        <Select bind:value={ownerChoice} disabled={busy}>
          <option value="">{t(Q['projects.questions.nobody'])}</option>
          {#if record.owner && !host.owners.some((entry) => ownerKey(entry) === ownerKey(record.owner))}
            <option value={ownerKey(record.owner)}>{actorLabel(t, host, record.owner)}</option>
          {/if}
          {#each host.owners as owner (ownerKey(owner))}
            <option value={ownerKey(owner)}>{owner.label}</option>
          {/each}
        </Select>
      </FormGroup>
      <Button type="button" variant="secondary" disabled={busy || ownerChoice === ownerKey(record.owner)} onclick={assign}>
        {t(Q['projects.questions.assign'])}
      </Button>
    </div>
  {/if}

  {#if pending && allowed('dismiss')}
    <Disclosure title={t(Q['projects.questions.dismiss_heading'])}>
      <Form onsubmit={dismiss}>
        <FormGroup id={`dismiss-${uid}`} label={t(Q['projects.questions.dismiss_note'])} required>
          <Input bind:value={note} maxlength={4000} required disabled={busy} />
        </FormGroup>
        <div>
          <Button type="submit" variant="secondary" disabled={busy || !note.trim()}>
            {t(Q['projects.questions.dismiss'])}
          </Button>
        </div>
      </Form>
    </Disclosure>
  {/if}

  {#if allowed('history')}
    <Disclosure
      title={t(Q['projects.questions.history'])}
      bind:open={historyOpen}
      onopenchange={(next) => {
        historyOpen = next;
        if (next && !history) void loadHistory();
      }}
    >
      {#if history?.length}
        <ol class="smrt-project-question__history">
          {#each history as entry, index (index)}
            <li>
              <strong>{historyLabel(t, entry.action)}</strong>
              <span>{actorLabel(t, host, entry.actor)}</span>
              {#if entry.at}<time datetime={entry.at}>{formatWhen(entry.at, i18n.locale)}</time>{/if}
              {#if entry.value && entry.action === 'answered'}<p>{entry.value}</p>{/if}
              {#if entry.note}<p>{entry.note}</p>{/if}
              {#if entry.media}
                <ProjectQuestionMediaPreview media={entry.media} question={record} {host} />
              {/if}
            </li>
          {/each}
        </ol>
      {:else if history}
        <p>{t(Q['projects.questions.history_empty'])}</p>
      {/if}
    </Disclosure>
  {/if}
</article>

<style>
@layer smrt.reset, smrt.structure, smrt.theme;
@layer smrt.structure {
  .smrt-project-question__root {
    display: grid;
    gap: var(--smrt-spacing-3);
    min-width: 0;
    overflow-wrap: anywhere;
  }
  header {
    display: flex;
    gap: var(--smrt-spacing-3);
    justify-content: space-between;
    align-items: start;
  }
  .smrt-project-question__prompt, p {
    margin: 0;
  }
  .smrt-project-question__prompt, .smrt-project-question__recorded p, .smrt-project-question__waiting p, .smrt-project-question__history p {
    white-space: pre-wrap;
  }
  .smrt-project-question__meta, .smrt-project-question__context {
    display: flex;
    flex-wrap: wrap;
    gap: var(--smrt-spacing-3);
  }
  .smrt-project-question__context {
    margin: 0;
    padding: 0;
    list-style: none;
  }
  .smrt-project-question__waiting, .smrt-project-question__recorded, .smrt-project-question__choice {
    display: grid;
    gap: var(--smrt-spacing-2);
    justify-items: start;
  }
  .smrt-project-question__root :global(form) {
    display: grid;
    gap: var(--smrt-spacing-3);
  }
  .smrt-project-question__assign {
    display: flex;
    flex-wrap: wrap;
    gap: var(--smrt-spacing-3);
    align-items: end;
  }
  .smrt-project-question__history {
    display: grid;
    gap: var(--smrt-spacing-3);
    margin: 0;
    padding-inline-start: var(--smrt-spacing-5);
  }
  .smrt-project-question__history strong, .smrt-project-question__history span {
    margin-inline-end: var(--smrt-spacing-2);
  }
}
@layer smrt.theme {
  .smrt-project-question__prompt {
    font: var(--smrt-typography-title-medium-font);
  }
  .smrt-project-question__meta, small, time {
    color: var(--smrt-color-on-surface-variant);
    font-size: var(--smrt-typography-body-small-size);
  }
}
</style>
