/**
 * The relay: matches a phone to its desktop and forwards bytes.
 *
 * It holds everything in memory and nothing on disk. A desktop proves the key
 * its id is the hash of; the host says whether it may be here. A phone proves
 * nothing to the relay (the desktop checks its credential, inside TLS the
 * relay cannot read), so all it can cause is one short-lived pending stream
 * per request, inside the limits.
 */
import { randomBytes } from 'node:crypto';
import type { IncomingMessage, Server, ServerResponse } from 'node:http';
import type { Duplex } from 'node:stream';
import { type RawData, WebSocket, WebSocketServer } from 'ws';
import {
  type AccountLimits,
  ByteBudget,
  DEFAULT_ACCOUNT_LIMITS,
  DEFAULT_RELAY_LIMITS,
  type RelayLimits,
  resolveLimits,
} from './limits.js';
import {
  ACCESS_RELAY_PROTOCOL,
  assertRelayUrl,
  MAX_CONTROL_MESSAGE_BYTES,
  MAX_STREAM_MESSAGE_BYTES,
  parseDesktopMessage,
  parseRelayPath,
  RELAY_CLOSE,
  type RelayToDesktop,
  verifyControlChallenge,
} from './protocol.js';

export type EntitlementDecision =
  | {
      granted: true;
      /** The account whose limits apply. Never sent to a client. */
      accountId: string;
      /** Limits of this account; the rest come from `accountLimits`. */
      limits?: Partial<AccountLimits>;
    }
  | { granted: false };

/** For the host's logs and metering. There is no content to report. */
export type AccessRelayEvent =
  | { type: 'desktop_connected'; desktopId: string; accountId: string }
  | {
      type: 'desktop_disconnected';
      desktopId: string;
      accountId: string;
      /** The WebSocket close code (`RELAY_CLOSE`). */
      code: number;
    }
  | { type: 'desktop_refused'; desktopId: string; code: number }
  | {
      type: 'stream_closed';
      desktopId: string;
      accountId: string;
      bytesFromPhone: number;
      bytesFromDesktop: number;
      durationMs: number;
    };

export interface AccessRelayOptions {
  /**
   * This relay's public URL exactly as desktops are configured with it, for
   * example `wss://relay.example/`. Desktops sign over it.
   */
  readonly url: string;
  /**
   * Whether this desktop may use the relay, and for which account. Called
   * after the desktop proved its key, and again every `entitlementRecheckMs`.
   * A rejection is not a refusal: a new desktop is told to retry, a connected
   * one is kept for `entitlementGraceMs`.
   */
  readonly entitlement: (
    desktopId: string,
  ) => EntitlementDecision | Promise<EntitlementDecision>;
  /** Limits of accounts the host gives none for. */
  readonly accountLimits?: Partial<AccountLimits>;
  readonly limits?: Partial<RelayLimits>;
  readonly onEvent?: (event: AccessRelayEvent) => void;
}

export interface AccessRelay {
  /** Serve this relay on an HTTP server. */
  attach(server: Server): void;
  /**
   * Ask the host again now, for one desktop, one account or everyone, instead
   * of at the next periodic check. Resolves when it has been applied.
   */
  recheck(only?: { desktopId?: string; accountId?: string }): Promise<void>;
  stats(): { desktops: number; streams: number; sockets: number };
  /** Disconnect everyone and refuse what follows. */
  close(): void;
}

interface Account {
  readonly id: string;
  limits: AccountLimits;
  readonly budget: ByteBudget;
  desktops: number;
  streams: number;
}

interface Desktop {
  readonly id: string;
  readonly account: Account;
  readonly socket: WebSocket;
  readonly streams: Set<Stream>;
  /** When recent phone streams were opened, for the rate limit. */
  readonly opens: number[];
  entitledAt: number;
}

/** One phone's stream, from its request until both sides are closed. */
interface Stream {
  readonly token: string;
  readonly desktop: Desktop;
  /** Hands the phone its desktop connection; undefined once used. */
  join?: (desktopSocket: WebSocket) => void;
  readonly end: (code: number) => void;
}

function refuse(socket: Duplex, status: 404 | 503): void {
  const body = '{"error":"unavailable"}';
  socket.end(
    `HTTP/1.1 ${status} ${status === 404 ? 'Not Found' : 'Service Unavailable'}\r\n` +
      'Connection: close\r\nContent-Type: application/json\r\nCache-Control: no-store\r\n' +
      `Content-Length: ${body.length}\r\n\r\n${body}`,
    () => socket.destroy(),
  );
}

