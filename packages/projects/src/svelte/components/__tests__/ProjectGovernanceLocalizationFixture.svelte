<script lang="ts">
import { type I18nStore, setI18nContext } from '@happyvertical/smrt-ui/i18n';
import { untrack } from 'svelte';
import ProjectInterview from '../../ProjectInterview.svelte';
import ProjectQuestionsAndDecisions from '../../ProjectQuestionsAndDecisions.svelte';
import type {
  ProjectQuestionAnswerInput,
  ProjectQuestionView,
} from '../../project-governance-types.js';

let {
  store,
  component,
  questions,
  onanswer,
}: {
  store: I18nStore;
  component: 'list' | 'interview';
  questions: ProjectQuestionView[];
  onanswer: (input: ProjectQuestionAnswerInput) => void;
} = $props();

setI18nContext(untrack(() => store));
</script>

{#if component === 'list'}
  <ProjectQuestionsAndDecisions {questions} {onanswer} />
{:else}
  <ProjectInterview {questions} {onanswer} />
{/if}
