/** Pure deck and keyboard policy for the one-at-a-time review. */
import type { ProjectQuestionRecord } from './types.js';

export function isPendingQuestion(question: { status: string }): boolean {
  return question.status === 'open' || question.status === 'deferred';
}

/**
 * Questions still to look at in this pass. A resolved question leaves the deck
 * once the session records it, so one whose effect failed can stay in view.
 */
export function buildReviewDeck<T extends Pick<ProjectQuestionRecord, 'id'>>(
  questions: readonly T[],
  resolvedIds: ReadonlySet<string>,
  skippedIds: ReadonlySet<string>,
): { active: T[]; skipped: T[] } {
  const left = questions.filter((question) => !resolvedIds.has(question.id));
  return {
    active: left.filter((question) => !skippedIds.has(question.id)),
    skipped: left.filter((question) => skippedIds.has(question.id)),
  };
}

/** True when the key event comes from an editable control. */
export function isEditableReviewTarget(target: EventTarget | null): boolean {
  if (!target || typeof target !== 'object') return false;
  const element = target as {
    tagName?: string;
    isContentEditable?: boolean;
    getAttribute?: (name: string) => string | null;
  };
  const tag = (element.tagName ?? '').toUpperCase();
  if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return true;
  if (element.isContentEditable) return true;
  const role = element.getAttribute?.('role')?.toLowerCase();
  return role === 'textbox' || role === 'combobox' || role === 'searchbox';
}
