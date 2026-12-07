/**
 * `@happyvertical/smrt-projects/svelte/questions`: the question and waiting
 * list screens over an injected client. Importing it registers no models.
 *
 * @packageDocumentation
 */
import type { ComponentProps } from 'svelte';
import ProjectQuestionCard from './ProjectQuestionCard.svelte';
import ProjectQuestionMediaPreview from './ProjectQuestionMediaPreview.svelte';
import ProjectQuestionReviewModal from './ProjectQuestionReviewModal.svelte';
import ProjectQuestionStepper from './ProjectQuestionStepper.svelte';
import ProjectWaitingList from './ProjectWaitingList.svelte';

export {
  ProjectQuestionCard,
  ProjectQuestionMediaPreview,
  ProjectQuestionReviewModal,
  ProjectQuestionStepper,
  ProjectWaitingList,
};

export type ProjectQuestionCardProps = ComponentProps<
  typeof ProjectQuestionCard
>;
export type ProjectQuestionMediaPreviewProps = ComponentProps<
  typeof ProjectQuestionMediaPreview
>;
export type ProjectQuestionReviewModalProps = ComponentProps<
  typeof ProjectQuestionReviewModal
>;
export type ProjectQuestionStepperProps = ComponentProps<
  typeof ProjectQuestionStepper
>;
export type ProjectWaitingListProps = ComponentProps<typeof ProjectWaitingList>;

export {
  createProjectQuestionsRestClient,
  PROJECT_QUESTION_CLIENT_ROUTES,
  ProjectQuestionsClientError,
  type ProjectQuestionsClientErrorCode,
  type ProjectQuestionsRestClientOptions,
} from './client.js';
export { setProjectQuestionsHost, useProjectQuestionsHost } from './host.js';
export { safeQuestionHref, safeQuestionMediaUrl } from './safe-url.js';
export type * from './types.js';
