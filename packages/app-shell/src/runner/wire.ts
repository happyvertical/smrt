// The method runner's wire format, protocol 1: what a request must look like,
// and the Ed25519 signature that authorizes it. Shared by the runner's
// supervisor (verifies) and its client (signs), so it imports nothing but
// `node:crypto` and never looks inside a body. See agents/method-runner.md.
import {
  createHash,
  createPublicKey,
  type KeyObject,
  randomBytes,
  sign,
  verify,
} from 'node:crypto';

export const RUNNER_PROTOCOL = '1';
export const RUN_PATH = '/v1/run';
export const CHECK_PATH = '/v1/check';
export type RunnerPath = typeof RUN_PATH | typeof CHECK_PATH;

/** Largest request body, in bytes. */
export const MAX_REQUEST_BYTES = 8 * 1024 * 1024;
/** Largest reply body, in bytes. */
export const MAX_REPLY_BYTES = 2 * 1024 * 1024;
/** A request may be signed for at most this long. */
export const MAX_LIFETIME_MS = 10_000;
/** Clock difference tolerated between signer and runner, either way. */
export const CLOCK_SKEW_MS = 2_000;
/** Public keys a runner accepts at once: the current one, and the next or previous. */
export const MAX_KEYS = 2;

const ID = /^[0-9a-f]{32}$/;
const DIGEST = /^[0-9a-f]{64}$/;
const KEY_ID = /^[A-Za-z0-9._-]{1,64}$/;
const AUDIENCE = /^[A-Za-z0-9._:/-]{1,128}$/;
const SIGNATURE = /^[A-Za-z0-9_-]{86}$/;
const INTEGER = /^(?:0|[1-9][0-9]{0,14})$/;
const RAW_KEY = /^[A-Za-z0-9_-]{43}$/;
const SPKI_PREFIX = Buffer.from('302a300506032b6570032100', 'hex');

/** The parts of a request a signature covers. */
export interface SignedParts {
  audience: string;
  path: RunnerPath;
  id: string;
  expires: number;
  length: number;
  digest: string;
}

export function signedBytes(p: SignedParts): Buffer {
  return Buffer.from(
    `smrt-method-runner\n${RUNNER_PROTOCOL}\n${p.audience}\n${p.path}\n${p.id}\n${p.expires}\n${p.length}\n${p.digest}\n`,
    'utf8',
  );
}

/** A runner's configured name. Throws when it is not usable in a signature. */
export function assertAudience(audience: string): string {
  if (!AUDIENCE.test(audience))
    throw new TypeError('the runner audience is not a valid name');
  return audience;
}

const ed25519 = (key: KeyObject, type: 'public' | 'private') => {
  if (key.type !== type || key.asymmetricKeyType !== 'ed25519')
    throw new TypeError(`a method runner key must be an Ed25519 ${type} key`);
  return key;
};

/** A raw 32-byte Ed25519 public key in base64url, as a key object. */
export function publicKeyFromRaw(raw: string): KeyObject {
  if (!RAW_KEY.test(raw))
    throw new TypeError('a method runner public key is 32 bytes in base64url');
  return createPublicKey({
    key: Buffer.concat([SPKI_PREFIX, Buffer.from(raw, 'base64url')]),
    format: 'der',
    type: 'spki',
  });
}

/** `id:key` or `id:key,id:key`: the public keys a runner accepts, by key id. */
export function parsePublicKeys(text: string): Map<string, KeyObject> {
  const keys = new Map<string, KeyObject>();
  for (const part of text.split(',')) {
    const at = part.indexOf(':');
    const id = part.slice(0, Math.max(at, 0));
    if (!KEY_ID.test(id) || keys.has(id))
      throw new TypeError('method runner public keys are id:key pairs');
    keys.set(id, publicKeyFromRaw(part.slice(at + 1)));
  }
  if (keys.size > MAX_KEYS)
    throw new TypeError(`a method runner takes at most ${MAX_KEYS} keys`);
  return keys;
}

export interface SignOptions {
  audience: string;
  keyId: string;
  privateKey: KeyObject;
  path: RunnerPath;
  body: Uint8Array;
  now?: number;
  lifetimeMs?: number;
}

