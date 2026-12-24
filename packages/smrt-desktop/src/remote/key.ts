import { createPrivateKey, hkdfSync, sign } from 'node:crypto';
import {
  type AccessRelayKey,
  accessRelayKey,
} from '@happyvertical/smrt-access-relay/client';
import type { LanIdentity } from '../lan/identity.js';

/**
 * The key this desktop proves to a relay: Ed25519, derived one way from the
 * LAN identity's private key.
 *
 * It is not the LAN key itself, so the key phones pin never signs anything a
 * relay chose. It is derived rather than stored, so there is no second secret
 * to lose, and the id a ticket names at the relay lasts exactly as long as
 * the pin beside it.
 */
export function remoteAccessKey(
  identity: Pick<LanIdentity, 'key'>,
): Promise<AccessRelayKey> {
  const { d } = createPrivateKey(identity.key).export({ format: 'jwk' });
  if (!d) throw new TypeError('the LAN identity has no private key');
  const seed = hkdfSync(
    'sha256',
    Buffer.from(d, 'base64url'),
    Buffer.alloc(0),
    'smrt-desktop access relay key v1',
    32,
  );
  return accessRelayKey(new Uint8Array(seed));
}

/** This desktop's id at any relay: `RemoteAccess.desktopId`, before a start. */
export async function remoteDesktopId(
  identity: Pick<LanIdentity, 'key'>,
): Promise<string> {
  return (await remoteAccessKey(identity)).desktopId;
}

/** First line of what a desktop signs to join a service account. Fixed. */
const CLAIM_LABEL = 'smrt-service-account-desktop-claim-v1';
const MAX_CLAIM_BYTES = 4_096;
/** The account ids of the service, as its client checks them. */
const ACCOUNT_ID = /^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/;
const LOOPBACK = new Set(['localhost', '127.0.0.1', '[::1]']);

/**
 * What a service account client needs to register this desktop. It has no
 * private key, and `sign` signs one kind of message only.
 */
export interface RelayRegistrationKey {
  /** The id at the relay, as `relayDesktopId()` gives it. */
  readonly desktopId: string;
  /** Raw 32-byte Ed25519 public key, base64url. */
  readonly publicKey: string;
  /**
   * Signs a service account's claim to this desktop: the fixed label, the
   * service's origin, the account id and this desktop's id, one per line.
   * Throws a `TypeError` for anything else, a relay's challenge included.
   */
  sign(message: Uint8Array): Uint8Array;
}

/** The client's rule for a service: https, or http on this computer. */
function isOrigin(line: string): boolean {
  const url = URL.parse(line);
  return (
    url?.origin === line &&
    (url.protocol === 'https:' ||
      (url.protocol === 'http:' && LOOPBACK.has(url.hostname)))
  );
}

/** The claim as text, or undefined for any other message. */
function readClaim(message: Uint8Array, desktopId: string): string | undefined {
  if (!(message instanceof Uint8Array) || message.length > MAX_CLAIM_BYTES)
    return undefined;
  const text = Buffer.from(message).toString('latin1');
  const [label, origin, accountId, desktop, ...rest] = text.split('\n');
  return rest.length === 0 &&
    label === CLAIM_LABEL &&
    isOrigin(origin ?? '') &&
    ACCOUNT_ID.test(accountId ?? '') &&
    desktop === desktopId
    ? text
    : undefined;
}

/** The relay key as a service account client may use it. */
export async function relayRegistrationKey(
  identity: Pick<LanIdentity, 'key'>,
): Promise<RelayRegistrationKey> {
  const { privateKey, publicKey, desktopId } = await remoteAccessKey(identity);
  return Object.freeze({
    desktopId,
    publicKey,
    sign(message: Uint8Array) {
      const claim = readClaim(message, desktopId);
      if (claim === undefined)
        throw new TypeError('the relay key signs only a claim to this desktop');
      // The text that was checked, not the caller's buffer.
      return new Uint8Array(
        sign(null, Buffer.from(claim, 'latin1'), privateKey),
      );
    },
  });
}
