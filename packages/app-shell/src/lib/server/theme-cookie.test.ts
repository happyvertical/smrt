import { describe, expect, it } from 'vitest';
import { desktopThemeCookie } from './theme-cookie.js';

describe('desktop preference cookie identity', () => {
  it('keeps ordinary web hosts on their existing storage', () => {
    expect(desktopThemeCookie({})).toBeUndefined();
    expect(desktopThemeCookie({ SMRT_DATA_DIR: '/apps/one' })).toBeUndefined();
    expect(
      desktopThemeCookie({ SMRT_DESKTOP_OWNER_LINK_SECRET: 'launch-marker' }),
    ).toBeUndefined();
  });
  it('survives a new launch secret and isolates products sharing loopback', () => {
    const env = {
      SMRT_DATA_DIR: '/apps/one',
      SMRT_DESKTOP_OWNER_LINK_SECRET: 'first-launch-marker',
      PORT: '49152',
    };
    const name = desktopThemeCookie(env);
    expect(name).toMatch(/^smrt-theme-[a-f0-9]{16}$/);
    expect(
      desktopThemeCookie({
        ...env,
        SMRT_DESKTOP_OWNER_LINK_SECRET: 'next-launch-marker',
        PORT: '53123',
      }),
    ).toBe(name);
    expect(desktopThemeCookie({ ...env, SMRT_DATA_DIR: '/apps/two' })).not.toBe(
      name,
    );
  });
});
