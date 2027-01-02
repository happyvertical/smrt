import { fields } from './view-registry.js';

/** Store this pair together after confirmation. It conveys no user authority. */
export interface ShellServerPin {
  readonly origin: string;
  /** The serverId from discovery, also used as ShellConnection.installation. */
  readonly installation: string;
}

export interface ShellServerOptions {
  readonly product: string;
  readonly apiVersion: number;
  readonly requiredCapabilities?: readonly string[];
  /** Plain, credential-free transport. Must honor redirect and abort policies. */
  readonly fetchFn?: typeof fetch;
}

function identifier(value: unknown): value is string {
  return typeof value === 'string' && /^[\x21-\x7e]{1,256}$/u.test(value);
}

function httpsOrigin(input: unknown): string {
  if (
    typeof input !== 'string' ||
    input.length > 512 ||
    !/^https:\/\/[^\s/\\@?#]+\/?$/iu.test(input)
  ) {
    throw new TypeError('Expected an HTTPS server origin');
  }
  const { origin } = new URL(input);
  if (origin.length > 512) throw new TypeError('Invalid shell server origin');
  return origin;
}

// A user-entered server can return an unbounded body, even without a length.
async function readDocument(response: Response, url: string) {
  if (
    response.status !== 200 ||
    response.redirected ||
    (response.url && response.url !== url) ||
    !/^application\/(?:json|[\w.+-]+\+json)(?:\s*;|$)/iu.test(
      response.headers.get('content-type') ?? '',
    ) ||
    !response.body
  ) {
    void response.body?.cancel().catch(() => {});
    throw new Error('Invalid shell server response');
  }
  const reader = response.body.getReader();
  const decoder = new TextDecoder('utf-8', { fatal: true });
  let remaining = 64 * 1024;
  let body = '';
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      remaining -= value.byteLength;
      if (remaining < 0) throw new Error('Shell server response too large');
      body += decoder.decode(value, { stream: true });
    }
    return fields(JSON.parse(body + decoder.decode()));
  } catch {
    void reader.cancel().catch(() => {});
    throw new Error('Invalid shell server document');
  } finally {
    reader.releaseLock();
  }
}

/** Probe public metadata only. The host confirms, persists and authorizes. */
export function createShellServerDiscovery(options: ShellServerOptions) {
  const { product, apiVersion, fetchFn = globalThis.fetch } = options;
  const { requiredCapabilities = [] } = options;
  if (
    !identifier(product) ||
    !Number.isSafeInteger(apiVersion) ||
    apiVersion < 1 ||
    !Array.isArray(requiredCapabilities) ||
    !Array.from(requiredCapabilities).every(identifier)
  ) {
    throw new TypeError('Invalid shell server requirements');
  }

  const required = [...requiredCapabilities];

  async function probe(
    input: string,
    signal?: AbortSignal,
  ): Promise<ShellServerPin> {
    const origin = httpsOrigin(input);
    const url = `${origin}/api/mobile/connection`;
    const timeout = AbortSignal.timeout(20_000);
    const request = signal ? AbortSignal.any([signal, timeout]) : timeout;
    request.throwIfAborted();
    const response = await fetchFn(url, {
      method: 'GET',
      signal: request,
      redirect: 'error',
      credentials: 'omit',
      cache: 'no-store',
      referrerPolicy: 'no-referrer',
    });
    const document = await readDocument(response, url);
    request.throwIfAborted();
    const { serverId, capabilities } = document;
    if (
      !identifier(serverId) ||
      document.product !== product ||
      document.apiVersion !== apiVersion ||
      !Array.isArray(capabilities) ||
      !capabilities.every(identifier) ||
      !required.every((name) => capabilities.includes(name))
    ) {
      throw new Error('Incompatible shell server');
    }
    return Object.freeze({ origin, installation: serverId });
  }

  async function verify(
    pin: ShellServerPin,
    signal?: AbortSignal,
  ): Promise<string> {
    const { origin, installation } = fields(pin, ['origin', 'installation']);
    if (
      typeof origin !== 'string' ||
      !identifier(installation) ||
      httpsOrigin(origin) !== origin
    ) {
      throw new TypeError('Invalid shell server pin');
    }
    const current = await probe(origin, signal);
    signal?.throwIfAborted();
    if (current.installation !== installation) {
      throw new Error('Shell server installation changed');
    }
    return current.origin;
  }

  return Object.freeze({ probe, verify });
}
