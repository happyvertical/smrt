/**
 * `@happyvertical/smrt-access-relay/client`: both client sides of the relay.
 * A desktop opens a control connection and picks up phone streams; a phone
 * dials the relay endpoint of its ticket. Neither trusts the relay with
 * content: run TLS with the pinned key over the stream (`connectPinned`).
 */
import { Duplex } from 'node:stream';
import { parseRelayEndpoint } from '@happyvertical/smrt-connection-ticket';
import { type ClientOptions, WebSocket } from 'ws';
import { closeWithinOnceHalfClosed, STREAM_CLOSE_MS } from './closing.js';
import {
  type AccessRelayKey,
  assertRelayUrl,
  CONTROL_PIECES,
  type DesktopToRelay,
  MAX_CONTROL_MESSAGE_BYTES,
  MAX_STREAM_MESSAGE_BYTES,
  parseRelayMessage,
  RELAY_CLOSE,
  relayPathUrl,
  STREAM_PIECES,
  signControlChallenge,
} from './protocol.js';

export {
  ACCESS_RELAY_PROTOCOL,
  type AccessRelayKey,
  accessRelayKey,
  RELAY_CLOSE,
} from './protocol.js';

interface DialOptions {
  /** Extra certificate authorities (PEM) for a relay with a private one. */
  readonly ca?: string | readonly string[];
  /** Give up connecting after this long. Default 10 000 ms. */
  readonly timeoutMs?: number;
}

export interface StreamDialOptions extends DialOptions {
  /**
   * Gives up an unfinished dial at once: the promise rejects with the signal's
   * reason. A stream that is already open is not affected; destroy that one.
   */
  readonly signal?: AbortSignal;
}

function socketOptions(
  options: DialOptions,
  maxPayload: number,
): ClientOptions {
  return {
    handshakeTimeout: options.timeoutMs ?? 10_000,
    maxPayload,
    // Content is ciphertext; compressing it only costs memory.
    perMessageDeflate: false,
    ...(options.ca
      ? { ca: typeof options.ca === 'string' ? options.ca : [...options.ca] }
      : {}),
  };
}

function streamOptions(options: DialOptions): ClientOptions {
  return {
    ...socketOptions(options, MAX_STREAM_MESSAGE_BYTES),
    ...STREAM_PIECES,
  };
}

/**
 * The relay has no stream to give: the desktop is unknown, offline, not
 * entitled or busy. The relay does not say which.
 */
export class RelayUnavailableError extends Error {
  readonly code = 'relay_unavailable';

  constructor(readonly status: number) {
    super('the desktop cannot be reached through the relay now');
    this.name = 'RelayUnavailableError';
  }
}

/** Messages this side sends; larger writes are split. */
const SEND_BYTES = 65_536;

/**
 * An open stream connection as a Duplex. Not `ws`'s own: that one sends a
 * write of any size as one message, which the relay's message limit refuses,
 * and stays writable after the other side has gone.
 */
function webSocketDuplex(socket: WebSocket): Duplex {
  const stream = new Duplex({
    allowHalfOpen: false,
    read: () => socket.resume(),
    write(chunk: Buffer, _encoding, done) {
      const last = Math.max(0, Math.ceil(chunk.length / SEND_BYTES) - 1);
      for (let i = 0; i < last; i++)
        socket.send(chunk.subarray(i * SEND_BYTES, (i + 1) * SEND_BYTES));
      socket.send(chunk.subarray(last * SEND_BYTES), done);
    },
    final(done) {
      // What was written goes out before the close frame does.
      socket.close(RELAY_CLOSE.normal);
      done();
    },
    destroy(error, done) {
      // Closing already, it ends within `STREAM_CLOSE_MS`: by the timer of
      // `ws`, or by the one of `openStream` if the relay just hung up.
      if (socket.readyState === WebSocket.OPEN) socket.terminate();
      done(error);
    },
  });
  // The relay's first bytes can fail the stream before anyone else listens;
  // `openStream` then rejects.
  stream.on('error', () => {});
  socket.on('message', (data, isBinary) => {
    if (!isBinary)
      stream.destroy(new Error('the relay sent a message that is not binary'));
    else if (!stream.push(data as Buffer)) socket.pause();
  });
  socket.on('error', (error) => stream.destroy(error));
  socket.once('close', () => {
    if (!stream.destroyed) stream.push(null);
  });
  return stream;
}

