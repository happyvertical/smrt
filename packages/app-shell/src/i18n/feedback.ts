/** View-owned feedback keeps provenance at the fallback choice, never inferred from text. */
export type Feedback =
  | { kind: 'literal'; text: string }
  | {
      kind: 'message';
      key: string;
      variables?: Record<string, string>;
      suffix?: string;
    };
export const literalFeedback = (text: string): Feedback => ({
  kind: 'literal',
  text,
});
export const ownedFeedback = (
  key: string,
  variables?: Record<string, string>,
  suffix?: string,
): Feedback => ({ kind: 'message', key, variables, suffix });
export function feedbackText(
  value: Feedback | null | undefined,
  translate: (key: string, variables?: Record<string, string>) => string,
): string {
  if (!value) return '';
  return value.kind === 'literal'
    ? value.text
    : translate(value.key, value.variables) + (value.suffix ?? '');
}
