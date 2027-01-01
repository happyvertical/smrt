/**
 * The loopback server the app's WebView opens. It passes pages of the paired
 * computer through, and nothing else: there is no way to name a destination.
 *
 * Every other app on the phone can reach this port. So a page needs the cookie
 * that only the address with the launch secret sets, and the app's own calls
 * need the control secret, which no page ever sees. The paired credential is
 * added on the way out and never comes back in.
 */
import { randomBytes, timingSafeEqual } from 'node:crypto';
import { createServer } from 'node:http';
import { json } from 'node:stream/consumers';
import { createLink } from './link.mjs';
import { PairingError, redeem } from './pairing.mjs';

/** The proxy's own paths. Never passed to the computer. */
const OWN = '/__smrt/';
const COOKIE = 'smrt_computer';
const STATE_WAIT_MS = 25_000;

/** Not a page's to send: they name the connection, or an identity. */
const REQUEST_DROPPED = new Set([
  'authorization',
  'connection',
  'cookie',
  'expect',
  'forwarded',
  'host',
  'keep-alive',
  'origin',
  'proxy-authorization',
  'proxy-connection',
  'referer',
  'te',
  'trailer',
  'transfer-encoding',
  'upgrade',
  'via',
  'x-smrt-control',
]);

/** Not the computer's to set at this origin. */
const RESPONSE_DROPPED = new Set([
  'alt-svc',
  'clear-site-data',
  'connection',
  'keep-alive',
  'proxy-authenticate',
  'refresh',
  'service-worker-allowed',
  'set-cookie',
  'strict-transport-security',
  'trailer',
  'transfer-encoding',
  'upgrade',
  'www-authenticate',
  'x-smrt-phone-pairing',
]);

/**
 * Added to the page's own policy, so it can only tighten it. A page loads from
 * and sends to this origin only: another site could be told the owner's data in
 * an image address, and another port of the phone would get this cookie.
 */
const POLICY = [
  "default-src 'self' data: blob: 'unsafe-inline' 'unsafe-eval'",
  "connect-src 'self' data: blob:",
  "worker-src 'self' blob:",
  "form-action 'self'",
  "base-uri 'self'",
  "object-src 'none'",
  "frame-ancestors 'self'",
].join('; ');

function same(given, expected) {
  if (typeof given !== 'string') return false;
  const a = Buffer.from(given);
  const b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
}

function cookieOf(request) {
  for (const part of (request.headers.cookie ?? '').split(';')) {
    const [name, value] = part.trim().split('=', 2);
    if (name === COOKIE) return value;
  }
  return undefined;
}

function answer(response, status, body, headers = {}) {
  if (response.headersSent || response.destroyed) return;
  response.writeHead(status, {
    'cache-control': 'no-store',
    'referrer-policy': 'no-referrer',
    ...(body ? { 'content-type': 'application/json' } : {}),
    ...headers,
  });
  response.end(body ? JSON.stringify(body) : undefined);
}

function forComputer(headers) {
  const kept = {};
  // Said outright: Node leaves out the framing for some methods.
  if (headers['transfer-encoding'] !== undefined)
    kept['transfer-encoding'] = 'chunked';
  for (const [name, value] of Object.entries(headers))
    if (!REQUEST_DROPPED.has(name) && !name.startsWith('x-forwarded-'))
      kept[name] = value;
  return kept;
}

/** Undefined for a redirect to this phone or to anything but a web page. */
function redirect(location) {
  // A path. `//host` and `/\host` name another machine.
  if (/^\/(?![/\\])/.test(location)) return location;
  return URL.parse(location)?.protocol === 'https:' ? location : undefined;
}

function forPage(incoming) {
  const headers = {};
  for (const [name, value] of Object.entries(incoming.headers))
    if (!RESPONSE_DROPPED.has(name) && !name.startsWith('access-control-'))
      headers[name] = value;
  headers['content-security-policy'] = [
    headers['content-security-policy'] ?? [],
    POLICY,
  ].flat();
  return headers;
}

/**
 * @param launchSecret opens the pages, once per WebView session.
 * @param controlSecret for the app's own calls. Never give it to a page.
 */
