import { createPrivateKey, hkdfSync } from 'node:crypto';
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