async function openStream(
  url: string,
  options: ClientOptions,
  signal: AbortSignal | undefined,
): Promise<Duplex> {
  const stream = await new Promise<Duplex>((resolve, reject) => {
    signal?.throwIfAborted();
    const socket = new WebSocket(url, options);
    const abort = () => {
      fail(signal?.reason);
      socket.terminate();
    };
    const fail = (error: unknown) => {
      signal?.removeEventListener('abort', abort);
      reject(error);
    };
    signal?.addEventListener('abort', abort);
    socket.on('error', fail);
    socket.once('unexpected-response', (request, response) => {
      fail(new RelayUnavailableError(response.statusCode ?? 0));
      request.destroy();
    });
    socket.once('upgrade', (response) =>
      closeWithinOnceHalfClosed(socket, response.socket, STREAM_CLOSE_MS),
    );
    socket.once('open', () => {
      signal?.removeEventListener('abort', abort);
      socket.off('error', fail);
      resolve(webSocketDuplex(socket));
    });
  });
  // Bytes that came with the relay's answer were handled before this. Its
  // events are over, so a caller would never hear that the stream has ended.
  if (stream.destroyed)
    throw stream.errored ?? new Error('the stream ended as it opened');
  return stream;
}

/**
 * Open a byte stream to a desktop through the relay its ticket names. The
 * stream carries nothing yet and proves nothing: pass it to `connectPinned`,
 * or give this function to `connectEndpoints` as `dialRelay`.
 */
export async function dialRelay(
  endpoint: string,
  options: StreamDialOptions = {},
): Promise<Duplex> {
  const parsed = parseRelayEndpoint(endpoint);
  if (!parsed) throw new TypeError('not a relay endpoint');
  return openStream(
    relayPathUrl(parsed.relayUrl, parsed.desktopId, 'phone'),
    streamOptions(
      // The relay waits for the desktop before it answers.
      { ...options, timeoutMs: options.timeoutMs ?? 15_000 },
    ),
    options.signal,
  );
}

export interface OpenDesktopStreamOptions extends StreamDialOptions {
  readonly relayUrl: string;
  readonly desktopId: string;
  /** From `onOpen`. Works once, for a few seconds. */
  readonly stream: string;
}

/** Desktop: pick up the phone stream the relay announced. */
export async function openDesktopStream(
  options: OpenDesktopStreamOptions,
): Promise<Duplex> {
  assertRelayUrl(options.relayUrl);
  return openStream(
    relayPathUrl(options.relayUrl, options.desktopId, 'stream'),
    {
      ...streamOptions(options),
      headers: { authorization: `Bearer ${options.stream}` },
    },
    options.signal,
  );
}

export interface DesktopControlOptions extends DialOptions {
  readonly relayUrl: string;
  readonly key: AccessRelayKey;
  /** The relay accepted this desktop. */
  onReady(): void;
  /** A phone asks for this desktop; answer with `openDesktopStream`. */
  onOpen(stream: string): void;
  /** The relay answered a `ping()`. */
  onPong(): void;
  /**
   * The connection is over; called exactly once. `code` is one of
   * `RELAY_CLOSE`, another WebSocket code, or 1006 when the network failed.
   */
  onClose(code: number): void;
}

export interface DesktopControl {
  ping(): void;
  /** Tell the relay that this desktop will not pick up a stream. */
  decline(stream: string): void;
  /** Drop the connection at once. `onClose` still runs. */
  terminate(): void;
}

/** Desktop: open and authenticate the control connection. One attempt. */
export function openDesktopControl(
  options: DesktopControlOptions,
): DesktopControl {
  assertRelayUrl(options.relayUrl);
  const { relayUrl, key } = options;
  const socket = new WebSocket(
    relayPathUrl(relayUrl, key.desktopId, 'control'),
    {
      ...socketOptions(options, MAX_CONTROL_MESSAGE_BYTES),
      ...CONTROL_PIECES,
    },
  );
  let state: 'new' | 'challenged' | 'ready' = 'new';
  const send = (message: DesktopToRelay) => {
    if (socket.readyState === WebSocket.OPEN)
      socket.send(JSON.stringify(message));
  };

  // 'close' always follows 'error', and it is what the caller hears about.
  socket.on('error', () => {});
  socket.once('close', (code) => options.onClose(code));
  socket.on('pong', () => options.onPong());
  socket.on('message', (data, isBinary) => {
    const message = isBinary ? undefined : parseRelayMessage(String(data));
    if (message?.type === 'challenge' && state === 'new') {
      state = 'challenged';
      send({
        type: 'authenticate',
        publicKey: key.publicKey,
        signature: signControlChallenge(
          { relayUrl, desktopId: key.desktopId, nonce: message.nonce },
          key.privateKey,
        ),
      });
    } else if (message?.type === 'ready' && state === 'challenged') {
      state = 'ready';
      options.onReady();
    } else if (message?.type === 'open' && state === 'ready') {
      options.onOpen(message.stream);
    } else if (state !== 'ready' || isBinary) {
      socket.close(RELAY_CLOSE.badMessage);
    }
    // Once ready, a message of a later version is ignored.
  });

  return {
    ping: () => {
      if (socket.readyState === WebSocket.OPEN) socket.ping();
    },
    decline: (stream) => send({ type: 'decline', stream }),
    terminate: () => socket.terminate(),
  };
}