export function createComputerProxy({
  store,
  launchSecret,
  controlSecret,
  dialerOptions,
  timing,
}) {
  let session = randomBytes(32).toString('base64url');
  const watchers = new Set();
  let link = null;
  let state = 'none';
  let revision = 1;
  let pairing = false;

  function enter(next) {
    state = next;
    revision += 1;
    for (const wake of [...watchers]) wake();
  }

  function open(paired) {
    link?.close();
    const opened = createLink({
      pairing: paired,
      dialerOptions,
      timing,
      onState(next) {
        if (link !== opened) return;
        if (next === 'removed') {
          store.clear();
          link = null;
        }
        enter(next);
      },
    });
    link = opened;
    enter('connecting');
    void opened.check();
  }

  function forget() {
    store.clear();
    link?.close();
    link = null;
    enter('none');
  }

  const status = () => ({ revision, state, way: link?.way() ?? null });

  async function control(request, response, path, query) {
    if (!same(request.headers['x-smrt-control'], controlSecret))
      return answer(response, 403, { code: 'forbidden' });
    const call = `${request.method} ${path}`;
    if (call === 'GET state') {
      if (Number(query.get('after')) === revision) {
        await new Promise((done) => {
          const wake = () => {
            clearTimeout(timer);
            watchers.delete(wake);
            done();
          };
          const timer = setTimeout(wake, STATE_WAIT_MS);
          watchers.add(wake);
          response.once('close', wake);
        });
      }
      return answer(response, 200, status());
    }
    if (call === 'POST pair') {
      if (pairing) return answer(response, 409, { code: 'pairing_busy' });
      pairing = true;
      try {
        const { text, deviceName } = await json(request);
        // An earlier pairing stays until there is a new one.
        const paired = await redeem({ text, deviceName, dialerOptions });
        store.write(paired);
        // WebKit and Android both keep the same loopback listener across
        // pairings. An old page must not inherit the next computer's access.
        session = randomBytes(32).toString('base64url');
        open(paired);
        return answer(response, 200, status());
      } catch (error) {
        const code =
          error instanceof PairingError ? error.code : 'pairing_failed';
        return answer(response, 422, { code });
      } finally {
        pairing = false;
      }
    }
    if (call === 'POST forget') {
      forget();
      return answer(response, 200, status());
    }
    if (call === 'POST network') {
      void link?.networkChanged();
      return answer(response, 202, status());
    }
    if (call === 'POST active' || call === 'POST away') {
      link?.setActive(path === 'active');
      return answer(response, 200, status());
    }
    return answer(response, 404, { code: 'not_found' });
  }

  async function page(request, response) {
    if (!link)
      return answer(response, 503, { code: 'not_paired' });
    const gone = new AbortController();
    response.once('close', () => gone.abort());
    const { method } = request;
    const hasBody =
      request.headers['transfer-encoding'] !== undefined ||
      Number(request.headers['content-length'] ?? 0) > 0;
    let incoming;
    try {
      incoming = await link.fetch({
        method,
        path: request.url,
        headers: forComputer(request.headers),
        body: hasBody ? request : undefined,
        signal: gone.signal,
      });
    } catch {
      // An event stream tries again after a broken connection, but a status
      // such as 503 ends it for good, and the page would stay out of date.
      if (request.headers.accept === 'text/event-stream')
        return response.destroy();
      return answer(response, 503, { code: 'computer_offline' });
    }
    // Before anything else: a stream may fail at any time from here on.
    incoming.on('error', () => response.destroy());
    if (response.destroyed) return incoming.destroy();
    if (!link && state === 'removed') {
      incoming.resume();
      return answer(response, 503, { code: 'not_paired' });
    }
    const headers = forPage(incoming);
    let { statusCode } = incoming;
    if (headers.location !== undefined) {
      const to = redirect(headers.location);
      if (to === undefined) {
        delete headers.location;
        statusCode = 502;
      } else headers.location = to;
    }
    response.writeHead(statusCode, headers);
    response.flushHeaders();
    incoming.once('close', () => {
      // Cut off on the way: the page must not take it for the whole answer.
      if (!incoming.complete) response.destroy();
    });
    incoming.pipe(response);
  }

  async function handle(request, response) {
    const { port } = server.address();
    const origin = `http://127.0.0.1:${port}`;
    const { headers, url } = request;
    // Another name for this address would be another site's page.
    if (headers.host !== `127.0.0.1:${port}`)
      return answer(response, 421, { code: 'wrong_host' });
    if (!url?.startsWith('/') || /^\/[/\\]/.test(url) || url.includes('\\'))
      return answer(response, 400, { code: 'bad_path' });

    if (url.startsWith(OWN)) {
      const { pathname, searchParams } = new URL(url, origin);
      if (pathname === `${OWN}health`) return answer(response, 204);
      if (pathname.startsWith(`${OWN}control/`))
        return control(
          request,
          response,
          pathname.slice(`${OWN}control/`.length),
          searchParams,
        );
      if (
        request.method === 'GET' &&
        pathname === `${OWN}open` &&
        same(searchParams.get('launch'), launchSecret)
      )
        return answer(response, 303, undefined, {
          location: '/',
          'set-cookie': `${COOKIE}=${session}; Path=/; HttpOnly; SameSite=Strict`,
        });
      return answer(response, 403, { code: 'forbidden' });
    }

    // Cookies ignore ports, so another port's page is told apart here.
    const site = headers['sec-fetch-site'];
    if (
      !same(cookieOf(request), session) ||
      (site !== undefined && site !== 'same-origin' && site !== 'none') ||
      (headers.origin !== undefined && headers.origin !== origin)
    )
      return answer(response, 403, { code: 'forbidden' });
    // It would outlive the pairing. The rest is this app's own: a page could
    // pair another phone or end the session.
    if (headers['service-worker'] !== undefined)
      return answer(response, 403, { code: 'forbidden' });
    if (/^\/api\/mobile(?:[/?]|$)/i.test(url))
      return answer(response, 404, { code: 'not_found' });
    return page(request, response);
  }

  const server = createServer(
    // Uploads and streams last as long as they last.
    { requestTimeout: 0, maxHeaderSize: 16_384 },
    (request, response) => {
      response.on('error', () => {});
      handle(request, response).catch(() => {
        if (response.headersSent) response.destroy();
        else answer(response, 500, { code: 'failed' });
      });
    },
  );
  server.on('connect', (_request, socket) => socket.destroy());
  server.on('upgrade', (_request, socket) => socket.destroy());

  const stored = store.read();
  if (stored) open(stored);

  return {
    server,
    status,
    close() {
      link?.close();
      link = null;
      for (const wake of [...watchers]) wake();
      server.close();
      server.closeAllConnections();
    },
  };
}
