<script lang="ts">
import {
  AttentionCount,
  AttentionItemCard,
  AttentionQueue,
} from '@happyvertical/smrt-attention/svelte';
import { Alert } from '@happyvertical/smrt-ui/feedback';
import { useI18n } from '@happyvertical/smrt-ui/i18n';
import { EmptyState, PageHeader } from '@happyvertical/smrt-ui/layout';
import { Button, Card } from '@happyvertical/smrt-ui/ui';
import { enhance, type SubmitFunction } from '$app/forms';
import QuestionCard from '../../lib/components/QuestionCard.svelte';
import { M } from '../../lib/i18n/cookbook.js';
import type { PageProps } from './$types';

let { data, form }: PageProps = $props();
const { t } = useI18n();

const questions = $derived(
  data.items.flatMap((entry) => entry.data.question ?? []),
);
// Questions past the page's bound still count.
const hidden = $derived(Math.max(data.openTotal - questions.length, 0));

// What the last action did, for the question it was about.
const DONE_KEYS = {
  answered: 'cookbook.waiting.done_answered',
  dismissed: 'cookbook.waiting.done_dismissed',
  reopened: 'cookbook.waiting.done_reopened',
} as const;
const done = $derived(
  form &&
    'done' in form &&
    typeof form.done === 'string' &&
    form.done in DONE_KEYS
    ? (form.done as keyof typeof DONE_KEYS)
    : null,
);
const outcome = $derived(
  form && done
    ? { id: form.id, tone: 'ok' as const, text: t(M[DONE_KEYS[done]]) }
    : form && 'code' in form
      ? {
          id: form.id,
          tone: 'warn' as const,
          text: t(
            form.code === 'stale'
              ? M['cookbook.waiting.stale']
              : form.code === 'invalid'
                ? M['cookbook.waiting.invalid']
                : M['cookbook.waiting.failed'],
          ),
        }
      : null,
);
// An answered row leaves the queue: its outcome is said above the list.
const orphaned = $derived(
  outcome &&
    !questions.some((item) => item.id === outcome.id) &&
    !(
      outcome.tone === 'warn' &&
      data.history.some((item) => item.id === outcome.id)
    )
    ? outcome.text
    : '',
);

let busy = $state('');
let dismissing = $state(false);

/** One request at a time: a second press while one is being saved is ignored. */
const send =
  (id: string): SubmitFunction =>
  ({ cancel, submitter }) => {
    if (busy) {
      cancel();
      return;
    }
    busy = id;
    dismissing = Boolean(submitter?.getAttribute('formaction'));
    return async ({ update }) => {
      try {
        await update();
      } finally {
        busy = '';
      }
    };
  };
</script>

<svelte:head><title>{t(M['cookbook.attention.title'])}</title></svelte:head>

