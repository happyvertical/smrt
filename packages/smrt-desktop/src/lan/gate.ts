/**
 * The gate in front of the app's handler on the LAN listener. A request is
 * either the pairing exchange, answered here, or carries the credential of a
 * phone that is paired now. Nothing else reaches the app.
 */
import type { IncomingMessage, ServerResponse } from 'node:http';
import type { LanDeviceRegistry, PairedDevice } from './devices.js';
import {
  PHONE_NOT_PAIRED,
  PHONE_PAIRING_HEADER,
  preparePhoneResponse,
} from './page-response.js';
import { type PairingDesk, PairingError } from './pairing.js';
import type { LanRequestHandler } from './server.js';

/** Where a phone redeems a pairing ticket (`POST`). */
export const LAN_PAIRING_PATH = '/api/mobile/pair';

/**
 * The client address the app sees for a phone whose connection someone
 * carries: a relay, or a tunnel client on this machine. From a reserved
 * documentation range (RFC 5737), so it is nobody's address and never
 * loopback. A carrier is not asked for the phone's address: it could lie.
 */
export const RELAYED_CLIENT_ADDRESS = '192.0.2.1';

const MAX_PAIR_BODY_BYTES = 16_384;

// A registered symbol: the app's bundle may hold its own copy of this module.
const DEVICE = Symbol.for('@happyvertical/smrt-desktop/lan-device');

/** Answer of `POST /api/mobile/pair`. */
export interface LanPairingResponse {
  /** The durable credential, for `Authorization: Bearer`. Sent once. */
  readonly accessToken: string;
  readonly tokenType: 'Bearer';
  readonly device: {
    readonly id: string;
    readonly name: string;
    readonly pairedAt: string;
  };
}

/**
 * The phone a gated request came from. In SvelteKit pass
 * `event.platform.req` (adapter-node). Undefined for a request that did not
 * come through the gate, such as one on the loopback server; no header can
 * set it.
 */
export function pairedDeviceOf(request: unknown): PairedDevice | undefined {
  return typeof request === 'object' && request !== null
    ? (request as { [DEVICE]?: PairedDevice })[DEVICE]
    : undefined;
}

export interface LanGateOptions {
  readonly handler: LanRequestHandler;
  readonly devices: LanDeviceRegistry;
  readonly pairing: PairingDesk;
  readonly bearerFor?: (
    device: PairedDevice,
  ) => string | null | Promise<string | null>;
  /** The app's own origin. Default: `ORIGIN`, which the wrapper sets. */
  readonly appOrigin?: string;
  /** Phones also get the app's pages: prepare its answers for them. */
  readonly pages?: boolean;
  /**
   * How often `bearerFor` is asked again for a phone with a request that is
   * still open, such as an event stream. Default: 30 seconds.
   */
  readonly recheckMs?: number;
}

/** See `recheckMs`. */
const RECHECK_MS = 30_000;

export interface LanGate {
  readonly handler: LanRequestHandler;
  /** Drop the open requests of one phone. */
  disconnect(deviceId: string): void;
}

function reply(
  response: ServerResponse,
  status: number,
  body: object,
  headers: Record<string, string> = {},
): void {
  // The phone may have gone while the request was being checked.
  if (response.headersSent || response.destroyed) return;
  response.writeHead(status, {
    'content-type': 'application/json',
    'cache-control': 'private, no-store',
    ...(status === 200 ? {} : { connection: 'close' }),
    ...headers,
  });
  response.end(JSON.stringify(body));
}

/** Undefined when the body is larger than allowed. */
async function readBody(request: IncomingMessage): Promise<string | undefined> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of request.iterator({ destroyOnReturn: false })) {
    size += (chunk as Buffer).length;
    if (size > MAX_PAIR_BODY_BYTES) return undefined;
    chunks.push(chunk as Buffer);
  }
  return Buffer.concat(chunks).toString('utf8');
}

/** Loopback trust reads the peer address, so a phone must never show one. */
function hideLoopbackPeer(request: IncomingMessage): void {
  const address = request.socket.remoteAddress;
  if (address && !/^(?:::1$|(?:::ffff:)?127\.)/i.test(address)) return;
  Object.defineProperty(request.socket, 'remoteAddress', {
    value: RELAYED_CLIENT_ADDRESS,
    configurable: true,
  });
}

/**
 * Node also keeps the headers as sent, and makes `headersDistinct` from those.
 * It counts them itself, so the values go and the entries stay.
 */
function blankRawCredentials(raw: string[]): void {
  for (let i = 0; i < raw.length; i += 2)
    if (/^(?:authorization|cookie)$/i.test(raw[i] ?? '')) raw[i + 1] = '';
}

