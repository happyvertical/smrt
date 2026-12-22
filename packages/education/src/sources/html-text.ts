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
  const openers = /<(script|style)\b/gi;
  const unclosed = new Set<string>();
  const spans: [number, number][] = [];
  for (let open = openers.exec(html); open; open = openers.exec(html)) {
    const name = open[1].toLowerCase();
    if (unclosed.has(name)) continue;
    const openEnd = html.indexOf('>', openers.lastIndex);
    if (openEnd < 0) break;
    const closer = new RegExp(`</${name}\\s*>`, 'gi');
    closer.lastIndex = openEnd + 1;
    // Searching once per name keeps repeated unclosed openers linear.
    if (!closer.exec(html)) {
      unclosed.add(name);
      continue;
    }
    spans.push([open.index, closer.lastIndex]);
    openers.lastIndex = closer.lastIndex;
  }
  return removeSpans(html, spans);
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
