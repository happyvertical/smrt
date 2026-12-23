/**
 * Linear-time markup stripping and single-pass entity decoding shared by the
 * source parsers. Package-internal: not part of the public surface.
 */

/** Text that would join the following text into a comment or script opener. */
const partialOpener = /<(?:!-?|s(?:c(?:r(?:i(?:pt?)?)?)?|t(?:y(?:le?)?)?)?)?$/i;

/**
 * Copy `html` without the given spans. A space replaces a span only where
 * closing the gap would assemble a new opener from the two sides.
 */
function removeSpans(
  html: string,
  spans: ReadonlyArray<readonly [number, number]>,
): string {
  const parts: string[] = [];
  let tail = '';
  let from = 0;
  const keep = (part: string) => {
    parts.push(part);
    tail = (tail + part.slice(-8)).slice(-8);
  };
  for (const [start, end] of spans) {
    keep(html.slice(from, start));
    if (partialOpener.test(tail)) keep(' ');
    from = end;
  }
  keep(html.slice(from));
  return parts.join('');
}

/** Remove closed comments. An unterminated opener is left in place. */
export function removeComments(html: string): string {
  const spans: [number, number][] = [];
  let start = html.indexOf('<!--');
  while (start >= 0) {
    const close = html.indexOf('-->', start + 4);
    if (close < 0) break;
    spans.push([start, close + 3]);
    start = html.indexOf('<!--', close + 3);
  }
  return removeSpans(html, spans);
}

/** Remove closed script and style elements, contents included. */
export function removeScriptsAndStyles(html: string): string {
  const spans = [...matchElements(html, 'script|style')].map(
    ({ index, end }) => [index, end] as const,
  );
  return removeSpans(html, spans);
}

export interface TagMatch {
  index: number;
  end: number;
  /** Lowercased element name. */
  name: string;
  attributes: string;
}

export interface ElementMatch extends TagMatch {
  content: string;
}

/**
 * The first `>` at or after a position. Positions must not decrease, so many
 * openers inside one tag share a single search.
 */
function tagEndFinder(html: string): (from: number) => number {
  let found = -1;
  return (from) => {
    if (found < from) found = html.indexOf('>', from);
    return found;
  };
}

/** Opening tags of `names`, a regex alternation, as `<(names)\b[^>]*>` would. */
export function* matchOpenTags(
  html: string,
  names: string,
  { from = 0, closing = false }: { from?: number; closing?: boolean } = {},
): Generator<TagMatch> {
  const openers = new RegExp(`<${closing ? '/?' : ''}(${names})\\b`, 'gi');
  openers.lastIndex = from;
  const tagEnd = tagEndFinder(html);
  for (let open = openers.exec(html); open; open = openers.exec(html)) {
    const attributesStart = openers.lastIndex;
    const gt = tagEnd(attributesStart);
    if (gt < 0) return;
    openers.lastIndex = gt + 1;
    yield {
      index: open.index,
      end: gt + 1,
      name: open[1].toLowerCase(),
      attributes: html.slice(attributesStart, gt),
    };
  }
}

/**
 * Non-overlapping elements, each ending at the first closing tag, found in
 * linear time. `close` is the closing name alternation; by default it is the
 * opening name. An `accept` that refuses a tag must also refuse its suffixes.
 */
export function* matchElements(
  html: string,
  names: string,
  {
    close,
    closeSpace = true,
    accept,
  }: {
    close?: string;
    closeSpace?: boolean;
    accept?: (attributes: string) => boolean;
  } = {},
): Generator<ElementMatch> {
  const openers = new RegExp(`<(${names})\\b`, 'gi');
  const tagEnd = tagEndFinder(html);
  const unclosed = new Set<string>();
  for (let open = openers.exec(html); open; open = openers.exec(html)) {
    const name = open[1].toLowerCase();
    const closeNames = close ?? name;
    if (unclosed.has(closeNames)) continue;
    const attributesStart = openers.lastIndex;
    const gt = tagEnd(attributesStart);
    if (gt < 0) return;
    const attributes = html.slice(attributesStart, gt);
    if (accept && !accept(attributes)) {
      openers.lastIndex = gt + 1;
      continue;
    }
    const closer = new RegExp(
      `</(?:${closeNames})${closeSpace ? '\\s*' : ''}>`,
      'gi',
    );
    closer.lastIndex = gt + 1;
    const end = closer.exec(html);
    // Searching once per name keeps repeated unclosed openers linear.
    if (!end) {
      unclosed.add(closeNames);
      continue;
    }
    openers.lastIndex = closer.lastIndex;
    yield {
      index: open.index,
      end: closer.lastIndex,
      name,
      attributes,
      content: html.slice(gt + 1, end.index),
    };
  }
}