export function createAccessRelay(options: AccessRelayOptions): AccessRelay {
  assertRelayUrl(options.url);
  const limits = resolveLimits(DEFAULT_RELAY_LIMITS, options.limits);
  const accountDefaults = resolveLimits(
    DEFAULT_ACCOUNT_LIMITS,
    options.accountLimits,
  );
  const desktops = new Map<string, Desktop>();
  const accounts = new Map<string, Account>();
  /** Streams a desktop has yet to pick up, by their one-time token. */
  const pending = new Map<string, Stream>();
  const sockets = new Set<Duplex>();
  let pendingDesktops = 0;
  let streamCount = 0;
  let closed = false;

  const controlServer = new WebSocketServer({
    noServer: true,
    clientTracking: false,
    perMessageDeflate: false,
    maxPayload: MAX_CONTROL_MESSAGE_BYTES,
  });
  const streamServer = new WebSocketServer({
    noServer: true,
    clientTracking: false,
    perMessageDeflate: false,
    maxPayload: MAX_STREAM_MESSAGE_BYTES,
  });

  function emit(event: AccessRelayEvent): void {
    try {
      options.onEvent?.(event);
    } catch {
      // The host's logging must not break a connection.
    }
  }

  // -------------------------------------------------------------------------
  // Desktops
  // -------------------------------------------------------------------------

  /** Stop routing to a desktop and give back what it held. Runs once. */
  function removeDesktop(desktop: Desktop, code: number): void {
    if (desktops.get(desktop.id) !== desktop) return;
    desktops.delete(desktop.id);
    // The code a connection ended with may be one nobody can send (1006).
    const reason = code >= 4000 ? code : RELAY_CLOSE.goingAway;
    for (const stream of [...desktop.streams]) stream.end(reason);
    desktop.account.desktops -= 1;
    if (desktop.account.desktops === 0) accounts.delete(desktop.account.id);
    emit({
      type: 'desktop_disconnected',
      desktopId: desktop.id,
      accountId: desktop.account.id,
      code,
    });
  }

  function disconnect(desktop: Desktop, code: number): void {
    removeDesktop(desktop, code);
    desktop.socket.close(code);
  }

  function admit(
    socket: WebSocket,
    desktopId: string,
    decision: EntitlementDecision & { granted: true },
  ): Desktop | undefined {
    const accountLimits = resolveLimits(accountDefaults, decision.limits);
    const previous = desktops.get(desktopId);
    if (previous) disconnect(previous, RELAY_CLOSE.replaced);
    const account = accounts.get(decision.accountId) ?? {
      id: decision.accountId,
      limits: accountLimits,
      budget: new ByteBudget(accountLimits.bytesPerSecond, Date.now),
      desktops: 0,
      streams: 0,
    };
    account.limits = accountLimits;
    account.budget.setRate(accountLimits.bytesPerSecond);
    if (account.desktops >= accountLimits.maxDesktops) return undefined;
    accounts.set(account.id, account);
    account.desktops += 1;
    const desktop: Desktop = {
      id: desktopId,
      account,
      socket,
      streams: new Set(),
      opens: [],
      entitledAt: Date.now(),
    };
    desktops.set(desktopId, desktop);
    return desktop;
  }

  /** Ask the host again about a connected desktop and apply the answer. */
  async function recheckDesktop(desktop: Desktop): Promise<void> {
    let code: number | undefined;
    try {
      const decision = await options.entitlement(desktop.id);
      if (!decision.granted) code = RELAY_CLOSE.notEntitled;
      // Another account now: let it connect again under that one.
      else if (decision.accountId !== desktop.account.id)
        code = RELAY_CLOSE.unavailable;
      else {
        desktop.account.limits = resolveLimits(
          accountDefaults,
          decision.limits,
        );
        desktop.account.budget.setRate(desktop.account.limits.bytesPerSecond);
        desktop.entitledAt = Date.now();
      }
    } catch {
      if (Date.now() - desktop.entitledAt > limits.entitlementGraceMs)
        code = RELAY_CLOSE.unavailable;
    }
    if (code !== undefined && desktops.get(desktop.id) === desktop)
      disconnect(desktop, code);
  }

  function acceptControl(socket: WebSocket, desktopId: string): void {
    const nonce = randomBytes(32).toString('base64url');
    const send = (message: RelayToDesktop) =>
      socket.send(JSON.stringify(message));
    let desktop: Desktop | undefined;
    let authenticating = false;
    let answered = false;
    let alive = true;

    const settle = () => {
      if (answered) return;
      answered = true;
      pendingDesktops -= 1;
      clearTimeout(handshake);
    };
    const turnAway = (code: number) => {
      settle();
      if (socket.readyState !== WebSocket.OPEN) return;
      socket.close(code);
      emit({ type: 'desktop_refused', desktopId, code });
    };
    pendingDesktops += 1;
    const handshake = setTimeout(
      () => turnAway(RELAY_CLOSE.timeout),
      limits.handshakeTimeoutMs,
    );
    const heartbeat = setInterval(() => {
      if (!alive) {
        socket.terminate();
        return;
      }
      alive = false;
      socket.ping();
    }, limits.heartbeatMs);
    let recheck: NodeJS.Timeout | undefined;

    socket.on('error', () => {});
    socket.on('pong', () => {
      alive = true;
    });
    socket.once('close', (code) => {
      settle();
      clearInterval(heartbeat);
      clearInterval(recheck);
      if (desktop) removeDesktop(desktop, code);
    });

    async function authenticate(
      publicKey: string,
      signature: string,
    ): Promise<void> {
      const proven = await verifyControlChallenge(
        { relayUrl: options.url, desktopId, nonce },
        publicKey,
        signature,
      );
      if (!proven) return turnAway(RELAY_CLOSE.unauthorized);
      let decision: EntitlementDecision;
      try {
        decision = await options.entitlement(desktopId);
        if (!decision.granted) return turnAway(RELAY_CLOSE.notEntitled);
        // Timed out, gone or shutting down while the host was deciding.
        if (answered || closed || socket.readyState !== WebSocket.OPEN) return;
        desktop = admit(socket, desktopId, decision);
      } catch {
        return turnAway(RELAY_CLOSE.unavailable);
      }
      if (!desktop) return turnAway(RELAY_CLOSE.limit);
      settle();
      const admitted = desktop;
      recheck = setInterval(
        () => void recheckDesktop(admitted),
        limits.entitlementRecheckMs,
      );
      emit({
        type: 'desktop_connected',
        desktopId,
        accountId: admitted.account.id,
      });
      send({ type: 'ready' });
    }

    socket.on('message', (data, isBinary) => {
      const message = isBinary ? undefined : parseDesktopMessage(String(data));
      if (message?.type === 'authenticate' && !authenticating) {
        authenticating = true;
        void authenticate(message.publicKey, message.signature);
      } else if (message?.type === 'decline' && desktop) {
        const stream = pending.get(message.stream);
        if (stream?.desktop === desktop) stream.end(RELAY_CLOSE.unavailable);
      } else if (!desktop) {
        turnAway(RELAY_CLOSE.badMessage);
      }
      // Once admitted, a message of a later version is ignored.
    });
    send({ type: 'challenge', protocol: ACCESS_RELAY_PROTOCOL, nonce });
  }

  // -------------------------------------------------------------------------
  // Streams
  // -------------------------------------------------------------------------

  /** Whether this desktop may be asked for one more stream now. */
  function mayOpen(desktop: Desktop): boolean {
    const { account, opens } = desktop;
    const now = Date.now();
    while (opens.length > 0 && now - (opens[0] as number) >= 60_000)
      opens.shift();
    if (
      account.streams >= account.limits.maxStreams ||
      opens.length >= account.limits.maxOpensPerMinute
    )
      return false;
    opens.push(now);
    return true;
  }

  /**
   * A phone asks for a desktop. Its WebSocket is accepted only once the
   * desktop has picked up, so until then the relay reads and buffers nothing
   * from it, and every refusal is the same 404.
   */
  function openPhone(
    request: IncomingMessage,
    socket: Duplex,
    head: Buffer,
    desktopId: string,
  ): void {
    const desktop = desktops.get(desktopId);
    if (!desktop || !mayOpen(desktop)) {
      refuse(socket, 404);
      return;
    }

    const { account } = desktop;
    const token = randomBytes(32).toString('base64url');
    const started = Date.now();
    const bytes = { phone: 0, desktop: 0 };
    let pair: { phone: WebSocket; desktop: WebSocket } | undefined;
    let idle: NodeJS.Timeout | undefined;
    let ended = false;

    const stream: Stream = {
      token,
      desktop,
      end: (code) => {
        if (ended) return;
        ended = true;
        clearTimeout(dial);
        clearTimeout(idle);
        pending.delete(token);
        desktop.streams.delete(stream);
        account.streams -= 1;
        streamCount -= 1;
        if (pair) {
          for (const side of [pair.phone, pair.desktop]) {
            // Paused by backpressure, it would not see the other side close.
            side.resume();
            side.close(code);
          }
        } else if (!socket.destroyed) {
          refuse(socket, 404);
        }
        emit({
          type: 'stream_closed',
          desktopId: desktop.id,
          accountId: account.id,
          bytesFromPhone: bytes.phone,
          bytesFromDesktop: bytes.desktop,
          durationMs: Date.now() - started,
        });
      },
      join: (desktopSocket) => {
        stream.join = undefined;
        clearTimeout(dial);
        pending.delete(token);
        let accepted = false;
        streamServer.handleUpgrade(request, socket, head, (phone) => {
          accepted = true;
          pair = { phone, desktop: desktopSocket };
          forward(phone, desktopSocket, 'phone');
          forward(desktopSocket, phone, 'desktop');
          touch();
        });
        // Not a WebSocket request after all: ws has answered it.
        if (!accepted) {
          desktopSocket.close(RELAY_CLOSE.normal);
          stream.end(RELAY_CLOSE.normal);
        }
      },
    };

    const touch = () => {
      clearTimeout(idle);
      if (ended) return;
      idle = setTimeout(
        () => stream.end(RELAY_CLOSE.timeout),
        account.limits.streamIdleMs,
      );
    };

    /**
     * Forward one direction. The source is paused until each message has been
     * written out and paid for, so a slow reader slows the sender instead of
     * filling the relay's memory.
     */
    const forward = (
      from: WebSocket,
      to: WebSocket,
      side: 'phone' | 'desktop',
    ) => {
      let waiting = 0;
      const release = () => {
        waiting -= 1;
        if (waiting === 0) from.resume();
      };
      from.on('error', () => {});
      from.once('close', () => stream.end(RELAY_CLOSE.normal));
      from.on('message', (data: RawData, isBinary) => {
        if (ended) return;
        if (!isBinary) {
          stream.end(RELAY_CLOSE.badMessage);
          return;
        }
        const { length } = data as Buffer;
        bytes[side] += length;
        touch();
        waiting += 1;
        from.pause();
        const wait = account.budget.take(length);
        to.send(data as Buffer, { binary: true }, () => {
          if (wait > 0) setTimeout(release, wait);
          else release();
        });
      });
    };

    const dial = setTimeout(
      () => stream.end(RELAY_CLOSE.timeout),
      limits.dialTimeoutMs,
    );
    account.streams += 1;
    streamCount += 1;
    desktop.streams.add(stream);
    pending.set(token, stream);
    socket.once('close', () => stream.end(RELAY_CLOSE.normal));
    desktop.socket.send(
      JSON.stringify({ type: 'open', stream: token } satisfies RelayToDesktop),
    );
  }

  /** A desktop picks up a stream it was told about. */
  function openDesktop(
    request: IncomingMessage,
    socket: Duplex,
    head: Buffer,
    desktopId: string,
  ): void {
    const token = /^Bearer ([A-Za-z0-9_-]{43})$/.exec(
      request.headers.authorization ?? '',
    )?.[1];
    const stream = token ? pending.get(token) : undefined;
    if (!stream || stream.desktop.id !== desktopId) {
      refuse(socket, 404);
      return;
    }
    streamServer.handleUpgrade(request, socket, head, (desktopSocket) => {
      if (stream.join) stream.join(desktopSocket);
      else desktopSocket.close(RELAY_CLOSE.normal);
    });
  }

  // -------------------------------------------------------------------------
  // HTTP
  // -------------------------------------------------------------------------

  function handleUpgrade(
    request: IncomingMessage,
    socket: Duplex,
    head: Buffer,
  ): void {
    socket.on('error', () => socket.destroy());
    if (closed || sockets.size >= limits.maxSockets) {
      refuse(socket, 503);
      return;
    }
    sockets.add(socket);
    socket.once('close', () => sockets.delete(socket));

    const route = parseRelayPath(options.url, request.url);
    if (!route) {
      refuse(socket, 404);
    } else if (route.path === 'phone') {
      openPhone(request, socket, head, route.desktopId);
    } else if (route.path === 'stream') {
      openDesktop(request, socket, head, route.desktopId);
    } else if (pendingDesktops >= limits.maxPendingDesktops) {
      refuse(socket, 503);
    } else {
      controlServer.handleUpgrade(request, socket, head, (control) =>
        acceptControl(control, route.desktopId),
      );
    }
  }

  function handleRequest(
    request: IncomingMessage,
    response: ServerResponse,
  ): void {
    const healthy = request.method === 'GET' && request.url === '/healthz';
    response.writeHead(healthy ? (closed ? 503 : 200) : 404, {
      'content-type': 'application/json',
      'cache-control': 'no-store',
    });
    response.end(healthy ? `{"ok":${!closed}}` : '{"error":"unavailable"}');
  }

  return {
    attach(server) {
      server.on('upgrade', handleUpgrade);
      server.on('request', handleRequest);
    },

    async recheck(only = {}) {
      await Promise.all(
        [...desktops.values()]
          .filter(
            (desktop) =>
              (only.desktopId === undefined || only.desktopId === desktop.id) &&
              (only.accountId === undefined ||
                only.accountId === desktop.account.id),
          )
          .map(recheckDesktop),
      );
    },

    stats: () => ({
      desktops: desktops.size,
      streams: streamCount,
      sockets: sockets.size,
    }),

    close() {
      closed = true;
      for (const desktop of [...desktops.values()])
        disconnect(desktop, RELAY_CLOSE.goingAway);
      // Give close frames a moment to leave, then end what is left.
      setTimeout(() => {
        for (const socket of sockets) socket.destroy();
      }, 250).unref();
    },
  };
}
