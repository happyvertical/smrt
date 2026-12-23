import { describe, expect, it } from 'vitest';
import { redactErrorMessage } from '../error-redaction.js';

const R = '***REDACTED***';
const NAMES =
  '(?:password|passwd|pwd|secret|api[_-]?key|access[_-]?key|private[_-]?key|token|credential|auth)';

/**
 * The single-pattern-per-rule redactor this one replaced. It is quadratic on
 * long input, so it serves only as a lower bound on short samples.
 */
function baseline(message: string): string {
  return message
    .replace(/([a-z][a-z0-9+.-]*:\/\/)[^/?#@\s]+@/gi, `$1${R}@`)
    .replace(
      /\bauthorization\s*[:=]\s*(?:[A-Za-z]+\s+)?[^\s,;)]+/gi,
      `authorization=${R}`,
    )
    .replace(/\b(bearer|token)\s+[A-Za-z0-9._\-+/=]{8,}/gi, `$1 ${R}`)
    .replace(
      new RegExp(
        `("(?:[A-Za-z0-9_-]*${NAMES}[A-Za-z0-9_-]*)")\\s*:\\s*"[^"]*"`,
        'gi',
      ),
      `$1:"${R}"`,
    )
    .replace(
      new RegExp(
        `\\b([A-Za-z0-9_-]*${NAMES}[A-Za-z0-9_-]*)\\s*([:=])\\s*("[^"]*"|'[^']*'|[^\\s,;)]+)`,
        'gi',
      ),
      `$1$2${R}`,
    );
}

describe('redactErrorMessage never masks less than the baseline', () => {
  it.each([
    'credentials={value:Zq1zzzzzzzz}',
    'password={id:Zq1zzzzzzzz}',
    "auth:]'Zq1zzzzzzzz",
    'token=\nv:Zq1zzzzzzzz',
    'secret:]}Zq1zzzzzzzz ',
    "Bearer authorization='Zq1zzzzzzzz",
    'token client_secret:secret: v:Zq1zzzzzzzz',
  ])('hides the value in %j', (input) => {
    expect(baseline(input)).not.toContain('Zq1');
    expect(redactErrorMessage(input)).not.toContain('Zq1');
  });

  it('holds over generated messages', () => {
    const keys = [
      ...['password', 'token', 'apiKey', 'secret', 'credentials'],
      ...['authorization', 'auth', 'client_secret', 'user'],
    ];
    const separators = [
      ...['=', ':', '= ', ': ', ' = ', '":"', '":', '=\n', "='", '="'],
    ];
    const noise = [
      ...['{', '}', '[', ']', '(', ')', '"', "'", '\\', ' ', ' ', ',', ';'],
      ...['&', '\n', 'Bearer ', 'token ', R, '://', '@', '/', 'v:', '.'],
    ];
    // Fixed-seed generator, so a failure reproduces.
    let seed = 1;
    const next = (bound: number) => {
      seed = (seed * 48_271) % 2_147_483_647;
      return seed % bound;
    };
    const exposed: string[] = [];
    for (let round = 0; round < 20_000; round++) {
      let input = '';
      const values: string[] = [];
      for (let n = 1 + next(12); n > 0; n--) {
        const kind = next(4);
        if (kind === 0) {
          input += keys[next(keys.length)];
          input += separators[next(separators.length)];
        } else if (kind === 1) {
          const value = `Zq${values.length}zzzzzzzz`;
          values.push(value);
          input += value;
        } else {
          input += noise[next(noise.length)];
        }
      }
      const before = baseline(input);
      const after = redactErrorMessage(input);
      if (values.some((v) => !before.includes(v) && after.includes(v))) {
        exposed.push(input);
      }
    }
    expect(exposed.slice(0, 5)).toEqual([]);
  }, 60_000);
});
