import { NativeDeviceError, type NativeRequest } from './media.js';

export type NativeAuthState =
  | 'signedOut'
  | 'pending'
  | 'exchanging'
  | 'signedIn'
  | 'expired'
  | 'cancelled'
  | 'failed';

export interface NativeUploadBinding {
  readonly owner: string;
  readonly destination: string;
  readonly authorized: boolean;
}

export interface NativeAuthStatus {
  readonly status: NativeAuthState;
  readonly signedIn: boolean;
  readonly owner?: string;
  readonly uploadBinding?: NativeUploadBinding;
}

export interface NativeAuthStartResult {
  readonly status: NativeAuthState;
  readonly signedIn?: boolean;
  readonly owner?: string;
  readonly uploadBinding?: NativeUploadBinding;
}

export type NativeAuthHttpMethod =
  | 'GET'
  | 'HEAD'
  | 'POST'
  | 'PUT'
  | 'PATCH'
  | 'DELETE';

export interface NativeAuthRequestInput {
  readonly url: string;
  readonly method?: NativeAuthHttpMethod;
  readonly headers?: Readonly<Record<string, string>>;
  readonly body?: string;
  readonly bodyBase64?: string;
  readonly expectedOwner?: string;
}

export interface NativeAuthResponse {
  readonly status: number;
  readonly statusText: string;
  readonly headers: Readonly<Record<string, string>>;
  readonly body: string | null;
  readonly bodyBase64: string;
}

export interface NativeAuthFetchOptions {
  readonly baseOrigin?: string;
  readonly expectedOwner?: string | (() => string | undefined);
}

const MAX_BODY_BYTES = 4 * 1024 * 1024;
const MAX_INLINE_BODY_JSON_CHARS = 6 * 1024 * 1024;
const INLINE_BODY_CHECK_THRESHOLD_CHARS = 1024 * 1024;
const AUTH_STATES = new Set<string>([
  'signedOut',
  'pending',
  'exchanging',
  'signedIn',
  'expired',
  'cancelled',
  'failed',
]);
const ALLOWED_METHODS = new Set<string>([
  'GET',
  'HEAD',
  'POST',
  'PUT',
  'PATCH',
  'DELETE',
]);
const NULL_BODY_STATUSES = new Set([204, 205, 304]);

const unavailableRequest: NativeRequest = async () => {
  throw new NativeDeviceError('unsupported', 'Device bridge unavailable');
};

function record(value: unknown, message: string): Record<string, unknown> {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) {
    throw new NativeDeviceError('invalid_response', message);
  }
  return value as Record<string, unknown>;
}

function parseUploadBinding(value: unknown): NativeUploadBinding {
  const entry = record(value, 'Invalid upload binding');
  if (
    typeof entry.owner !== 'string' ||
    !entry.owner ||
    typeof entry.destination !== 'string' ||
    typeof entry.authorized !== 'boolean'
  ) {
    throw new NativeDeviceError('invalid_response', 'Invalid upload binding');
  }
  return {
    owner: entry.owner,
    destination: entry.destination,
    authorized: entry.authorized,
  };
}

function parseAuthStatus(value: unknown): NativeAuthStatus {
  const entry = record(value, 'Invalid auth status');
  if (
    typeof entry.status !== 'string' ||
    !AUTH_STATES.has(entry.status) ||
    typeof entry.signedIn !== 'boolean'
  ) {
    throw new NativeDeviceError('invalid_response', 'Invalid auth status');
  }
  if (
    entry.owner !== undefined &&
    (typeof entry.owner !== 'string' || !entry.owner)
  ) {
    throw new NativeDeviceError('invalid_response', 'Invalid auth status');
  }
  return {
    status: entry.status as NativeAuthState,
    signedIn: entry.signedIn,
    ...(entry.owner === undefined ? {} : { owner: entry.owner }),
    ...(entry.uploadBinding === undefined
      ? {}
      : { uploadBinding: parseUploadBinding(entry.uploadBinding) }),
  };
}

