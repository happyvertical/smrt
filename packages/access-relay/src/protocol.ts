/**
 * The wire protocol `smrt-access-relay-v1`, shared by the relay and its
 * clients. README.md specifies it for other languages; keep the two in step.
 */
import {
  createPrivateKey,
  createPublicKey,
  type KeyObject,
  sign,
  verify,
} from 'node:crypto';
import {
  decodeBase64url,
  encodeBase64url,
  isRelayUrl,
  spkiPin,
} from '@happyvertical/smrt-connection-ticket';

export const ACCESS_RELAY_PROTOCOL = 'smrt-access-relay-v1';

/** Largest WebSocket message on the control connection. */
export const MAX_CONTROL_MESSAGE_BYTES = 4_096;
/** Largest WebSocket message on a stream; a sender should stay under 64 KiB. */
export const MAX_STREAM_MESSAGE_BYTES = 1_048_576;

/**
 * How many pieces of an unfinished message are kept, because a size limit does
 * not bound what they cost. A fragment (RFC 6455 section 5.4) keeps the whole
 * network read it came in (up to 64 KiB) in memory. An unfinished frame keeps
 * every read as an object of its own; 1 MiB in the smallest usual segments
 * (536 bytes) is 2 000 of them. `@types/ws` knows neither option, so these are
 * spread into the options of `ws`.
 */
export const CONTROL_PIECES = Object.freeze({
  maxFragments: 4,
  maxBufferedChunks: 64,
});
export const STREAM_PIECES = Object.freeze({
  maxFragments: 64,
  maxBufferedChunks: 4_096,
});

/** WebSocket close codes. Stable: clients decide what to do by them. */
export const RELAY_CLOSE = Object.freeze({
  /** Normal end of a stream. */
  normal: 1000,
  /** The relay is stopping. Reconnect. */
  goingAway: 1001,
  /** A message this protocol does not allow. */
  badMessage: 4400,
  /** The signature or key does not match the desktop id. */
  unauthorized: 4401,
  /** The host does not grant remote access to this desktop. */
  notEntitled: 4403,
  /** The peer did not finish a step in time. */
  timeout: 4408,
  /** The same desktop connected again; this connection is superseded. */
  replaced: 4409,
  /** The account is at a limit. */
  limit: 4429,
  /** The relay cannot decide now (its host failed). Reconnect. */
  unavailable: 4503,
} as const);

export type RelayPath = 'control' | 'stream' | 'phone';

const ROUTE = /^v1\/desktops\/([A-Za-z0-9_-]{43})\/(control|stream|phone)$/;
const ED25519_SPKI_PREFIX = Buffer.from('302a300506032b6570032100', 'hex');
const ED25519_PKCS8_PREFIX = Buffer.from(
  '302e020100300506032b657004220420',
  'hex',
);

/** The URL a client opens for one desktop. */
export function relayPathUrl(
  relayUrl: string,
  desktopId: string,
  path: RelayPath,
): string {
  return `${relayUrl}v1/desktops/${desktopId}/${path}`;
}

/** The route of a request target, under the path of the relay's own URL. */
export function parseRelayPath(
  relayUrl: string,
  target: string | undefined,
): { desktopId: string; path: RelayPath } | undefined {
  const prefix = new URL(relayUrl).pathname;
  if (!target?.startsWith(prefix)) return undefined;
  const [, desktopId, path] = ROUTE.exec(target.slice(prefix.length)) ?? [];
  return desktopId ? { desktopId, path: path as RelayPath } : undefined;
}

export function assertRelayUrl(relayUrl: string): void {
  if (!isRelayUrl(relayUrl))
    throw new TypeError(
      'the relay URL must be a wss:// URL in its serialized form that ends in "/", without credentials, query or fragment',
    );
}

// ---------------------------------------------------------------------------
// The desktop's relay key
// ---------------------------------------------------------------------------

/** The Ed25519 key a desktop proves to the relay, and the id it gives it. */
export interface AccessRelayKey {
  readonly privateKey: KeyObject;
  /** Raw 32-byte public key, base64url. */
  readonly publicKey: string;
  /**
   * SHA-256 of the public key's DER SubjectPublicKeyInfo, base64url. The id
   * is the key's own hash, so nobody can take the id of another desktop.
   */
  readonly desktopId: string;
}

function publicKeyObject(raw: Uint8Array): KeyObject {
  return createPublicKey({
    key: Buffer.concat([ED25519_SPKI_PREFIX, raw]),
    format: 'der',
    type: 'spki',
  });
}

