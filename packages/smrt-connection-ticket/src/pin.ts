import { encodeBase64url } from './base64url.js';
import { subtle } from './keys.js';

/**
 * The pin a ticket carries for an endpoint key: SHA-256 of the key's DER
 * SubjectPublicKeyInfo, base64url. The same value whether the endpoint proves
 * the key in a TLS handshake (the certificate's key) or at the application
 * layer, and the same as HPKP's `pin-sha256` (in base64url).
 */
export async function spkiPin(
  spkiDer: Uint8Array<ArrayBuffer>,
): Promise<string> {
  const digest = await subtle().digest('SHA-256', spkiDer);
  return encodeBase64url(new Uint8Array(digest));
}

/** Constant-time comparison of two pins. */
export function pinsEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let difference = 0;
  for (let i = 0; i < a.length; i++)
    difference |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return difference === 0;
}