function parseAuthStart(value: unknown): NativeAuthStartResult {
  const entry = record(value, 'Invalid auth start result');
  if (typeof entry.status !== 'string' || !AUTH_STATES.has(entry.status)) {
    throw new NativeDeviceError(
      'invalid_response',
      'Invalid auth start result',
    );
  }
  if (entry.signedIn !== undefined && typeof entry.signedIn !== 'boolean') {
    throw new NativeDeviceError(
      'invalid_response',
      'Invalid auth start result',
    );
  }
  if (
    entry.owner !== undefined &&
    (typeof entry.owner !== 'string' || !entry.owner)
  ) {
    throw new NativeDeviceError(
      'invalid_response',
      'Invalid auth start result',
    );
  }
  return {
    status: entry.status as NativeAuthState,
    ...(entry.signedIn === undefined ? {} : { signedIn: entry.signedIn }),
    ...(entry.owner === undefined ? {} : { owner: entry.owner }),
    ...(entry.uploadBinding === undefined
      ? {}
      : { uploadBinding: parseUploadBinding(entry.uploadBinding) }),
  };
}

function parseAuthResponse(value: unknown): NativeAuthResponse {
  const entry = record(value, 'Invalid auth response');
  if (
    typeof entry.status !== 'number' ||
    !Number.isInteger(entry.status) ||
    entry.status < 100 ||
    entry.status > 599 ||
    typeof entry.statusText !== 'string' ||
    (entry.body !== null && typeof entry.body !== 'string') ||
    typeof entry.bodyBase64 !== 'string'
  ) {
    throw new NativeDeviceError('invalid_response', 'Invalid auth response');
  }
  const rawHeaders = record(entry.headers, 'Invalid auth response headers');
  const headers: Record<string, string> = {};
  for (const [key, headerValue] of Object.entries(rawHeaders)) {
    if (typeof headerValue !== 'string') {
      throw new NativeDeviceError(
        'invalid_response',
        'Invalid auth response headers',
      );
    }
    headers[key] = headerValue;
  }
  return {
    status: entry.status,
    statusText: entry.statusText,
    headers,
    body: entry.body,
    bodyBase64: entry.bodyBase64,
  };
}

function encodeBase64(bytes: Uint8Array): string {
  let binary = '';
  const chunk = 0x2000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}

