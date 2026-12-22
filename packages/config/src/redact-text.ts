/**
 * Linear-time redaction of secrets in free text, shared by the redactors in
 * packages that depend on config. Browser-safe: no imports.
 */

// Userinfo through a password: `scheme://user:PASSWORD@`. The password run is
// greedy to the LAST `@` on the line, because a malformed password has no
// reliable end short of that. The lookbehind starts a match only at the
// beginning of a run of scheme characters.
const URL_PASSWORD_RE =
  /((?<![a-z0-9+.-])[0-9+.-]*[a-z][a-z0-9+.-]*:\/\/[^:\s/@]*:)[^\n]*@/gi;

/**
 * Replace URL passwords in free text with `mask`, keeping scheme, username and
 * host. Works one line at a time and only as far as the line's last `@`, so a
 * line with many `user:` prefixes and no `@` is not rescanned from each.
 */
export function redactUrlPassword(text: string, mask: string): string {
  return text
    .split('\n')
    .map((line) => {
      const end = line.lastIndexOf('@') + 1;
      return (
        line.slice(0, end).replace(URL_PASSWORD_RE, `$1${mask}@`) +
        line.slice(end)
      );
    })
    .join('\n');
}

/*
 * Secret-bearing `key=value` / `key: value` pairs, with bare or quoted keys and
 * values. Every pattern below is applied to a maximal run once, or is sticky,
 * so scanning stays linear on untrusted input.
 */
const IDENTIFIER_RE = /[A-Za-z0-9_-]+/g;
const SECRET_NAME_RE =
  /password|passwd|pwd|secret|api[_-]?key|access[_-]?key|private[_-]?key|token|credential|auth/i;
