import { redactSecretValues } from '@happyvertical/smrt-config';
import { describe, expect, it, vi } from 'vitest';

const { log } = vi.hoisted(() => ({ log: vi.fn() }));
vi.mock('@happyvertical/logger', () => ({
  createLogger: () => ({ error: log }),
}));

import { reportUnexpectedHttpError } from '../generators/route-error';
import { redactDatabaseUrl, redactDatabaseUrlsInText } from './database-url';

// The patterns as they were before the scans were made linear.
const OLD_USERINFO = /([a-z][a-z0-9+.-]*:\/\/[^:\s/@]*:)[^\n]*@/gi;
const OLD_STRUCTURED = /\{[\s\S]*\}/g;

/** Deterministic mixes of secret- and connection-string-shaped fragments. */
function corpus(): string[] {
  const parts = [
    'a',
    'Z',
    '1',
    '+',
    '.',
    '-',
    '_',
    ':',
    '/',
    '://',
    '@',
    '?',
    '#',
    '&',
    ' ',
    '\n',
    '\r',
    '\t',
    "'",
    '"',
    '=',
    ';',
    '{',
    '}',
    'pw',
    'host',
    'postgres://',
    'user:',
    'password=',
    '12+x.y://',
    'Bearer ',
    'abcdefghijklmnop',
    'sk-',
    'AKIAABCDEFGHIJKLMNOP',
    '-----BEGIN PRIVATE KEY-----',
    '-----END PRIVATE KEY-----',
    '-----BEGIN RSA PRIVATE KEY-----',
    '-----END RSA PRIVATE KEY-----',
  ];
  let seed = 1;
  const next = (limit: number) => {
    seed = (seed * 48_271) % 2_147_483_647;
    return seed % limit;
  };
  const mixed = Array.from({ length: 20_000 }, () =>
    Array.from({ length: 1 + next(24) }, () => parts[next(parts.length)]).join(
      '',
    ),
  );
  return [
    'postgres://user:hunter2@db.example:5432/app',
    'postgresql://:secret@host/db',
    'mongodb+srv://u:p%40ss@cluster.example/db',
    'redis://default:pw@cache:6379/0',
    'dsn: amqp://u:p@h and https://a:b@x.example/path',
    'postgres://u:pa@ss word@host/db',
    `1.2-${'s'.repeat(200)}://u:p@h`,
    `a${'1'.repeat(200)}://u:p@h`,
    'host=h user=u password=p dbname=d',
    'failed { "password": "x" } then } and {',
    '-----BEGIN PRIVATE KEY-----\nMIIEow\n-----END PRIVATE KEY-----',
    '-----BEGIN PRIVATE KEY-----\npostgres://u:p@h',
    ...mixed,
  ];
}

/** The message `reportUnexpectedHttpError` logs for a thrown `message`. */
function logged(message: string): string {
  log.mockClear();
  const error = new Error(message);
  error.stack = undefined;
  reportUnexpectedHttpError(error, new Request('http://local/x'));
  return log.mock.calls[0]?.[1].cause.message;
}

describe('connection-string redaction scans', () => {
  it('masks exactly what the previous patterns masked', () => {
    for (const input of corpus()) {
      const old = input.replace(OLD_USERINFO, '$1***@');
      expect(redactDatabaseUrlsInText(input)).toBe(
        redactDatabaseUrlsInText(old),
      );
      const scrubbed = redactDatabaseUrlsInText(redactSecretValues(input));
      expect(logged(input)).toBe(
        scrubbed
          .replace(OLD_STRUCTURED, '[redacted structured data]')
          .slice(0, 8000),
      );
    }
  });

  it('runs in linear time on adversarial input', () => {
    const inputs = [
      'a'.repeat(200_000),
      'a-'.repeat(100_000),
      'x://'.repeat(50_000),
      'x://u:'.repeat(30_000),
      `x://u:${'@'.repeat(200_000)}`,
      `${'x://u:'.repeat(30_000)}@`,
      ' a'.repeat(100_000),
      `password=${"'\\".repeat(100_000)}`,
      `a${' '.repeat(200_000)}`,
      '{'.repeat(200_000),
    ];
    const started = performance.now();
    for (const input of inputs) {
      redactDatabaseUrlsInText(input);
      redactDatabaseUrl(input);
      logged(input);
    }
    expect(performance.now() - started).toBeLessThan(4_000);
  }, 120_000);
});
