<!--
  ProjectQuestionList: the questions page. Every question by status, so an
  answered or dismissed one can be found and reopened. Loads with `list`; the
  card performs the actions.
-->
<script lang="ts">
import { Alert } from '@happyvertical/smrt-ui/feedback';
import { Select } from '@happyvertical/smrt-ui/forms';
import { useI18n } from '@happyvertical/smrt-ui/i18n';
import { EmptyState } from '@happyvertical/smrt-ui/layout';
import { Button, Card } from '@happyvertical/smrt-ui/ui';
import { untrack } from 'svelte';
import { createPageWriteGuard, errorCode } from './actions.js';
import { externalQuestionChanges } from './changes.svelte.js';
import { useProjectQuestionsHost } from './host.js';
import ProjectQuestionCard from './ProjectQuestionCard.svelte';
import ProjectQuestionReviewModal from './ProjectQuestionReviewModal.svelte';
import ProjectQuestionTools from './ProjectQuestionTools.svelte';
import { errorLabel } from './presentation.js';
import { isPendingQuestion } from './review-session.js';
import { Q } from './strings.js';
import type {
  ProjectQuestionListInput,
  ProjectQuestionRecord,
  ProjectQuestionsHost,
} from './types.js';

export interface Props {
  /** Overrides the context set by `setProjectQuestionsHost`. */
  host?: ProjectQuestionsHost;
  /** Narrow the list to one record. */
  target?: ProjectQuestionListInput['target'];
  /** Narrow the list to one owner. */
  owner?: ProjectQuestionListInput['owner'];
  /** Items per page, at most 200. */
  pageSize?: number;
  /** Heading level of the page title. */
  headingLevel?: 1 | 2 | 3;
}

const {
  host: hostProp,
  target,
  owner,
  pageSize = 25,
  headingLevel = 1,
}: Props = $props();

const { t } = useI18n();
const resolveHost = useProjectQuestionsHost(() => hostProp);
const host = $derived(resolveHost());

type Filter = 'pending' | 'answered' | 'dismissed' | 'all';
const FILTERS: Filter[] = ['pending', 'answered', 'dismissed', 'all'];
let status = $state<Filter>('pending');
const query = $derived<ProjectQuestionListInput>({
  status,
  ...(target ? { target } : {}),
  ...(owner ? { owner } : {}),
});

let items = $state<ProjectQuestionRecord[]>([]);
let total = $state(0);
let loading = $state(true);
let failure = $state('');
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

/** Whether the server still returns this item under the current filter. */
function matches(item: ProjectQuestionRecord): boolean {
  if (owner && (item.owner?.type !== owner.type || item.owner?.id !== owner.id))
    return false;
  if (status === 'all') return true;
  return status === 'pending'
    ? isPendingQuestion(item)
    : item.status === status;
}

// A changed question stays where it is until the next load, so the person sees
// the result and can undo it.
function changed(question: ProjectQuestionRecord) {
  const known = items.find((item) => item.id === question.id);
  if (known) total += Number(matches(question)) - Number(matches(known));
  items = items.map((item) => (item.id === question.id ? question : item));
}
</script>

<section class="smrt-project-question-list__root" data-smrt-component="ProjectQuestionList">
  <header>
    <svelte:element this={`h${headingLevel}`}>{t(Q['projects.questions.list_title'])}</svelte:element>
    <div class="smrt-project-question-list__filter">
      <Select bind:value={status} aria-label={t(Q['projects.questions.list_filter'])} interaction={false}>
        {#each FILTERS as value (value)}
          <option {value}>{t(Q[`projects.questions.list_filter_${value}`])}</option>
        {/each}
      </Select>
    </div>
    {#if status === 'pending' && items.length}
      <Button type="button" variant="secondary" size="sm" onclick={() => (reviewing = true)}>
        {t(Q['projects.questions.review_one_at_a_time'])}
      </Button>
    {/if}
  </header>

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
    <EmptyState icon="inbox" title={t(Q['projects.questions.list_empty'])} />
  {:else}
    <ul>
      {#each items as item (item.id)}
        <li data-question-id={item.id}>
          <Card>
            <ProjectQuestionCard question={item} {host} headingLevel={headingLevel === 1 ? 2 : headingLevel === 2 ? 3 : 4} onchange={changed} onwriting={pageWrites.writing} />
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
  .smrt-project-question-list__root {
    display: grid;
    gap: var(--smrt-spacing-3);
    min-width: 0;
    overflow-wrap: anywhere;
  }
  header {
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
</style>
