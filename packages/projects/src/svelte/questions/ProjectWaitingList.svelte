<!--
  ProjectWaitingList: every pending decision raised with a recommendation, in
  the server's order (urgency, then oldest), with one-click acceptance. Loads
  with `list`; the button calls `answer`.
-->
<script lang="ts">
import { CurrencyDisplay } from '@happyvertical/smrt-ui/display';
import { Alert } from '@happyvertical/smrt-ui/feedback';
import { useI18n } from '@happyvertical/smrt-ui/i18n';
import { EmptyState } from '@happyvertical/smrt-ui/layout';
import { Badge, Button, Card } from '@happyvertical/smrt-ui/ui';
import { untrack } from 'svelte';
import {
  createAnswerKeys,
  createPageWriteGuard,
  effectUnfinished,
  errorCode,
  recommendedOption,
} from './actions.js';
import { externalQuestionChanges } from './changes.svelte.js';
import { useProjectQuestionsHost } from './host.js';
import ProjectQuestionCard from './ProjectQuestionCard.svelte';
import ProjectQuestionReviewModal from './ProjectQuestionReviewModal.svelte';
import ProjectQuestionTools from './ProjectQuestionTools.svelte';
import { errorLabel, urgencyLabel, urgencyVariant } from './presentation.js';
import { isPendingQuestion } from './review-session.js';
import { safeQuestionHref } from './safe-url.js';
import { Q } from './strings.js';
import type {
  ProjectQuestionListInput,
  ProjectQuestionOperationName,
  ProjectQuestionRecord,
  ProjectQuestionsHost,
} from './types.js';

export interface Props {
  /** Overrides the context set by `setProjectQuestionsHost`. */
  host?: ProjectQuestionsHost;
  /** Narrow the list to one record or owner. */
  target?: ProjectQuestionListInput['target'];
  /** Narrow the list to one owner. */
  owner?: ProjectQuestionListInput['owner'];
  /** Items per page, at most 200. */
  pageSize?: number;
  /** Heading level of the list title. */
  headingLevel?: 1 | 2 | 3;
}

const {
  host: hostProp,
  target,
  owner,
  pageSize = 25,
  headingLevel = 2,
}: Props = $props();

const { t } = useI18n();
const resolveHost = useProjectQuestionsHost(() => hostProp);
const host = $derived(resolveHost());
const answerKey = createAnswerKeys();

const query = $derived<ProjectQuestionListInput>({
  status: 'pending',
  waitingOnly: true,
  ...(target ? { target } : {}),
  ...(owner ? { owner } : {}),
});

let items = $state<ProjectQuestionRecord[]>([]);
let total = $state(0);
let loading = $state(true);
let failure = $state('');
let busy = $state('');
let itemFailure = $state<{ id: string; code: string } | null>(null);
let expanded = $state(new Set<string>());
let reviewing = $state(false);
let sequence = 0;
let paging = false;
const pageWrites = createPageWriteGuard(
  () => {
    if (!paging) return false;
    sequence += 1;
    paging = false;
    return true;
  },
  () => void load(true),
);

async function load(more = false) {
  if (more && pageWrites.deferIfWriting()) return;
  if (!more) pageWrites.reset();
  const active = host;
  if (!active) {
    loading = false;
    return;
  }
  const mine = ++sequence;
  paging = more;
  failure = '';
  const size = Math.min(Math.max(pageSize, 1), 200);
  try {
    const result = await active.client.list({
      ...query,
      limit: more ? size : Math.min(Math.max(items.length, size), 200),
      offset: more ? items.filter(matches).length : 0,
    });
    if (mine !== sequence) return;
    const known = new Set(items.map((item) => item.id));
    items = more
      ? [...items, ...result.items.filter((item) => !known.has(item.id))]
      : result.items;
    total = result.total;
  } catch (error) {
    if (mine === sequence) failure = errorCode(error);
  } finally {
    if (mine === sequence) {
      paging = false;
      loading = false;
    }
  }
}

