import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import * as node from '../credential-crypto.js';
import * as browser from '../credential-crypto-browser.js';
import { deviceEnrollmentId } from '../services/device-enrollment.js';
import {
  generateSessionToken,
  hashSessionToken,
  isSessionToken,
} from '../services/session-token.js';

describe('portable credential primitives', () => {
  it('preserves Node scrypt bytes, pepper framing and non-ASCII input', async () => {
    const salt = Uint8Array.from({ length: 16 }, (_, index) => index);
    const options = {
      N: 1024,
      r: 8,
      p: 1,
      maxmem: 32 * 1024 * 1024,
      dkLen: 32,
    };
    const secret = 'pepper\u0000pássword-🔒';
    const expected = await node.deriveScrypt(secret, salt, options);
    const actual = await browser.deriveScrypt(secret, salt, options);
    expect(actual).toEqual(new Uint8Array(expected));
    expect(browser.equalBytes(actual, expected)).toBe(true);
    expect(browser.equalBytes(actual, actual.slice(1))).toBe(false);
    const wrong = actual.slice();
    wrong[wrong.length - 1] ^= 1;
    expect(browser.equalBytes(actual, wrong)).toBe(false);
  });

  it('preserves bearer and enrollment digest formats', () => {
    const first = generateSessionToken();
    expect(isSessionToken(first)).toBe(true);
    expect(generateSessionToken()).not.toBe(first);
    for (const value of [first, 'person-🔒', '']) {
      const expected = createHash('sha256').update(value).digest('hex');
      expect(hashSessionToken(value)).toBe(expected);
      expect(deviceEnrollmentId(value)).toBe(expected);
    }
  });
});
