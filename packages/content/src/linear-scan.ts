/**
 * Linear-time scanners for untrusted markup and Markdown.
 *
 * Bodies and feeds have no size bound, so these walk forward instead of using
 * patterns that rescan the same text from every start position. Internal to
 * this package and browser-safe (no imports).
 */

export function isSpace(char: string): boolean {
  return /\s/.test(char);
}

export function skipSpace(source: string, from: number): number {
  let at = from;
  while (at < source.length && isSpace(source[at])) {
    at++;
  }
  return at;
}

export interface Found {
  index: number;
  end: number;
}

/**
 * The next match of a global `pattern` at or after `from`. The last result is
 * reused while it still applies, so a series of non-decreasing `from` values
 * scans the source once.
 */
export function forwardSearch(
  source: string,
  pattern: RegExp,
): (from: number) => Found | null {
  let searchedFrom = Number.POSITIVE_INFINITY;
  let found: Found | null = null;
  return (from) => {
    if (from < searchedFrom || (found !== null && found.index < from)) {
      pattern.lastIndex = from;
      const match = pattern.exec(source);
      found = match
        ? { index: match.index, end: match.index + match[0].length }
        : null;
      searchedFrom = from;
    }
    return found;
  };
}

/**
 * Replace every `<…>` run with `replacement`, like a global `<[^>]*>` (or
 * `<[^>]+>` with `minInner` 1). No `<…>` run survives the single pass.
 */
export function stripTags(
  value: string,
  replacement: string,
  minInner = 0,
): string {
  let out = '';
  let copied = 0;
  let open = value.indexOf('<');
  while (open !== -1) {
    const close = value.indexOf('>', open + 1);
    if (close === -1) {
      break;
    }
    if (close - open - 1 < minInner) {
      open = value.indexOf('<', open + 1);
      continue;
    }
    out += value.slice(copied, open) + replacement;
    copied = close + 1;
    open = value.indexOf('<', copied);
  }
  return out + value.slice(copied);
}

/**
 * Replace start tags: `opening` matches `<name` (global), the tag runs to the
 * next `>`, and `attrs` is everything between.
 */
export function replaceTags(
  source: string,
  opening: RegExp,
  replace: (tag: string, attrs: string) => string,
): string {
  let out = '';
  let copied = 0;
  for (const match of source.matchAll(opening)) {
    if (match.index < copied) {
      continue;
    }
    const nameEnd = match.index + match[0].length;
    const close = source.indexOf('>', nameEnd);
    if (close === -1) {
      break;
    }
    out +=
      source.slice(copied, match.index) +
      replace(
        source.slice(match.index, close + 1),
        source.slice(nameEnd, close),
      );
    copied = close + 1;
  }
  return out + source.slice(copied);
}

export interface MarkdownLinkSyntax {
  /** `![` for images, `[` for links. */
  opener: '![' | '[';
  /** Fewest characters accepted between the brackets. */
  minLabel?: number;
  requireTitle?: boolean;
  /**
   * Titles in HTML-escaped Markdown: quoted by `"` or `&quot;`, may contain
   * quotes, and stay on one line. Otherwise `"…"` without inner quotes.
   */
  escapedTitle?: boolean;
}

export interface MarkdownLink {
  start: number;
  end: number;
  label: string;
  url: string;
  title: string | undefined;
}

/**
 * Matches `[label](url "title")` at a given start. Call with non-decreasing
 * starts.
 */
