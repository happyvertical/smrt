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
 *
 * Limit: a `,` or `;` followed by whitespace ends an unquoted value, so
 * `password=a, b` still shows `b`.
 */

import {
  redactSecretValuesByName,
  redactUrlUserinfo,
} from '@happyvertical/smrt-config';

const REDACTED = '***REDACTED***';

/**
 * `Bearer <token>` / `token <token>` style authorization values.
 */
const BEARER_TOKEN_RE = /(\b(?:bearer|token)\s+)[A-Za-z0-9._\-+/=]{8,}/gi;

/**
 * An `Authorization:` header value (covers Basic/Bearer/etc.). The scheme word
 * and the credential token that follows it are masked together.
 */
const AUTHORIZATION_HEADER_RE =
  /(\bauthorization\s*[:=]\s*)(?:[A-Za-z]+\s+)?[^\s,;)]+/gi;

/** A key containing one of these words holds a secret. */
const SECRET_NAME_RE =
  /password|passwd|pwd|secret|pepper|api[_-]?key|access[_-]?key|private[_-]?key|token|credential|auth/i;

/**
 * The least a secret-named `key=value` pair masks: a quoted value, or the text
 * up to the next whitespace, `,`, `;` or `)`. The pair scan widens this; it
 * never narrows it. A key is matched only from the start of its run, which
 * keeps a long run of word characters from being rescanned.
 */
const SECRET_KEY_VALUE_RE =
  /((?<![A-Za-z0-9_-])(?=[A-Za-z0-9_-]*?(?:password|passwd|pwd|secret|pepper|api[_-]?key|access[_-]?key|private[_-]?key|token|credential|auth))[A-Za-z0-9_-]+\s*[:=]\s*)(?:"[^"]*"|'[^']*'|[^\s,;)]+)/gi;

/** The same minimum for a quoted JSON member, masking inside the quotes. */
const JSON_SECRET_VALUE_RE =
  /("(?=[A-Za-z0-9_-]*?(?:password|passwd|pwd|secret|pepper|api[_-]?key|access[_-]?key|private[_-]?key|token|credential|auth))[A-Za-z0-9_-]+"\s*:\s*")[^"]*(?=")/gi;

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

  // URL userinfo first: `scheme://user:pass@host` keeps only scheme and host.
  // The rest are all located on the same text and masked together, so no one
  // rule's mask can hide a key from another.
  return redactSecretValuesByName(
    redactUrlUserinfo(message, REDACTED),
    REDACTED,
    SECRET_NAME_RE,
    [
      AUTHORIZATION_HEADER_RE,
      BEARER_TOKEN_RE,
      JSON_SECRET_VALUE_RE,
      SECRET_KEY_VALUE_RE,
    ],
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
