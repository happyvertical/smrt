// `build/embed.js`, published as `@happyvertical/smrt-app-shell/embed` (#5546).
// Source of the file `tools/kit-config.ts` writes next to the adapter-node output.
//
// For a host that owns its HTTP listener, its signals and its exit: importing
// this initialises the shell (the SvelteKit server and the runtime) WITHOUT
// listening for the app (phones, only if the owner turned phone access on,
// have a listener of their own), and exports the request handler, the drain and a desktop menu opt-in.
//
//   import { handler, drain } from '@happyvertical/smrt-app-shell/embed';
//   const server = http.createServer(handler);   // or app.use(handler)
//   ...
//   await drain();                                // then close your listener, exit
//
// `drain` never closes a listener, installs a signal handler or exits.
// BODY_SIZE_LIMIT (imports) is raised here, before the handler reads it, unless
// the host set its own.
import { parseCookie } from 'cookie';

process.env.BODY_SIZE_LIMIT ??= '__IMPORT_MAX_BYTES__';
const { env_prefix, origin } = await import('./adapter-node.js');
// Capture the same origin and proxy configuration as adapter-node at startup.
const env = (name) => process.env[env_prefix + name];
const configuredOrigin = env('ORIGIN');
const protocolHeader = env('PROTOCOL_HEADER')?.toLowerCase();
const hostHeader = env('HOST_HEADER')?.toLowerCase();
const portHeader = env('PORT_HEADER')?.toLowerCase();

const { handler: shell } = await import('./handler.js');
const publicOrigin =
  origin || (configuredOrigin && new URL(configuredOrigin).origin);
// `hooks.server.ts` publishes the host controls from inside the server bundle (a
// separate module instance from this file) under this registry symbol.
const slot = globalThis[Symbol.for('@happyvertical/smrt-app-shell/embed')];
if (!slot || typeof slot.drain !== 'function') {
  throw new Error(
    '@happyvertical/smrt-app-shell/embed: the shell did not publish its drain (is this a production build?)',
  );
}

/**
 * Node request listener and connect/express middleware. The shell serves every
 * path (static files, then the app), so `next` is only a fallback for a
 * request nothing answered.
 */
export const handler = (req, res, next) =>
  shell(
    req,
    res,
    next ??
      (() => {
        res.statusCode = 404;
        res.end();
      }),
  );

function singleHeader(req, name) {
  if (!name) return undefined;
  const value = req.headersDistinct?.[name] ?? req.headers[name];
  const first = Array.isArray(value) ? value[0] : value;
  if ((Array.isArray(value) && value.length > 1) || first?.includes(',')) {
    throw new Error('Ambiguous proxy header');
  }
  return first;
}

function requestOrigin(req) {
  if (publicOrigin) return publicOrigin;
  const protocol = decodeURIComponent(
    singleHeader(req, protocolHeader) || 'https',
  );
  const host =
    singleHeader(req, hostHeader) || singleHeader(req, 'host');
  const port = singleHeader(req, portHeader);
  if (
    !/^https?$/i.test(protocol) ||
    !host ||
    /[/\\@?#\s]/.test(host) ||
    (port && !/^\d+$/.test(port))
  ) {
    throw new Error('Invalid request origin');
  }
  const authority = port && !/:\d*$/.test(host) ? `${host}:${port}` : host;
  return `${protocol}://${authority}`;
}

/** Verify the browser cookie without dispatching a Shell route or reading the body. */
export async function getVerifiedSessionId(req) {
  try {
    if (!req.url?.startsWith('/')) return null;
    const headers = { ...req.headers };
    if (req.httpVersionMajor >= 2) {
      if (headers[':authority']) headers.host = headers[':authority'];
      for (const name of [':authority', ':method', ':path', ':scheme']) {
        delete headers[name];
      }
    }
    // Adapter-node's getRequest attaches stream listeners and wraps POST data.
    // The selector needs only the normalized request URL and headers.
    const request = new Request(`${requestOrigin(req)}${req.url}`, {
      method: req.method,
      headers: Object.entries(headers),
    });
    const url = new URL(request.url);
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return null;
    // The tenant selector treats a DNS trailing-dot alias as a neutral host.
    if (url.hostname.endsWith('.')) return null;
    const cookies = parseCookie(request.headers.get('cookie') ?? '');
    return await slot.getVerifiedSessionId(
      { url, request },
      (name) => cookies[name],
    );
  } catch {
    return null;
  }
}

// Phone access (#6447): if the owner turned it on, phones are served by this
// handler on a listener of its own, for whoever starts the shell. Off, the
// default, this listens on nothing. Not awaited and it never rejects.
void slot.servePhones?.(shell);

/** The ordered drain; the same promise on every call. */
export const drain = slot.drain;

/** Opt in before serving requests. The local desktop host owns /_desktop/support. */
export const enableDesktopSupportMenu = slot.enableDesktopSupportMenu;

/** Opt in to the cloud remote MCP resource before serving requests. */
export const configureRemoteMcp = slot.configureRemoteMcp;

/** Erase one expired private workbook source as a trusted cloud host. */
export const cleanupExpiredRemoteWorkbookSource =
  slot.cleanupExpiredRemoteWorkbookSource;