function decodeBase64(value: string): Uint8Array<ArrayBuffer> {
  let binary: string;
  try {
    binary = atob(value);
  } catch {
    throw new NativeDeviceError(
      'invalid_response',
      'Invalid base64 response body',
    );
  }
  const buffer = new ArrayBuffer(binary.length);
  const bytes = new Uint8Array(buffer);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

function createAbortError(signal: AbortSignal): unknown {
  if (signal.reason !== undefined) return signal.reason;
  if (typeof DOMException === 'function') {
    return new DOMException('The operation was aborted.', 'AbortError');
  }
  const error = new Error('The operation was aborted.');
  error.name = 'AbortError';
  return error;
}

function withAbort<T>(
  promise: Promise<T>,
  signal: AbortSignal | undefined,
): Promise<T> {
  if (!signal) return promise;
  if (signal.aborted) return Promise.reject(createAbortError(signal));
  return new Promise<T>((resolve, reject) => {
    const onAbort = () => {
      reject(createAbortError(signal));
    };
    signal.addEventListener('abort', onAbort, { once: true });
    promise.then(
      (value) => {
        signal.removeEventListener('abort', onAbort);
        resolve(value);
      },
      (error) => {
        signal.removeEventListener('abort', onAbort);
        reject(error);
      },
    );
  });
}

function validateBaseOrigin(baseOrigin: string): string {
  let parsed: URL;
  try {
    parsed = new URL(baseOrigin);
  } catch {
    throw new NativeDeviceError('invalid_params', 'Invalid baseOrigin');
  }
  if (
    parsed.protocol !== 'https:' ||
    parsed.username ||
    parsed.password ||
    parsed.origin !== baseOrigin
  ) {
    throw new NativeDeviceError(
      'invalid_params',
      'baseOrigin must be a canonical HTTPS origin',
    );
  }
  return parsed.origin;
}

function hasHeader(headers: Record<string, string>, name: string): boolean {
  const lower = name.toLowerCase();
  return Object.keys(headers).some((key) => key.toLowerCase() === lower);
}

/** Adapt the trusted native message port to `auth.*` operations and bearer-authenticated fetch. */
export function createNativeAuth(request: NativeRequest = unavailableRequest) {
  const auth = {
    async start(): Promise<NativeAuthStartResult> {
      return parseAuthStart(await request('auth.start'));
    },
    async status(): Promise<NativeAuthStatus> {
      return parseAuthStatus(await request('auth.status'));
    },
    async cancel(): Promise<NativeAuthStatus> {
      return parseAuthStatus(await request('auth.cancel'));
    },
    async signOut(): Promise<NativeAuthStatus> {
      return parseAuthStatus(await request('auth.signOut'));
    },
    async request(input: NativeAuthRequestInput): Promise<NativeAuthResponse> {
      const params: Record<string, unknown> = { url: input.url };
      if (input.method !== undefined) params.method = input.method;
      if (input.headers !== undefined) params.headers = input.headers;
      if (input.body !== undefined && input.bodyBase64 !== undefined) {
        params.body = input.body;
        params.bodyBase64 = input.bodyBase64;
      } else if (input.body !== undefined) {
        if (input.body.length > MAX_BODY_BYTES) {
          throw new NativeDeviceError(
            'payload_too_large',
            'Request body exceeds the 4 MiB limit.',
          );
        }
        if (
          input.body.length >= INLINE_BODY_CHECK_THRESHOLD_CHARS &&
          JSON.stringify(input.body).length > MAX_INLINE_BODY_JSON_CHARS
        ) {
          const encoded = new TextEncoder().encode(input.body);
          if (encoded.byteLength > MAX_BODY_BYTES) {
            throw new NativeDeviceError(
              'payload_too_large',
              'Request body exceeds the 4 MiB limit.',
            );
          }
          params.bodyBase64 = encodeBase64(encoded);
        } else {
          params.body = input.body;
        }
      } else if (input.bodyBase64 !== undefined) {
        params.bodyBase64 = input.bodyBase64;
      }
      if (input.expectedOwner !== undefined) {
        params.expectedOwner = input.expectedOwner;
      }
      return parseAuthResponse(await request('auth.request', params));
    },
    createFetch(options: NativeAuthFetchOptions = {}): typeof globalThis.fetch {
      const baseOrigin =
        options.baseOrigin === undefined
          ? undefined
          : validateBaseOrigin(options.baseOrigin);
      return async (
        input: RequestInfo | URL,
        init?: RequestInit,
      ): Promise<Response> => {
        const isRequest =
          typeof Request !== 'undefined' && input instanceof Request;
        const signal = init?.signal ?? (isRequest ? input.signal : undefined);
        if (signal?.aborted) throw createAbortError(signal);

        // Capture expectedOwner before any asynchronous body read so an account
        // switch mid-read cannot send one account's payload under another owner.
        const expectedOwner =
          typeof options.expectedOwner === 'function'
            ? options.expectedOwner()
            : options.expectedOwner;

        const rawUrl: string =
          input instanceof URL
            ? input.toString()
            : typeof input === 'string'
              ? input
              : input.url;
        let url: string;
        if (baseOrigin !== undefined) {
          let resolved: URL;
          try {
            resolved = new URL(rawUrl, baseOrigin);
          } catch {
            throw new NativeDeviceError(
              'invalid_params',
              'Invalid request URL',
            );
          }
          if (
            resolved.protocol !== 'https:' ||
            resolved.origin !== baseOrigin
          ) {
            throw new NativeDeviceError(
              'invalid_params',
              'Request URL must match baseOrigin',
            );
          }
          url = resolved.toString();
        } else {
          url = rawUrl;
        }

        const method = (
          init?.method ?? (isRequest ? input.method : 'GET')
        ).toUpperCase();
        if (!ALLOWED_METHODS.has(method)) {
          throw new NativeDeviceError(
            'invalid_params',
            `Unsupported HTTP method: ${method}`,
          );
        }

        const headers: Record<string, string> = {};
        const headerSource =
          init?.headers ?? (isRequest ? input.headers : undefined);
        if (headerSource !== undefined) {
          new Headers(headerSource).forEach((value, key) => {
            headers[key] = value;
          });
        }

        let body: string | undefined;
        let bodyBase64: string | undefined;
        const initBody = init?.body;
        if (initBody !== undefined && initBody !== null) {
          if (method === 'GET' || method === 'HEAD') {
            throw new TypeError(
              'Request with GET/HEAD method cannot have body.',
            );
          }
          if (typeof initBody === 'string') {
            if (!hasHeader(headers, 'content-type')) {
              headers['content-type'] = 'text/plain;charset=UTF-8';
            }
            body = initBody;
          } else if (initBody instanceof URLSearchParams) {
            if (!hasHeader(headers, 'content-type')) {
              headers['content-type'] =
                'application/x-www-form-urlencoded;charset=UTF-8';
            }
            body = initBody.toString();
          } else if (typeof Blob !== 'undefined' && initBody instanceof Blob) {
            if (initBody.size > MAX_BODY_BYTES) {
              throw new NativeDeviceError(
                'payload_too_large',
                'Request body exceeds the 4 MiB limit.',
              );
            }
            if (!hasHeader(headers, 'content-type') && initBody.type) {
              headers['content-type'] = initBody.type;
            }
            const bytes = new Uint8Array(
              await withAbort(initBody.arrayBuffer(), signal),
            );
            if (bytes.byteLength > MAX_BODY_BYTES) {
              throw new NativeDeviceError(
                'payload_too_large',
                'Request body exceeds the 4 MiB limit.',
              );
            }
            bodyBase64 = encodeBase64(bytes);
          } else if (initBody instanceof ArrayBuffer) {
            if (initBody.byteLength > MAX_BODY_BYTES) {
              throw new NativeDeviceError(
                'payload_too_large',
                'Request body exceeds the 4 MiB limit.',
              );
            }
            bodyBase64 = encodeBase64(new Uint8Array(initBody));
          } else if (ArrayBuffer.isView(initBody)) {
            if (initBody.byteLength > MAX_BODY_BYTES) {
              throw new NativeDeviceError(
                'payload_too_large',
                'Request body exceeds the 4 MiB limit.',
              );
            }
            bodyBase64 = encodeBase64(
              new Uint8Array(
                initBody.buffer,
                initBody.byteOffset,
                initBody.byteLength,
              ),
            );
          } else {
            throw new NativeDeviceError(
              'unsupported',
              'Unsupported request body type for native auth fetch',
            );
          }
        } else if (
          (initBody === undefined || initBody === null) &&
          isRequest &&
          input.body !== null
        ) {
          if (method === 'GET' || method === 'HEAD') {
            throw new TypeError(
              'Request with GET/HEAD method cannot have body.',
            );
          }
          const bytes = new Uint8Array(
            await withAbort(input.arrayBuffer(), signal),
          );
          if (bytes.byteLength > MAX_BODY_BYTES) {
            throw new NativeDeviceError(
              'payload_too_large',
              'Request body exceeds the 4 MiB limit.',
            );
          }
          bodyBase64 = encodeBase64(bytes);
        }

        // Recheck after async body reads so an abort queued during reading
        // never dispatches the native mutation.
        if (signal?.aborted) throw createAbortError(signal);

        const reply = await withAbort(
          auth.request({
            url,
            method: method as NativeAuthHttpMethod,
            ...(Object.keys(headers).length === 0 ? {} : { headers }),
            ...(body === undefined ? {} : { body }),
            ...(bodyBase64 === undefined ? {} : { bodyBase64 }),
            ...(expectedOwner === undefined ? {} : { expectedOwner }),
          }),
          signal,
        );

        if (reply.status < 200 || reply.status > 599) {
          throw new NativeDeviceError(
            'invalid_response',
            'Response status is outside 200..599',
          );
        }
        const responseHeaders = new Headers();
        for (const [key, value] of Object.entries(reply.headers)) {
          responseHeaders.append(key, value);
        }
        const nullBody =
          method === 'HEAD' || NULL_BODY_STATUSES.has(reply.status);
        return new Response(nullBody ? null : decodeBase64(reply.bodyBase64), {
          status: reply.status,
          statusText: reply.statusText,
          headers: responseHeaders,
        });
      };
    },
  };
  return auth;
}
