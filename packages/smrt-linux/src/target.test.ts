import { describe, expect, it } from 'vitest';
import { connectDesktopHost } from './host.js';
import { capabilities, supportedTargets } from './index.js';

describe('linux desktop target', () => {
  it('selects a glibc DEB for each Linux CPU and does not offer camera', () => {
    expect(supportedTargets).toEqual([
      'x86_64-unknown-linux-gnu',
      'aarch64-unknown-linux-gnu',
    ]);
    for (const target of supportedTargets) {
      expect(capabilities(target)).toMatchObject({
        installer: 'deb',
        camera: 'unsupported',
      });
    }
  });

  it('makes native operations unavailable outside the installed wrapper', async () => {
    const host = connectDesktopHost();
    expect(host.available).toBe(false);
    await expect(host.offerFolderPick()).rejects.toMatchObject({
      code: 'host-unavailable',
    });
  });
});
