/**
 * Phone access: the one object an app's sidecar entry holds. It joins the LAN
 * identity, the listener, the gate, pairing tickets and the paired phones.
 */

import { LanDeviceRegistry, type PairedDevice } from './devices.js';
import { lanEndpoints } from './endpoints.js';
import { createLanGate, type LanGate } from './gate.js';
import { type LanIdentity, loadLanIdentity } from './identity.js';
import {
  createPairingDesk,
  type PairingDesk,
  type PairingTicket,
} from './pairing.js';
import type { LanRequestHandler, LanServer } from './server.js';
import { startLanServer } from './server.js';

export interface PhoneAccessOptions {
  /**
   * An absolute directory the app owns, e.g. `lan` under `SMRT_DATA_DIR`. It
   * holds the LAN identity and the paired phones. Use one PhoneAccess per
   * directory.
   */
  readonly directory: string;
  /** The app's request handler: adapter-node's `handler`. */
  readonly handler: LanRequestHandler;
  /**
   * The port to listen on. Keep it fixed: a paired phone returns to the
   * address it was given. 0 picks a free one.
   */
  readonly port: number;
  /** The address to bind; by default every interface. */
  readonly host?: string;
  /** Most simultaneous connections. Default 64. */
  readonly maxConnections?: number;
  /**
   * The app session a paired phone acts as, for apps whose `/api/mobile`
   * routes sit behind a bearer guard such as `createMobileAuthHandlers()`
   * from smrt-users. Called on each request after the phone is verified; the
   * result replaces the phone's own credential and never leaves the desktop.
   * Return a session that is live now (the phone treats 401 as unpaired), or
   * null while the app cannot serve phones, which answers 503. Without it the
   * app sees no `Authorization` header and calls `pairedDeviceOf()`.
   */
  readonly bearerFor?: (
    device: PairedDevice,
  ) => string | null | Promise<string | null>;
  /** Milliseconds since the epoch; for tests. */
  readonly now?: () => number;
}

export interface PhoneAccessStatus {
  readonly port: number;
  /** This desktop's key, as pairing tickets carry it. */
  readonly pin: string;
}

/** What another transport, such as a relay client, serves phones through. */
export interface PhoneAccessListener {
  /** Holds the private key. Never log or send it. */
  readonly identity: LanIdentity;
  /** The gated listener. A new one is made by each start. */
  readonly lan: LanServer;
}

export interface CreatePairingTicketOptions {
  /**
   * Addresses the phone can reach this desktop at, best first. Default: the
   * listener on each network interface.
   */
  readonly endpoints?: readonly string[];
  /** 1 second to 15 minutes; default 5 minutes. */
  readonly lifetimeSeconds?: number;
}

export type PhoneAccessErrorCode = 'phone_access_off' | 'no_endpoint';

export class PhoneAccessError extends Error {
  readonly code: PhoneAccessErrorCode;

  constructor(code: PhoneAccessErrorCode) {
    super(
      code === 'phone_access_off'
        ? 'Phone access is off.'
        : 'This computer has no network address a phone can reach.',
    );
    this.name = 'PhoneAccessError';
    this.code = code;
  }
}

export interface PhoneAccess {
  /** The running listener, or null while phone access is off. */
  status(): PhoneAccessStatus | null;
  /**
   * The running listener and its identity, or null while phone access is off,
   * for a transport that brings phones in another way. Requests that arrive
   * on `lan.server` pass the same gate. Ask again after every start.
   */
  listener(): PhoneAccessListener | null;
  /** Start listening. Does nothing when already on. */
  start(): Promise<PhoneAccessStatus>;
  /**
   * Stop listening, drop open connections and cancel unused pairing tickets.
   * Phones stay paired and work again after the next start.
   */
  stop(): Promise<void>;
  /** A new single-use pairing ticket. Needs phone access to be on. */
  createPairingTicket(
    options?: CreatePairingTicketOptions,
  ): Promise<PairingTicket>;
  /** Paired phones, oldest first. Works while phone access is off. */
  listDevices(): PairedDevice[];
  /**
   * Unpair a phone: its open requests are dropped and its next one is
   * refused. False if it was not paired. Works while phone access is off.
   */
  revokeDevice(id: string): Promise<boolean>;
}

interface Running {
  readonly listener: PhoneAccessListener;
  readonly gate: LanGate;
  readonly pairing: PairingDesk;
  readonly status: PhoneAccessStatus;
}

/** The endpoints of a listener bound to `host`, or to every interface. */
function boundEndpoints(port: number, host: string | undefined): string[] {
  const endpoints = lanEndpoints(port);
  if (host === undefined || host === '0.0.0.0' || host === '::') {
    return endpoints;
  }
  const literal = host.includes(':') ? `[${host}]` : host;
  const bound = new URL(`https://${literal}:${port}/`).href;
  return endpoints.filter((endpoint) => endpoint === bound);
}

/**
 * Open phone access for an app. Nothing listens until `start()`. A damaged
 * list of paired phones rejects here instead of being treated as empty.
 */
export async function createPhoneAccess(
  options: PhoneAccessOptions,
): Promise<PhoneAccess> {
  const devices = await LanDeviceRegistry.open(options);
  let running: Running | null = null;
  let transition: Promise<unknown> = Promise.resolve();
  /** Starts and stops run one after another. */
  function inTurn<T>(step: () => Promise<T>): Promise<T> {
    const result = transition.then(step);
    transition = result.catch(() => undefined);
    return result;
  }

  return {
    status: () => running?.status ?? null,
    listener: () => running?.listener ?? null,

    start: () =>
      inTurn(async () => {
        if (running) return running.status;
        const identity = await loadLanIdentity(options);
        const pairing = await createPairingDesk({
          pin: identity.pin,
          now: options.now,
        });
        const gate = createLanGate({
          handler: options.handler,
          devices,
          pairing,
          bearerFor: options.bearerFor,
        });
        const server = await startLanServer({
          identity,
          handler: gate.handler,
          port: options.port,
          host: options.host,
          maxConnections: options.maxConnections,
        });
        const status = Object.freeze({ port: server.port, pin: identity.pin });
        running = {
          listener: Object.freeze({ identity, lan: server }),
          gate,
          pairing,
          status,
        };
        return status;
      }),

    stop: () =>
      inTurn(async () => {
        const stopping = running;
        running = null;
        await stopping?.listener.lan.close();
        // Only "last seen" times can be pending; losing one is harmless.
        await devices.flush().catch(() => undefined);
      }),

    async createPairingTicket({ endpoints, lifetimeSeconds } = {}) {
      if (!running) throw new PhoneAccessError('phone_access_off');
      const reachable =
        endpoints ?? boundEndpoints(running.status.port, options.host);
      if (reachable.length === 0) throw new PhoneAccessError('no_endpoint');
      return running.pairing.issue({ endpoints: reachable, lifetimeSeconds });
    },

    listDevices: () => devices.list(),

    async revokeDevice(id) {
      const revoked = devices.revoke(id);
      // The credential is already refused; end what it has open too.
      running?.gate.disconnect(id);
      return revoked;
    },
  };
}
