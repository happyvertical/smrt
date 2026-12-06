/** Presentation metadata is kept on an in-process Error and is never serialized. */
const FEEDBACK = Symbol.for('@happyvertical/smrt-messages:feedback');

export type MessagingFieldGroup = 'configuration' | 'credentials' | 'endpoint';
export type MessagingFieldIssue =
  | 'required'
  | 'number'
  | 'boolean'
  | 'string'
  | 'option';
type FeedbackKey = `messages.feedback.${string}`;

type FeedbackPresentation =
  | { kind: 'template'; key: FeedbackKey; variables?: Record<string, string> }
  | { kind: 'unknown-field'; group: MessagingFieldGroup; fieldId: string }
  | {
      kind: 'field';
      group: MessagingFieldGroup;
      issue: MessagingFieldIssue;
      field: { id: string; label: string; labelKey?: string };
    };

/** The non-enumerable mark survives package copies in the same runtime. */
export function markMessagingFeedback<T extends Error>(
  error: T,
  presentation: FeedbackPresentation,
): T {
  Object.defineProperty(error, FEEDBACK, { value: presentation });
  return error;
}

export function messagingRefusal(
  key: FeedbackKey,
  message: string,
  variables?: Record<string, string>,
): Error {
  return markMessagingFeedback(new Error(message), {
    kind: 'template',
    key,
    variables,
  });
}

export function messagingFeedbackPresentation(
  error: Error,
): FeedbackPresentation | undefined {
  return Object.getOwnPropertyDescriptor(error, FEEDBACK)?.value as
    | FeedbackPresentation
    | undefined;
}
