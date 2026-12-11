/**
 * Optional host-only, port-independent preference mirror. A host sets
 * `<html data-smrt-theme-cookie="app-specific-name">` before mounting its root
 * provider. Cookies are host/path scoped (ports are ignored); ordinary web and
 * nested providers keep their existing localStorage behavior. No auth data.
 * The one-year SameSite=Lax cookie mirrors each user setter, including palette
 * reset. Hosts must give separate apps separate names; app-shell hashes its
 * persistent data directory and enables this only for desktop sidecars.
 *
 * A host using themeScript also sets Svelte context `smrt-theme-prepaint` to
 * true before rendering its root provider. The SSR wrapper then inherits the
 * document's bootstrapped tokens until mount instead of painting app defaults
 * over the stored choice. Pass the same cookieName to themeScript.
 */
export function readThemeStorage(
  key: string,
  cookieName?: string,
): string | null {
  if (cookieName) {
    try {
      const prefix = `${encodeURIComponent(cookieName)}=`;
      const entry = document.cookie
        .split(';')
        .map((v) => v.trim())
        .find((v) => v.startsWith(prefix));
      if (entry) {
        const value = decodeURIComponent(entry.slice(prefix.length));
        const parsed: unknown = JSON.parse(value);
        if (parsed && typeof parsed === 'object' && !Array.isArray(parsed))
          return value;
      }
    } catch {
      /* Corrupt cookies must not prevent the localStorage fallback. */
    }
  }
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

export function writeThemeStorage(
  key: string,
  data: string,
  cookieName?: string,
): void {
  try {
    localStorage.setItem(key, data);
  } catch {
    /* Cookie storage can still work. */
  }
  if (cookieName) {
    try {
      // biome-ignore lint/suspicious/noDocumentCookie: synchronous prepaint persistence must also support WebKit without Cookie Store API
      document.cookie = `${encodeURIComponent(cookieName)}=${encodeURIComponent(data)}; Path=/; Max-Age=31536000; SameSite=Lax`;
    } catch {
      /* Unavailable persistence never blocks the theme controls. */
    }
  }
}
