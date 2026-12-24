import { X509Certificate } from 'node:crypto';
import { isIP } from 'node:net';
import type { Duplex } from 'node:stream';
import { type ConnectionOptions, connect, type TLSSocket } from 'node:tls';
import { RELAY_ENDPOINT_PREFIX } from './endpoint.js';
import { pinsEqual, spkiPin } from './pin.js';

/** The pin of a certificate's key (PEM or DER). */
export async function certificatePin(
  certificate: string | Uint8Array,
): Promise<string> {
  const der = new X509Certificate(certificate).publicKey.export({
    type: 'spki',
    format: 'der',
  });
  return spkiPin(new Uint8Array(der));
}

export class PinMismatchError extends Error {
  readonly code = 'pin_mismatch';

  constructor() {
    super('the endpoint does not hold the key the ticket names');
    this.name = 'PinMismatchError';
  }
}

interface PinnedTlsOptions {
  /** The ticket's `pin`. */
  pin: string;
  /** ALPN protocols to offer, e.g. ['http/1.1']. */
  ALPNProtocols?: string[];
  /** Give up after this many milliseconds (default 10 000). */
  timeoutMs?: number;
}

export interface PinnedConnectOptions extends PinnedTlsOptions {
  /** A host name or IP address; an IPv6 literal may keep its brackets. */
  host: string;
  port: number;
}

export interface PinnedStreamOptions extends PinnedTlsOptions {
  /** An open byte stream to the endpoint, e.g. one a relay forwards. */
  stream: Duplex;
}

/**
 * Open a TLS connection to an endpoint that has no certificate from a public
 * authority, trusting exactly the key the ticket pins. Resolves only after
 * the handshake and the pin check, so nothing (least of all the ticket) is
 * written to a machine holding another key; on a mismatch the socket is
 * destroyed and the promise rejects with {@link PinMismatchError}.
 *
 * Pass `stream` to run the same TLS over a connection that is already open,
 * such as one through a relay: whoever carries it cannot answer for the
 * pinned key.
 *
 * Chain validation is off because the pin replaces it: the pinned key is the
 * whole trust decision. Session resumption is not offered, so every
 * connection presents the certificate that is checked.
 */
export function connectPinned(
  options: PinnedConnectOptions | PinnedStreamOptions,
): Promise<TLSSocket> {
  const stream = 'stream' in options ? options.stream : undefined;
  let target: ConnectionOptions;
  if ('stream' in options) {
    target = { socket: options.stream };
  } else {
    // `new URL(ep).hostname` keeps the brackets of an IPv6 literal.
    const host = /^\[.*\]$/.test(options.host)
      ? options.host.slice(1, -1)
      : options.host;
    target = {
      host,
      port: options.port,
      ...(isIP(host) ? {} : { servername: host }),
    };
  }
  return new Promise((resolve, reject) => {
    const socket = connect({
      ...target,
      rejectUnauthorized: false,
      ...(options.ALPNProtocols
        ? { ALPNProtocols: options.ALPNProtocols }
        : {}),
    });
    let settled = false;
    const fail = (error: unknown) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      socket.destroy();
      stream?.destroy();
      reject(error);
    };
    const timer = setTimeout(
      () => fail(new Error('the pinned connection timed out')),
      options.timeoutMs ?? 10_000,
    );
    socket.once('error', fail);
    // A stream can end without an error before the handshake is done.
    socket.once('close', () =>
      fail(new Error('the connection closed before it was secure')),
    );
    socket.once('secureConnect', () => {
      void (async () => {
        try {
          const certificate = socket.getPeerX509Certificate();
          const actual = certificate
            ? await spkiPin(
                new Uint8Array(
                  certificate.publicKey.export({ type: 'spki', format: 'der' }),
                ),
              )
            : '';
          if (!pinsEqual(actual, options.pin)) throw new PinMismatchError();
          if (settled) return;
          settled = true;
          clearTimeout(timer);
          resolve(socket);
        } catch (error) {
          fail(error);
        }
      })();
    });
  });
}

export interface EndpointFailure {
  endpoint: string;
  error: unknown;
}

/** No endpoint of the ticket led to the pinned key. */
export class NoEndpointReachedError extends Error {
  readonly code = 'no_endpoint_reached';
  /** What happened at each endpoint, in the order tried. */
  readonly failures: readonly EndpointFailure[];

  constructor(failures: readonly EndpointFailure[]) {
    super('none of the endpoints of the ticket could be reached');
    this.name = 'NoEndpointReachedError';
    this.failures = failures;
  }
}

export interface ConnectEndpointsOptions {
  /** `ticketEndpoints(claims)`; tried in this order. */
  endpoints: readonly string[];
  /** The ticket's `pin`, the same at every endpoint. */
  pin: string;
  ALPNProtocols?: string[];
  /**
   * How long one endpoint may take (default 5 000 ms). Away from home a LAN
   * address usually answers nothing at all, so this is the wait before the
   * next endpoint is tried.
   */
  timeoutMs?: number;
  /**
   * Opens a relay endpoint (`relay+wss://...`): `dialRelay` from
   * `@happyvertical/smrt-access-relay/client`. Without it those are skipped.
   */
  dialRelay?: (endpoint: string) => Promise<Duplex>;
}

export interface ConnectedEndpoint {
  socket: TLSSocket;
  /** The endpoint that answered with the pinned key. */
  endpoint: string;
}

/**
 * Try each endpoint in order and return the first that holds the pinned key.
 * A machine with another key at one address (the same private address on
 * someone else's network) is refused before anything is sent to it, and the
 * next endpoint is tried. Rejects with {@link NoEndpointReachedError}.
 */
export async function connectEndpoints(
  options: ConnectEndpointsOptions,
): Promise<ConnectedEndpoint> {
  const { pin, ALPNProtocols, timeoutMs = 5_000 } = options;
  const failures: EndpointFailure[] = [];
  for (const endpoint of options.endpoints) {
    try {
      const tls = { pin, ALPNProtocols, timeoutMs };
      if (endpoint.startsWith(RELAY_ENDPOINT_PREFIX)) {
        if (!options.dialRelay)
          throw new Error('this client cannot use a relay');
        const stream = await options.dialRelay(endpoint);
        return { socket: await connectPinned({ ...tls, stream }), endpoint };
      }
      const url = new URL(endpoint);
      if (url.protocol !== 'https:' && url.protocol !== 'wss:')
        throw new Error('this client cannot use the scheme of the endpoint');
      const socket = await connectPinned({
        ...tls,
        host: url.hostname,
        port: Number(url.port || 443),
      });
      return { socket, endpoint };
    } catch (error) {
      failures.push({ endpoint, error });
    }
  }
  throw new NoEndpointReachedError(failures);
}
