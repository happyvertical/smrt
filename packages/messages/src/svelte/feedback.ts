import { messagingFeedbackPresentation } from './feedback-provenance.js';
import { L } from './strings.js';

type Translate = (key: string, variables?: Record<string, unknown>) => string;

const fieldIssue = {
  required: 'field_is_required_in_the',
  number: 'field_must_be_a_finite_number_in_the',
  boolean: 'field_must_be_a_boolean_in_the',
  string: 'field_must_be_a_string_in_the',
  option: 'field_has_an_invalid_option_in_the',
} as const;

const fieldGroup = {
  configuration: 'connection_settings',
  credentials: 'credentials',
  endpoint: 'destination_address',
} as const;

const unknownFieldKeys = {
  configuration: 'messages.feedback.unknown_configuration_field',
  credentials: 'messages.feedback.unknown_credential_field',
  endpoint: 'messages.feedback.unknown_destination_field',
} as const;

export function captureMessagingFeedback(
  cause: unknown,
): Error | string | null {
  if (cause instanceof Error) return cause.message ? cause : null;
  return String(cause) || null;
}

/** Only an annotated owning Error may select a package feedback template. */
export function messagingFeedback(
  value: string | Error,
  t: Translate,
  hasMessage?: (key: string) => boolean,
): string {
  if (typeof value === 'string') return value;
  const presentation = messagingFeedbackPresentation(value);
  if (!presentation) return value.message;
  const translate = (key: string, variables?: Record<string, string>) =>
    Object.hasOwn(L, key) ? t(key, variables) : value.message;

  if (presentation.kind === 'template')
    return translate(presentation.key, presentation.variables);

  if (presentation.kind === 'unknown-field')
    return Object.hasOwn(unknownFieldKeys, presentation.group)
      ? translate(unknownFieldKeys[presentation.group], {
          field: presentation.fieldId,
        })
      : value.message;

  if (
    presentation.kind === 'field' &&
    Object.hasOwn(fieldIssue, presentation.issue) &&
    Object.hasOwn(fieldGroup, presentation.group)
  ) {
    const { label, labelKey } = presentation.field;
    return translate(
      `messages.feedback.${fieldIssue[presentation.issue]}_${fieldGroup[presentation.group]}`,
      { field: labelKey && hasMessage?.(labelKey) ? t(labelKey) : label },
    );
  }
  return value.message;
}
