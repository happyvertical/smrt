/**
 * The counts behind the `projects.questions` recipe's navigation badges,
 * answered by the `count` operation. Pass the result to `CookbookApp badges`
 * and call `refresh` from the host's `onchange`.
 */
import type { ProjectQuestionsClient } from './types.js';

/** The count ids the recipe declares on its entries. */
export const PROJECT_QUESTION_BADGE_COUNTS = Object.freeze({
  questions: 'projects.questions.pending',
  waiting: 'projects.questions.waiting',
});

export interface ProjectQuestionBadgeSource {
  load(ids: string[]): Promise<Record<string, number>>;
  subscribe(listener: () => void): () => void;
  /** Ask the shell to count again. */
  refresh(): void;
}

export function createProjectQuestionBadgeSource(
  client: () => ProjectQuestionsClient,
): ProjectQuestionBadgeSource {
  const listeners = new Set<() => void>();
  return {
    async load(ids): Promise<Record<string, number>> {
      const { questions, waiting } = PROJECT_QUESTION_BADGE_COUNTS;
      if (!ids.includes(questions) && !ids.includes(waiting)) return {};
      const counts = await client().count();
      return { [questions]: counts.questions, [waiting]: counts.waiting };
    },
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    refresh() {
      for (const listener of listeners) listener();
    },
  };
}