export function createLanGate(options: LanGateOptions): LanGate {
  const { devices, pairing } = options;
  const active = new Map<string, Set<ServerResponse>>();
  const rechecks = new Map<string, NodeJS.Timeout>();

  function disconnect(deviceId: string): void {
    for (const response of active.get(deviceId) ?? []) response.destroy();
  }

  /**
   * An open request was allowed when it came. While one stays open, ask again
   * whether the phone may still be served, and drop its requests if not.
   */
  function recheckWhileOpen(device: PairedDevice): void {
    const { bearerFor } = options;
    if (!bearerFor || rechecks.has(device.id)) return;
    let asking = false;
    const timer = setInterval(async () => {
      if (asking) return;
      asking = true;
      try {
        // A failure to find out is not a yes.
        const bearer = await Promise.resolve(bearerFor(device)).catch(
          () => null,
        );
        if (bearer === null || !devices.has(device.id)) disconnect(device.id);
      } finally {
        asking = false;
      }
    }, options.recheckMs ?? RECHECK_MS);
    timer.unref();
    rechecks.set(device.id, timer);
  }
  const configuredOrigin = options.appOrigin ?? process.env.ORIGIN;
  const appOrigin = configuredOrigin && new URL(configuredOrigin).origin;

  /** `known` when the phone showed a credential, which is not valid now. */
  function refuseUnpaired(response: ServerResponse, known: boolean): void {
    reply(
      response,
      401,
      {
        error: 'This phone is not paired with this computer.',
        code: known ? 'invalid_bearer_token' : 'missing_bearer_token',
      },
      known && options.pages
        ? { [PHONE_PAIRING_HEADER]: PHONE_NOT_PAIRED }
        : {},
    );
  }

  async function pair(
    request: IncomingMessage,
    response: ServerResponse,
  ): Promise<void> {
    if (request.method !== 'POST') {
      reply(
        response,
        405,
        { error: 'Use POST.', code: 'method_not_allowed' },
        { allow: 'POST' },
      );
      return;
    }
    const text = await readBody(request);
    if (text === undefined) {
      reply(response, 413, {
        error: 'The request is too large.',
        code: 'invalid_request',
      });
      return;
    }
    let body: { ticket?: unknown; deviceName?: unknown } | null = null;
    try {
      body = JSON.parse(text);
    } catch {
      // Answered below.
    }
    const ticket = body?.ticket;
    if (typeof ticket !== 'string') {
      reply(response, 400, {
        error: 'Send a JSON object with the scanned ticket.',
        code: 'invalid_request',
      });
      return;
    }
    try {
      const { device, credential } = await pairing.redeem(ticket, (pairedBy) =>
        devices.add(body?.deviceName, pairedBy),
      );
      const answer: LanPairingResponse = {
        accessToken: credential,
        tokenType: 'Bearer',
        device: { id: device.id, name: device.name, pairedAt: device.pairedAt },
      };
      reply(response, 200, answer);
    } catch (error) {
      if (!(error instanceof PairingError)) throw error;
      reply(response, 401, { error: error.message, code: error.code });
    }
  }

  return {
    async handler(request, response, next) {
      hideLoopbackPeer(request);
      if (request.url?.split('?', 1)[0] === LAN_PAIRING_PATH) {
        await pair(request, response);
        return;
      }

      const credential = /^Bearer +(\S+)$/i.exec(
        request.headers.authorization ?? '',
      )?.[1];
      const device = credential ? devices.authenticate(credential) : undefined;
      if (!device) {
        refuseUnpaired(response, credential !== undefined);
        return;
      }

      // The paired phone is the whole identity of the request: the app gets
      // neither its credential nor a session cookie sent along with it.
      delete request.headers.authorization;
      delete request.headers.cookie;
      blankRawCredentials(request.rawHeaders);
      // SvelteKit refuses uploads and requests without a content type unless
      // `Origin` is the app's own, to stop a web page from using the cookies
      // of a browser. Here there are none and the credential was sent on
      // purpose, and a phone cannot know the origin: it is a loopback one.
      request.headers.origin = appOrigin ?? `https://${request.headers.host}`;
      if (options.bearerFor) {
        const bearer = await options.bearerFor(device);
        if (bearer === null) {
          // Not 401: a phone forgets its pairing on 401.
          reply(response, 503, {
            error: 'The app is not ready for this phone yet.',
            code: 'app_not_ready',
          });
          return;
        }
        request.headers.authorization = `Bearer ${bearer}`;
        if (!devices.has(device.id)) {
          refuseUnpaired(response, true);
          return;
        }
      }
      if (response.destroyed || request.socket.destroyed) return;

      const responses = active.get(device.id) ?? new Set<ServerResponse>();
      active.set(device.id, responses);
      responses.add(response);
      response.once('close', () => {
        responses.delete(response);
        if (responses.size === 0 && active.get(device.id) === responses) {
          active.delete(device.id);
          clearInterval(rechecks.get(device.id));
          rechecks.delete(device.id);
        }
      });
      recheckWhileOpen(device);
      devices.touch(device.id);
      Object.defineProperty(request, DEVICE, { value: device });
      if (options.pages) {
        preparePhoneResponse(response, {
          target: request.url ?? '/',
          appOrigin: request.headers.origin,
        });
      }
      await options.handler(request, response, next);
    },

    disconnect,
  };
}
