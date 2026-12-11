import { expect, it, vi } from 'vitest';

vi.mock('@happyvertical/smrt-images', () => ({}));
vi.mock('./smrt.js', () => ({ runtime: {} }));

import { getSeedImageDeliveryUrl } from './seed-images.js';

it('only identifies the declared public demo assets as delivery URLs', () => {
  expect(getSeedImageDeliveryUrl('/test-assets/cityscape.png')).toBe(
    '/test-assets/cityscape.png',
  );
  expect(getSeedImageDeliveryUrl('/test-assets/other.png')).toBeUndefined();
  expect(getSeedImageDeliveryUrl('/local/storage/file.png')).toBeUndefined();
});
