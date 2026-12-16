import {
  decodeBase64url,
  encodeBase64url,
  fromUtf8,
  utf8,
} from './base64url.js';
import { TicketError } from './errors.js';
import {
  importSigningKey,
  importVerifyingKey,
  subtle,
  type TicketIssuerKey,
  type TicketPublicKey,
  ticketKeyId,
  ticketPublicKey,
} from './keys.js';

/** The JOSE `typ` of a version 1 ticket. */
export const TICKET_TYPE = 'smrt-connection-ticket+jwt';
/** The only signature algorithm: Ed25519 (RFC 8037). */
export const TICKET_ALGORITHM = 'EdDSA';
/** Verifiers refuse a ticket whose lifetime exceeds this unless told otherwise. */
export const DEFAULT_MAX_LIFETIME_SECONDS = 3600;
/** Clock skew a verifier tolerates on `iat` and `exp` by default. */
export const DEFAULT_CLOCK_SKEW_SECONDS = 60;
/** The longest lifetime an issuer may give a ticket: 30 days. */
export const MAX_ISSUED_LIFETIME_SECONDS = 30 * 24 * 3600;
const MAX_CLOCK_SKEW_SECONDS = 300;
const MAX_TICKET_LENGTH = 8192;

/** What a ticket says, after verification. */
export interface TicketClaims {
  /** Format version: 1. */
  v: 1;
  /** Who issued it: the identifier verifiers are configured to trust. */
  iss: string;
  /** Who it was issued to (a person, device or service id). */
  sub: string;
  /** The endpoint it is for. An endpoint accepts only its own id. */
  aud: string;
  /** Where to connect: an absolute URL. */
  ep: string;
  /** SHA-256 of the endpoint key's DER SubjectPublicKeyInfo, base64url. */
  pin: string;
  /** What the holder may do there. */
  scope: string[];
  /** Issued at, seconds since the epoch. */
  iat: number;
  /** Expires at, seconds since the epoch. */
  exp: number;
  /** A unique id, so an endpoint can refuse a ticket used twice. */
  jti: string;
}

export interface VerifiedTicket {
  claims: TicketClaims;
  /** The key id of the key that verified it. */
  kid: string;
}

export interface IssueTicketInput {
  issuer: string;
  subject: string;
  audience: string;
  endpoint: string;
  pin: string;
  scopes: readonly string[];
  lifetimeSeconds: number;
  /** Defaults to the current time. */
  now?: Date | number;
  /** Defaults to 128 random bits. */
  ticketId?: string;
}

export interface TicketTimeOptions {
  /** Defaults to the current time. */
  now?: Date | number;
  /** 0 to 300 seconds; defaults to {@link DEFAULT_CLOCK_SKEW_SECONDS}. */
  clockSkewSeconds?: number;
  /** Defaults to {@link DEFAULT_MAX_LIFETIME_SECONDS}. */
  maxLifetimeSeconds?: number;
}

export interface VerifyTicketOptions extends TicketTimeOptions {
  /** The issuer this verifier trusts; `iss` must equal it. */
  issuer: string;
  /** The issuer's current public keys (more than one during rotation). */
  keys: readonly TicketPublicKey[];
  /** This endpoint's id; `aud` must equal it. */
  audience: string;
  /** Scopes the ticket must carry, all of them. */
  requiredScopes?: readonly string[];
}

// Identifiers, URLs and scope tokens are visible ASCII without `"` or `\`, so
// the JSON of a ticket has exactly one spelling in every language: no escapes.
const IDENTIFIER = /^[\x21\x23-\x5b\x5d-\x7e]{1,256}$/;
const SCOPE_TOKEN = /^[\x21\x23-\x5b\x5d-\x7e]{1,128}$/;
const MAX_SCOPES = 64;

function seconds(now: Date | number | undefined): number {
  const ms = now === undefined ? Date.now() : +now;
  if (!Number.isFinite(ms)) throw new TypeError('now must be a valid time');
  return Math.floor(ms / 1000);
}

function isIdentifier(value: unknown): value is string {
  return typeof value === 'string' && IDENTIFIER.test(value);
}

function isEndpoint(value: unknown): value is string {
  if (
    typeof value !== 'string' ||
    value.length > 2048 ||
    !/^[\x21\x23-\x5b\x5d-\x7e]+$/.test(value) ||
    // No fragment at all, not even an empty one (`https://host/#`).
    value.includes('#')
  )
    return false;
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return false;
  }
  // The serialized form, so two spellings of one address cannot both verify.
  return (
    url.href === value && !url.username && !url.password && url.hash === ''
  );
}

function isPin(value: unknown): value is string {
  return typeof value === 'string' && decodeBase64url(value)?.length === 32;
}

function isTime(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
}

function headerJson(kid: string): string {
  return `{"alg":"${TICKET_ALGORITHM}","kid":"${kid}","typ":"${TICKET_TYPE}"}`;
}

function claimsJson(c: TicketClaims): string {
  return (
    `{"v":1,"iss":"${c.iss}","sub":"${c.sub}","aud":"${c.aud}",` +
    `"ep":"${c.ep}","pin":"${c.pin}","scope":"${c.scope.join(' ')}",` +
    `"iat":${c.iat},"exp":${c.exp},"jti":"${c.jti}"}`
  );
}

