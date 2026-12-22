/**
 * Redact secret-shaped substrings from a job error message before it is
 * persisted to the `_smrt_jobs.last_error` column.
 *
 * @remarks
 * `last_error` is durable and readable through generated `list`/`get` routes
 * (now tenant-scoped — see {@link "./smrt-job".SmrtJob}). Error messages thrown
 * from a failing job frequently echo back the arguments or environment that
 * caused the failure: a database URL with embedded credentials, a `Bearer`
 * token, an `Authorization` header, an API key, or a `key=value` secret pair.
 * Persisting those verbatim turns a transient failure into a durable credential
 * leak (S5 audit #1402).
 *
 * The policy biases toward over-redaction: matching a benign string is a
 * cosmetic loss, while leaking a credential is a security incident. Patterns are
 * intentionally conservative and order-independent — each is applied globally so
 * multiple secrets in one message are all masked.
 */

const REDACTED = '***REDACTED***';

/**
 * Credentials embedded in a URL userinfo segment:
 * `scheme://user:pass@host` → `scheme://***REDACTED***@host`.
 * The host is preserved so the message stays diagnosable.
 */
const CREDENTIAL_URL_RE = /([a-z][a-z0-9+.-]*:\/\/)[^/?#@\s]+@/gi;

/**
 * `Bearer <token>` / `token <token>` style authorization values.
 */
const BEARER_TOKEN_RE = /\b(bearer|token)\s+[A-Za-z0-9._\-+/=]{8,}/gi;

/**
 * An `Authorization:` header value (covers Basic/Bearer/etc.). Captures the
 * scheme word plus the credential token that follows it so the whole value is
 * masked, not just the scheme. A directly quoted value is left to
 * {@link redactKeyValuePairs}, which consumes the whole quoted string.
 */
const AUTHORIZATION_HEADER_RE =
  /\bauthorization\s*[:=]\s*(?![\s\\"'])(?:[A-Za-z]+\s+)?[^\s,;)]+/gi;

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

/**
 * Mask secret values. The quoted-only pass runs first so that an unquoted value
 * ending inside a neighbouring quoted secret cannot expose its tail.
 */
function redactKeyValuePairs(text: string, quotedOnly: boolean): string {
  let out = '';
  let copied = 0;
  // Quote styles already known to have no closer further on.
  const unterminated = new Set<string>();
  const identifiers = new RegExp(IDENTIFIER_RE);
  for (let key = identifiers.exec(text); key; key = identifiers.exec(text)) {
    const name = key[0];
    if (!SECRET_NAME_RE.test(name)) continue;
    const keyEnd = key.index + name.length;
    const separator = matchAt(SEPARATOR_RE, text, keyEnd);
    if (!separator) continue;
    const [matched, keyQuote = '', sign] = separator;
    const valueStart = keyEnd + matched.length;
    const machine = MACHINE_KEY_RE.test(name) && !PASSPHRASE_KEY_RE.test(name);
    const opening = matchAt(OPENING_QUOTE_RE, text, valueStart);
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
      } else {
        end = close + 1;
        if (end < text.length && !AFTER_QUOTED_RE.test(text[end])) {
          end = unquotedEnd(text, end, false);
        }
      }
      // A quoted key keeps its quoted shape so JSON-like text stays legible.
      replacement += keyQuote
        ? `${open}${REDACTED}${close === -1 ? '' : open}`
        : REDACTED;
    } else {
      if (quotedOnly) continue;
      if (text.startsWith(REDACTED, valueStart)) continue;
      if (matchAt(OBJECT_VALUE_RE, text, valueStart)) continue;
      // An empty value followed by a pair on a later line is not a value.
      if (/[\r\n]/.test(matched) && matchAt(NEXT_PAIR_RE, text, valueStart)) {
        continue;
      }
      end = unquotedEnd(text, valueStart, machine);
      if (end === valueStart) continue;
      replacement += REDACTED;
    }

    out += text.slice(copied, keyEnd) + replacement;
    copied = end;
    identifiers.lastIndex = end;
  }
  return out + text.slice(copied);
}

/**
 * Provider-recognizable standalone secrets that may appear without a key:
 * OpenAI `sk-...` (incl. hyphenated project keys like `sk-proj-...`) /
 * `sk_live_...` / `sk_test_...`, AWS access key id (`AKIA...`), GitHub tokens
 * (`ghp_`/`gho_`/`ghu_`/`ghs_`/`ghr_`), Google API keys (`AIza...`), and Slack
 * bot/user tokens (`xoxb-`/`xoxp-`) (S5 audit #1402).
 *
 * The OpenAI patterns allow internal hyphens/underscores in the token *body*
 * (after the `sk-`/`sk_` prefix) so segmented keys such as `sk-proj-ABC123...`
 * are matched whole rather than truncated at the first separator. The body must
 * end on an alphanumeric so a trailing separator is not swallowed, and a length
 * floor keeps short benign `sk-foo` tokens from over-matching.
 */
const STANDALONE_SECRET_RE =
  /\b(sk-[A-Za-z0-9_-]{14,}[A-Za-z0-9]|sk_(?:live|test)_[A-Za-z0-9_-]{14,}[A-Za-z0-9]|AKIA[0-9A-Z]{12,}|gh[pousr]_[A-Za-z0-9]{20,}|AIza[A-Za-z0-9_-]{20,}|xox[bp]-[A-Za-z0-9-]{10,})\b/g;

/**
 * Mask secret-shaped substrings in an error message.
 *
 * Strictly `string => string`: pass a known message here. For an arbitrary
 * throwable of unknown shape (e.g. a caught `unknown`), call
 * {@link redactErrorForPersistence} instead — it coerces non-`Error` values to
 * a string first. The runtime non-string guard below is defensive depth only;
 * the type contract is that callers supply a string.
 *
 * @param message - Raw error message (e.g. `error.message`).
 * @returns The message with credential-like substrings replaced by
 *   `***REDACTED***`. Empty input is returned unchanged.
 *
 * @example
 * ```ts
 * redactErrorMessage('connect failed: postgres://u:p@db/app')
 * // => 'connect failed: postgres://***REDACTED***@db/app'
 * redactErrorMessage('401 from api: apiKey=<the-key>')
 * // => '401 from api: apiKey=***REDACTED***'
 * ```
 */
export function redactErrorMessage(message: string): string {
  if (typeof message !== 'string' || message.length === 0) {
    return message;
  }

  const headersMasked = message
    .replace(CREDENTIAL_URL_RE, `$1${REDACTED}@`)
    // Authorization headers run before the generic key=value rule so the
    // full `<scheme> <token>` value is masked rather than just the scheme.
    .replace(AUTHORIZATION_HEADER_RE, `authorization=${REDACTED}`)
    .replace(BEARER_TOKEN_RE, `$1 ${REDACTED}`);

  return redactKeyValuePairs(
    redactKeyValuePairs(headersMasked, true),
    false,
  ).replace(STANDALONE_SECRET_RE, REDACTED);
}

/**
 * Redact an arbitrary error's message, tolerating non-Error throwables.
 *
 * @param error - Anything thrown (`Error`, string, or unknown).
 * @returns A redacted message string suitable for persistence.
 */
export function redactErrorForPersistence(error: unknown): string {
  if (error instanceof Error) {
    return redactErrorMessage(error.message);
  }
  return redactErrorMessage(String(error));
}
