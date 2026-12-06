import { getRegisteredDefault } from '@happyvertical/smrt-ui/i18n';

/** Browser-only feedback carries its origin separately from the displayed text. */
export type FieldPolicyFeedback =
  | { kind: 'message'; key: string }
  | { kind: 'literal'; text: string };

/** Fields validation errors keep their English Error message for direct callers. */
export class FieldPolicyValidationError extends Error {
  constructor(
    readonly key: string,
    options?: ErrorOptions,
  ) {
    super(getRegisteredDefault(key) ?? key, options);
  }
}

export function fieldPolicyFeedbackFromCause(
  cause: unknown,
  fallbackKey: string,
): FieldPolicyFeedback {
  if (cause instanceof FieldPolicyValidationError) {
    return { kind: 'message', key: cause.key };
  }
  return cause instanceof Error
    ? { kind: 'literal', text: cause.message }
    : { kind: 'message', key: fallbackKey };
}

export function fieldPolicyFeedbackText(
  feedback: FieldPolicyFeedback,
  translate: (key: string) => string,
): string {
  return feedback.kind === 'message' ? translate(feedback.key) : feedback.text;
}

export { fieldPolicyHelp, fieldPolicyLabel } from '../policy.js';