function malformed(message: string): TicketError {
  return new TicketError('malformed', message);
}

/** Sign a ticket. Only the issuer, holding the private key, can do this. */
export async function issueTicket(
  input: IssueTicketInput,
  key: TicketIssuerKey,
): Promise<string> {
  const scopes = [...input.scopes];
  if (!isIdentifier(input.issuer)) throw new TypeError('invalid issuer');
  if (!isIdentifier(input.subject)) throw new TypeError('invalid subject');
  if (!isIdentifier(input.audience)) throw new TypeError('invalid audience');
  if (!isEndpoint(input.endpoint))
    throw new TypeError(
      'endpoint must be an absolute URL in its serialized form, without credentials or fragment',
    );
  if (!isPin(input.pin))
    throw new TypeError('pin must be a base64url SHA-256 digest');
  if (
    scopes.length > MAX_SCOPES ||
    !scopes.every((scope) => SCOPE_TOKEN.test(scope)) ||
    new Set(scopes).size !== scopes.length
  )
    throw new TypeError(
      'scopes must be distinct tokens of visible ASCII without quotes or backslashes',
    );
  if (
    !Number.isSafeInteger(input.lifetimeSeconds) ||
    input.lifetimeSeconds < 1 ||
    input.lifetimeSeconds > MAX_ISSUED_LIFETIME_SECONDS
  )
    throw new TypeError(
      `lifetimeSeconds must be an integer from 1 to ${MAX_ISSUED_LIFETIME_SECONDS}`,
    );
  const jti =
    input.ticketId ??
    encodeBase64url(globalThis.crypto.getRandomValues(new Uint8Array(16)));
  if (!isIdentifier(jti)) throw new TypeError('invalid ticketId');
  const iat = seconds(input.now);
  const claims: TicketClaims = {
    v: 1,
    iss: input.issuer,
    sub: input.subject,
    aud: input.audience,
    ep: input.endpoint,
    pin: input.pin,
    scope: scopes,
    iat,
    exp: iat + input.lifetimeSeconds,
    jti,
  };
  const kid = await ticketKeyId(key.publicKey);
  const signingInput = `${encodeBase64url(utf8(headerJson(kid)))}.${encodeBase64url(utf8(claimsJson(claims)))}`;
  const signature = await subtle().sign(
    { name: 'Ed25519' },
    await importSigningKey(key.privateKey),
    utf8(signingInput),
  );
  return `${signingInput}.${encodeBase64url(new Uint8Array(signature))}`;
}

interface ParsedTicket {
  kid: string;
  claims: TicketClaims;
  signingInput: string;
  signature: Uint8Array;
}

function parseJson(segment: string, what: string): Record<string, unknown> {
  const bytes = decodeBase64url(segment);
  const text = bytes && fromUtf8(bytes);
  if (text === undefined) throw malformed(`the ${what} is not base64url UTF-8`);
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    throw malformed(`the ${what} is not JSON`);
  }
  if (!value || typeof value !== 'object' || Array.isArray(value))
    throw malformed(`the ${what} is not a JSON object`);
  return value as Record<string, unknown>;
}

/** Structure, header and claims; no signature or time check. */
function parse(ticket: unknown): ParsedTicket {
  if (typeof ticket !== 'string' || ticket.length > MAX_TICKET_LENGTH)
    throw malformed('a ticket is a string of at most 8192 characters');
  const parts = ticket.split('.');
  if (parts.length !== 3) throw malformed('a ticket has three parts');
  const [headerPart, payloadPart, signaturePart] = parts as [
    string,
    string,
    string,
  ];

  const header = parseJson(headerPart, 'header');
  if (header.typ !== TICKET_TYPE)
    throw new TicketError(
      'unsupported_type',
      `the header type is not ${TICKET_TYPE}`,
    );
  if (header.alg !== TICKET_ALGORITHM)
    throw new TicketError(
      'unsupported_algorithm',
      `the only accepted algorithm is ${TICKET_ALGORITHM}`,
    );
  const kid = header.kid;
  if (typeof kid !== 'string' || decodeBase64url(kid)?.length !== 32)
    throw malformed('the header kid is not a key thumbprint');
  // One spelling only: no other members (crit, jku, x5u...), no duplicates,
  // no whitespace, fixed order.
  if (
    fromUtf8(decodeBase64url(headerPart) ?? new Uint8Array()) !==
    headerJson(kid)
  )
    throw malformed('the header is not in its canonical form');

  const raw = parseJson(payloadPart, 'payload');
  const scope = raw.scope;
  if (raw.v !== 1) throw malformed('the payload version is not 1');
  if (
    !isIdentifier(raw.iss) ||
    !isIdentifier(raw.sub) ||
    !isIdentifier(raw.aud) ||
    !isIdentifier(raw.jti) ||
    !isEndpoint(raw.ep) ||
    !isPin(raw.pin) ||
    typeof scope !== 'string' ||
    !isTime(raw.iat) ||
    !isTime(raw.exp)
  )
    throw malformed('the payload is missing a claim or has an invalid one');
  const scopes = scope === '' ? [] : scope.split(' ');
  if (
    scopes.length > MAX_SCOPES ||
    !scopes.every((token) => SCOPE_TOKEN.test(token)) ||
    new Set(scopes).size !== scopes.length
  )
    throw malformed('the payload scope is invalid');
  if (raw.exp <= raw.iat)
    throw malformed('the ticket expires before it is issued');
  const claims: TicketClaims = {
    v: 1,
    iss: raw.iss,
    sub: raw.sub,
    aud: raw.aud,
    ep: raw.ep,
    pin: raw.pin,
    scope: scopes,
    iat: raw.iat,
    exp: raw.exp,
    jti: raw.jti,
  };
  if (
    fromUtf8(decodeBase64url(payloadPart) ?? new Uint8Array()) !==
    claimsJson(claims)
  )
    throw malformed('the payload is not in its canonical form');

  const signature = decodeBase64url(signaturePart);
  if (signature?.length !== 64)
    throw malformed('the signature is not 64 bytes of base64url');
  return {
    kid,
    claims,
    signingInput: `${headerPart}.${payloadPart}`,
    signature,
  };
}

