<!--
  ProjectQuestionStepper: the home widget. Open questions one at a time, loaded
  with `list`; Previous and Skip only move through the loaded list. Takes its
  client from context, so it can be registered as an overview widget.
-->
<script lang="ts">
import { Alert } from '@happyvertical/smrt-ui/feedback';
import { useI18n } from '@happyvertical/smrt-ui/i18n';
import { Button } from '@happyvertical/smrt-ui/ui';
import { untrack } from 'svelte';
import { effectUnfinished, errorCode } from './actions.js';
import { externalQuestionChanges } from './changes.svelte.js';
import { useProjectQuestionsHost } from './host.js';
import ProjectQuestionCard from './ProjectQuestionCard.svelte';
import ProjectQuestionReviewModal from './ProjectQuestionReviewModal.svelte';
import ProjectQuestionTools from './ProjectQuestionTools.svelte';
import { errorLabel } from './presentation.js';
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
  /** Which questions to step through. Default: open, up to 20. */
  query?: ProjectQuestionListInput;
  /** Link to the full list (in-app path or https). */
  listHref?: string;
}

const { host: hostProp, query, listHref }: Props = $props();
const { t } = useI18n();
const resolveHost = useProjectQuestionsHost(() => hostProp);

let items = $state<ProjectQuestionRecord[]>([]);
let total = $state(0);
let currentId = $state('');
let loading = $state(true);
let failure = $state('');
let reviewing = $state(false);
let sequence = 0;
let lastIndex = 0;

// Track by id, so a reload never swaps the question under a draft answer.
const index = $derived.by(() => {
  const found = items.findIndex((item) => item.id === currentId);
  return found >= 0
    ? found
    : Math.min(lastIndex, Math.max(items.length - 1, 0));
});
const current = $derived(items[index] ?? null);
$effect(() => {
  lastIndex = index;
});

async function load() {
  const host = resolveHost();
  if (!host) {
    loading = false;
    return;
  }
  const mine = ++sequence;
  failure = '';
  try {
    const result = await host.client.list(
      query ?? { status: 'open', limit: 20 },
    );
    if (mine !== sequence) return;
    items = result.items;
    total = result.total;
  } catch (error) {
    if (mine === sequence) failure = errorCode(error);
  } finally {
    if (mine === sequence) loading = false;
  }
}

$effect(() => {
  resolveHost()?.client;
  JSON.stringify(query ?? null);
  untrack(() => void load());
});

let seen = externalQuestionChanges.revision;
$effect(() => {
  const next = externalQuestionChanges.revision;
  if (next === seen) return;
  seen = next;
  untrack(() => void load());
});

function move(step: number) {
  currentId = items[(index + step + items.length) % items.length]?.id ?? '';
}

function changed(
  question: ProjectQuestionRecord,
  operation: ProjectQuestionOperationName,
) {
  const staying = question.status === 'open' || effectUnfinished(question);
  currentId = question.id;
  items = items.map((item) => (item.id === question.id ? question : item));
  if (staying || operation === 'get') return;
  // Keep the position; the next question takes it.
  items = items.filter((item) => item.id !== question.id);
  total = Math.max(total - 1, items.length);
  currentId = '';
  if (!items.length) void load();
}
</script>

<section class="smrt-project-question-stepper__root" data-smrt-component="ProjectQuestionStepper" aria-label={t(Q['projects.questions.stepper_label'])}>
  {#if !resolveHost()}
    <p role="alert">{t(Q['projects.questions.not_configured'])}</p>
  {:else if loading}
    <p role="status">{t(Q['projects.questions.loading'])}</p>
  {:else if failure}
    <Alert variant="error">
      <span>{errorLabel(t, failure)}</span>
      <Button type="button" variant="secondary" size="sm" onclick={load}>
        {t(Q['projects.questions.retry_load'])}
      </Button>
    </Alert>
  {:else if current}
    <div class="smrt-project-question-stepper__bar">
      <span aria-live="polite">
        {t(Q['projects.questions.stepper_position'], { position: index + 1, total })}
      </span>
      <div>
        <Button type="button" variant="ghost" size="sm" disabled={items.length < 2} onclick={() => move(-1)}>
          {t(Q['projects.questions.review_previous'])}
        </Button>
        <Button type="button" variant="ghost" size="sm" disabled={items.length < 2} onclick={() => move(1)}>
          {t(Q['projects.questions.review_skip'])}
        </Button>
        <Button type="button" variant="secondary" size="sm" onclick={() => (reviewing = true)}>
          {t(Q['projects.questions.review_one_at_a_time'])}
        </Button>
      </div>
    </div>
    {#key current.id}
      <ProjectQuestionCard question={current} host={resolveHost()} onchange={changed} />
    {/key}
  {:else}
    <p>{t(Q['projects.questions.stepper_empty'])}</p>
  {/if}
  {#if safeQuestionHref(listHref)}
    <a href={safeQuestionHref(listHref)}>{t(Q['projects.questions.view_all'])}</a>
  {/if}
  <ProjectQuestionReviewModal bind:open={reviewing} host={resolveHost()} {query} onclose={load} />
  <ProjectQuestionTools host={hostProp} />
</section>

<style>
@layer smrt.reset, smrt.structure, smrt.theme;
@layer smrt.structure {
  .smrt-project-question-stepper__root {
    display: grid;
    gap: var(--smrt-spacing-3);
    min-width: 0;
  }
  p {
    margin: 0;
  }
  .smrt-project-question-stepper__bar {
    display: flex;
    flex-wrap: wrap;
    gap: var(--smrt-spacing-2);
    justify-content: space-between;
    align-items: center;
  }
}
@layer smrt.theme {
  .smrt-project-question-stepper__bar span {
    color: var(--smrt-color-on-surface-variant);
    font-size: var(--smrt-typography-body-small-size);
  }
}
</style>
