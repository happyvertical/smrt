/**
 * Hands a relayed byte stream to the LAN listener's own HTTPS handling: the
 * same key, path allowlist, header rules, gate and app handler.
 */
import type { Duplex } from 'node:stream';
import { createSecureContext, type SecureContext, TLSSocket } from 'node:tls';
import { RELAYED_CLIENT_ADDRESS } from '../lan/gate.js';
import type { LanIdentity } from '../lan/identity.js';
import type { LanServer } from '../lan/server.js';

const HANDSHAKE_TIMEOUT_MS = 10_000;

export type RelayedStreamHandler = (stream: Duplex) => void;

export function relayedStreamHandler(
  identity: Pick<LanIdentity, 'key' | 'certificate'>,
  server: LanServer['server'],
): RelayedStreamHandler {
  const secureContext: SecureContext = createSecureContext({
    key: identity.key,
    cert: identity.certificate,
    minVersion: 'TLSv1.2',
  });
  return (stream) => {
    stream.on('error', () => stream.destroy());
    if (!server.listening) {
      stream.destroy();
      return;
    }
    const socket = new TLSSocket(stream, {
      isServer: true,
      secureContext,
      ALPNProtocols: ['http/1.1'],
    });
    // The stream has no address of its own, and adapter-node reads this one.
    // `configurable` because the LAN gate may replace it too.
    Object.defineProperty(socket, 'remoteAddress', {
      value: RELAYED_CLIENT_ADDRESS,
      configurable: true,
    });
    const timer = setTimeout(() => socket.destroy(), HANDSHAKE_TIMEOUT_MS);
    socket.on('error', () => socket.destroy());
    socket.once('close', () => {
      clearTimeout(timer);
      stream.destroy();
    });
    socket.once('secure', () => {
      clearTimeout(timer);
      // Closed during the handshake: nothing would ever end this connection.
      if (!server.listening) {
        socket.destroy();
        return;
      }
      // What the listener emits for its own connections after the handshake.
      server.emit('secureConnection', socket);
    });
  };
}
