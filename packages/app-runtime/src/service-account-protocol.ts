/**
 * Wire rules of the service account client (`service-account.ts`): the origin
 * rule, device-signed requests, the desktop claim, and a bounded transport.
 *
 * The signed text is `smrt-vault-relay-v1`, owned by `smrt-vault-relay`. It is
 * written out here because that package depends on `smrt-features`, whose
 * development tooling depends on this one: an import would be a cycle. The
 * tests verify these signatures with the relay's own verifier.
 */
import {
  createHash,
  createPrivateKey,
  createPublicKey,
  type KeyObject,
  randomBytes,
  sign,
} from 'node:crypto';

const PKCS8_ED25519_PREFIX = Buffer.from(
  '302e020100300506032b657004220420',
  'hex',
);
const SPKI_ED25519_PREFIX = Buffer.from('302a300506032b6570032100', 'hex');
const RAW_KEY = /^[A-Za-z0-9_-]{43}$/;

/** Account and device ids, as the relay accepts them. */
export const SERVICE_ID = /^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/;

const MESSAGES = {
  invalid_config: 'The service account configuration is not valid.',
  invalid_code: 'Enter the one-time code from the service.',
  code_refused: 'The service did not accept this one-time code.',
  device_conflict: 'The service could not register this device.',
  already_connected: 'This device is already connected to the service.',
  not_connected: 'This device is not connected to the service.',
  busy: 'Another change to the service account is in progress.',
  key_store_unavailable:
    'The service account key on this device could not be read or saved.',
  state_unavailable:
    'The service account state on this device could not be saved.',
  unauthorized: 'The service did not accept this device.',
  not_included: 'The plan does not include this.',
  rate_limited: 'The service asked to wait before trying again.',
  unavailable: 'The service could not be reached.',
  protocol: 'The service sent an answer that could not be used.',
  wrong_account: 'These records belong to another account.',
  records_invalid: 'The account records are not valid.',
  records_too_large: 'The account records are too large to publish.',
  records_conflict:
    'The service holds other account records. Read and verify them, then publish again.',
  desktop_key_invalid: 'The desktop key does not match its id.',
  desktop_refused: 'The service did not accept the proof of the desktop key.',
  desktop_unavailable: 'Another account at the service holds this desktop.',
  too_many_desktops: 'The account has no room for another desktop.',
} as const;

export type ServiceAccountErrorCode = keyof typeof MESSAGES;

/** Fixed text and a code: never a code, key, account id, record, URL or cause. */
export class ServiceAccountError extends Error {
  override readonly name = 'ServiceAccountError';
  constructor(readonly code: ServiceAccountErrorCode) {
    super(MESSAGES[code]);
  }
}

/**
 * The service origin: `https:`, or `http:` on a loopback host, with no path,
 * query, fragment or credentials. The same rule as `vault.url`
 * (`normalizeRelayUrl` of `smrt-cli`, `vaultRelayOrigin` of `smrt-desktop`,
 * which both depend on this package).
 */
export function serviceAccountOrigin(value: unknown): string | undefined {
  const url = typeof value === 'string' ? URL.parse(value) : null;
  if (url === null) return undefined;
  const loopback =
    url.hostname === 'localhost' ||
    url.hostname === '127.0.0.1' ||
    url.hostname === '[::1]';
  if (
    (url.protocol !== 'https:' && !(url.protocol === 'http:' && loopback)) ||
    url.username ||
    url.password ||
    url.search ||
    url.hash ||
    (url.pathname !== '/' && url.pathname !== '')
  ) {
    return undefined;
  }
  return url.origin;
}

export function ed25519PrivateKey(seed: Uint8Array): KeyObject {
  const der = Buffer.concat([PKCS8_ED25519_PREFIX, seed]);
  try {
    return createPrivateKey({ key: der, format: 'der', type: 'pkcs8' });
  } finally {
    der.fill(0);
  }
}

/** The raw 32-byte public half, base64url. */
export function rawPublicKey(privateKey: KeyObject): string {
  return createPublicKey(privateKey)
    .export({ format: 'der', type: 'spki' })
    .subarray(-32)
    .toString('base64url');
}

/** A raw base64url Ed25519 public key and the desktop id it gives. */
export function desktopKey(
  encoded: string,
): { key: KeyObject; desktopId: string } | undefined {
  if (typeof encoded !== 'string' || !RAW_KEY.test(encoded)) return undefined;
  const raw = Buffer.from(encoded, 'base64url');
  if (raw.toString('base64url') !== encoded) return undefined;
  const der = Buffer.concat([SPKI_ED25519_PREFIX, raw]);
  try {
    return {
      key: createPublicKey({ key: der, format: 'der', type: 'spki' }),
      desktopId: createHash('sha256').update(der).digest('base64url'),
    };
  } catch {
    return undefined;
  }
}

/** First line of a desktop claim. The service checks the same text. */
const DESKTOP_CLAIM_PROTOCOL = 'smrt-service-account-desktop-claim-v1';

