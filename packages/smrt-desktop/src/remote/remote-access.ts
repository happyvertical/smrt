/**
 * Remote access: the desktop holds an outbound connection to a relay and
 * serves the phones it announces through the LAN listener.
 *
 * It runs unattended. Whatever happens to the connection, it tries again: soon
 * after a network failure, slowly after a refusal, for as long as it is on.
 */
import type { Duplex } from 'node:stream';
import {
  type AccessRelayKey,
  type DesktopControl,
  type DesktopControlOptions,
  type OpenDesktopStreamOptions,
  openDesktopControl,
  openDesktopStream,
  RELAY_CLOSE,
} from '@happyvertical/smrt-access-relay/client';
import { relayEndpoint } from '@happyvertical/smrt-connection-ticket';
import type { LanIdentity } from '../lan/identity.js';
import type { LanServer } from '../lan/server.js';
import { relayedStreamHandler } from './bridge.js';
import { remoteAccessKey } from './key.js';

export type RemoteRefusal =
  /** The account does not include remote access (now). */
  | 'entitlement'
  /** The account has too many desktops connected. */
  | 'limit'
  /** The same install is connected from somewhere else, such as a copy. */
  | 'replaced'
  /** The relay does not accept this desktop's key or version. */
  | 'unauthorized';

export type RemoteAccessStatus =
  /** Turned off, or this product has no relay. Nothing connects out. */
  | { readonly state: 'off' }
  | { readonly state: 'connecting' }
  | { readonly state: 'connected' }
  /** The relay could not be reached. Tried again at `retryAt` (ISO time). */
  | { readonly state: 'waiting'; readonly retryAt: string }
  /** The relay said no. Still tried again, slowly, at `retryAt`. */
  | {
      readonly state: 'refused';
      readonly reason: RemoteRefusal;
      readonly retryAt: string;
    };

export interface RemoteAccessOptions {
  /**
   * The relay's URL, for example `wss://relay.example/`. Undefined when the
   * product has none: `start()` then does nothing.
   */
  readonly relay: string | undefined;
  /** The LAN identity: phones check the same key as on the home network. */
  readonly identity: Pick<LanIdentity, 'key' | 'certificate'>;
  /** The running LAN listener. Phones are served only while it listens. */
  readonly lan: Pick<LanServer, 'server'>;
  /** Extra certificate authorities (PEM) for a relay with a private one. */
  readonly ca?: string | readonly string[];
  /** Most simultaneous relayed connections. Default 32. */
  readonly maxStreams?: number;
  /** Called on every change of status. */
  readonly onStatus?: (status: RemoteAccessStatus) => void;
}

export interface RemoteAccess {
  /**
   * The endpoint to put last in a connection ticket, after the LAN ones.
   * Undefined when the product has no relay.
   */
  readonly endpoint: string | undefined;
  /** This desktop's id at the relay, for the service that grants access. */
  readonly desktopId: string;
  status(): RemoteAccessStatus;
  /** Turn remote access on. Returns at once and never throws for the network. */
  start(): void;
  /**
   * Turn it off: drop the connection and every relayed phone, also one that
   * is still being connected.
   */
  stop(): void;
  /**
   * Try again now instead of at `retryAt`, for example when the system wakes
   * or the person has just subscribed. Does nothing when connected or off.
   */
  retryNow(): void;
}

/** First wait after a failure; doubles up to {@link MAX_RETRY_MS}. */
export const FIRST_RETRY_MS = 1_000;
export const MAX_RETRY_MS = 60_000;
/** Wait after the relay refused. */
export const REFUSED_RETRY_MS = 5 * 60_000;
/** A connection this old was a good one: the next failure starts over. */
export const STABLE_MS = 30_000;
/** How often the relay is asked whether it is still there. */
export const PING_MS = 20_000;
/** A connection attempt or a ping unanswered for this long has failed. */
export const ANSWER_MS = 15_000;

/** Everything outside this module's logic, so tests can replace it. */
export interface RemoteSeams {
  openControl(options: DesktopControlOptions): DesktopControl;
  openStream(options: OpenDesktopStreamOptions): Promise<Duplex>;
  now(): number;
  /** Run once after `ms`; returns the cancel function. */
  after(ms: number, run: () => void): () => void;
  /** 0 to 1. */
  random(): number;
}

const realSeams: RemoteSeams = {
  openControl: openDesktopControl,
  openStream: openDesktopStream,
  now: Date.now,
  after: (ms, run) => {
    const timer = setTimeout(run, ms).unref();
    return () => clearTimeout(timer);
  },
  random: Math.random,
};

const REFUSALS = new Map<number, RemoteRefusal>([
  [RELAY_CLOSE.notEntitled, 'entitlement'],
  [RELAY_CLOSE.limit, 'limit'],
  [RELAY_CLOSE.replaced, 'replaced'],
  [RELAY_CLOSE.unauthorized, 'unauthorized'],
  [RELAY_CLOSE.badMessage, 'unauthorized'],
]);

/** Prepare remote access. Nothing connects out until `start()`. */
export function createRemoteAccess(
  options: RemoteAccessOptions,
): Promise<RemoteAccess> {
  return createRemoteAccessWith(options, realSeams);
}

