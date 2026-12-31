// Owner questions on the Attention page: what a row needs and its link
// display.
import type { ProjectQuestionRecord } from '@happyvertical/smrt-projects/questions';

/** The host an external link goes to (punycode as the browser sees it), or ''. */
export function externalHost(link: string): string {
  if (!/^https:\/\//i.test(link)) return '';
  try {
    return new URL(link).host;
  } catch {
    return '';
  }
}

/**
 * Items raised before per-conversation roots carry a bare `assistant` or a
 * `client:<label>` with no credential id; they are labelled neutrally.
 */
export function raiserKind(root: string | undefined) {
  if (root?.startsWith('assistant:') && root.length > 'assistant:'.length)
    return 'assistant' as const;
  if (root?.startsWith('client:') && root.includes('#'))
    return 'client' as const;
  return 'earlier' as const;
}

/** What the page needs of one decision; nothing the assistant could not already say. */
export function shapeQuestion(question: ProjectQuestionRecord) {
  const waiting = question.waiting;
  const [root, ...task] = (question.askedBy?.id ?? '').split('/');
  return {
    id: question.id,
    revision: question.revision,
    status: question.status,
    prompt: question.prompt,
    options: question.options
      .filter((option) => option.id !== 'other')
      .map((option) => ({
        id: option.id,
        label: option.label,
        description: option.description ?? '',
        recommended: option.recommended === true,
      })),
    urgency: waiting?.urgency ?? 'normal',
    brief: waiting?.brief ?? '',
    recommendation: waiting?.recommendation ?? '',
    link: waiting?.link ?? '',
    linkHost: externalHost(waiting?.link ?? ''),
    spend: waiting?.spend ?? null,
    raisedBy: {
      kind: raiserKind(root),
      name:
        raiserKind(root) === 'client'
          ? root.slice('client:'.length).split('#')[0]
          : '',
      task: task.join('/'),
    },
    askedAt: question.askedAt,
    answer: question.answer,
  };
}

export type QuestionRow = ReturnType<typeof shapeQuestion>;
