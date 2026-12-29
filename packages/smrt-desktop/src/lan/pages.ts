/**
 * The pages and routes of the app a paired phone may reach besides
 * `/api/mobile/`: an allowlist the host passes, matched against the path
 * exactly as it arrived. Nothing is rewritten before matching: a path that is
 * not in its one plain spelling is refused, so what is matched here is what
 * the app routes.
 */

/**
 * Routes that trust this computer or its owner's own window. No entry may
 * name, contain or lie in one. `/_app/remote` runs any remote function of a
 * SvelteKit app, whatever page it belongs to.
 */
const NEVER_SERVED = ['/api/_runtime', '/setup', '/mcp', '/_app/remote'];

/** What SvelteKit adds to a page's path to ask for its data or its route. */
const PAGE_REQUESTS = ['/__data.json', '/__route.js'];

// biome-ignore lint/suspicious/noControlCharactersInRegex: they are refused.
const UNSAFE = /[/\\\u0000-\u001f\u007f]/;
const DOTS = /^\.{1,2}$/;
/** Percent-encoded although a plain character would do. */
const NEEDLESS = /%(?:2[de]|3\d|4[1-9a-f]|5[0-9af]|6[1-9a-f]|7[0-9ae])/i;

function plainSegment(segment: string): boolean {
  if (NEEDLESS.test(segment)) return false;
  // Decoded again while it can be, so that a separator or a dot segment does
  // not appear at a later layer that decodes once more.
  let text = segment;
  for (let layer = 0; layer < 4; layer++) {
    if (UNSAFE.test(text) || DOTS.test(text)) return false;
    if (!/%[0-9a-f]{2}/i.test(text)) return layer > 0 || !text.includes('%');
    try {
      text = decodeURIComponent(text);
    } catch {
      return false;
    }
  }
  return false;
}

/** True for a path in the only spelling that is served. */
function isPlainPath(path: string): boolean {
  if (path === '/') return true;
  if (!/^\/[\x21-\x7e]*$/.test(path) || /[?#]/.test(path)) return false;
  const segments = path.slice(1).split('/');
  // One empty segment may end the path: `/m/`.
  if (segments.at(-1) === '') segments.pop();
  return (
    segments.length > 0 &&
    segments.every((segment) => segment !== '' && plainSegment(segment))
  );
}

function overlaps(entry: string, never: string): boolean {
  if (entry === '/') return false; // The home page only.
  const own = entry.toLowerCase();
  return (
    own === never ||
    own.startsWith(`${never}/`) ||
    (own.endsWith('/') && `${never}/`.startsWith(own))
  );
}

/** The entries, checked. Throws on one that is not plain or never served. */
export function phonePages(entries: readonly string[]): readonly string[] {
  for (const entry of entries) {
    if (typeof entry !== 'string' || !isPlainPath(entry)) {
      throw new TypeError(
        `a phone page must be a plain path such as "/approvals" or "/m/", not ${JSON.stringify(entry)}`,
      );
    }
    const never = NEVER_SERVED.find((path) => overlaps(entry, path));
    if (never) {
      throw new TypeError(
        `the phone page ${JSON.stringify(entry)} would serve ${never} to a phone`,
      );
    }
  }
  return Object.freeze([...entries]);
}

/**
 * True when the request target is on the list.
 *
 * - `/approvals` is that path only, with SvelteKit's data request for it.
 *   `/` is the home page only.
 * - `/m/`, ending in a slash, is everything below `/m`, but not `/m` itself.
 *
 * Case counts: `/M/x` is not below `/m/`.
 */
export function isPhonePage(
  target: string | undefined,
  entries: readonly string[],
): boolean {
  if (!target) return false;
  const query = target.indexOf('?');
  const path = query === -1 ? target : target.slice(0, query);
  if (!isPlainPath(path)) return false;
  return entries.some((entry) => {
    if (entry !== '/' && entry.endsWith('/')) {
      if (!path.startsWith(entry) || path === entry) return false;
      // `/m/__data.json` is a request for `/m`, which is not below `/m/`.
      const rest = path.slice(entry.length - 1);
      return !PAGE_REQUESTS.includes(rest);
    }
    const page = entry === '/' ? '' : entry;
    return (
      path === entry ||
      PAGE_REQUESTS.some(
        (suffix) =>
          path === page + suffix ||
          // SvelteKit also asks for `/a.html__data.json`, without the slash.
          (page.endsWith('.html') && path === page + suffix.slice(1)),
      )
    );
  });
}
