<!--
  ProjectQuestionReviewModal: pending questions one at a time. Loads with
  `list`; the card performs the actions. Skip only moves through this pass.
-->
<script lang="ts">
import { Alert, Modal } from '@happyvertical/smrt-ui/feedback';
import { useI18n } from '@happyvertical/smrt-ui/i18n';
import { Button } from '@happyvertical/smrt-ui/ui';
import { untrack } from 'svelte';
import { effectUnfinished, errorCode } from './actions.js';
import { useProjectQuestionsHost } from './host.js';
import ProjectQuestionCard from './ProjectQuestionCard.svelte';
import { errorLabel } from './presentation.js';
import {
  buildReviewDeck,
  isEditableReviewTarget,
  isPendingQuestion,
} from './review-session.js';
import { Q } from './strings.js';
import type {
  ProjectQuestionListInput,
  ProjectQuestionOperationName,
  ProjectQuestionRecord,
  ProjectQuestionsHost,
} from './types.js';

export interface Props {
  /** Whether the review is showing (bindable). */
  open?: boolean;
  /** Overrides the context set by `setProjectQuestionsHost`. */
  host?: ProjectQuestionsHost;
  /** Which questions to review. Default: pending, up to 50. */
  query?: ProjectQuestionListInput;
  /** Dialog title; default "Review questions". */
  title?: string;
  /** Called when the person closes the review. */
  onclose?: () => void;
  /** Called after any change, so the screen behind can refresh. */
  onchange?: (
    question: ProjectQuestionRecord,
    operation: ProjectQuestionOperationName,
  ) => void;
}

let {
  open = $bindable(false),
  host: hostProp,
  query,
  title,
  onclose,
  onchange,
}: Props = $props();

const { t } = useI18n();
const resolveHost = useProjectQuestionsHost(() => hostProp);

let items = $state<ProjectQuestionRecord[]>([]);
let resolved = $state(new Set<string>());
let skipped = $state(new Set<string>());
let loading = $state(false);
let failure = $state('');
let sequence = 0;

const deck = $derived(buildReviewDeck(items, resolved, skipped));
const current = $derived(deck.active[0] ?? null);
const total = $derived(items.length);
const position = $derived(total - deck.active.length + 1);
// Answered, but its follow-up needs attention: stay until the person moves on.
const held = $derived(!!current && !isPendingQuestion(current));

async function load() {
  const host = resolveHost();
  if (!host) return;
  const mine = ++sequence;
  loading = true;
  failure = '';
  try {
    const result = await host.client.list(query ?? { status: 'pending' });
    if (mine !== sequence) return;
    items = result.items;
    resolved = new Set();
    skipped = new Set();
  } catch (error) {
    if (mine === sequence) failure = errorCode(error);
  } finally {
    if (mine === sequence) loading = false;
  }
}

// A session starts each time the modal opens; prop changes do not restart it.
$effect(() => {
  if (!open) return;
  untrack(() => {
    items = [];
    void load();
  });
});

function leave(id: string) {
  resolved = new Set(resolved).add(id);
}

function skip() {
  if (!current) return;
  if (held) leave(current.id);
  else skipped = new Set(skipped).add(current.id);
}

function changed(
  question: ProjectQuestionRecord,
  operation: ProjectQuestionOperationName,
) {
  items = items.map((item) => (item.id === question.id ? question : item));
  onchange?.(question, operation);
  if (!isPendingQuestion(question) && !effectUnfinished(question))
    leave(question.id);
}

function close() {
  sequence++;
  open = false;
  onclose?.();
}

function onkeydown(event: KeyboardEvent) {
  if (!open || event.repeat || !current) return;
  if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
  if (isEditableReviewTarget(event.target)) return;
  if (event.key.toLowerCase() !== 's') return;
  event.preventDefault();
  skip();
}
</script>

<svelte:window {onkeydown} />

{#if open}
  <Modal {open} size="lg" closeOnBackdrop={false} title={title ?? t(Q['projects.questions.review_title'])} onClose={close}>
    <div class="smrt-project-question-review__root">
      {#if failure}
        <Alert variant="error">
          <span>{errorLabel(t, failure)}</span>
          <Button type="button" variant="secondary" size="sm" onclick={load}>
            {t(Q['projects.questions.retry_load'])}
          </Button>
        </Alert>
      {:else if !resolveHost()}
        <p role="alert">{t(Q['projects.questions.not_configured'])}</p>
      {:else if loading}
        <p role="status">{t(Q['projects.questions.loading'])}</p>
      {:else if current}
        <div class="smrt-project-question-review__bar">
          <p aria-live="polite">
            {t(Q['projects.questions.review_progress'], { position, total, skipped: deck.skipped.length })}
          </p>
          <Button type="button" variant="ghost" onclick={skip}>
            {t(held ? Q['projects.questions.review_next'] : Q['projects.questions.review_skip'])}
          </Button>
        </div>
        {#key current.id}
          <ProjectQuestionCard question={current} host={resolveHost()} onchange={changed} />
        {/key}
        <p class="smrt-project-question-review__hint">{t(Q['projects.questions.review_shortcut'])}</p>
      {:else}
        <h3>{t(deck.skipped.length ? Q['projects.questions.review_end'] : Q['projects.questions.review_done'])}</h3>
        <p>
          {deck.skipped.length
            ? t(
                deck.skipped.length === 1
                  ? Q['projects.questions.review_skipped_count_one']
                  : Q['projects.questions.review_skipped_count_other'],
                { count: deck.skipped.length },
              )
            : t(Q['projects.questions.review_done_description'])}
        </p>
        <div class="smrt-project-question-review__actions">
          {#if deck.skipped.length}
            <Button type="button" onclick={() => (skipped = new Set())}>
              {t(Q['projects.questions.review_skipped'])}
            </Button>
          {/if}
          <Button type="button" variant="secondary" onclick={load}>{t(Q['projects.questions.review_more'])}</Button>
          <Button type="button" variant="ghost" onclick={close}>{t(Q['projects.questions.review_close'])}</Button>
        </div>
      {/if}
    </div>
  </Modal>
{/if}

<style>
@layer smrt.reset, smrt.structure, smrt.theme;
@layer smrt.structure {
  .smrt-project-question-review__root {
    display: grid;
    gap: var(--smrt-spacing-4);
    width: min(40rem, 100%);
    max-height: 70vh;
    overflow-y: auto;
  }
  p, h3 {
    margin: 0;
  }
  .smrt-project-question-review__bar, .smrt-project-question-review__actions {
    display: flex;
    flex-wrap: wrap;
    gap: var(--smrt-spacing-3);
    align-items: center;
  }
  .smrt-project-question-review__bar {
    justify-content: space-between;
  }
}
@layer smrt.theme {
  .smrt-project-question-review__hint, .smrt-project-question-review__bar p {
    color: var(--smrt-color-on-surface-variant);
    font-size: var(--smrt-typography-body-small-size);
  }
}
</style>
