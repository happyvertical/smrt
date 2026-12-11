import { beforeEach, describe, expect, it, vi } from 'vitest';
import { appearanceScript } from './theme.js';

const cookieName = 'smrt-theme-0123456789abcdef';
function run(script: string) {
  // biome-ignore lint/security/noGlobalEval: executes the actual inline bootstrap
  (0, eval)(script);
}
beforeEach(() => {
  localStorage.clear();
  // biome-ignore lint/suspicious/noDocumentCookie: synchronous prepaint persistence must also support WebKit without Cookie Store API
  document.cookie = `${cookieName}=; Path=/; Max-Age=0`;
  document.documentElement.removeAttribute('data-smrt-theme-cookie');
  window.matchMedia = vi.fn().mockReturnValue({ matches: false });
});

describe('desktop preference bootstrap', () => {
  it('restores the host cookie to the new origin without losing palette', () => {
    const picked = { preset: 'glass', colorScheme: 'dark', palette: 'teal' };
    // biome-ignore lint/suspicious/noDocumentCookie: synchronous prepaint persistence must also support WebKit without Cookie Store API
    document.cookie = `${cookieName}=${encodeURIComponent(JSON.stringify(picked))}; Path=/`;
    run(
      appearanceScript({
        preset: 'smrt',
        colorScheme: 'system',
        saved: false,
        cookieName,
      }),
    );
    expect(JSON.parse(localStorage.getItem('smrt-theme')!)).toEqual(picked);
    expect(
      document.documentElement.getAttribute('data-smrt-theme-cookie'),
    ).toBe(cookieName);
  });
  it('keeps server-saved appearance authoritative and preserves the palette pick', () => {
    // biome-ignore lint/suspicious/noDocumentCookie: synchronous prepaint persistence must also support WebKit without Cookie Store API
    document.cookie = `${cookieName}=${encodeURIComponent(JSON.stringify({ preset: 'glass', colorScheme: 'dark', palette: 'teal' }))}; Path=/`;
    run(
      appearanceScript({
        preset: 'studio',
        colorScheme: 'light',
        saved: true,
        cookieName,
      }),
    );
    expect(JSON.parse(localStorage.getItem('smrt-theme')!)).toEqual({
      preset: 'studio',
      colorScheme: 'light',
      palette: 'teal',
    });
  });
  it('never opts ordinary web consumers into cookies', () => {
    run(
      appearanceScript({ preset: 'smrt', colorScheme: 'system', saved: false }),
    );
    expect(
      document.documentElement.hasAttribute('data-smrt-theme-cookie'),
    ).toBe(false);
    expect(document.cookie).not.toContain(cookieName);
  });
});
