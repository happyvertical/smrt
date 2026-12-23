import { describe, expect, it } from 'vitest';
import { redactErrorMessage } from '../error-redaction.js';

const R = '***REDACTED***';
const PHRASE = 'correct horse battery staple';

describe('redactErrorMessage quoted and multi-word values', () => {
  it.each([
    `{'password': '${PHRASE}'}`,
    `{'apiKey': '${PHRASE}'}`,
    `{'password': "${PHRASE}"}`,
    `{"password": '${PHRASE}'}`,
    `{password: '${PHRASE}'}`,
    `{'password': ${PHRASE}}`,
    `{\\"password\\":\\"${PHRASE}\\"}`,
    `{'password': 'it\\'s ${PHRASE}'}`,
    `{"password": "say \\"${PHRASE}\\""}`,
    `{'password': "it's ${PHRASE}"}`,
    `{'password': 'it''s ${PHRASE}'}`,
    `password='${PHRASE}`,
    `password=${PHRASE}`,
    `secret: ${PHRASE}`,
    `apiKey=${PHRASE}`,
    `password=abc,def ${PHRASE}`,
    `password=ab)cd&ef ${PHRASE}`,
    `private_key=-----BEGIN KEY----- ${PHRASE}`,
    `authorization: "Basic ${PHRASE}"`,
  ])('leaves no part of the value in %s', (input) => {
    const out = redactErrorMessage(input);
    expect(out).toContain(R);
    expect(out).not.toMatch(/correct|horse|battery|staple|abc|def|ab\)|BEGIN/);
  });

  it('keeps the shape of quoted pairs', () => {
    expect(redactErrorMessage(`{'password': 'a b', 'user': 'bob'}`)).toBe(
      `{'password': '${R}', 'user': 'bob'}`,
    );
    expect(redactErrorMessage('{"apiKey" : "a b","n":1}')).toBe(
      `{"apiKey" : "${R}","n":1}`,
    );
  });

  it.each([
    [`password=a b c user=bob`, `password=${R} user=bob`],
    [`password=a b, user=bob`, `password=${R}, user=bob`],
    [`password=a b; host: db1`, `password=${R}; host: db1`],
    [`(password=a b) failed`, `(password=${R}) failed`],
    [`password=a b\nnext line`, `password=${R}\nnext line`],
    [`password='a b\nnext line`, `password=${R}\nnext line`],
  ])('keeps readable context after %j', (input, expected) => {
    expect(redactErrorMessage(input)).toBe(expected);
  });

  // A value may itself hold `&` or `=`, or sit on the next line.
  it.each([
    [`?password=a&user=bob`, `?password=${R}`],
    [`password=\nuser=bob`, `password=\n${R}`],
  ])('masks through what could be part of the value in %j', (input, expected) => {
    expect(redactErrorMessage(input)).toBe(expected);
  });

  it('runs in linear time on adversarial input', () => {
    const inputs = [
      'a'.repeat(100_000),
      'a-'.repeat(50_000),
      'auth-'.repeat(20_000),
      'token'.repeat(20_000),
      '-sk-'.repeat(25_000),
      `password=${' '.repeat(100_000)}x`,
      `password=a${' '.repeat(100_000)}b`,
      `password=${'a '.repeat(50_000)}`,
      `password='${'\\'.repeat(100_000)}`,
      `password=\\"`.repeat(10_000),
      `password='x`.repeat(10_000),
      `authorization:${' '.repeat(100_000)}`,
      `bearer${' '.repeat(100_000)}`,
      `x://${'a:'.repeat(50_000)}`,
    ];
    const started = performance.now();
    for (const input of inputs) redactErrorMessage(input);
    expect(performance.now() - started).toBeLessThan(2_000);
  }, 120_000);
});
