import type { I18nStore } from '@happyvertical/smrt-ui/i18n';
import { L } from './strings.js';

type FeedbackKey = keyof typeof L;

export type ImageFeedback =
  | { kind: 'owned'; key: FeedbackKey }
  | { kind: 'raw'; text: string };

/** Carries a message key from a package-owned producer through a local catch. */
export class ImageFeedbackError extends Error {
  constructor(
    readonly key: FeedbackKey,
    message: string = key,
  ) {
    super(message);
  }
}

/** An unsuccessful HTTP response supplied no diagnostic of its own. */
class EmptyImageHttpError extends Error {}

export function errorFeedback(
  cause: unknown,
  fallback?: FeedbackKey,
): ImageFeedback {
  if (cause instanceof ImageFeedbackError)
    return { kind: 'owned', key: cause.key };
  if (cause instanceof Error && !(cause instanceof EmptyImageHttpError))
    return { kind: 'raw', text: cause.message };
  if (typeof cause === 'string') return { kind: 'raw', text: cause };
  return fallback
    ? { kind: 'owned', key: fallback }
    : { kind: 'raw', text: '' };
}

export async function imageHttpError(response: Response): Promise<Error> {
  const text = await response.text();
  if (text === '') return new EmptyImageHttpError();
  return text.trim().startsWith('<')
    ? new ImageFeedbackError(L['images.ui.server_error'])
    : new Error(text);
}

export function feedbackText(
  t: I18nStore['t'],
  feedback: ImageFeedback,
  vars?: Parameters<I18nStore['t']>[1],
): string {
  return feedback.kind === 'owned' ? t(feedback.key, vars) : feedback.text;
}
