import { createHmac, randomUUID, timingSafeEqual } from 'node:crypto';
import {
  isSupportExternalUserId,
  SUPPORT_LIMITS,
} from '@happyvertical/smrt-support-contract';
import { unauthorizedError } from './errors.js';

export const GUEST_SUPPORT_TOKEN_PREFIX = 'sg1.';
export const DEFAULT_GUEST_TOKEN_TTL_SECONDS = 30 * 24 * 60 * 60;
export const DEFAULT_GUEST_DISPLAY_NAME = 'Guest';

export interface SupportCallerIdentity {
  /** Stable id for the person; guests carry a `guest:` id. */
  externalUserId: string;
  displayName?: string;
  email?: string;
  isAnonymous: boolean;
}

export interface GuestSupportSession {
  ok: true;
  guestToken: string;
  externalUserId: string;
  expiresAtMs: number;
}

/**
 * Guest tokens are signed with a key derived from the Work secret, never with
 * the secret itself, so a guest token can neither be confused with a Work
 * request signature nor reveal the secret. No extra variable is needed.
 */
function guestKey(secret: string): Buffer {
  return createHmac('sha256', secret)
    .update('support-guest-key-v1', 'utf8')
    .digest();
}

function signPayload(secret: string, payloadB64: string): Buffer {
  return createHmac('sha256', guestKey(secret))
    .update(`support-guest-v1:${payloadB64}`, 'utf8')
    .digest();
}

export function isGuestSupportToken(raw: string): boolean {
  return raw.startsWith(GUEST_SUPPORT_TOKEN_PREFIX);
}

export function mintGuestSupportSession(
  secret: string,
  nowMs: number = Date.now(),
  rawDisplayName?: unknown,
  ttlSeconds: number = DEFAULT_GUEST_TOKEN_TTL_SECONDS,
): GuestSupportSession {
  const cleanName =
    typeof rawDisplayName === 'string' && rawDisplayName.trim().length > 0
      ? rawDisplayName
          .trim()
          .replace(/\p{Cc}/gu, '')
          .slice(0, 40)
      : DEFAULT_GUEST_DISPLAY_NAME;
  const externalUserId = `guest:${randomUUID()}`;
  const expiresAtMs = nowMs + Math.max(60, ttlSeconds) * 1000;
  const payload = {
    v: 1,
    sub: externalUserId,
    name: cleanName || DEFAULT_GUEST_DISPLAY_NAME,
    exp: Math.floor(expiresAtMs / 1000),
  };
  const payloadB64 = Buffer.from(JSON.stringify(payload), 'utf8').toString(
    'base64url',
  );
  const sigHex = signPayload(secret, payloadB64).toString('hex');
  return {
    ok: true,
    guestToken: `${GUEST_SUPPORT_TOKEN_PREFIX}${payloadB64}.${sigHex}`,
    externalUserId,
    expiresAtMs,
  };
}

export function verifyGuestSupportToken(
  token: string,
  secret: string,
  nowMs: number = Date.now(),
): SupportCallerIdentity {
  if (!token.startsWith(GUEST_SUPPORT_TOKEN_PREFIX)) {
    throw unauthorizedError('Invalid guest support token');
  }
  const rest = token.slice(GUEST_SUPPORT_TOKEN_PREFIX.length);
  const dot = rest.indexOf('.');
  if (dot <= 0 || dot >= rest.length - 1) {
    throw unauthorizedError('Malformed guest support token');
  }
  const payloadB64 = rest.slice(0, dot);
  const sigHex = rest.slice(dot + 1);
  if (!/^[0-9a-f]{64}$/i.test(sigHex)) {
    throw unauthorizedError('Invalid guest support signature');
  }
  const expected = signPayload(secret, payloadB64);
  const provided = Buffer.from(sigHex, 'hex');
  if (
    provided.byteLength !== expected.byteLength ||
    !timingSafeEqual(provided, expected)
  ) {
    throw unauthorizedError('Invalid guest support signature');
  }
  let parsed: { v?: unknown; sub?: unknown; name?: unknown; exp?: unknown };
  try {
    parsed = JSON.parse(
      Buffer.from(payloadB64, 'base64url').toString('utf8'),
    ) as typeof parsed;
  } catch {
    throw unauthorizedError('Corrupt guest support token');
  }
  if (
    parsed.v !== 1 ||
    typeof parsed.sub !== 'string' ||
    !parsed.sub.startsWith('guest:') ||
    !isSupportExternalUserId(parsed.sub) ||
    typeof parsed.exp !== 'number'
  ) {
    throw unauthorizedError('Invalid guest support token claims');
  }
  if (parsed.exp < Math.floor(nowMs / 1000)) {
    throw unauthorizedError('Guest support token expired');
  }
  return {
    externalUserId: parsed.sub,
    displayName:
      typeof parsed.name === 'string' && parsed.name.trim().length > 0
        ? parsed.name.trim().slice(0, SUPPORT_LIMITS.displayNameMax)
        : DEFAULT_GUEST_DISPLAY_NAME,
    isAnonymous: true,
  };
}
