/**
 * Readiness contract for OIDC sign-in (`oidc` and `hosted-identity`).
 *
 * This is the default provider readiness module app-runtime resolves for those
 * authentication providers (`@happyvertical/smrt-users/oidc-readiness`), so a
 * standard cloud deployment needs no hand-written module. For each configured
 * provider under `packages.users.auth.oidc` (the `defaultProvider` alone when
 * one is named) it fetches the discovery document, requires the advertised
 * `issuer` to match the configured one, and requires the `jwks_uri` to answer
 * with a key set. Refusal reasons name the provider and the failing step;
 * they never include credentials, response bodies, or client secrets.
 */

import {
  isOidcIssuerTooLong,
  normalizeIssuer,
  OidcResponseTooLargeError,
  readBoundedJson,
} from './oidc-limits.js';
import { getUsersOidcConfig } from './services/OidcLoginService.js';

const WELL_KNOWN_PATH = '/.well-known/openid-configuration';

/** Per-request timeout for discovery and key-set fetches. */
export const OIDC_READINESS_TIMEOUT_MS = 5_000;

export interface OidcReadinessContext {
  component: string;
  profile: string;
  provider: string;
}

/** Test seams; defaults read the app's smrt.config and use global fetch. */
export interface OidcReadinessOptions {
  config?: ReturnType<typeof getUsersOidcConfig>;
  fetch?: typeof fetch;
  timeoutMs?: number;
}

function refuse(name: string, reason: string): never {
  throw new Error(`OIDC readiness check failed for "${name}": ${reason}.`);
}

function httpUrl(value: unknown): URL | null {
  if (typeof value !== 'string') return null;
  try {
    const url = new URL(value);
    return url.protocol === 'https:' || url.protocol === 'http:' ? url : null;
  } catch {
    return null;
  }
}

async function getJson(
  fetchImpl: typeof fetch,
  url: string,
  timeoutMs: number,
  name: string,
  what: string,
): Promise<Record<string, unknown>> {
  let response: Response;
  try {
    response = await fetchImpl(url, {
      headers: { accept: 'application/json' },
      signal: AbortSignal.timeout(timeoutMs),
    });
  } catch (error) {
    const timedOut =
      error instanceof Error &&
      (error.name === 'TimeoutError' || error.name === 'AbortError');
    return refuse(name, timedOut ? `${what} timed out` : `${what} unreachable`);
  }
  if (!response.ok) {
    return refuse(name, `${what} returned HTTP ${response.status}`);
  }
  try {
    const body = await readBoundedJson(response);
    if (body && typeof body === 'object' && !Array.isArray(body)) {
      return body as Record<string, unknown>;
    }
  } catch (error) {
    if (error instanceof OidcResponseTooLargeError) {
      return refuse(name, `${what} is too large`);
    }
    // fall through to the refusal below
  }
  return refuse(name, `${what} is not a JSON object`);
}

async function checkProvider(
  name: string,
  provider: { issuer?: string; discoveryUrl?: string },
  fetchImpl: typeof fetch,
  timeoutMs: number,
): Promise<void> {
  if (!httpUrl(provider.issuer)) {
    return refuse(name, 'issuer must be an http(s) URL');
  }
  if (isOidcIssuerTooLong(provider.issuer as string)) {
    return refuse(name, 'issuer is too long');
  }
  const issuer = normalizeIssuer(provider.issuer as string);
  const discoveryUrl = provider.discoveryUrl ?? `${issuer}${WELL_KNOWN_PATH}`;
  const metadata = await getJson(
    fetchImpl,
    discoveryUrl,
    timeoutMs,
    name,
    'discovery document',
  );
  // Same rule sign-in applies: the advertised issuer, trailing slashes aside,
  // must equal the configured one character for character.
  if (
    typeof metadata.issuer !== 'string' ||
    isOidcIssuerTooLong(metadata.issuer) ||
    normalizeIssuer(metadata.issuer) !== issuer
  ) {
    return refuse(
      name,
      'discovery issuer does not match the configured issuer',
    );
  }
  if (!httpUrl(metadata.jwks_uri)) {
    return refuse(name, 'discovery document has no usable jwks_uri');
  }
  const jwks = await getJson(
    fetchImpl,
    metadata.jwks_uri as string,
    timeoutMs,
    name,
    'jwks_uri',
  );
  if (!Array.isArray(jwks.keys) || jwks.keys.length === 0) {
    return refuse(name, 'jwks_uri published no keys');
  }
}

/** Prove the configured OIDC provider(s) are discoverable and have keys. */
export async function checkOidcReadiness(
  context: OidcReadinessContext,
  options: OidcReadinessOptions = {},
): Promise<true> {
  if (
    context.component !== 'authentication' ||
    (context.provider !== 'oidc' && context.provider !== 'hosted-identity')
  ) {
    throw new Error(
      'OIDC readiness is only valid for oidc or hosted-identity authentication.',
    );
  }
  const config = options.config ?? getUsersOidcConfig();
  const providers = config.providers ?? {};
  const names =
    config.defaultProvider && providers[config.defaultProvider]
      ? [config.defaultProvider]
      : Object.keys(providers);
  if (names.length === 0) {
    throw new Error(
      'OIDC readiness check failed: no provider is configured under packages.users.auth.oidc.',
    );
  }
  const fetchImpl = options.fetch ?? fetch;
  const timeoutMs = options.timeoutMs ?? OIDC_READINESS_TIMEOUT_MS;
  for (const name of names) {
    await checkProvider(name, providers[name], fetchImpl, timeoutMs);
  }
  return true;
}

/**
 * Entry point app-runtime's provider readiness factory calls
 * (`checkReadiness` or the default export).
 */
export const checkReadiness = (context: OidcReadinessContext): Promise<true> =>
  checkOidcReadiness(context);

export default checkReadiness;
