import { describe, expect, it } from 'vitest';
import {
  redactSecretValues,
  redactSecretValuesByName,
  redactUrlUserinfo,
} from './index.js';

// The patterns as they were before the scan was made linear.
const OLD_URL = /([a-z][a-z0-9+.-]*:\/\/)[^/?#@\s]+@/gi;
const OLD_PEM =
  /-----BEGIN (?:[A-Z ]+ )?PRIVATE KEY-----[\s\S]*?-----END (?:[A-Z ]+ )?PRIVATE KEY-----/g;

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

describe('secret value redaction scan', () => {
  it('masks exactly what the previous patterns masked', () => {
    for (const input of corpus()) {
      const url = input.replace(OLD_URL, '$1***@');
      expect(redactUrlUserinfo(input, '***')).toBe(url);
      expect(redactSecretValues(input)).toBe(
        redactSecretValues(url.replace(OLD_PEM, '***REDACTED PRIVATE KEY***')),
      );
    }
  });

  it('runs in linear time on adversarial input', () => {
    const inputs = [
      'a'.repeat(200_000),
      'a-'.repeat(100_000),
      '1.'.repeat(100_000),
      'x://'.repeat(50_000),
      `x://${'a'.repeat(200_000)}`,
      '-----BEGIN PRIVATE KEY-----'.repeat(8_000),
      `-----BEGIN ${'A '.repeat(100_000)}`,
      '-sk-'.repeat(50_000),
      `Bearer${' '.repeat(200_000)}`,
      'ghp_'.repeat(50_000),
      'xoxb-'.repeat(40_000),
    ];
    const started = performance.now();
    for (const input of inputs) redactSecretValues(input);
    expect(performance.now() - started).toBeLessThan(2_000);
  }, 120_000);
});

describe('secret pair scan', () => {
  const names = /password|token/i;
  const redact = (input: string) =>
    redactSecretValuesByName(input, '***', names, []);

  it('stays linear on long runs around keys and values', () => {
    const inputs = ['\\', '\t'].flatMap((char) => {
      const run = char.repeat(400_000);
      return [
        `password${run}x`,
        `password=${run}x`,
        `token={${run}`,
        `password=a&${run}`,
        `password=a&b${run}`,
        `password=a${`&${char}`.repeat(200_000)}`,
      ];
    });
    const started = performance.now();
    for (const input of inputs) redact(input);
    expect(performance.now() - started).toBeLessThan(5_000);
  }, 120_000);

  it('masks all of a long value', () => {
    for (const char of ['\\', '\t']) {
      const tail = `${char.repeat(100_000)}END`;
      expect(redact(`password="a${tail}"`)).not.toContain('END');
      expect(redact(`password=a${tail}`)).not.toContain('END');
    }
  });
});
