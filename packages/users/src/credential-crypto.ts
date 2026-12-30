/** Node credential primitives. The browser export preserves the same byte contract. */
import {
  randomBytes as nodeRandomBytes,
  scrypt,
  timingSafeEqual,
} from 'node:crypto';
export const randomBytes = (length: number): Uint8Array =>
  nodeRandomBytes(length);
export const equalBytes = (a: Uint8Array, b: Uint8Array): boolean =>
  a.length === b.length && timingSafeEqual(a, b);
export function deriveScrypt(
  secret: string,
  salt: Uint8Array,
  options: { N: number; r: number; p: number; maxmem: number; dkLen: number },
): Promise<Uint8Array> {
  return new Promise((resolve, reject) => {
    scrypt(secret, salt, options.dkLen, options, (error, key) =>
      error ? reject(error) : resolve(key),
    );
  });
}
