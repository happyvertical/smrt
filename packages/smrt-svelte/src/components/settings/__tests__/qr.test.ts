import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { qrModules, qrPath } from '../qr.js';

const digest = (text: string) =>
  createHash('sha256')
    .update(
      qrModules(text)
        .map((row) => row.map(Number).join(''))
        .join('\n'),
    )
    .digest('hex')
    .slice(0, 16);

describe('QR code', () => {
  // The digests are of codes an independent decoder (macOS CoreImage) read
  // back exactly, as it did for 46 lengths from 1 byte to 2953.
  it.each([
    ['hello', 21, '52a7aa67e7296ede'],
    ['a'.repeat(200), 53, 'b9f6464a6288b157'],
    ['x9_-.'.repeat(180), 101, 'ff4b697ccdb288f6'],
    ['Z'.repeat(2953), 177, '4b2e8b3ebda6a2fc'],
  ])('draws %.12s… as the verified code', (text, size, expected) => {
    expect(qrModules(text)).toHaveLength(size);
    expect(digest(text)).toBe(expected);
  });

  it('refuses more than a code holds', () => {
    expect(() => qrModules('Z'.repeat(2954))).toThrow(RangeError);
  });

  it('draws exactly the dark modules as one path', () => {
    expect(
      qrPath([
        [true, true, false],
        [false, false, true],
      ]),
    ).toBe('M0 0h2v1H0zM2 1h1v1H2z');
  });
});
