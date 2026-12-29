/**
 * The desktop's LAN listener: HTTPS with the pinned LAN identity, running the
 * app's own request handler in the sidecar process for an allowlist of path
 * prefixes.
 *
 * It never forwards to the loopback server. Owner setup, the owner link and
 * local MCP credentials trust loopback callers, and a forwarded request would
 * arrive from 127.0.0.1. Here the handler sees the TCP peer, so
 * `getClientAddress()` is the client's LAN address and loopback trust never
 * applies.
 */
import type { IncomingMessage, ServerResponse } from 'node:http';
import { createServer, type Server } from 'node:https';
import type { AddressInfo } from 'node:net';
import type { LanIdentity } from './identity.js';
import { isPhonePage, phonePages } from './pages.js';

/** adapter-node's `handler` (from `build/handler.js`) has this shape. */
export type LanRequestHandler = (
  request: IncomingMessage,
  response: ServerResponse,
  next?: () => void,
) => unknown;

export interface StartLanServerOptions {
  readonly identity: Pick<LanIdentity, 'key' | 'certificate'>;
  readonly handler: LanRequestHandler;
  /** The port to listen on; 0 picks a free one. */
  readonly port: number;
  /** The address to bind; by default every interface. */
  readonly host?: string;
  /**
   * Path prefixes served, each beginning and ending with `/`. Every other
   * path gets a 404 before the handler runs. Default `['/api/mobile/']`.
   */
  readonly paths?: readonly string[];
  /**
   * Pages and routes served besides `paths`, as `PhoneAccessOptions.pages`
   * describes them. Default none.
   */
  readonly pages?: readonly string[];
  /** Most simultaneous connections. Default 64. */
  readonly maxConnections?: number;
}

export interface LanServer {
  readonly server: Server;
  /** The port bound, useful when `port` was 0. */
  readonly port: number;
  /** Stop listening and drop open connections. */
  close(): Promise<void>;
}

export const DEFAULT_LAN_PATHS: readonly string[] = Object.freeze([
  '/api/mobile/',
]);

/**
 * Headers that name a different client, host or scheme than the connection.
 * Behind this listener there is no proxy, so any such header comes from the
 * client itself. adapter-node reads the ones named by `ADDRESS_HEADER`,
 * `HOST_HEADER` and `PROTOCOL_HEADER`, with any `envPrefix`, when an app sets
 * them; those are removed too, so a client cannot claim to be 127.0.0.1.
 */
function forwardingHeaders(): Set<string> {
  const names = new Set([
    'forwarded',
    'x-forwarded-for',
    'x-forwarded-host',
    'x-forwarded-proto',
    'x-forwarded-port',
    'x-real-ip',
  ]);
  // Any prefix: adapter-node's `envPrefix` renames them (`MY_ADDRESS_HEADER`).
  for (const [variable, value] of Object.entries(process.env)) {
    if (!/(?:ADDRESS|HOST|PROTOCOL)_HEADER$/.test(variable)) continue;
    const name = value?.trim().toLowerCase();
    if (name) names.add(name);
  }
  return names;
}

function validPaths(paths: readonly string[]): readonly string[] {
  if (paths.length === 0) {
    throw new TypeError('the LAN listener needs at least one path prefix');
  }
  for (const path of paths) {
    if (
      !path.startsWith('/') ||
      !path.endsWith('/') ||
      path === '/' ||
      new URL(path, 'https://lan.invalid').pathname !== path
    ) {
      throw new TypeError(
        `a LAN path prefix must be a plain path that begins and ends with "/", not ${JSON.stringify(path)}`,
      );
    }
  }
  return [...paths];
}

/**
 * The request path if it is served, otherwise undefined. The path must be in
 * origin form and already normalized: a target whose path a URL parser would
 * change (dot segments, backslashes, a leading `//`) is refused rather than
 * matched after normalization.
 */
export function servedPath(
  target: string | undefined,
  prefixes: readonly string[],
): string | undefined {
  if (!target?.startsWith('/') || target.startsWith('//')) {
    return undefined;
  }
  if (target.includes('#') || target.includes('\\')) return undefined;
  const query = target.indexOf('?');
  const path = query === -1 ? target : target.slice(0, query);
  let normalized: string;
  try {
    normalized = new URL(path, 'https://lan.invalid').pathname;
  } catch {
    return undefined;
  }
  if (normalized !== path) return undefined;
  return prefixes.some((prefix) => path.startsWith(prefix)) ? path : undefined;
}

function refuse(response: ServerResponse, status: number): void {
  response.writeHead(status, {
    'content-type': 'text/plain; charset=utf-8',
    'cache-control': 'no-store',
    connection: 'close',
  });
  response.end(
    status === 404
      ? 'Not found\n'
      : status === 400
        ? 'Bad request\n'
        : 'Server error\n',
  );
}

/**
 * Listen for LAN clients. Nothing is reachable on the LAN unless the app
 * calls this: the desktop wrapper starts the sidecar on loopback only.
 */
export async function startLanServer(
  options: StartLanServerOptions,
): Promise<LanServer> {
  const prefixes = validPaths(options.paths ?? DEFAULT_LAN_PATHS);
  const pages = phonePages(options.pages ?? []);
  if (
    !Number.isInteger(options.port) ||
    options.port < 0 ||
    options.port > 65535
  ) {
    throw new TypeError('the LAN port must be an integer from 0 to 65535');
  }
  const stripped = forwardingHeaders();
  const server = createServer(
    {
      key: options.identity.key,
      cert: options.identity.certificate,
      minVersion: 'TLSv1.2',
      headersTimeout: 15_000,
      // Pages upload files, and a phone away from home can be slow.
      requestTimeout: pages.length > 0 ? 15 * 60_000 : 60_000,
      // A page asks for many files; through a relay each connection is slow.
      keepAliveTimeout: pages.length > 0 ? 30_000 : 5_000,
      maxHeaderSize: 16_384,
    },
    (request, response) => {
      if (
        !servedPath(request.url, prefixes) &&
        !isPhonePage(request.url, pages)
      ) {
        refuse(response, request.url?.startsWith('/') ? 404 : 400);
        return;
      }
      for (const name of stripped) delete request.headers[name];
      try {
        const result = options.handler(request, response, () => {
          if (!response.headersSent) refuse(response, 404);
        });
        if (result instanceof Promise) {
          result.catch(() => {
            if (!response.headersSent) refuse(response, 500);
            else response.destroy();
          });
        }
      } catch {
        if (!response.headersSent) refuse(response, 500);
        else response.destroy();
      }
    },
  );
  server.maxConnections = options.maxConnections ?? 64;

  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen({ port: options.port, host: options.host }, () => {
      server.off('error', reject);
      resolve();
    });
  });

  return {
    server,
    port: (server.address() as AddressInfo).port,
    close: () =>
      new Promise<void>((resolve, reject) => {
        server.close((error) => (error ? reject(error) : resolve()));
        server.closeAllConnections();
      }),
  };
}
