import type { Duplex } from 'node:stream';
import type { WebSocket } from 'ws';

/** Time a stream has to close: its last bytes may still be on their way. */
export const STREAM_CLOSE_MS = 30_000;

/**
 * Bound the closing of a WebSocket whose peer ends only its half of the
 * connection. `ws` starts its own close timer when a close frame is sent. When
 * a connection ends without one, it only waits until everything has been
 * written, which has no end when the peer does not read.
 */
export function closeWithinOnceHalfClosed(
  webSocket: WebSocket,
  connection: Duplex,
  ms: number,
): void {
  connection.once('end', () => {
    const timer = setTimeout(() => webSocket.terminate(), ms);
    webSocket.once('close', () => clearTimeout(timer));
  });
}
