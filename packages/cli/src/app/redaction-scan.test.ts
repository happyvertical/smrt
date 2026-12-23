import { describe, expect, it } from 'vitest';
import { redactSecrets } from './errors.js';

describe('URL userinfo scan', () => {
  it('masks userinfo, including behind a long or digit-led scheme run', () => {
    for (const scheme of ['https', `a${'1'.repeat(200)}`, 'x+y.z-1']) {
      expect(redactSecrets(`${scheme}://u:hunter2@h`, {})).toBe(
        `${scheme}://[redacted]@h`,
      );
    }
  });

  it('runs in linear time on adversarial input', () => {
    const started = performance.now();
    for (const input of ['a-'.repeat(100_000), 'x://'.repeat(50_000)]) {
      redactSecrets(input, {});
    }
    expect(performance.now() - started).toBeLessThan(2_000);
  }, 120_000);
});

describe('pepper settings', () => {
  it.each([
    'SMRT_PIN_PEPPER',
    'SMRT_PASSWORD_PEPPER',
  ])('masks the configured value of %s', (name) => {
    expect(
      redactSecrets('child said abcdefgh12', { [name]: 'abcdefgh12' }),
    ).toBe('child said [redacted]');
  });
});
