import { describe, expect, it } from 'vitest';
import { isValidEmail } from '../models/User.js';

describe('isValidEmail', () => {
  const domain = '@example.com';

  it('accepts at most 254 characters, ignoring surrounding space', () => {
    const longest = `${'a'.repeat(254 - domain.length)}${domain}`;
    expect(isValidEmail(longest)).toBe(true);
    expect(isValidEmail(`  ${longest}  `)).toBe(true);
    expect(isValidEmail(`a${longest}`)).toBe(false);
  });

  it('rejects a long malformed address in bounded time', () => {
    const started = performance.now();
    const valid = isValidEmail(`a@${'.'.repeat(300_000)} a`);

    expect(performance.now() - started).toBeLessThan(2_000);
    expect(valid).toBe(false);
  }, 120_000);
});