/** The headers of one signed request; every call makes a new request id. */
export function signRequest(o: SignOptions): Record<string, string> {
  assertAudience(o.audience);
  if (!KEY_ID.test(o.keyId)) throw new TypeError('not a valid key id');
  if (o.body.byteLength < 1 || o.body.byteLength > MAX_REQUEST_BYTES)
    throw new RangeError('the request body is empty or too large');
  const lifetime = o.lifetimeMs ?? MAX_LIFETIME_MS;
  if (!(lifetime > 0 && lifetime <= MAX_LIFETIME_MS))
    throw new RangeError('the request lifetime is out of range');
  const parts: SignedParts = {
    audience: o.audience,
    path: o.path,
    id: randomBytes(16).toString('hex'),
    expires: Math.floor((o.now ?? Date.now()) + lifetime),
    length: o.body.byteLength,
    digest: createHash('sha256').update(o.body).digest('hex'),
  };
  return {
    'content-type': 'application/json',
    'content-length': String(parts.length),
    'x-runner-protocol': RUNNER_PROTOCOL,
    'x-runner-id': parts.id,
    'x-runner-key': o.keyId,
    'x-runner-expires': String(parts.expires),
    'x-runner-digest': parts.digest,
    'x-runner-signature': sign(
      null,
      signedBytes(parts),
      ed25519(o.privateKey, 'private'),
    ).toString('base64url'),
  };
}

/** A request whose headers have the right form. Nothing is authenticated yet. */
export interface RunnerRequest {
  path: RunnerPath;
  id: string;
  keyId: string;
  expires: number;
  length: number;
  digest: string;
  signature: string;
}

type Headers = NodeJS.Dict<string[]>;

/** Read the request's headers: the request, or the status that refuses it. */
export function readRequest(
  method: string | undefined,
  url: string | undefined,
  headers: Headers,
): RunnerRequest | number {
  if (url !== RUN_PATH && url !== CHECK_PATH) return 404;
  if (method !== 'POST') return 400;
  // Exactly one value each: a repeated header is refused, never merged.
  const one = (name: string) => {
    const values = headers[name];
    return values?.length === 1 ? values[0] : '';
  };
  if (
    headers['transfer-encoding'] ||
    headers['content-encoding'] ||
    headers.expect ||
    headers.upgrade
  )
    return 400;
  if (one('x-runner-protocol') !== RUNNER_PROTOCOL) return 426;
  const length = one('content-length');
  const expires = one('x-runner-expires');
  const request: RunnerRequest = {
    path: url,
    id: one('x-runner-id'),
    keyId: one('x-runner-key'),
    expires: Number(expires),
    length: Number(length),
    digest: one('x-runner-digest'),
    signature: one('x-runner-signature'),
  };
  if (
    one('content-type') !== 'application/json' ||
    !INTEGER.test(length) ||
    !INTEGER.test(expires) ||
    !ID.test(request.id) ||
    !KEY_ID.test(request.keyId) ||
    !DIGEST.test(request.digest) ||
    !SIGNATURE.test(request.signature) ||
    request.length < 1
  )
    return 400;
  if (request.length > MAX_REQUEST_BYTES) return 413;
  return request;
}

/** Did a key this runner trusts sign this request, for this runner, for now? */
export function isAuthentic(
  request: RunnerRequest,
  keys: ReadonlyMap<string, KeyObject>,
  audience: string,
  now: number,
): boolean {
  if (
    request.expires <= now - CLOCK_SKEW_MS ||
    request.expires > now + MAX_LIFETIME_MS + CLOCK_SKEW_MS
  )
    return false;
  const key = keys.get(request.keyId);
  if (!key) return false;
  return verify(
    null,
    signedBytes({ ...request, audience }),
    key,
    Buffer.from(request.signature, 'base64url'),
  );
}

/**
 * The body of a run: the code first, then the members of the run's input as
 * they are. `inputJson` is the JSON text of `{record, params, data}`.
 */
export function runBody(code: string, inputJson: string): Buffer {
  if (!inputJson.startsWith('{"'))
    throw new TypeError('the run input is not a JSON object');
  return Buffer.from(
    `{"code":${JSON.stringify(code)},${inputJson.slice(1)}`,
    'utf8',
  );
}

/** The body of a check: the codes to compile, none of which runs. */
export function checkBody(codes: readonly string[]): Buffer {
  return Buffer.from(JSON.stringify({ codes }), 'utf8');
}
