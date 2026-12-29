/**
 * A `LIKE` pattern for rows containing `text` as it was typed: `%`, `_` and the
 * escape character itself match only themselves. Every `like` filter of
 * `@happyvertical/sql` escapes with a backslash.
 */
export function containsPattern(text: string): string {
  return `%${text.replace(/[\\%_]/g, '\\$&')}%`;
}