export function markdownLinkMatcher(
  source: string,
  syntax: MarkdownLinkSyntax,
): {
  labelEnd: (start: number) => number;
  at: (start: number) => MarkdownLink | null;
} {
  const bracket = forwardSearch(source, /\]/g);
  const urlStop = forwardSearch(source, /[)\s]/g);
  const spaceStop = forwardSearch(source, /\S/g);
  const quote = forwardSearch(source, /"/g);
  const escapedCloser = forwardSearch(source, /(?:"|&quot;)\)/g);
  const lineBreak = forwardSearch(source, /[\n\r\u2028\u2029]/g);

  const labelEnd = (start: number) =>
    bracket(start + syntax.opener.length)?.index ?? -1;

  const titleAt = (from: number): { text: string; end: number } | null => {
    if (syntax.escapedTitle) {
      const opening = source.startsWith('&quot;', from)
        ? 6
        : source[from] === '"'
          ? 1
          : 0;
      if (!opening) {
        return null;
      }
      const textStart = from + opening;
      const closer = escapedCloser(textStart);
      const newline = lineBreak(textStart);
      if (!closer || (newline && newline.index < closer.index)) {
        return null;
      }
      return { text: source.slice(textStart, closer.index), end: closer.end };
    }
    if (source[from] !== '"') {
      return null;
    }
    const closing = quote(from + 1);
    if (!closing || source[closing.end] !== ')') {
      return null;
    }
    return {
      text: source.slice(from + 1, closing.index),
      end: closing.end + 1,
    };
  };

  const at = (start: number): MarkdownLink | null => {
    const labelStart = start + syntax.opener.length;
    const close = labelEnd(start);
    if (
      close === -1 ||
      close - labelStart < (syntax.minLabel ?? 0) ||
      source[close + 1] !== '('
    ) {
      return null;
    }
    const urlStart = close + 2;
    const stop = urlStop(urlStart);
    if (!stop || stop.index === urlStart) {
      return null;
    }
    let title: string | undefined;
    let end: number;
    if (source[stop.index] === ')') {
      if (syntax.requireTitle) {
        return null;
      }
      end = stop.end;
    } else {
      const quoted = spaceStop(stop.index);
      const parsed = quoted ? titleAt(quoted.index) : null;
      if (!parsed) {
        return null;
      }
      title = parsed.text;
      end = parsed.end;
    }
    return {
      start,
      end,
      label: source.slice(labelStart, close),
      url: source.slice(urlStart, stop.index),
      title,
    };
  };

  return { labelEnd, at };
}

/** Global replace over {@link markdownLinkMatcher}. */
export function replaceMarkdownLinks(
  source: string,
  syntax: MarkdownLinkSyntax,
  replace: (link: MarkdownLink) => string,
): string {
  const matcher = markdownLinkMatcher(source, syntax);
  let out = '';
  let copied = 0;
  let start = source.indexOf(syntax.opener);
  while (start !== -1) {
    const link = matcher.at(start);
    let next: number;
    if (link) {
      out += source.slice(copied, start) + replace(link);
      copied = link.end;
      next = link.end;
    } else {
      // Every opener before this `]` pairs with it, so all of them fail too.
      const close = matcher.labelEnd(start);
      if (close === -1) {
        break;
      }
      next = close + 1;
    }
    start = source.indexOf(syntax.opener, next);
  }
  return out + source.slice(copied);
}

/**
 * Where the `<<<SMRT_` / `<<<END_SMRT_` opener ending at the last character
 * starts, or -1.
 */
function markerStart(chars: string[]): number {
  if (!/^smrt_$/i.test(chars.slice(-5).join(''))) return -1;
  let at = chars.length - 5;
  if (/^end_$/i.test(chars.slice(at - 4, at).join(''))) at -= 4;
  while (at > 0 && /\s/.test(chars[at - 1])) at--;
  return chars.slice(at - 3, at).join('') === '<<<' ? at - 3 : -1;
}

/**
 * Remove every `<<<…SMRT_…>>>` marker in one pass, including markers that only
 * form once an inner one is gone, so the result contains none.
 */
export function removeDelimiterMarkers(value: string): string {
  const out: string[] = [];
  // The earliest unclosed opener; its marker runs to the next `>>>`.
  let open = -1;
  for (const char of value) {
    out.push(char);
    if (open === -1) {
      if (char === '_') open = markerStart(out);
    } else if (char === '>' && out.at(-2) === '>' && out.at(-3) === '>') {
      out.length = open;
      open = -1;
    }
  }
  return out.join('');
}
