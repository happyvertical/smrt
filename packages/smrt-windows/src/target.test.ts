import { describe, expect, it } from 'vitest';
import { connectDesktopHost } from './host.js';
import { capabilities, supportedTargets } from './index.js';

describe('windows desktop target', () => {
  it('publishes both MinGW architectures and refuses an MSVC installer', () => {
    expect(supportedTargets).toEqual([
      'x86_64-pc-windows-gnu',
      'aarch64-pc-windows-gnullvm',
    ]);
    expect(capabilities('aarch64-pc-windows-gnullvm').installer).toBe('nsis');
    expect(() => capabilities('x86_64-pc-windows-msvc')).toThrow(
      expect.objectContaining({ code: 'unsupported_target' }),
    );
  });

  it('makes native operations unavailable outside the installed wrapper', async () => {
    const host = connectDesktopHost();
    expect(host.available).toBe(false);
    await expect(host.offerFolderPick()).rejects.toMatchObject({
      code: 'host-unavailable',
    });
  });
});