function checkTime(claims: TicketClaims, options: TicketTimeOptions): void {
  const skew = options.clockSkewSeconds ?? DEFAULT_CLOCK_SKEW_SECONDS;
  if (!Number.isSafeInteger(skew) || skew < 0 || skew > MAX_CLOCK_SKEW_SECONDS)
    throw new TypeError(
      `clockSkewSeconds must be an integer from 0 to ${MAX_CLOCK_SKEW_SECONDS}`,
    );
  const maxLifetime =
    options.maxLifetimeSeconds ?? DEFAULT_MAX_LIFETIME_SECONDS;
  if (
    !Number.isSafeInteger(maxLifetime) ||
    maxLifetime < 1 ||
    maxLifetime > MAX_ISSUED_LIFETIME_SECONDS
  )
    throw new TypeError(
      `maxLifetimeSeconds must be an integer from 1 to ${MAX_ISSUED_LIFETIME_SECONDS}`,
    );
  const now = seconds(options.now);
  if (claims.exp - claims.iat > maxLifetime)
    throw new TicketError(
      'lifetime_too_long',
      `the ticket lives longer than ${maxLifetime} seconds`,
    );
  if (now + skew < claims.iat)
    throw new TicketError('not_yet_valid', 'the ticket is not valid yet');
  if (now - skew >= claims.exp)
    throw new TicketError('expired', 'the ticket has expired');
}

/**
 * Verify a ticket as its endpoint does: the signature under one of the
 * issuer's public keys, the issuer, this endpoint's id, the time window and
 * the required scopes. Throws {@link TicketError}; returns the claims.
 *
 * The connecting client must also check that the endpoint it reached holds
 * the key `pin` names (see `spkiPin` and the `/node` helpers).
 */
export async function verifyTicket(
  ticket: string,
  options: VerifyTicketOptions,
): Promise<VerifiedTicket> {
  if (!isIdentifier(options.issuer)) throw new TypeError('invalid issuer');
  if (!isIdentifier(options.audience)) throw new TypeError('invalid audience');
  if (options.keys.length === 0)
    throw new TypeError('a verifier needs at least one public key');
  const keys = new Map<string, TicketPublicKey>();
  for (const jwk of options.keys) {
    const key = ticketPublicKey(jwk);
    keys.set(await ticketKeyId(key), key);
  }

  const parsed = parse(ticket);
  const key = keys.get(parsed.kid);
  if (!key)
    throw new TicketError(
      'unknown_key',
      'the ticket was signed by a key this verifier does not hold',
    );
  const valid = await subtle().verify(
    { name: 'Ed25519' },
    await importVerifyingKey(key),
    parsed.signature,
    utf8(parsed.signingInput),
  );
  if (!valid)
    throw new TicketError('bad_signature', 'the signature is invalid');

  const { claims } = parsed;
  if (claims.iss !== options.issuer)
    throw new TicketError('wrong_issuer', 'the ticket is from another issuer');
  if (claims.aud !== options.audience)
    throw new TicketError(
      'wrong_audience',
      'the ticket is for another endpoint',
    );
  checkTime(claims, options);
  const held = new Set(claims.scope);
  const missing = (options.requiredScopes ?? []).filter(
    (scope) => !held.has(scope),
  );
  if (missing.length > 0)
    throw new TicketError(
      'missing_scope',
      `the ticket lacks scope ${missing.join(', ')}`,
    );
  return { claims, kid: parsed.kid };
}

/**
 * Read a ticket WITHOUT checking its signature, for a client that received
 * it over a channel it already trusts (a QR code it scanned on the issuing
 * screen) and so has no issuer key yet. Checks the structure and the time
 * window only. Never use it to authorize anything: the endpoint verifies.
 */
export function readTicketUnverified(
  ticket: string,
  options: TicketTimeOptions = {},
): TicketClaims {
  const { claims } = parse(ticket);
  checkTime(claims, options);
  return claims;
}
