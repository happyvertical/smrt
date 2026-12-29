import { describe, expect, it } from 'vitest';
import { redactTransportValue } from './config.js';

// The redaction as it was before multi-word and quoted values were covered.
function legacy(message: string): string {
  return message
    .replace(/bearer\s+[a-z0-9._~+/=-]+/giu, 'Bearer [REDACTED]')
    .replace(
      /((?:token|secret|password|api[-_]?key|authorization)=)[^&\s,]+/giu,
      '$1[REDACTED]',
    );
}
const redact = (input: string) => String(redactTransportValue(input));

const PHRASE = 'correct horse battery staple';
const GAPS = [
  `{'password': '${PHRASE}'}`,
  `{"password":"${PHRASE}"}`,
  `password=${PHRASE}`,
  `password='${PHRASE}'`,
  `password="${PHRASE}`,
  `secret: ${PHRASE}`,
  `password="abc, ${PHRASE}"`,
];

/** Deterministic mixes of secret-shaped fragments. */
function corpus(): string[] {
  const parts = [
    'password',
    'token',
    'secret',
    'api_key',
    'authorization',
    'auth',
    '=',
    ':',
    ' ',
    ' ',
    '\n',
    "'",
    '"',
    '\\',
    ',',
    ';',
    '&',
    '?',
    ')',
    '(',
    '}',
    '{',
    '[',
    ']',
    'x',
    'ab12',
    'Bearer ',
    'http://',
    'u:p@',
    'sk-abc',
    '@',
    '/',
    'A'.repeat(33),
  ];
  let seed = 1;
  const next = (limit: number) => {
    seed = (seed * 48_271) % 2_147_483_647;
    return seed % limit;
  };
  return Array.from({ length: 20_000 }, () =>
    Array.from({ length: 1 + next(14) }, () => parts[next(parts.length)]).join(
      '',
    ),
  );
}

/** Whether everything visible in `now` was already visible in `before`. */
function showsNoMore(now: string, before: string): boolean {
  const visible = (text: string) =>
    text.replace(/\[redacted(-key)?\]|\s/gi, '');
  const [a, b] = [visible(now), visible(before)];
  let at = 0;
  for (const char of a) {
    at = b.indexOf(char, at) + 1;
    if (at === 0) return false;
  }
  return true;
}

describe('quoted and multi-word secret values', () => {
  it.each(GAPS)('leaves no part of the value in %s', (input) => {
    expect(redact(input)).not.toMatch(/correct|horse|battery|staple/);
  });

  it('shows nothing the previous patterns masked', () => {
    const exposed = corpus().filter(
      (input) => !showsNoMore(redact(input), legacy(input)),
    );
    expect(exposed.slice(0, 5)).toEqual([]);
  });
});

describe('pepper settings', () => {
  it.each([
    'SMRT_PIN_PEPPER',
    'SMRT_PASSWORD_PEPPER',
    'LOGIN_KEY_PEPPER',
    'pepper',
  ])('masks the value of %s', (name) => {
    for (const text of [
      `${name}=abcdefgh12 failed`,
      `${name}: 'abcd efgh12' failed`,
      `{"${name}":"abcdefgh12"}`,
    ]) {
      const out = redact(text);
      expect(out).toContain(name);
      expect(out).not.toMatch(/abcd|efgh12/);
    }
  });
});
