import { expect, it } from 'vitest';
import { createDeviceMedia, NativeDeviceError } from './media.js';
import { createNativeUploads } from './uploads.js';

it('routes camera requests through the platform client and handles cancellation', async () => {
  const media = createDeviceMedia(
    async (method) => {
      expect(method).toBe('media.capturePhoto');
      return { files: [] };
    },
    { origin: 'http://127.0.0.1:4100' },
  );
  await expect(media.capturePhoto()).resolves.toBeUndefined();
});

it('reports malformed upload replies through the same native error class as media', async () => {
  const uploads = createNativeUploads(async () => ({ uploads: [null] }));
  await expect(uploads.list()).rejects.toBeInstanceOf(NativeDeviceError);
  await expect(uploads.list()).rejects.toMatchObject({
    code: 'invalid_response',
  });
});
