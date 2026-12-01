// The engine's side of the method runner's wire, protocol 1: building a signed
// request. The engine may import nothing outside `engine/` (entry-graph.test),
// so this is the client half of `src/runner/wire.ts`, which verifies. The two
// must agree byte for byte: `method-wire.test.ts` signs here and verifies there.
import { createHash, type KeyObject, randomBytes, sign } from 'node:crypto';

export const RUNNER_PROTOCOL = '1';
export const RUN_PATH = '/v1/run';
export const CHECK_PATH = '/v1/check';
export type RunnerPath = typeof RUN_PATH | typeof CHECK_PATH;
/** Largest request body, in bytes. */
export const MAX_REQUEST_BYTES = 8 * 1024 * 1024;
/** Largest reply body, in bytes. */
export const MAX_REPLY_BYTES = 2 * 1024 * 1024;
/** A request is signed for at most this long (ms). */
export const MAX_LIFETIME_MS = 10_000;

const KEY_ID = /^[A-Za-z0-9._-]{1,64}$/;
const AUDIENCE = /^[A-Za-z0-9._:/-]{1,128}$/;

export function assertAudience(audience: string): string {
  if (!AUDIENCE.test(audience))
    throw new TypeError('the runner audience is not a valid name');
  return audience;
}

export interface SignOptions {
  audience: string;
  keyId: string;
  privateKey: KeyObject;
  path: RunnerPath;
  body: Uint8Array;
  now?: number;
}

/** The headers of one signed request; every call makes a new request id. */
export function signRequest(o: SignOptions): Record<string, string> {
  assertAudience(o.audience);
  if (!KEY_ID.test(o.keyId)) throw new TypeError('not a valid key id');
  if (
    o.privateKey.type !== 'private' ||
    o.privateKey.asymmetricKeyType !== 'ed25519'
  )
    throw new TypeError('a method runner key must be an Ed25519 private key');
  if (o.body.byteLength < 1 || o.body.byteLength > MAX_REQUEST_BYTES)
    throw new RangeError('the request body is empty or too large');
  const id = randomBytes(16).toString('hex');
  const expires = Math.floor((o.now ?? Date.now()) + MAX_LIFETIME_MS);
  const length = o.body.byteLength;
  const digest = createHash('sha256').update(o.body).digest('hex');
  const signed = Buffer.from(
    `smrt-method-runner\n${RUNNER_PROTOCOL}\n${o.audience}\n${o.path}\n${id}\n${expires}\n${length}\n${digest}\n`,
    'utf8',
  );
  return {
    'content-type': 'application/json',
    'content-length': String(length),
    'x-runner-protocol': RUNNER_PROTOCOL,
    'x-runner-id': id,
    'x-runner-key': o.keyId,
    'x-runner-expires': String(expires),
    'x-runner-digest': digest,
    'x-runner-signature': sign(null, signed, o.privateKey).toString(
      'base64url',
    ),
  };
}

/**
 * The body of a run: the code first, then the members of the input as they
 * are. `inputJson` is the JSON text of `{record, params, data}`.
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