/** What a desktop's relay key signs to join an account at one service. */
export function desktopClaim(
  origin: string,
  accountId: string,
  desktopId: string,
): Uint8Array {
  return new TextEncoder().encode(
    [DESKTOP_CLAIM_PROTOCOL, origin, accountId, desktopId].join('\n'),
  );
}

export interface ServiceRequest {
  method: 'GET' | 'POST' | 'PUT' | 'DELETE';
  path: string;
  body?: string;
  /** Sign as this device. Omitted for enrolment only. */
  device?: { accountId: string; deviceId: string; privateKey: KeyObject };
  maxResponseBytes: number;
  signal?: AbortSignal;
}

export interface ServiceResponse {
  status: number;
  text: string;
}

export type ServiceTransport = (
  request: ServiceRequest,
) => Promise<ServiceResponse>;

function signedHeaders(
  request: ServiceRequest,
  device: NonNullable<ServiceRequest['device']>,
  now: number,
): Record<string, string> {
  const timestamp = String(now);
  const nonce = randomBytes(18).toString('base64url');
  const digest = createHash('sha256')
    .update(request.body ?? '')
    .digest('hex');
  const message = [
    'smrt-vault-relay-v1',
    request.method,
    request.path,
    device.accountId,
    device.deviceId,
    timestamp,
    nonce,
    digest,
  ].join('\n');
  return {
    'x-vault-account': device.accountId,
    'x-vault-device': device.deviceId,
    'x-vault-timestamp': timestamp,
    'x-vault-nonce': nonce,
    'x-vault-content-sha256': digest,
    'x-vault-signature': sign(
      null,
      Buffer.from(message),
      device.privateKey,
    ).toString('base64url'),
  };
}

async function readBounded(response: Response, limit: number): Promise<string> {
  const reader = response.body?.getReader();
  if (!reader) return '';
  const parts: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.length;
    if (total > limit) {
      void reader.cancel().catch(() => undefined);
      throw new ServiceAccountError('protocol');
    }
    parts.push(value);
  }
  return Buffer.concat(parts, total).toString('utf8');
}

/**
 * One request to the configured origin, body included, within the time limit.
 * Redirects are refused: following one would hand a one-time code or a signed
 * request to another host. Anything short of an answer is `unavailable`.
 */
export function createServiceTransport(options: {
  origin: string;
  fetch?: typeof fetch;
  timeoutMs: number;
  now: () => number;
}): ServiceTransport {
  return async (request) => {
    const limit = new AbortController();
    const abort = () => limit.abort();
    const timer = setTimeout(abort, options.timeoutMs);
    if (request.signal?.aborted) abort();
    request.signal?.addEventListener('abort', abort, { once: true });
    try {
      const send = async (): Promise<ServiceResponse> => {
        const response = await (options.fetch ?? fetch)(
          `${options.origin}${request.path}`,
          {
            method: request.method,
            headers: {
              accept: 'application/json',
              ...(request.body === undefined
                ? {}
                : { 'content-type': 'application/json' }),
              ...(request.device
                ? signedHeaders(request, request.device, options.now())
                : {}),
            },
            body: request.body,
            redirect: 'error',
            credentials: 'omit',
            cache: 'no-store',
            signal: limit.signal,
          },
        );
        return {
          status: response.status,
          text: await readBounded(response, request.maxResponseBytes),
        };
      };
      // The race also bounds an injected fetch that ignores the signal.
      return await Promise.race([
        send(),
        new Promise<never>((_, reject) => {
          const fail = () => reject(new ServiceAccountError('unavailable'));
          if (limit.signal.aborted) fail();
          limit.signal.addEventListener('abort', fail, { once: true });
        }),
      ]);
    } catch (error) {
      if (error instanceof ServiceAccountError) throw error;
      throw new ServiceAccountError('unavailable');
    } finally {
      clearTimeout(timer);
      request.signal?.removeEventListener('abort', abort);
    }
  };
}

/** The JSON object in an answer, or `protocol`. */
export function jsonBody(response: ServiceResponse): Record<string, unknown> {
  try {
    const value: unknown = JSON.parse(response.text);
    if (typeof value === 'object' && value !== null && !Array.isArray(value))
      return value as Record<string, unknown>;
  } catch {
    // Reported below.
  }
  throw new ServiceAccountError('protocol');
}

/** The service's own `error` code, or undefined for anyone else's answer. */
export function errorCodeOf(response: ServiceResponse): string | undefined {
  try {
    const { error } = jsonBody(response);
    return typeof error === 'string' ? error : undefined;
  } catch {
    return undefined;
  }
}

export const isSuccess = ({ status }: ServiceResponse): boolean =>
  status >= 200 && status < 300;

/** What an answer nobody handled more precisely means. */
export function refusalOf(response: ServiceResponse): ServiceAccountError {
  const { status } = response;
  return new ServiceAccountError(
    status === 401
      ? 'unauthorized'
      : status === 402 || errorCodeOf(response) === 'feature_upgrade_required'
        ? 'not_included'
        : status === 429
          ? 'rate_limited'
          : status >= 500
            ? 'unavailable'
            : 'protocol',
  );
}
