/** Browser credentials use the established scrypt implementation and Web Crypto entropy. */
import { scryptAsync } from '@noble/hashes/scrypt.js';
export function equalBytes(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  let difference = 0;
  for (let index = 0; index < a.length; index++)
    difference |= a[index] ^ b[index];
  return difference === 0;
}
export const randomBytes = (length: number): Uint8Array =>
  crypto.getRandomValues(new Uint8Array(length));
export function deriveScrypt(
  secret: string,
  salt: Uint8Array,
  options: { N: number; r: number; p: number; maxmem: number; dkLen: number },
): Promise<Uint8Array> {
  return scryptAsync(new TextEncoder().encode(secret), salt, options);
}
