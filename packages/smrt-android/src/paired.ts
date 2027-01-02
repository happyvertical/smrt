import {
  readTicketUnverified,
  ticketEndpoints,
} from '@happyvertical/smrt-connection-ticket';
import { decodeBase64, encodeBase64 } from './device-body.js';
import { NativeDeviceError, type NativeRequest } from './media.js';

/** Opaque reference to a native device credential and its desktop identity. */
export interface DesktopPairing {
  readonly pairingId: string;
  readonly pin: string;
}

export interface PairedRequestInit {
  readonly method?: 'GET' | 'HEAD' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
  readonly headers?: HeadersInit;
  readonly body?: string | Blob | null;
  readonly signal?: AbortSignal | null;
}

const MAX_BYTES = 4 * 1024 * 1024;
const UUID =
  /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/;
const ROUTE = /^\/api\/mobile(?:\/[a-z0-9]+(?:-[a-z0-9]+)*)+(?:\?[!-~]*)?$/;
const ALLOWED = new Set([
  'accept',
  'authorization',
  'content-type',
  'idempotency-key',
]);

function invalidReply(): never {
  throw new NativeDeviceError(
    'invalid_response',
    'Invalid paired API response',
  );
}

function record(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value))
    invalidReply();
  return value as Record<string, unknown>;
}

function handle({ pairingId, pin }: DesktopPairing): DesktopPairing {
  if (
    typeof pairingId !== 'string' ||
    !UUID.test(pairingId) ||
    typeof pin !== 'string' ||
    !/^[A-Za-z0-9_-]{43}$/.test(pin)
  ) {
    throw new TypeError('Invalid desktop pairing');
  }
  return { pairingId, pin };
}

async function encode(body: string | Blob): Promise<string> {
  if (typeof body !== 'string' && !(body instanceof Blob)) {
    throw new TypeError('Paired requests accept a string or Blob');
  }
  const blob = typeof body === 'string' ? new Blob([body]) : body;
  if (blob.size > MAX_BYTES)
    throw new RangeError('Paired request is too large');
  return encodeBase64(new Uint8Array(await blob.arrayBuffer()));
}

function response(value: unknown, method: string): Response {
  const { status, headers: fields, body } = record(value);
  if (
    typeof status !== 'number' ||
    !Number.isInteger(status) ||
    status < 200 ||
    status > 599 ||
    (status >= 300 && status < 400 && status !== 304) ||
    typeof body !== 'string' ||
    body.length > 4 * Math.ceil(MAX_BYTES / 3)
  )
    invalidReply();
  const headers = new Headers();
  for (const [key, field] of Object.entries(record(fields))) {
    const name = key.toLowerCase();
    if (
      typeof field !== 'string' ||
      (name !== 'content-type' &&
        name !== 'retry-after' &&
        !(
          status === 401 &&
          name === 'x-smrt-phone-pairing' &&
          field === 'none'
        ))
    )
      invalidReply();
    headers.set(name, field);
  }
  const bytes = decodeBase64(body);
  if (bytes.length > MAX_BYTES) invalidReply();
  const empty = method === 'HEAD' || [204, 205, 304].includes(status);
  return new Response(empty ? null : bytes, { status, headers });
}

/** Call approved API routes from an installed client. Pairing only admits the device. */
export function createPairedApi(bridge?: NativeRequest) {
  async function send(method: string, params: object) {
    if (!bridge)
      throw new NativeDeviceError('unsupported', 'Device bridge unavailable');
    return bridge(method, params);
  }

  async function forget(pairing: DesktopPairing): Promise<void> {
    await send('paired.forget', handle(pairing));
  }

  // A cancelled pairing can still win the race to native storage. Discard
  // that late result so there is no inaccessible device credential left.
  async function exchange<T>(
    method: 'paired.pair' | 'paired.request',
    params: object,
    signal: AbortSignal | null | undefined,
    parse: (result: unknown) => T,
    discard?: (result: T) => Promise<void>,
  ): Promise<T> {
    signal?.throwIfAborted();
    const requestId = crypto.randomUUID();
    return new Promise<T>((resolve, reject) => {
      const cancel = () => {
        reject(signal?.reason);
        void send('paired.cancel', { requestId }).catch(() => {});
      };
      signal?.addEventListener('abort', cancel, { once: true });
      send(method, { ...params, requestId })
        .then(parse)
        .then((result) => {
          if (signal?.aborted) void discard?.(result).catch(() => {});
          else resolve(result);
        }, reject)
        .finally(() => signal?.removeEventListener('abort', cancel));
    });
  }

  return {
    async available(): Promise<boolean> {
      try {
        const { available } = record(await send('paired.available', {}));
        if (typeof available !== 'boolean') invalidReply();
        return available;
      } catch (error) {
        if (
          error instanceof NativeDeviceError &&
          (error.code === 'unsupported' || error.code === 'unavailable')
        )
          return false;
        throw error;
      }
    },

    async pair(
      text: string,
      name: string,
      signal?: AbortSignal,
    ): Promise<DesktopPairing> {
      const deviceName = name.trim();
      if (
        !deviceName ||
        deviceName.length > 128 ||
        /\p{Cc}/u.test(deviceName)
      ) {
        throw new TypeError('Invalid device name');
      }
      const ticket = text.replace(/\s+/gu, '');
      const claims = readTicketUnverified(ticket);
      if (!claims.scope.includes('smrt.lan.pair')) {
        throw new TypeError('Ticket cannot pair a phone');
      }
      const endpoints = ticketEndpoints(claims).filter((endpoint) => {
        const url = new URL(endpoint);
        return (
          (url.protocol === 'https:' || url.protocol === 'wss:') &&
          url.pathname === '/' &&
          !endpoint.includes('?')
        );
      });
      if (!endpoints.length) throw new TypeError('No direct desktop address');
      const pin = claims.pin;
      return exchange(
        'paired.pair',
        { ticket, deviceName, endpoints, pin },
        signal,
        (value) => {
          const { pairingId } = record(value);
          if (typeof pairingId !== 'string' || !UUID.test(pairingId))
            invalidReply();
          return { pairingId, pin };
        },
        forget,
      );
    },

    async request(
      pairing: DesktopPairing,
      path: string,
      init: PairedRequestInit = {},
    ): Promise<Response> {
      const identity = handle(pairing);
      const { method = 'GET', signal } = init;
      signal?.throwIfAborted();
      if (
        typeof path !== 'string' ||
        path.length > 4096 ||
        !ROUTE.test(path) ||
        /[#\\]/.test(path) ||
        path.split('?')[0] === '/api/mobile/pair'
      ) {
        throw new TypeError('Invalid mobile API path');
      }
      if (!['GET', 'HEAD', 'POST', 'PUT', 'PATCH', 'DELETE'].includes(method))
        throw new TypeError('Invalid mobile API method');
      if (init.body != null && (method === 'GET' || method === 'HEAD')) {
        throw new TypeError('GET and HEAD do not accept bodies');
      }
      const headers: Record<string, string> = {};
      new Headers(init.headers).forEach((value, key) => {
        if (!ALLOWED.has(key)) throw new TypeError('Unsupported header');
        headers[key] = value;
      });
      const body = init.body == null ? undefined : await encode(init.body);
      return exchange(
        'paired.request',
        { ...identity, path, method, headers, body },
        signal,
        (result) => response(result, method),
      );
    },

    forget,
  };
}
