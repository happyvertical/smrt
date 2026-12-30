/**
 * Phone access: the one object an app's sidecar entry holds. It joins the LAN
 * identity, the listener, the gate, pairing tickets, the paired phones and
 * the three ways in: the local network, the owner's tailnet and a relay.
 */
import { networkInterfaces } from 'node:os';
import type {
  RelayRegistrationKey,
  RemoteAccess,
  RemoteAccessStatus,
} from '../remote/index.js';
import {
  LanDeviceRegistry,
  type PairedBy,
  type PairedDevice,
} from './devices.js';
import { boundEndpoints, capEndpoints, parseTailnetHost } from './endpoints.js';
import { bundledMobileRoutes, createLanGate, type LanGate } from './gate.js';
import { type LanIdentity, loadLanIdentity } from './identity.js';
import { phonePages } from './pages.js';
import {
  createPairingDesk,
  type PairingDesk,
  type PairingTicket,
} from './pairing.js';
import type { LanRequestHandler, LanServer } from './server.js';
import { startLanServer } from './server.js';

/** A relay the product configured. Without one, nothing ever connects out. */
export interface PhoneAccessRelay {
  /** The relay's own URL: `wss:`, ending in `/`, `wss://relay.example/`. */
  readonly url: string;
  /** Extra certificate authorities (PEM) for a relay with a private one. */
  readonly ca?: string | readonly string[];
  /** Most simultaneous relayed connections. Default 32. */
  readonly maxStreams?: number;
}

/**
 * What the owner chose and the host knows. The app stores these and passes
 * them again when it opens phone access.
 */
export interface PhoneAccessSettings {
  /** The owner turned on access through the relay. Default false. */
  readonly remoteEnabled: boolean;
  /**
   * The account includes the relay, as far as the host knows. Default false.
   * While the host cannot find out, pass what it knew last: the relay checks
   * for itself.
   */
  readonly relayGranted: boolean;
  /**
   * This computer's name or address on the owner's tailnet, as typed. Only
   * needed for a name, or when the address is not detected. Default null.
   */
  readonly tailnetHost: string | null;
}

export interface PhoneAccessOptions extends Partial<PhoneAccessSettings> {
  /**
   * An absolute directory the app owns, e.g. `lan` under `SMRT_DATA_DIR`. It
   * holds the LAN identity and the paired phones. Use one PhoneAccess per
   * directory.
   */
  readonly directory: string;
  /** The app's request handler: adapter-node's `handler`. */
  readonly handler: LanRequestHandler;
  /**
   * The app's pages and routes a paired phone may reach, besides
   * `/api/mobile/`. Default none: everything else is a 404 before the app
   * runs. List what a phone needs, never what it must not have:
   *
   * - `'/approvals'` is that page only, with SvelteKit's data request for it;
   *   `'/'` is the home page only.
   * - `'/m/'` is everything below `/m`, but not `/m` itself.
   *
   * Paths are matched as they arrive, in their plain spelling and exact case.
   * An entry that reaches a route which trusts this computer (`/setup`,
   * `/mcp`, `/api/_runtime`, `/_app/remote`) throws a `TypeError`.
   *
   * With a list, the app's answers are prepared for a phone: no `Set-Cookie`,
   * redirects inside the app become paths, and one to another address of this
   * computer is a 502. The app must take the phone's identity from
   * `bearerFor` or `pairedDeviceOf()`: a phone never has a session cookie.
   */
  readonly pages?: readonly string[];
  /**
   * Exact /api/mobile/ methods' paths served to bundled clients. Enabling
   * these paths reserves /api/mobile/ for bundled clients plus ticket
   * redemption. The app still authenticates the person on every operation.
   */
  readonly bundledRoutes?: readonly string[];
  /**
   * The port to listen on. Keep it fixed: a paired phone returns to the
   * address it was given. 0 picks a free one.
   */
  readonly port: number;
  /**
   * The address to bind; by default every interface, a tailnet's included.
   * With one address, phones reach that address only: for a LAN address the
   * tailnet endpoints, a `tailnetHost` too, are left out of status and
   * tickets. The relay works either way.
   */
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
  /**
   * How often `bearerFor` is asked again for a phone with a request that is
   * still open, such as an event stream; a null drops its open requests.
   * Default: 30 seconds.
   */
  readonly recheckMs?: number;
  /**
   * The app's own origin, which its handler sees in `Origin` on a phone's
   * requests. Default: `ORIGIN`, which the desktop wrapper sets.
   */
  readonly appOrigin?: string;
  /** The relay this product offers, if any. */
  readonly relay?: PhoneAccessRelay;
  /** Called on start, stop, `configure` and every change of the relay. */
  readonly onStatus?: (status: PhoneAccessStatus | null) => void;
  /** Milliseconds since the epoch; for tests. */
  readonly now?: () => number;
  /** This machine's network interfaces; for tests. */
  readonly interfaces?: typeof networkInterfaces;
}

