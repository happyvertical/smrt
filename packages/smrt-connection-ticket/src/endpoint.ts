import { decodeBase64url } from './base64url.js';

/**
 * The scheme prefix of a relay endpoint in a version 2 ticket. What follows
 * it is an ordinary `wss:` URL.
 */
export const RELAY_ENDPOINT_PREFIX = 'relay+';
/** The path, under the relay's own URL, that names a desktop. */
const DESKTOP_PATH = /^(.*\/)v1\/desktops\/([A-Za-z0-9_-]{43})$/;
const VISIBLE = /^[\x21\x23-\x5b\x5d-\x7e]+$/;

/** Visible ASCII, serialized, without credentials or a fragment. */
export function isEndpoint(value: unknown): value is string {
  if (
    typeof value !== 'string' ||
    value.length > 2048 ||
    !VISIBLE.test(value) ||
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

/**
 * True for a relay's own URL: `wss:`, serialized, a path that ends in `/`, no
 * query. The relay and the desktop both sign over it, so it has one spelling.
 */
export function isRelayUrl(value: unknown): value is string {
  return (
    isEndpoint(value) &&
    value.startsWith('wss://') &&
    value.endsWith('/') &&
    !value.includes('?')
  );
}

/** Where a phone asks a relay for one desktop. */
export interface RelayEndpoint {
  /** The relay's own URL, for example `wss://relay.example/`. */
  relayUrl: string;
  /** The desktop's id at the relay: 32 bytes, base64url. */
  desktopId: string;
}

/** The ticket endpoint for a desktop behind a relay. */
export function relayEndpoint(input: RelayEndpoint): string {
  if (!isRelayUrl(input.relayUrl))
    throw new TypeError(
      'a relay URL must be a wss:// URL in its serialized form that ends in "/", without credentials, query or fragment',
    );
  if (decodeBase64url(input.desktopId)?.length !== 32)
    throw new TypeError('a relay desktop id must be 32 bytes of base64url');
  const endpoint = `${RELAY_ENDPOINT_PREFIX}${input.relayUrl}v1/desktops/${input.desktopId}`;
  if (!parseRelayEndpoint(endpoint)) throw new TypeError('invalid relay URL');
  return endpoint;
}

/** The parts of a relay endpoint; undefined for any other endpoint. */
export function parseRelayEndpoint(
  endpoint: string,
): RelayEndpoint | undefined {
  if (endpoint.length > 2048 || !endpoint.startsWith(RELAY_ENDPOINT_PREFIX))
    return undefined;
  const [, relayUrl, desktopId] =
    DESKTOP_PATH.exec(endpoint.slice(RELAY_ENDPOINT_PREFIX.length)) ?? [];
  if (
    !relayUrl ||
    !desktopId ||
    !isRelayUrl(relayUrl) ||
    decodeBase64url(desktopId)?.length !== 32
  )
    return undefined;
  return { relayUrl, desktopId };
}

/** An endpoint of a version 2 ticket: a relay endpoint or a direct URL. */
export function isTicketEndpoint(value: unknown): value is string {
  return (
    typeof value === 'string' &&
    // `relay+` names relays only, in exactly one form.
    (value.startsWith(RELAY_ENDPOINT_PREFIX)
      ? parseRelayEndpoint(value) !== undefined
      : isEndpoint(value))
  );
}