<main class="cookbook-attention" data-testid="attention-page">
  <PageHeader title={t(M['cookbook.attention.title'])} subtitle={t(M['cookbook.attention.summary'])}>
    {#snippet actions()}
      {#if data.items.length > 0}
        <span class="cookbook-attention__count"><AttentionCount count={data.items.length + hidden} /></span>
      {/if}
    {/snippet}
  </PageHeader>

  <p class="cookbook-attention__status" role="status" aria-live="polite" data-testid="attention-status">{orphaned}</p>

  {#if data.unavailable.length > 0}
    <div data-testid="attention-unavailable">
      <Alert variant="warning">{t(M['cookbook.attention.unavailable'])}</Alert>
    </div>
  {/if}

  {#if data.items.length > 0 || data.unavailable.length === 0}
    <AttentionQueue items={data.items} label={t(M['cookbook.attention.list_label'])}>
      {#snippet item(entry)}
        {#if entry.data.question}
          <div class="cookbook-attention__card" id={`question-${entry.data.question.id}`}>
            <QuestionCard
              item={entry.data.question}
              {busy}
              {dismissing}
              submit={send(entry.data.question.id)}
              outcome={outcome?.id === entry.data.question.id ? outcome : null}
            />
          </div>
        {:else}
          <div class="cookbook-attention__card">
            <AttentionItemCard
              item={entry.data.kind === 'document'
                ? { ...entry, title: t(M['cookbook.attention.document_title']) }
                : entry}
            >
              <p class="cookbook-attention__kind">
                {entry.data.kind === 'approval'
                  ? t(M['cookbook.attention.kind_approval'])
                  : entry.data.kind === 'document'
                    ? t(M['cookbook.attention.kind_document'])
                    : t(M['cookbook.attention.kind_change'])}
              </p>
            </AttentionItemCard>
          </div>
        {/if}
      {/snippet}
      {#snippet empty()}
        <div data-testid="attention-empty">
          <Card padding="none">
            <EmptyState size="sm" title={t(M['cookbook.attention.empty'])} description={t(M['cookbook.attention.empty_hint'])} />
          </Card>
        </div>
      {/snippet}
    </AttentionQueue>
  {/if}

  {#if hidden > 0}
    <p class="cookbook-attention__note" role="status" data-testid="waiting-more">
      {t(M['cookbook.waiting.more'], { shown: questions.length, total: data.openTotal })}
    </p>
  {/if}

  {#if data.historyTotal > 0}
    <details class="cookbook-attention__history" open={data.history.length > 20} data-testid="attention-answered">
      <summary>{t(M['cookbook.attention.answered_title'], { count: data.historyTotal })}</summary>
      <ul>
        {#each data.history as item (item.id)}
          <li class="cookbook-attention__card cookbook-attention__done" id={`question-${item.id}`} data-question-id={item.id} data-status={item.status}>
            <div>
              <p class="cookbook-attention__done-question">{item.prompt}</p>
              <p class="cookbook-attention__kind">
                {item.status === 'dismissed'
                  ? t(M['cookbook.waiting.status_dismissed'])
                  : t(M['cookbook.waiting.your_answer'], { answer: item.answer })}
              </p>
              {#if outcome && outcome.id === item.id && outcome.tone === 'warn'}
                <Alert variant="error">{outcome.text}</Alert>
              {/if}
            </div>
            <form method="POST" action="?/reopen" use:enhance={send(item.id)}>
              <input type="hidden" name="id" value={item.id} />
              <input type="hidden" name="revision" value={item.revision} />
              <Button type="submit" variant="secondary" size="sm" loading={busy === item.id} disabled={busy !== ''}>{t(M['cookbook.waiting.reopen'])}</Button>
            </form>
          </li>
        {/each}
      </ul>
      {#if data.history.length < data.historyTotal}
        <p><a href={`?answered=${data.history.length + 20}`} data-sveltekit-noscroll data-sveltekit-keepfocus>{t(M['cookbook.attention.answered_more'])}</a></p>
      {/if}
    </details>
  {/if}
</main>

<style>
  @layer smrt.reset, smrt.structure, smrt.theme;

  @layer smrt.structure {
    .cookbook-attention {
      display: grid;
      align-content: start;
      gap: var(--smrt-spacing-md, 1rem);
      max-inline-size: 48rem;
      padding: var(--smrt-spacing-xl, 1.5rem);
    }
    .cookbook-attention > :global([data-smrt-component='PageHeader']) {
      margin-block-end: 0;
    }
    .cookbook-attention__kind,
    .cookbook-attention p {
      margin: 0;
    }
    .cookbook-attention__status:empty {
      /* Stays in the tree, so a later outcome is announced. */
      position: absolute;
    }
    .cookbook-attention__status:not(:empty),
    .cookbook-attention__note {
      padding: var(--smrt-spacing-sm, 0.75rem) var(--smrt-spacing-md, 1rem);
    }
    .cookbook-attention__history {
      overflow-wrap: anywhere;
    }
    .cookbook-attention__history summary {
      min-block-size: 2.75rem;
      align-content: center;
    }
    .cookbook-attention__history ul {
      display: grid;
      gap: var(--smrt-spacing-sm, 0.75rem);
      margin: 0 0 var(--smrt-spacing-sm, 0.75rem);
      padding: 0;
      list-style: none;
    }
    .cookbook-attention__done {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      justify-content: space-between;
      gap: var(--smrt-spacing-sm, 0.75rem);
    }
    .cookbook-attention__done > div {
      flex: 1 1 14rem;
      min-inline-size: 0;
    }
    .cookbook-attention__count {
      display: inline-grid;
      place-items: center;
      min-inline-size: 1.75rem;
      padding-inline: 0.4rem;
    }
    .cookbook-attention :global([data-smrt-component='AttentionQueue']) {
      display: grid;
      gap: var(--smrt-spacing-sm, 0.75rem);
      margin: 0;
      padding: 0;
      list-style: none;
    }
    .cookbook-attention :global([data-smrt-component='AttentionItemCard'] h3) {
      margin: 0;
    }
    .cookbook-attention__card {
      padding: var(--smrt-spacing-md, 1rem);
    }
    @media (max-width: 30rem) {
      .cookbook-attention {
        padding: var(--smrt-spacing-md, 1rem);
      }
    }
  }

  @layer smrt.theme {
    .cookbook-attention__status:not(:empty) {
      border: var(--smrt-hairline);
      border-inline-start: 0.25rem solid var(--smrt-app-shell-action, var(--smrt-color-primary));
      border-radius: var(--smrt-radius-md);
      background: var(--smrt-color-surface-container-high);
    }
    .cookbook-attention__note {
      border: var(--smrt-hairline);
      border-radius: var(--smrt-radius-md);
    }
    .cookbook-attention__history summary,
    .cookbook-attention__done-question {
      font-weight: 600;
    }
    .cookbook-attention__history summary {
      cursor: pointer;
    }
    .cookbook-attention__history a {
      color: var(--smrt-color-primary);
    }
    .cookbook-attention__card:target {
      border-color: var(--smrt-app-shell-action, var(--smrt-color-primary));
    }
    .cookbook-attention__kind {
      color: var(--smrt-color-on-surface-variant);
    }
    .cookbook-attention__count {
      border-radius: var(--smrt-radius-full);
      background: var(--smrt-app-shell-action, var(--smrt-color-primary));
      color: var(--smrt-color-on-primary);
      font-size: var(--smrt-typography-body-medium-size);
      vertical-align: middle;
    }
    .cookbook-attention__card {
      border: var(--smrt-hairline);
      border-radius: var(--smrt-radius-lg);
      background: var(--smrt-color-surface-container-low);
    }
    .cookbook-attention :global([data-smrt-component='AttentionItemCard'] h3) {
      font-size: var(--smrt-typography-title-medium-size);
    }
    .cookbook-attention :global([data-smrt-component='AttentionItemCard'] a) {
      color: inherit;
    }
  }
</style>