/**
 * Every complete tag, opening or closing. A `>` inside a quoted attribute value
 * does not end the tag, and an unfinished tag is not a match.
 */
export function* matchTags(
  html: string,
): Generator<{ index: number; name: string; text: string }> {
  const openers = /<\/?([a-zA-Z][\w:-]*)/g;
  // Positions a failed scan passed through cannot lead to a tag end.
  const dead = new Uint8Array(html.length);
  for (let open = openers.exec(html); open; open = openers.exec(html)) {
    let at = openers.lastIndex;
    let end = -1;
    if (html[at] === '>') end = at + 1;
    else if (html.startsWith('/>', at)) end = at + 2;
    else if (/\s/.test(html[at] ?? '')) {
      for (at += 1; at < html.length && !dead[at]; at += 1) {
        dead[at] = 1;
        const char = html[at];
        if (char === '>') {
          end = at + 1;
          break;
        }
        if (char === '"' || char === "'") {
          at = html.indexOf(char, at + 1);
          if (at < 0) break;
        }
      }
    }
    if (end < 0) continue;
    openers.lastIndex = end;
    yield {
      index: open.index,
      name: open[1],
      text: html.slice(open.index, end),
    };
  }
}

/**
 * Replace every `<…>` run with a space. `keepEmpty` leaves a bare `<>` as text.
 */
export function stripTags(
  value: string,
  { keepEmpty = false }: { keepEmpty?: boolean } = {},
): string {
  const parts: string[] = [];
  let from = 0;
  let start = value.indexOf('<');
  while (start >= 0) {
    const end = value.indexOf('>', start + 1);
    if (end < 0) break;
    if (!keepEmpty || end > start + 1) {
      parts.push(value.slice(from, start), ' ');
      from = end + 1;
    }
    start = value.indexOf('<', end + 1);
  }
  parts.push(value.slice(from));
  return parts.join('');
}

/** Replace each closed CDATA section with its contents. */
export function unwrapCdata(value: string): string {
  const parts: string[] = [];
  let from = 0;
  let start = value.indexOf('<![CDATA[');
  while (start >= 0) {
    const end = value.indexOf(']]>', start + 9);
    if (end < 0) break;
    parts.push(value.slice(from, start), value.slice(start + 9, end));
    from = end + 3;
    start = value.indexOf('<![CDATA[', from);
  }
  parts.push(value.slice(from));
  return parts.join('');
}

/**
 * Decode entities in one pass, so decoded text is never decoded again.
 * `named` lists the entities the caller accepts, written in full.
 */
export function decodeEntities(
  value: string,
  named: Readonly<Record<string, string>>,
  {
    numeric = false,
    ignoreCase = false,
  }: { numeric?: boolean; ignoreCase?: boolean } = {},
): string {
  return value.replace(/&(?:#x[\da-f]+|#\d+|[a-z]+);/gi, (entity) => {
    const key = ignoreCase ? entity.toLowerCase() : entity;
    if (Object.hasOwn(named, key)) return named[key];
    if (!numeric || entity[1] !== '#') return entity;
    const hex = entity[2] === 'x' || entity[2] === 'X';
    const code = Number.parseInt(entity.slice(hex ? 3 : 2, -1), hex ? 16 : 10);
    return Number.isSafeInteger(code) && code <= 0x10ffff
      ? String.fromCodePoint(code)
      : entity;
  });
}

export function collapseWhitespace(value: string): string {
  return value.replace(/\s+/g, ' ').trim();
}
