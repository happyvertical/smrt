export const DEVELOPMENT_REQUEST_TITLE_MAX_LENGTH = 240;

export function normalizeDevelopmentRequestTitle(
  value: unknown,
): string | null {
  if (value === undefined || value === null) return null;
  if (typeof value !== 'string')
    throw new TypeError('Development request title must be text.');
  const title = value.trim();
  if (title.length > DEVELOPMENT_REQUEST_TITLE_MAX_LENGTH)
    throw new TypeError(
      `Development request title must be at most ${DEVELOPMENT_REQUEST_TITLE_MAX_LENGTH} characters.`,
    );
  return title || null;
}
