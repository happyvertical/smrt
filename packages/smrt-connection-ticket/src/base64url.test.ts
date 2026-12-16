import { describe, expect, it } from 'vitest';
import { decodeBase64url, encodeBase64url } from './base64url.js';

describe('base64url', () => {
  it('matches Node for every length and refuses non-canonical input', () => {
    for (let length = 0; length < 70; length++) {
      const bytes = crypto.getRandomValues(new Uint8Array(length));
      const text = encodeBase64url(bytes);
      expect(text).toBe(Buffer.from(bytes).toString('base64url'));
      expect(decodeBase64url(text)).toEqual(bytes);
    }
    // Padding, the standard alphabet, whitespace, an impossible length.
    for (const bad of ['QQ==', 'a+b/', 'QQ Q', 'Q', 'QUJDR'])
      expect(decodeBase64url(bad), bad).toBeUndefined();
    // Non-zero trailing bits: 'QR' and 'QQ' would both decode to "A".
    expect(decodeBase64url('QQ')).toEqual(new Uint8Array([0x41]));
    expect(decodeBase64url('QR')).toBeUndefined();
  });
});