/** Keys whose values are machine-issued and so normally hold no spaces. */
const MACHINE_KEY_RE = /api[_-]?key|access[_-]?key|token/i;
const PASSPHRASE_KEY_RE = /password|passwd|pwd|secret|credential/i;
/** A first word that is plainly a machine-issued value, not part of a phrase. */
const OPAQUE_WORD_RE = /^(?=.{8})[^\s]*?[0-9_-]/;
/** Optional closing quote of the key, then the separator. */
const SEPARATOR_RE = /(\\*["'])?\s*([:=])\s*/y;
const OPENING_QUOTE_RE = /(\\*)(["'])/y;
/** An object literal as a value: its members are scanned individually. */
const OBJECT_VALUE_RE = /(?:\[\s*)?\{\s*\\*["']?[A-Za-z0-9_-]+\\*["']?\s*:/y;
/** The start of another `key=value` pair, which ends an unquoted value. */
const NEXT_PAIR_RE = /\\*["']?[A-Za-z_][A-Za-z0-9_.-]{0,63}\\*["']?[ \t]*[:=]/y;
const MARKER_RE = /\[redacted(?:-key)?\]/iy;
const SPACE_RE = /\s*/y;
const AFTER_CLOSER_RE = /[\s,;.:)}\]"']/;
const AFTER_QUOTED_RE = /[\s,;)}\]&]/;

function matchAt(
  pattern: RegExp,
  text: string,
  index: number,
): RegExpExecArray | null {
  pattern.lastIndex = index;
  return pattern.exec(text);
}

/**
 * Index just past an unquoted value: a line break, `,` / `;` / `&` / whitespace
 * that introduces another pair or clause, or a closing bracket. Anything less
 * clear is treated as part of the value.
 */
function unquotedEnd(text: string, start: number, machine: boolean): number {
  let index = start;
  while (index < text.length) {
    // An earlier pass's marker is part of the value, brackets and all.
    const marker = matchAt(MARKER_RE, text, index);
    if (marker) {
      index += marker[0].length;
      continue;
    }
    const char = text[index];
    const next = text[index + 1];
    if (char === '\n' || char === '\r') break;
    if (char === ',' || char === ';') {
      if (next === undefined || /[\s"']/.test(next)) break;
      if (matchAt(NEXT_PAIR_RE, text, index + 1)) break;
    } else if (char === ')' || char === '}' || char === ']') {
      if (next === undefined || AFTER_CLOSER_RE.test(next)) break;
    } else if (char === '&') {
      if (matchAt(NEXT_PAIR_RE, text, index + 1)) break;
    } else if (/\s/.test(char)) {
      if (machine && OPAQUE_WORD_RE.test(text.slice(start, index))) break;
      machine = false;
      SPACE_RE.lastIndex = index;
      SPACE_RE.exec(text);
      const resume = SPACE_RE.lastIndex;
      const lineBreak = /[\r\n]/.test(text.slice(index, resume));
      if (lineBreak || resume === text.length) break;
      if (matchAt(NEXT_PAIR_RE, text, resume)) break;
      index = resume;
      continue;
    }
    index += 1;
  }
  return index;
}

/** Index of the quote closing a value opened with `escapes` backslashes. */
function closingQuote(
  text: string,
  from: number,
  quote: string,
  escapes: number,
): number {
  let index = text.indexOf(quote, from);
  while (index !== -1) {
    let preceding = 0;
    while (text[index - 1 - preceding] === '\\') preceding += 1;
    const closes = escapes === 0 ? preceding % 2 === 0 : preceding === escapes;
    if (closes) return index;
    index = text.indexOf(quote, index + 1);
  }
  return -1;
}

interface SecretPair {
  /** End of the key name. */
  keyEnd: number;
  /** The part of the value to mask when the text around it is left as is. */
  start: number;
  stop: number;
  /** End of everything consumed, and the rewrite of `keyEnd..end`. */
  end: number;
  replacement: string;
}

function findSecretPairs(
  text: string,
  mask: string,
  names: RegExp,
  quotedOnly: boolean,
  extendMasked: boolean,
): SecretPair[] {
  const pairs: SecretPair[] = [];
  // Quote styles already known to have no closer further on.
  const unterminated = new Set<string>();
  const identifiers = new RegExp(IDENTIFIER_RE);
  for (let key = identifiers.exec(text); key; key = identifiers.exec(text)) {
    const name = key[0];
    if (!names.test(name)) continue;
    const keyEnd = key.index + name.length;
    const separator = matchAt(SEPARATOR_RE, text, keyEnd);
    if (!separator) continue;
    const [matched, keyQuote = '', sign] = separator;
    const valueStart = keyEnd + matched.length;
    const machine = MACHINE_KEY_RE.test(name) && !PASSPHRASE_KEY_RE.test(name);
    const opening = matchAt(OPENING_QUOTE_RE, text, valueStart);
    let start = valueStart;
    let stop: number;
    let end: number;
    let replacement = `${keyQuote}${sign}`;

    if (opening) {
      const [open, escapes, quote] = opening;
      const bodyStart = valueStart + open.length;
      const close = unterminated.has(open)
        ? -1
        : closingQuote(text, bodyStart, quote, escapes.length);
      if (close === -1) {
        unterminated.add(open);
        const lineEnd = /[\r\n]|$/g;
        lineEnd.lastIndex = bodyStart;
        end = lineEnd.exec(text)?.index ?? text.length;
        stop = end;
      } else {
        end = close + 1;
        stop = keyQuote ? close : end;
        if (end < text.length && !AFTER_QUOTED_RE.test(text[end])) {
          end = unquotedEnd(text, end, false);
          stop = end;
        }
      }
      // A quoted key keeps its quoted shape so JSON-like text stays legible.
      if (keyQuote) start = bodyStart;
      replacement += keyQuote
        ? `${open}${mask}${close === -1 ? '' : open}`
        : mask;
    } else {
      if (quotedOnly) continue;
      const masked = text.startsWith(mask, valueStart);
      if (masked && !extendMasked) continue;
      if (matchAt(OBJECT_VALUE_RE, text, valueStart)) continue;
      // An empty value followed by a pair on a later line is not a value.
      if (/[\r\n]/.test(matched) && matchAt(NEXT_PAIR_RE, text, valueStart)) {
        continue;
      }
      end = unquotedEnd(text, valueStart, machine && !masked);
      if (end === valueStart) continue;
      stop = end;
      replacement += mask;
    }

    pairs.push({ keyEnd, start, stop, end, replacement });
    identifiers.lastIndex = end;
  }
  return pairs;
}

function rewritePairs(text: string, mask: string, quotedOnly: boolean): string {
  let out = '';
  let copied = 0;
  for (const pair of findSecretPairs(
    text,
    mask,
    SECRET_NAME_RE,
    quotedOnly,
    false,
  )) {
    out += text.slice(copied, pair.keyEnd) + pair.replacement;
    copied = pair.end;
  }
  return out + text.slice(copied);
}

/**
 * Mask the values of secret-named `key=value` / `key: value` pairs, with bare
 * or quoted keys and values, rewriting each pair to `key<sign>mask`.
 *
 * Limit: a `,` or `;` followed by whitespace ends an unquoted value, so
 * `password=a, b` still shows `b`.
 */
export function redactSecretPairs(text: string, mask: string): string {
  // The quoted-only pass runs first so that an unquoted value ending inside a
  // neighbouring quoted secret cannot expose its tail.
  return rewritePairs(rewritePairs(text, mask, true), mask, false);
}

/**
 * For a redactor that already has its own patterns: mask the union of what
 * they match and what {@link redactSecretPairs} would, all located on the same
 * text, so nothing the patterns mask today can be exposed. Each pattern is
 * global, its first group is the prefix to keep and the rest of the match is
 * masked. `names` selects the keys. The same `a, b` limit applies.
 */
export function redactSecretValuesByName(
  text: string,
  mask: string,
  names: RegExp,
  patterns: readonly RegExp[],
): string {
  const spans: Array<[number, number]> = [];
  for (const quotedOnly of [true, false]) {
    for (const pair of findSecretPairs(text, mask, names, quotedOnly, true)) {
      spans.push([pair.start, pair.stop]);
    }
  }
  for (const pattern of patterns) {
    for (const match of text.matchAll(pattern)) {
      spans.push([
        match.index + match[1].length,
        match.index + match[0].length,
      ]);
    }
  }
  spans.sort((left, right) => left[0] - right[0]);
  let out = '';
  let copied = 0;
  for (let index = 0; index < spans.length; ) {
    const [start] = spans[index];
    let end = spans[index][1];
    for (
      index += 1;
      index < spans.length && spans[index][0] <= end;
      index += 1
    ) {
      end = Math.max(end, spans[index][1]);
    }
    out += text.slice(copied, start) + mask;
    copied = end;
  }
  return out + text.slice(copied);
}
