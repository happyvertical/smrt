/**
 * What the app answers a phone with, made fit for one. The app writes its
 * answers for this computer's own window, whose origin and cookies mean
 * nothing, or something else, on a phone.
 */
import type { OutgoingHttpHeaders, ServerResponse } from 'node:http';
import { isIPv4 } from 'node:net';

/**
 * Set by the gate, and only by the gate, on the 401 of a phone that is not
 * paired any more. An app's own 401 never carries it, so a phone can tell
 * "forget this computer" from "this page refused you".
 */
export const PHONE_PAIRING_HEADER = 'x-smrt-phone-pairing';
export const PHONE_NOT_PAIRED = 'none';

/** Never sent to a phone, whoever set them. */
const DROPPED = [
  // A phone has one identity, its pairing. A cookie of this computer's window
  // would be a second one, and could replace a cookie the phone's app has.
  'set-cookie',
  // They act on the origin the phone's app shows pages at, which is its own.
  'clear-site-data',
  'refresh',
  PHONE_PAIRING_HEADER,
];

function isLoopbackHost(hostname: string): boolean {
  const host = hostname.replace(/^\[(.*)\]$/, '$1').replace(/\.$/, '');
  return (
    host === 'localhost' ||
    host.endsWith('.localhost') ||
    host === '::1' ||
    host === '::' ||
    host.startsWith('::ffff:7f') ||
    (isIPv4(host) && /^(?:127|0)\./.test(host))
  );
}

/**
 * Where a redirect leads for a phone: a path for one inside the app, the same
 * address for one to another site. Undefined for one to any other address of
 * this computer, which on a phone would name the phone itself.
 */
export function phoneLocation(
  location: string,
  target: string,
  appOrigin: string,
): string | undefined {
  const app = new URL(appOrigin);
  const to = URL.parse(location, new URL(target, app).href);
  if (!to) return undefined;
  const inApp =
    to.origin === app.origin ||
    (isLoopbackHost(to.hostname) &&
      isLoopbackHost(app.hostname) &&
      to.protocol === app.protocol &&
      to.port === app.port);
  if (inApp) {
    const path = `${to.pathname}${to.search}${to.hash}`;
    // `//host` would leave the app.
    return path.startsWith('//') ? undefined : path;
  }
  return isLoopbackHost(to.hostname) ? undefined : location;
}

type HeadersArgument =
  | OutgoingHttpHeaders
  | readonly unknown[]
  | null
  | undefined;

/** The headers given to `writeHead`, in any of the forms Node takes. */
function headerEntries(headers: HeadersArgument): Array<[string, unknown]> {
  if (!headers) return [];
  if (!Array.isArray(headers)) return Object.entries(headers);
  const pairs: Array<[string, unknown]> = Array.isArray(headers[0])
    ? (headers as Array<[string, unknown]>)
    : Array.from({ length: Math.floor(headers.length / 2) }, (_, i) => [
        String(headers[i * 2]),
        headers[i * 2 + 1],
      ]);
  const joined = new Map<string, [string, unknown]>();
  for (const [name, value] of pairs) {
    const known = joined.get(name.toLowerCase());
    if (known) known[1] = [known[1], value].flat();
    else joined.set(name.toLowerCase(), [name, value]);
  }
  return [...joined.values()];
}

/**
 * Apply the rules at the last moment, when the headers are sent: however the
 * app set them, `writeHead` runs, also for headers sent implicitly.
 */
export function preparePhoneResponse(
  response: ServerResponse,
  options: { readonly target: string; readonly appOrigin: string },
): void {
  const { target, appOrigin } = options;
  const writeHead = response.writeHead;

  function phoneWriteHead(status: number, ...rest: unknown[]): ServerResponse {
    const reason = typeof rest[0] === 'string' ? rest[0] : undefined;
    const headers = (reason === undefined ? rest[0] : rest[1]) ?? rest[1];
    for (const [name, value] of headerEntries(headers as HeadersArgument)) {
      if (value !== undefined) response.setHeader(name, value as string);
    }
    for (const name of DROPPED) response.removeHeader(name);

    let sent = status;
    const location = response.getHeader('location');
    if (location !== undefined) {
      const moved = phoneLocation(String(location), target, appOrigin);
      if (moved === undefined) {
        response.removeHeader('location');
        sent = 502;
      } else response.setHeader('location', moved);
    }
    for (const name of [
      'content-security-policy',
      'content-security-policy-report-only',
    ]) {
      const policy = response.getHeader(name);
      if (policy === undefined) continue;
      // The page's origin is another one on the phone; `'self'` is right on both.
      const forPhone = (text: string) => text.replaceAll(appOrigin, "'self'");
      response.setHeader(
        name,
        Array.isArray(policy) ? policy.map(forPhone) : forPhone(String(policy)),
      );
    }
    // Private data: a phone keeps only what the app says it may, or files it
    // can ask about again.
    if (!response.hasHeader('cache-control')) {
      response.setHeader(
        'cache-control',
        response.hasHeader('etag') ? 'private, no-cache' : 'private, no-store',
      );
    }
    response.writeHead = writeHead;
    return reason === undefined || sent !== status
      ? response.writeHead(sent)
      : response.writeHead(sent, reason);
  }

  response.writeHead = phoneWriteHead as typeof response.writeHead;
}
