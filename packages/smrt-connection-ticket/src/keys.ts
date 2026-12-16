import { decodeBase64url, encodeBase64url, utf8 } from './base64url.js';

/** An Ed25519 public key as a JWK (RFC 8037). All a verifier ever holds. */
export interface TicketPublicKey {
  kty: 'OKP';
  crv: 'Ed25519';
  x: string;
}

/** An Ed25519 private key as a JWK: the public members plus `d`. Issuer only. */
export interface TicketPrivateKey extends TicketPublicKey {
  d: string;
}

export interface TicketIssuerKey {
  privateKey: TicketPrivateKey;
  publicKey: TicketPublicKey;
  /** The key id carried in every ticket header: {@link ticketKeyId}. */
  kid: string;
}

const ED25519 = { name: 'Ed25519' } as const;

// Web Crypto types from the global, so the root needs neither DOM lib nor
// node:crypto.
type Subtle = typeof globalThis.crypto.subtle;
type WebCryptoKey = Awaited<ReturnType<Subtle['importKey']>>;
interface WebCryptoKeyPair {
  privateKey: WebCryptoKey;
  publicKey: WebCryptoKey;
}

function subtle(): Subtle {
  const crypto = globalThis.crypto?.subtle;
  if (!crypto) throw new Error('Web Crypto (crypto.subtle) is not available');
  return crypto;
}

function isKeyBytes(value: unknown): value is string {
  return typeof value === 'string' && decodeBase64url(value)?.length === 32;
}

/**
 * The public members of an Ed25519 JWK, or a TypeError. Refuses a JWK that
 * carries a private part (`d`): a verifier must never hold a key that can
 * sign, so a configuration mistake fails loudly instead of quietly arming it.
 */
export function ticketPublicKey(jwk: unknown): TicketPublicKey {
  const key = jwk as Partial<TicketPrivateKey> | null;
  if (!key || typeof key !== 'object')
    throw new TypeError('a ticket key must be an Ed25519 JWK');
  if ('d' in key)
    throw new TypeError(
      'a ticket verifier takes public keys only; this JWK has a private part (d)',
    );
  if (key.kty !== 'OKP' || key.crv !== 'Ed25519' || !isKeyBytes(key.x))
    throw new TypeError(
      'a ticket key must be an Ed25519 JWK (kty OKP, crv Ed25519, 32-byte x)',
    );
  return { kty: 'OKP', crv: 'Ed25519', x: key.x };
}

function ticketPrivateKey(jwk: unknown): TicketPrivateKey {
  const key = jwk as Partial<TicketPrivateKey> | null;
  if (
    key?.kty !== 'OKP' ||
    key.crv !== 'Ed25519' ||
    !isKeyBytes(key.x) ||
    !isKeyBytes(key.d)
  )
    throw new TypeError(
      'an issuer key must be an Ed25519 private JWK (kty OKP, crv Ed25519, x, d)',
    );
  return { kty: 'OKP', crv: 'Ed25519', x: key.x, d: key.d };
}

/** RFC 7638 JWK thumbprint (SHA-256, base64url) of an Ed25519 public key. */
export async function ticketKeyId(jwk: TicketPublicKey): Promise<string> {
  const { x } = ticketPublicKey(jwk);
  // Required members in lexicographic order, no whitespace (RFC 7638 §3.2).
  const canonical = `{"crv":"Ed25519","kty":"OKP","x":"${x}"}`;
  const digest = await subtle().digest('SHA-256', utf8(canonical));
  return encodeBase64url(new Uint8Array(digest));
}

/** A new issuer key pair. Keep `privateKey` secret; publish `publicKey`. */
export async function generateTicketIssuerKey(): Promise<TicketIssuerKey> {
  const pair = (await subtle().generateKey(ED25519, true, [
    'sign',
    'verify',
  ])) as unknown as WebCryptoKeyPair;
  const privateJwk = await subtle().exportKey('jwk', pair.privateKey);
  const privateKey = ticketPrivateKey(privateJwk);
  const publicKey = ticketPublicKey({
    kty: privateKey.kty,
    crv: privateKey.crv,
    x: privateKey.x,
  });
  return { privateKey, publicKey, kid: await ticketKeyId(publicKey) };
}

/** The issuer key for a stored private JWK, with its public half and key id. */
export async function ticketIssuerKey(jwk: unknown): Promise<TicketIssuerKey> {
  const privateKey = ticketPrivateKey(jwk);
  const publicKey: TicketPublicKey = {
    kty: 'OKP',
    crv: 'Ed25519',
    x: privateKey.x,
  };
  // Web Crypto does not check that `x` belongs to `d`. A mismatched pair
  // would sign tickets that never verify under the key id they carry.
  // Some implementations refuse the mismatch on import; others accept it.
  const mismatch = new TypeError(
    'an issuer key must be an Ed25519 private JWK whose x matches its d',
  );
  const probe = utf8('smrt-connection-ticket key check');
  let matches = false;
  try {
    const signature = await subtle().sign(
      ED25519,
      await importSigningKey(privateKey),
      probe,
    );
    matches = await subtle().verify(
      ED25519,
      await importVerifyingKey(publicKey),
      signature,
      probe,
    );
  } catch {
    throw mismatch;
  }
  if (!matches) throw mismatch;
  return { privateKey, publicKey, kid: await ticketKeyId(publicKey) };
}

export async function importSigningKey(
  key: TicketPrivateKey,
): Promise<WebCryptoKey> {
  return subtle().importKey('jwk', ticketPrivateKey(key), ED25519, false, [
    'sign',
  ]);
}

export async function importVerifyingKey(
  key: TicketPublicKey,
): Promise<WebCryptoKey> {
  return subtle().importKey('jwk', ticketPublicKey(key), ED25519, false, [
    'verify',
  ]);
}

export { subtle };