$effect(() => {
  host?.client;
  JSON.stringify(query);
  untrack(() => {
    items = [];
    loading = true;
    void load();
  });
});

let seen = externalQuestionChanges.revision;
$effect(() => {
  const next = externalQuestionChanges.revision;
  if (next === seen) return;
  seen = next;
  untrack(() => void load());
});

function matches(item: ProjectQuestionRecord): boolean {
  return (
    isPendingQuestion(item) &&
    (!owner || (item.owner?.type === owner.type && item.owner?.id === owner.id))
  );
}

function changed(question: ProjectQuestionRecord) {
  const known = items.find((item) => item.id === question.id);
  if (!known) return;
  total += Number(matches(question)) - Number(matches(known));
  // A settled question leaves; one whose follow-up failed stays to be retried.
  if (matches(question) || effectUnfinished(question)) {
    items = items.map((item) => (item.id === question.id ? question : item));
    if (effectUnfinished(question))
      expanded = new Set(expanded).add(question.id);
  } else {
    items = items.filter((item) => item.id !== question.id);
    if (!items.length && total) void load();
  }
}

async function accept(question: ProjectQuestionRecord, optionId: string) {
  const active = host;
  if (!active || busy) return;
  busy = question.id;
  itemFailure = null;
  pageWrites.writing(true);
  const command = {
    questionId: question.id,
    expectedRevision: question.revision,
    selectedOptionId: optionId,
  };
  try {
    const result = await active.client.answer({
      ...command,
      requestKey: answerKey(command),
    });
    active.onchange?.(result.question, 'answer');
    changed(result.question);
  } catch (error) {
    const code = errorCode(error);
    itemFailure = { id: question.id, code };
    // Someone else moved it: show what is there now before another click.
    if (code === 'conflict' || code === 'not_found') await load();
  } finally {
    busy = '';
    pageWrites.writing(false);
  }
}

function toggle(id: string) {
  const next = new Set(expanded);
  if (!next.delete(id)) next.add(id);
  expanded = next;
}
</script>

