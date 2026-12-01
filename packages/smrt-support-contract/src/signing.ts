import { createHmac, timingSafeEqual } from 'node:crypto';
import {
  SUPPORT_PRODUCT_HEADER,
  SUPPORT_SIGNATURE_HEADER,
  SUPPORT_TIMESTAMP_HEADER,
} from './types.js';

export const SUPPORT_MAX_CLOCK_SKEW_SECONDS = 300;

const SIGNATURE_PATTERN = /^v1=([0-9a-f]{64})$/;
const TIMESTAMP_PATTERN = /^\d{1,12}$/;

export interface SupportSignInput {
  secret: string;
  method: string;
  /** Request path plus query string exactly as sent, e.g. `/api/public/support-requests/admin?limit=20`. */
  pathWithQuery: string;
  /** Raw request body; empty for GET. */
  body?: string | Uint8Array;
  /** Unix seconds. Defaults to now. */
  timestamp?: number;
}

function canonicalHmac(
  secret: string,
  timestamp: string,
  method: string,
  pathWithQuery: string,
  body: string | Uint8Array,
): Buffer {
  // method + path + query are bound into the signature so a signature for one
  // endpoint (or a bodiless GET) can never be replayed against another.
  return createHmac('sha256', secret)
    .update(`${timestamp}\n${method.toUpperCase()}\n${pathWithQuery}\n`, 'utf8')
    .update(body)
    .digest();
}

/** Produces the three headers a signed request must carry. */
export function signSupportRequest(
  productKey: string,
  input: SupportSignInput,
): Record<string, string> {
  const timestamp = String(input.timestamp ?? Math.floor(Date.now() / 1000));
  const digest = canonicalHmac(
    input.secret,
    timestamp,
    input.method,
    input.pathWithQuery,
    input.body ?? '',
  );
  return {
    [SUPPORT_PRODUCT_HEADER]: productKey,
    [SUPPORT_TIMESTAMP_HEADER]: timestamp,
    [SUPPORT_SIGNATURE_HEADER]: `v1=${digest.toString('hex')}`,
  };
}

export interface SupportVerifyInput {
  /** Current secret, then optionally the previous one during rotation. */
  secrets: string[];
  method: string;
  pathWithQuery: string;
  body?: string | Uint8Array;
  timestampHeader: string | null;
  signatureHeader: string | null;
  now?: Date;
}

/** Server-side check; true only for a fresh, correctly signed request. */
export function verifySupportSignature(input: SupportVerifyInput): boolean {
  const timestamp = input.timestampHeader ?? '';
  const match = (input.signatureHeader ?? '').match(SIGNATURE_PATTERN);
  if (!TIMESTAMP_PATTERN.test(timestamp) || !match) return false;
  const nowSeconds = Math.floor((input.now ?? new Date()).getTime() / 1000);
  if (Math.abs(nowSeconds - Number(timestamp)) > SUPPORT_MAX_CLOCK_SKEW_SECONDS)
    return false;
  const provided = Buffer.from(match[1], 'hex');
  let verified = false;
  for (const secret of input.secrets.filter(Boolean)) {
    const expected = canonicalHmac(
      secret,
      timestamp,
      input.method,
      input.pathWithQuery,
      input.body ?? '',
    );
    verified = timingSafeEqual(provided, expected) || verified;
  }
  return verified;
}