/** The desktop id of a raw Ed25519 public key; undefined if malformed. */
export async function accessRelayDesktopId(
  publicKey: string,
): Promise<string | undefined> {
  const raw = decodeBase64url(publicKey);
  if (raw?.length !== 32) return undefined;
  return spkiPin(new Uint8Array(Buffer.concat([ED25519_SPKI_PREFIX, raw])));
}

/** The relay key for a 32-byte secret seed. The same seed, the same id. */
export async function accessRelayKey(
  seed: Uint8Array,
): Promise<AccessRelayKey> {
  if (seed.length !== 32)
    throw new TypeError('an access relay key seed is 32 bytes');
  const privateKey = createPrivateKey({
    key: Buffer.concat([ED25519_PKCS8_PREFIX, seed]),
    format: 'der',
    type: 'pkcs8',
  });
  const spki = createPublicKey(privateKey).export({
    type: 'spki',
    format: 'der',
  });
  const publicKey = encodeBase64url(new Uint8Array(spki.subarray(-32)));
  const desktopId = await accessRelayDesktopId(publicKey);
  if (!desktopId) throw new TypeError('invalid access relay key');
  return { privateKey, publicKey, desktopId };
}

export interface ControlChallenge {
  /** The relay's own URL: a signature for one relay is useless at another. */
  relayUrl: string;
  desktopId: string;
  /** The relay's 32 random bytes for this connection, base64url. */
  nonce: string;
}

/** The exact bytes a desktop signs to open its control connection. */
export function controlTranscript(challenge: ControlChallenge): Buffer {
  return Buffer.from(
    [
      ACCESS_RELAY_PROTOCOL,
      'desktop-control',
      challenge.relayUrl,
      challenge.desktopId,
      challenge.nonce,
    ].join('\n'),
    'utf8',
  );
}

export function signControlChallenge(
  challenge: ControlChallenge,
  privateKey: KeyObject,
): string {
  return encodeBase64url(
    new Uint8Array(sign(null, controlTranscript(challenge), privateKey)),
  );
}

/** True only for the holder of the key whose hash is the desktop id. */
export async function verifyControlChallenge(
  challenge: ControlChallenge,
  publicKey: string,
  signature: string,
): Promise<boolean> {
  const raw = decodeBase64url(publicKey);
  const bytes = decodeBase64url(signature);
  if (raw?.length !== 32 || bytes?.length !== 64) return false;
  if ((await accessRelayDesktopId(publicKey)) !== challenge.desktopId)
    return false;
  try {
    return verify(
      null,
      controlTranscript(challenge),
      publicKeyObject(raw),
      bytes,
    );
  } catch {
    return false;
  }
}

// ---------------------------------------------------------------------------
// Control messages
// ---------------------------------------------------------------------------

export type RelayToDesktop =
  | { type: 'challenge'; protocol: string; nonce: string }
  | { type: 'ready' }
  | { type: 'open'; stream: string };

export type DesktopToRelay =
  | { type: 'authenticate'; publicKey: string; signature: string }
  | { type: 'decline'; stream: string };

function isToken(value: unknown): value is string {
  return typeof value === 'string' && decodeBase64url(value)?.length === 32;
}

function record(data: string): Record<string, unknown> | undefined {
  try {
    const value: unknown = JSON.parse(data);
    return value && typeof value === 'object' && !Array.isArray(value)
      ? (value as Record<string, unknown>)
      : undefined;
  } catch {
    return undefined;
  }
}

/** Parse a relay's message; undefined for one this version does not know. */
export function parseRelayMessage(data: string): RelayToDesktop | undefined {
  const message = record(data);
  switch (message?.type) {
    case 'challenge':
      return message.protocol === ACCESS_RELAY_PROTOCOL &&
        isToken(message.nonce)
        ? {
            type: 'challenge',
            protocol: ACCESS_RELAY_PROTOCOL,
            nonce: message.nonce,
          }
        : undefined;
    case 'ready':
      return { type: 'ready' };
    case 'open':
      return isToken(message.stream)
        ? { type: 'open', stream: message.stream }
        : undefined;
    default:
      return undefined;
  }
}

/** Parse a desktop's message; undefined for one this version does not know. */
export function parseDesktopMessage(data: string): DesktopToRelay | undefined {
  const message = record(data);
  if (
    message?.type === 'authenticate' &&
    typeof message.publicKey === 'string' &&
    typeof message.signature === 'string'
  )
    return {
      type: 'authenticate',
      publicKey: message.publicKey,
      signature: message.signature,
    };
  if (message?.type === 'decline' && isToken(message.stream))
    return { type: 'decline', stream: message.stream };
  return undefined;
}