export async function createRemoteAccessWith(
  options: RemoteAccessOptions,
  seams: RemoteSeams,
): Promise<RemoteAccess> {
  const { relay, ca, maxStreams = 32 } = options;
  if (!Number.isSafeInteger(maxStreams) || maxStreams < 1)
    throw new TypeError('maxStreams must be a positive integer');
  const key: AccessRelayKey = await remoteAccessKey(options.identity);
  // Also checks the relay's URL, before anything is turned on.
  const endpoint =
    relay === undefined
      ? undefined
      : relayEndpoint({ relayUrl: relay, desktopId: key.desktopId });
  const serve = relayedStreamHandler(options.identity, options.lan.server);

  let status: RemoteAccessStatus = Object.freeze({ state: 'off' });
  let failures = 0;
  let control: DesktopControl | undefined;
  /** Changes with every attempt; callbacks of an older one are ignored. */
  let generation = 0;
  /** The one timer: the next attempt, the next ping or the wait for a pong. */
  let cancelTimer = () => {};
  const streams = new Set<Duplex>();
  /** Ends the dials of the current connection when it is dropped. */
  let dials = new AbortController();
  /** Streams being picked up, which count towards `maxStreams`. */
  let opening = 0;

  function setStatus(next: RemoteAccessStatus): void {
    status = Object.freeze(next);
    try {
      options.onStatus?.(status);
    } catch {
      // The app's display must not stop the connection.
    }
  }

  function schedule(ms: number, run: () => void): void {
    cancelTimer();
    cancelTimer = seams.after(ms, run);
  }

  /** Forget the current connection, whatever state it is in. */
  function drop(): void {
    generation += 1;
    cancelTimer();
    cancelTimer = () => {};
    const dropped = control;
    control = undefined;
    dropped?.terminate();
    dials.abort();
    dials = new AbortController();
    for (const stream of streams) stream.destroy();
    streams.clear();
  }

  function retry(code: number): void {
    drop();
    const reason = REFUSALS.get(code);
    const longest = reason
      ? REFUSED_RETRY_MS
      : Math.min(MAX_RETRY_MS, FIRST_RETRY_MS * 2 ** Math.min(failures, 16));
    // Half to all of it, so desktops a relay lost together do not all return
    // in the same moment.
    const wait = Math.round(longest * (0.5 + seams.random() / 2));
    // A refusal is an answer: the relay is there.
    failures = reason ? 0 : failures + 1;
    schedule(wait, connect);
    const retryAt = new Date(seams.now() + wait).toISOString();
    setStatus(
      reason
        ? { state: 'refused', reason, retryAt }
        : { state: 'waiting', retryAt },
    );
  }

  function connect(): void {
    if (relay === undefined) return;
    drop();
    const current = generation;
    const live = () => current === generation;
    let connectedAt: number | undefined;

    const lost = (code: number) => {
      if (!live()) return;
      if (connectedAt !== undefined && seams.now() - connectedAt >= STABLE_MS)
        failures = 0;
      retry(code);
    };
    // After sleep or a network change the old connection looks open and says
    // nothing, so silence counts as a lost connection.
    const expectAnswer = () => schedule(ANSWER_MS, () => lost(1006));
    const pingLater = () =>
      schedule(PING_MS, () => {
        expectAnswer();
        control?.ping();
      });

    setStatus({ state: 'connecting' });
    // The app may have called stop() from onStatus.
    if (!live()) return;
    expectAnswer();
    try {
      control = seams.openControl({
        relayUrl: relay,
        key,
        ca,
        timeoutMs: ANSWER_MS,
        onReady: () => {
          if (!live()) return;
          connectedAt = seams.now();
          pingLater();
          setStatus({ state: 'connected' });
        },
        onPong: () => {
          if (live() && connectedAt !== undefined) pingLater();
        },
        onOpen: (stream) => {
          if (live()) void pickUp(relay, stream, live);
        },
        onClose: lost,
      });
    } catch {
      lost(1006);
    }
  }

  async function pickUp(
    relayUrl: string,
    stream: string,
    live: () => boolean,
  ): Promise<void> {
    if (streams.size + opening >= maxStreams || !options.lan.server.listening) {
      control?.decline(stream);
      return;
    }
    opening += 1;
    try {
      const duplex = await seams.openStream({
        relayUrl,
        desktopId: key.desktopId,
        stream,
        ca,
        timeoutMs: ANSWER_MS,
        signal: dials.signal,
      });
      if (!live()) {
        duplex.destroy();
        return;
      }
      streams.add(duplex);
      duplex.once('close', () => streams.delete(duplex));
      serve(duplex);
    } catch {
      // The phone gave up or the network failed; it can ask again.
    } finally {
      opening -= 1;
    }
  }

  return {
    endpoint,
    desktopId: key.desktopId,
    status: () => status,
    start() {
      if (relay === undefined || status.state !== 'off') return;
      failures = 0;
      connect();
    },
    stop() {
      if (status.state === 'off') return;
      drop();
      setStatus({ state: 'off' });
    },
    retryNow() {
      if (status.state !== 'waiting' && status.state !== 'refused') return;
      connect();
    },
  };
}
