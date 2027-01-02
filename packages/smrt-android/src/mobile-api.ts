import { decodeBase64, encodeBase64 } from './device-body.js';
import { NativeDeviceError, type NativeRequest } from './media.js';

export interface MobileRequestInit {
  readonly method?: 'GET' | 'HEAD' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
  readonly headers?: HeadersInit;
  readonly body?: string | Blob | null;
  readonly signal?: AbortSignal | null;
}

const MAX_BYTES = 4 * 1024 * 1024;
export const UUID =
  /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/;
const ROUTE = /^\/api\/mobile(?:\/[a-z0-9]+(?:-[a-z0-9]+)*)+(?:\?[!-~]*)?$/;
const ALLOWED = new Set([
  'accept',
  'authorization',
  'content-type',
  'idempotency-key',
]);

export function invalidReply(): never {
  throw new NativeDeviceError(
    'invalid_response',
    'Invalid mobile API response',
  );
}

export function record(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value))
    invalidReply();
  return value as Record<string, unknown>;
}

async function encode(body: string | Blob): Promise<string> {
  if (typeof body !== 'string' && !(body instanceof Blob)) {
    throw new TypeError('Mobile API requests accept a string or Blob');
  }
  const blob = typeof body === 'string' ? new Blob([body]) : body;
  if (blob.size > MAX_BYTES)
    throw new RangeError('Mobile API request is too large');
  return encodeBase64(new Uint8Array(await blob.arrayBuffer()));
}

function response(value: unknown, method: string, paired: boolean): Response {
  const { status, headers: fields, body } = record(value);
  if (
    typeof status !== 'number' ||
    !Number.isInteger(status) ||
    status < 200 ||
    status > 599 ||
    (status >= 300 && status < 400 && (!paired || status !== 304)) ||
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
          paired &&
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

/** Shared wire format for mobile API calls from the packaged main frame. */
export function mobileApi<T extends object>(
  channel: 'paired' | 'server',
  handle: (value: T) => T,
  bridge?: NativeRequest,
) {
  async function send(method: string, params: object) {
    if (!bridge)
      throw new NativeDeviceError('unsupported', 'Device bridge unavailable');
    return bridge(`${channel}.${method}`, params);
  }

  async function forget(destination: T): Promise<void> {
    await send('forget', handle(destination));
  }

  // Forget any handle saved by a confirmation that completed after cancellation.
  async function exchange<R>(
    method: 'pair' | 'request' | 'confirm' | 'discover',
    params: object,
    signal: AbortSignal | null | undefined,
    parse: (result: unknown) => R,
    discard?: (result: R) => Promise<void>,
  ): Promise<R> {
    signal?.throwIfAborted();
    const requestId = crypto.randomUUID();
    return new Promise<R>((resolve, reject) => {
      const cancel = () => {
        reject(signal?.reason);
        void send('cancel', { requestId }).catch(() => {});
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
        const { available } = record(await send('available', {}));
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

    async request(
      destination: T,
      path: string,
      init: MobileRequestInit = {},
    ): Promise<Response> {
      const identity = handle(destination);
      const { method = 'GET', signal } = init;
      signal?.throwIfAborted();
      if (
        typeof path !== 'string' ||
        path.length > 4096 ||
        !ROUTE.test(path) ||
        /[#\\]/.test(path) ||
        path.split('?')[0] === '/api/mobile/pair' ||
        (channel === 'server' &&
          path.split('?')[0] === '/api/mobile/connection')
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
        'request',
        { ...identity, path, method, headers, body },
        signal,
        (result) => response(result, method, channel === 'paired'),
      );
    },

    exchange,
    forget,
  };
}