<section class="smrt-project-waiting__root" data-smrt-component="ProjectWaitingList">
  <header>
    <svelte:element this={`h${headingLevel}`}>{t(Q['projects.questions.waiting_title'])}</svelte:element>
    {#if total}
      <span aria-live="polite">
        {t(
          total === 1
            ? Q['projects.questions.waiting_count_one']
            : Q['projects.questions.waiting_count_other'],
          { count: total },
        )}
      </span>
      <Button type="button" variant="secondary" size="sm" onclick={() => (reviewing = true)}>
        {t(Q['projects.questions.review_one_at_a_time'])}
      </Button>
    {/if}
  </header>

  {#if itemFailure && !items.some((item) => item.id === itemFailure?.id)}
    <Alert variant="warning">{errorLabel(t, itemFailure.code)}</Alert>
  {/if}

  {#if !host}
    <p role="alert">{t(Q['projects.questions.not_configured'])}</p>
  {:else if loading}
    <p role="status">{t(Q['projects.questions.loading'])}</p>
  {:else if failure}
    <Alert variant="error">
      <span>{errorLabel(t, failure)}</span>
      <Button type="button" variant="secondary" size="sm" onclick={() => load()}>
        {t(Q['projects.questions.retry_load'])}
      </Button>
    </Alert>
  {:else if !items.length}
    <EmptyState
      icon="inbox"
      title={t(Q['projects.questions.waiting_empty'])}
      description={t(Q['projects.questions.waiting_empty_description'])}
    />
  {:else}
    <ul>
      {#each items as item (item.id)}
        {@const recommended = recommendedOption(item)}
        {@const about = host.describeTarget?.(item.target)}
        {@const aboutHref = safeQuestionHref(about?.href)}
        {@const link = safeQuestionHref(item.waiting?.link)}
        <li data-question-id={item.id} data-urgency={item.waiting?.urgency}>
          <Card>
            <div class="smrt-project-waiting__item">
              <p class="smrt-project-waiting__meta">
                {#if item.waiting}
                  <Badge variant={urgencyVariant(item.waiting.urgency)} size="sm">
                    {urgencyLabel(t, item.waiting.urgency)}
                  </Badge>
                {/if}
                {#if about}
                  {#if aboutHref}<a href={aboutHref}>{about.label}</a>{:else}<span>{about.label}</span>{/if}
                {/if}
                {#if item.waiting?.spend}
                  <span>
                    {t(item.waiting.spend.recurring ? Q['projects.questions.spend_recurring'] : Q['projects.questions.spend_once'])}:
                    <CurrencyDisplay amount={item.waiting.spend.amountMinor} currency={item.waiting.spend.currency} />
                  </span>
                  <span>{t(Q['projects.questions.spend_unblocks'], { unblocks: item.waiting.spend.unblocks })}</span>
                {/if}
              </p>

              {#if !expanded.has(item.id)}
                <p class="smrt-project-waiting__prompt">{item.prompt}</p>
                {#if item.waiting}
                  <p>{item.waiting.brief}</p>
                  <p><strong>{t(Q['projects.questions.recommendation'])}</strong> {item.waiting.recommendation}</p>
                {/if}
                {#if link}
                  <a href={link} target={link.startsWith('/') ? undefined : '_blank'} rel="noopener noreferrer">
                    {t(Q['projects.questions.open_link'])}
                  </a>
                {/if}
              {/if}

              {#if itemFailure?.id === item.id}
                <Alert variant={itemFailure.code === 'conflict' ? 'warning' : 'error'}>
                  {errorLabel(t, itemFailure.code)}
                </Alert>
              {/if}

              <div class="smrt-project-waiting__actions">
                {#if !expanded.has(item.id) && item.status === 'open' && recommended && (host.can?.('answer', item) ?? true)}
                  <Button type="button" disabled={!!busy} onclick={() => accept(item, recommended.id)}>
                    {t(Q['projects.questions.accept_recommendation'], { label: recommended.label })}
                  </Button>
                {/if}
                <Button type="button" variant="ghost" aria-expanded={expanded.has(item.id)} onclick={() => toggle(item.id)}>
                  {t(expanded.has(item.id) ? Q['projects.questions.hide_details'] : Q['projects.questions.show_details'])}
                </Button>
              </div>

              {#if expanded.has(item.id)}
                <ProjectQuestionCard question={item} {host} onchange={changed} onwriting={pageWrites.writing} />
              {/if}
            </div>
          </Card>
        </li>
      {/each}
    </ul>
    {#if items.filter(matches).length < total}
      <div>
        <Button type="button" variant="secondary" onclick={() => load(true)}>
          {t(Q['projects.questions.load_more'])}
        </Button>
      </div>
    {/if}
  {/if}

  <ProjectQuestionReviewModal bind:open={reviewing} {host} {query} onclose={() => load()} />
  <ProjectQuestionTools host={hostProp} />
</section>

<style>
@layer smrt.reset, smrt.structure, smrt.theme;
@layer smrt.structure {
  .smrt-project-waiting__root, .smrt-project-waiting__item {
    display: grid;
    gap: var(--smrt-spacing-3);
    min-width: 0;
    overflow-wrap: anywhere;
  }
  header, .smrt-project-waiting__meta, .smrt-project-waiting__actions {
    display: flex;
    flex-wrap: wrap;
    gap: var(--smrt-spacing-3);
    align-items: center;
  }
  header :is(h1, h2, h3), p {
    margin: 0;
  }
  ul {
    display: grid;
    gap: var(--smrt-spacing-3);
    margin: 0;
    padding: 0;
    list-style: none;
  }
}
@layer smrt.theme {
  .smrt-project-waiting__prompt {
    font: var(--smrt-typography-title-medium-font);
  }
  header span, .smrt-project-waiting__meta {
    color: var(--smrt-color-on-surface-variant);
    font-size: var(--smrt-typography-body-small-size);
  }
}
</style>
