/**
 * Bounds on what OIDC configuration and discovery may make this package
 * process. Shared by sign-in and the readiness check.
 */

/** Longest issuer identifier accepted. */
export const MAX_OIDC_ISSUER_LENGTH = 2048;

/** Largest discovery (or readiness key set) response body read. */
export const MAX_OIDC_RESPONSE_BYTES = 1024 * 1024;

export function isOidcIssuerTooLong(issuer: string): boolean {
  return issuer.length > MAX_OIDC_ISSUER_LENGTH;
}

/** Drop trailing slashes; an end-anchored regex backtracks on long runs. */
export function normalizeIssuer(issuer: string): string {
  let end = issuer.length;
  while (end > 0 && issuer[end - 1] === '/') end--;
  return issuer.slice(0, end);
}

export class OidcResponseTooLargeError extends Error {
  constructor() {
    super('OIDC response is too large.');
    this.name = 'OidcResponseTooLargeError';
  }
}

/**
 * `response.json()` that stops reading, and cancels the body, once it passes
 * {@link MAX_OIDC_RESPONSE_BYTES}.
 */
export async function readBoundedJson(response: Response): Promise<unknown> {
  // Stand-in responses from a `fetch` override may carry no stream.
  if (!response.body) return response.json();
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let text = '';
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > MAX_OIDC_RESPONSE_BYTES) {
      void reader.cancel().catch(() => {});
      throw new OidcResponseTooLargeError();
    }
    text += decoder.decode(value, { stream: true });
  }
  return JSON.parse(text + decoder.decode());
}
