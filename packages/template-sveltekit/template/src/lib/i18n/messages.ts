import { defineMessages } from '@happyvertical/smrt-ui/i18n/server';
import { english } from './messages.catalog';
export const M = defineMessages(english);

/** Stock presentation only; values are interpolated once and remain literal. */
export function templateText(
  snapshot: { messages: Record<string, string> } | null | undefined,
  key: keyof typeof english,
  variables: Record<string, unknown> = {},
): string {
  return (snapshot?.messages[M[key]] ?? english[key]).replace(
    /\{([A-Za-z_][\w]*)\}/g,
    (token, name) =>
      Object.hasOwn(variables, name) ? String(variables[name] ?? '') : token,
  );
}
