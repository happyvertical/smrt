/** URL checks for values that came from data or from a host resolver. */

const IN_APP = /^\/(?![/\\])[^\s\\]*$/;

/** An in-app path or an https URL; anything else is not linked. */
export function safeQuestionHref(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  if (IN_APP.test(value)) return value;
  if (!/^https:\/\//i.test(value)) return null;
  try {
    return new URL(value).toString();
  } catch {
    return null;
  }
}

/**
 * What a media element may load: an in-app path, https, a blob URL, or http on
 * the page's own origin. Never `data:`, `javascript:` or protocol-relative.
 */
export function safeQuestionMediaUrl(
  value: unknown,
  origin = globalThis.location?.origin,
): string | null {
  if (typeof value !== 'string') return null;
  const href = safeQuestionHref(value);
  if (href) return href;
  if (/^blob:/i.test(value)) return value;
  if (origin && /^http:\/\//i.test(value)) {
    try {
      const url = new URL(value);
      if (url.origin === origin) return url.toString();
    } catch {
      return null;
    }
  }
  return null;
}