/**
 * `failed`: the relay client could not be set up, for example because the
 * configured URL is not a relay's. LAN and tailnet work.
 */
export type PhoneAccessRelayStatus =
  | RemoteAccessStatus
  | { readonly state: 'failed' };

/** The ways in, each on its own: one failing does not stop another. */
export interface PhoneAccessStatus {
  readonly port: number;
  /** This desktop's key, as pairing tickets carry it. */
  readonly pin: string;
  /** Endpoints on the local network now. */
  readonly lan: readonly string[];
  /** Endpoints on a tailnet now: `tailnetHost`, then detected addresses. */
  readonly tailnet: readonly string[];
  /** `off` unless there is a relay, it is granted and the owner enabled it. */
  readonly relay: PhoneAccessRelayStatus;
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
   * local network, then the tailnet, then the relay. Beyond what a ticket
   * holds (8), the last LAN addresses are left out first.
   */
  readonly endpoints?: readonly string[];
  /** 1 second to 15 minutes; default 5 minutes. */
  readonly lifetimeSeconds?: number;
  /**
   * Who shows the code. Kept with the phone that uses it (`pairedBy`), so that
   * `bearerFor` can stop serving it once that person may no longer be acted
   * for. Not in the ticket and never sent to the phone.
   */
  readonly pairedBy?: PairedBy;
}

export type PhoneAccessErrorCode =
  | 'phone_access_off'
  | 'no_endpoint'
  | 'tailnet_host_invalid';

export class PhoneAccessError extends Error {
  readonly code: PhoneAccessErrorCode;

