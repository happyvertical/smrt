import { describe, expect, it } from 'vitest';
import { connectDesktopHost } from './host.js';
import { capabilities } from './index.js';

describe('macos desktop target', () => {
  it('advertises the Apple Silicon bridge and companion separately from Intel', () => {
    expect(capabilities('aarch64-apple-darwin')).toMatchObject({
      installer: 'app',
      appleFoundationModels: true,
      cloudCompanion: 'available',
      privateDocuments: true,
    });
    expect(capabilities('x86_64-apple-darwin')).toMatchObject({
      installer: 'app',
      appleFoundationModels: false,
      cloudCompanion: 'unsupported',
      privateDocuments: false,
    });
  });

  it('makes native operations unavailable outside the installed wrapper', async () => {
    const host = connectDesktopHost();
    expect(host.available).toBe(false);
    await expect(host.offerFolderPick()).rejects.toMatchObject({
      code: 'host-unavailable',
    });
  });
});
