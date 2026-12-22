import { describe, expect, it } from 'vitest';
import { redactConnectionString } from './tools/runtime/connection.js';

describe('connection URL password scan', () => {
  it('masks through the last @ on the line', () => {
    expect(
      redactConnectionString('failed pg://u:p@ss word@h\nnext a://b:c@d'),
    ).toBe('failed pg://u:***@h\nnext a://b:***@d');
  });

  it('runs in linear time on adversarial input', () => {
    const started = performance.now();
    for (const input of ['a-'.repeat(100_000), 'x://u:'.repeat(30_000)]) {
      redactConnectionString(input);
    }
    expect(performance.now() - started).toBeLessThan(2_000);
  }, 120_000);
});
