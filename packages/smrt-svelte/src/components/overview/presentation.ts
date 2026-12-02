/** Resolve explicit presentation keys while preserving authored/plain fallbacks. */
export function widgetText(
  translate: (key: string) => string,
  fallback: string,
  key?: string,
): string {
  const lookup = key ?? fallback;
  const text = translate(lookup);
  return text === lookup ? fallback : text;
}
