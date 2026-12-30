/**
 * Session bearer tokens.
 *
 * The bearer (the `sid` cookie value and the terminal/mobile `accessToken`) is
 * 32 random bytes that exist only in the reply that issues them. The database
 * keeps their SHA-256, so neither a stored row nor a `Session.id` can sign in.
 * A plain digest is enough: the input is uniformly random, so there is nothing
 * to guess, and lookups need a deterministic value.
 */

import { sha256 } from '@noble/hashes/sha2.js';
import { bytesToHex } from '@noble/hashes/utils.js';

const TOKEN_BYTES = 32;
const TOKEN_PATTERN = /^[A-Za-z0-9_-]{43}$/u;
const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/iu;

/** A new bearer: 43 base64url characters. */
export function generateSessionToken(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(TOKEN_BYTES));
  return btoa(String.fromCharCode(...bytes))
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/g, '');
}

/**
 * Whether `value` has the shape of a session bearer. A session row id (a UUID,
 * and what a cookie carried before tokens were hashed) never does.
 */
export function isSessionToken(value: unknown): value is string {
  return typeof value === 'string' && TOKEN_PATTERN.test(value);
}

/** Whether `value` has the shape of a session row id. */
export function isSessionRowId(value: unknown): value is string {
  return typeof value === 'string' && UUID_PATTERN.test(value);
}

/** The stored lookup key of a bearer. */
export function hashSessionToken(token: string): string {
  return bytesToHex(sha256(new TextEncoder().encode(token)));
}
