import { describe, expect, it } from 'vitest';
import { redactConnectionString } from './tools/runtime/connection.js';

describe('connection URL password scan', () => {
  it('masks through the last @ on the line', () => {
    expect(
      redactConnectionString('failed pg://u:p@ss word@h\nnext a://b:c@d'),
    ).toBe('failed pg://u:***@h\nnext a://b:***@d');
  });

  it('reduces database paths exactly as the single-pattern form did', () => {
    const singlePattern =
      /(?:[A-Za-z]:)?(?:[\\/][^\s\\/'"`]+)+[\\/]([^\s\\/'"`]+\.(?:db|sqlite3?|duckdb))/g;
    const pieces = [
      ...['/', '\\', 'C:', ' ', "'", '"', '`', '\n', '…'],
      ...['a', 'data', '.', '.db', '.sqlite', '.sqlite3', '.duckdb', '.d'],
    ];
    // Fixed-seed generator, so a failure reproduces.
    let seed = 1;
    const next = (bound: number) => {
      seed = (seed * 48_271) % 2_147_483_647;
      return seed % bound;
    };
    for (let round = 0; round < 20_000; round++) {
      // The leading text keeps the sample from parsing as a URL, which would
      // normalize it before the path pass runs.
      let input = 'at ';
      for (let n = next(14); n > 0; n--) input += pieces[next(pieces.length)];
      expect(redactConnectionString(input), JSON.stringify(input)).toBe(
        input.replace(singlePattern, '…/$1'),
      );
    }
  });

  it('runs in linear time on adversarial input', () => {
    const started = performance.now();
    for (const input of [
      'a-'.repeat(100_000),
      'x://u:'.repeat(30_000),
      '/a'.repeat(100_000),
    ]) {
      redactConnectionString(input);
    }
    expect(performance.now() - started).toBeLessThan(2_000);
  }, 120_000);
});
