/** Answering shared by the card and the waiting list. */
import { ProjectQuestionsClientError } from './client.js';
import type {
  ProjectQuestionAnswerCommand,
  ProjectQuestionOption,
  ProjectQuestionRecord,
} from './types.js';

/** The reserved free-text choice (`PROJECT_QUESTION_OTHER_OPTION_ID`). */
export const OTHER_OPTION_ID = 'other';

export function recommendedOption(
  question: ProjectQuestionRecord,
): ProjectQuestionOption | undefined {
  return question.options.find(
    (option) => option.recommended && option.id !== OTHER_OPTION_ID,
  );
}

function newKey(): string {
  return (
    globalThis.crypto?.randomUUID?.() ??
    `q-${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`
  );
}

/**
 * Gives one intended answer one request key, so sending it again after a lost
 * response replays instead of conflicting.
 */
export function createAnswerKeys() {
  const keys = new Map<string, string>();
  return (command: ProjectQuestionAnswerCommand): string => {
    const intent = JSON.stringify([
      command.questionId,
      command.expectedRevision,
      command.selectedOptionId ?? '',
      command.answer ?? '',
    ]);
    let key = keys.get(intent);
    if (!key) {
      key = newKey();
      keys.set(intent, key);
    }
    return key;
  };
}

/** An effect that still needs someone's attention. */
export function effectUnfinished(question: ProjectQuestionRecord): boolean {
  return !!question.effect && question.effect.status !== 'done';
}

export function errorCode(error: unknown): string {
  return error instanceof ProjectQuestionsClientError
    ? error.code
    : typeof (error as { code?: unknown })?.code === 'string'
      ? (error as { code: string }).code
      : 'internal';
}
