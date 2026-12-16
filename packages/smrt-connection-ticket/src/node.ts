import { X509Certificate } from 'node:crypto';
import { isIP } from 'node:net';
import { type ConnectionOptions, connect, type TLSSocket } from 'node:tls';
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

export interface PinnedConnectOptions {
  /** A host name or IP address; an IPv6 literal may keep its brackets. */
  host: string;
  port: number;
  /** The ticket's `pin`. */
  pin: string;
  /** ALPN protocols to offer, e.g. ['http/1.1']. */
  ALPNProtocols?: string[];
  /** Give up after this many milliseconds (default 10 000). */
  timeoutMs?: number;
}

/**
 * Open a TLS connection to an endpoint that has no certificate from a public
 * authority, trusting exactly the key the ticket pins. Resolves only after
 * the handshake and the pin check, so nothing (least of all the ticket) is
 * written to a machine holding another key; on a mismatch the socket is
 * destroyed and the promise rejects with {@link PinMismatchError}.
 *
 * Chain validation is off because the pin replaces it: the pinned key is the
 * whole trust decision. Session resumption is not offered, so every
 * connection presents the certificate that is checked.
 */
export function connectPinned(
  options: PinnedConnectOptions,
): Promise<TLSSocket> {
  // `new URL(ep).hostname` keeps the brackets of an IPv6 literal.
  const host = /^\[.*\]$/.test(options.host)
    ? options.host.slice(1, -1)
    : options.host;
  return new Promise((resolve, reject) => {
    const tlsOptions: ConnectionOptions = {
      host,
      port: options.port,
      rejectUnauthorized: false,
      ...(isIP(host) ? {} : { servername: host }),
      ...(options.ALPNProtocols
        ? { ALPNProtocols: options.ALPNProtocols }
        : {}),
    };
    const socket = connect(tlsOptions);
    const timer = setTimeout(() => {
      socket.destroy();
      reject(new Error('the pinned connection timed out'));
    }, options.timeoutMs ?? 10_000);
    socket.once('error', (error) => {
      clearTimeout(timer);
      reject(error);
    });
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
          clearTimeout(timer);
          if (!pinsEqual(actual, options.pin)) {
            socket.destroy();
            reject(new PinMismatchError());
            return;
          }
          resolve(socket);
        } catch (error) {
          clearTimeout(timer);
          socket.destroy();
          reject(error);
        }
      })();
    });
  });
}