  constructor(code: PhoneAccessErrorCode) {
    super(
      code === 'phone_access_off'
        ? 'Phone access is off.'
        : code === 'no_endpoint'
          ? 'This computer has no network address a phone can reach.'
          : 'Enter only the name or address of this computer on the tailnet.',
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
  /**
   * Start listening, and connect to the relay when it is offered and enabled.
   * Does nothing when already on. It does not wait for the relay, and only
   * the listener can make it fail.
   */
  start(): Promise<PhoneAccessStatus>;
  /**
   * Stop listening, leave the relay, drop open connections and cancel unused pairing tickets.
   * Phones stay paired and work again after the next start.
   */
  stop(): Promise<void>;
  settings(): PhoneAccessSettings;
  /**
   * True when the product has a relay and the account includes it: whether to
   * show the owner the choice at all.
   */
  relayOffered(): boolean;
  /**
   * Change settings, on or off. The relay is joined or left at once; phones
   * on the local network notice nothing. Rejects with `tailnet_host_invalid`
   * and changes nothing when `tailnetHost` is not a name or address.
   */
  configure(changes: Partial<PhoneAccessSettings>): Promise<void>;
  /** Try the relay again now, for example when the system wakes. */
  retryRelay(): Promise<void>;
  /**
   * This desktop's id at the relay, or null without one. Register it with the
   * service that grants access before the relay is first used. Works while
   * phone access is off, and creates the identity if there is none yet.
   */
  relayDesktopId(): Promise<string | null>;
  /**
   * What registers this desktop with the service that grants access: the id,
   * the public key, and a `sign` that accepts only that service's claim. Null
   * without a relay. Like `relayDesktopId()`, it works while access is off.
   */
  relayRegistrationKey(): Promise<RelayRegistrationKey | null>;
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
  remote?: RemoteAccess;
  relayFailed?: boolean;
}

function readSettings(
  current: PhoneAccessSettings,
  changes: Partial<PhoneAccessSettings>,
): PhoneAccessSettings {
  let { tailnetHost } = current;
  if (changes.tailnetHost !== undefined) {
    const typed = changes.tailnetHost?.trim() || null;
    const host = typed && parseTailnetHost(typed);
    if (host === undefined) throw new PhoneAccessError('tailnet_host_invalid');
    tailnetHost = host;
  }
  return Object.freeze({
    remoteEnabled: changes.remoteEnabled ?? current.remoteEnabled,
    relayGranted: changes.relayGranted ?? current.relayGranted,
    tailnetHost,
  });
}

/**
 * Open phone access for an app. Nothing listens until `start()`. A damaged
 * list of paired phones rejects here instead of being treated as empty, and
 * so does a `tailnetHost` that cannot be one.
 */
export async function createPhoneAccess(
  options: PhoneAccessOptions,
): Promise<PhoneAccess> {
  const { relay, interfaces = networkInterfaces } = options;
  const pages = phonePages(options.pages ?? []);
  const bundledRoutes = bundledMobileRoutes(options.bundledRoutes ?? []);
  let settings = readSettings(
    { remoteEnabled: false, relayGranted: false, tailnetHost: null },
    options,
  );
  const devices = await LanDeviceRegistry.open(options);
  let running: Running | null = null;
  let transition: Promise<unknown> = Promise.resolve();
  /** Starts and stops run one after another. */
  function inTurn<T>(step: () => Promise<T>): Promise<T> {
    const result = transition.then(step);
    transition = result.catch(() => undefined);
    return result;
  }

  const relayOffered = () => relay !== undefined && settings.relayGranted;

  function direct(on: Running) {
    return boundEndpoints(
      on.listener.lan.port,
      options.host,
      settings.tailnetHost,
      interfaces(),
    );
  }

  function statusOf(on: Running): PhoneAccessStatus {
    const relayStatus: PhoneAccessRelayStatus = on.relayFailed
      ? { state: 'failed' }
      : (on.remote?.status() ?? { state: 'off' });
    return Object.freeze({
      port: on.listener.lan.port,
      pin: on.listener.identity.pin,
      ...direct(on),
      relay: relayStatus,
    });
  }

  function changed(): void {
    if (!options.onStatus) return;
    try {
      options.onStatus(running && statusOf(running));
    } catch {
      // The app's display must not stop phone access.
    }
  }

  /** Join or leave the relay, as the settings say. Never throws. */
  async function followRelay(on: Running): Promise<void> {
    if (!relay || !relayOffered() || !settings.remoteEnabled) {
      on.remote?.stop();
      on.remote = undefined;
      on.relayFailed = false;
      return;
    }
    if (on.remote) return;
    try {
      // Loaded here so that an app without a relay has no relay client.
      const { createRemoteAccess } = await import('../remote/index.js');
      const remote = await createRemoteAccess({
        relay: relay.url,
        ca: relay.ca,
        maxStreams: relay.maxStreams,
        identity: on.listener.identity,
        lan: on.listener.lan,
        // Its last words, after `stop()`, are reported with the rest.
        onStatus: () => on.remote === remote && running === on && changed(),
      });
      on.remote = remote;
      on.relayFailed = false;
      remote.start();
    } catch {
      on.relayFailed = true;
    }
  }

  return {
    status: () => running && statusOf(running),
    listener: () => running?.listener ?? null,

    start: () =>
      inTurn(async () => {
        if (running) return statusOf(running);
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
          recheckMs: options.recheckMs,
          appOrigin: options.appOrigin,
          pages: pages.length > 0,
          bundledRoutes,
        });
        const server = await startLanServer({
          identity,
          handler: gate.handler,
          port: options.port,
          host: options.host,
          pages,
          maxConnections: options.maxConnections,
        });
        const on: Running = {
          listener: Object.freeze({ identity, lan: server }),
          gate,
          pairing,
        };
        running = on;
        await followRelay(on);
        changed();
        return statusOf(on);
      }),

    stop: () =>
      inTurn(async () => {
        const stopping = running;
        running = null;
        stopping?.remote?.stop();
        await stopping?.listener.lan.close();
        if (stopping) changed();
        // Only "last seen" times can be pending; losing one is harmless.
        await devices.flush().catch(() => undefined);
      }),

    settings: () => settings,
    relayOffered,

    configure: (changes) =>
      inTurn(async () => {
        settings = readSettings(settings, changes);
        if (!running) return;
        await followRelay(running);
        changed();
      }),

    retryRelay: () =>
      inTurn(async () => {
        if (!running) return;
        if (running.remote) running.remote.retryNow();
        else {
          await followRelay(running);
          changed();
        }
      }),

    async relayDesktopId() {
      if (!relay) return null;
      const { remoteDesktopId } = await import('../remote/index.js');
      return remoteDesktopId(await loadLanIdentity(options));
    },

    async relayRegistrationKey() {
      if (!relay) return null;
      const { relayRegistrationKey } = await import('../remote/index.js');
      return relayRegistrationKey(await loadLanIdentity(options));
    },

    async createPairingTicket({ endpoints, lifetimeSeconds, pairedBy } = {}) {
      if (!running) throw new PhoneAccessError('phone_access_off');
      const { lan, tailnet } = direct(running);
      const remote = running.remote?.endpoint;
      const reachable =
        endpoints ??
        capEndpoints(
          [...lan, ...tailnet, ...(remote ? [remote] : [])],
          (endpoint) => lan.includes(endpoint),
        );
      if (reachable.length === 0) throw new PhoneAccessError('no_endpoint');
      return running.pairing.issue({
        endpoints: reachable,
        lifetimeSeconds,
        pairedBy,
      });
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
