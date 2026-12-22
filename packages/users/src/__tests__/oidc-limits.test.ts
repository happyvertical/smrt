import { describe, expect, it } from 'vitest';
import { checkOidcReadiness } from '../oidc-readiness.js';
import { OidcLoginService } from '../services/OidcLoginService.js';

const issuer = 'https://id.example.test/realm';
const longIssuer = `https://id.example.test/${'/'.repeat(200_000)}a`;
const discovery = {
  issuer,
  authorization_endpoint: `${issuer}/auth`,
  jwks_uri: `${issuer}/jwks`,
  token_endpoint: `${issuer}/token`,
};

const login = (configured: string, fetchImpl: typeof fetch) =>
  new OidcLoginService({
    provider: {
      issuer: configured,
      clientId: 'c',
      redirectUri: 'https://app.example.test/callback',
    },
    providerName: 'main',
    fetch: fetchImpl,
  });

const readiness = (configured: string, fetchImpl: typeof fetch) =>
  checkOidcReadiness(
    { component: 'authentication', profile: 'cloud', provider: 'oidc' },
    {
      config: {
        providers: { main: { issuer: configured, clientId: 'c' } },
      },
      fetch: fetchImpl,
    },
  );

/** A valid JSON document padded far past the limit, in 64 KiB chunks. */
function oversized(document: unknown = discovery) {
  const state = { sent: 0, cancelled: false };
  const padding = new TextEncoder().encode(' '.repeat(64 * 1024));
  const body = new ReadableStream<Uint8Array>({
    pull(controller) {
      if (state.sent === 0) {
        controller.enqueue(new TextEncoder().encode(JSON.stringify(document)));
      } else if (state.sent <= 256) {
        controller.enqueue(padding);
      } else {
        controller.close();
      }
      state.sent += 1;
    },
    cancel() {
      state.cancelled = true;
    },
  });
  const fetchImpl = (async () => new Response(body)) as typeof fetch;
  return { state, fetchImpl };
}

describe('OIDC issuer and discovery limits', () => {
  const unused = (async () => {
    throw new Error('not expected to fetch');
  }) as typeof fetch;

  it('rejects an over-long configured issuer in bounded time', async () => {
    const started = performance.now();

    expect(() => login(longIssuer, unused)).toThrow('issuer is too long');
    await expect(readiness(longIssuer, unused)).rejects.toThrow(
      'issuer is too long',
    );
    expect(performance.now() - started).toBeLessThan(2_000);
  }, 120_000);

  it('rejects an over-long advertised issuer in bounded time', async () => {
    const fetchImpl = (async () =>
      new Response(
        JSON.stringify({ ...discovery, issuer: longIssuer }),
      )) as typeof fetch;
    const started = performance.now();

    await expect(login(issuer, fetchImpl).getMetadata()).rejects.toThrow(
      'issuer mismatch',
    );
    await expect(readiness(issuer, fetchImpl)).rejects.toThrow(
      'discovery issuer does not match',
    );
    expect(performance.now() - started).toBeLessThan(2_000);
  }, 120_000);

  it('still ignores trailing slashes', async () => {
    const fetchImpl = (async () =>
      new Response(JSON.stringify(discovery))) as typeof fetch;

    await expect(
      login(`${issuer}//`, fetchImpl).getMetadata(),
    ).resolves.toMatchObject({ issuer });
  });

  it('stops reading an oversized discovery response at sign-in', async () => {
    const { state, fetchImpl } = oversized();

    await expect(login(issuer, fetchImpl).getMetadata()).rejects.toThrow(
      'OIDC discovery response is too large',
    );
    expect(state.cancelled).toBe(true);
    expect(state.sent).toBeLessThan(32);
  });

  it('stops reading an oversized key set response at sign-in', async () => {
    const keySet = oversized({ keys: [] });
    const segment = (value: unknown) =>
      Buffer.from(JSON.stringify(value)).toString('base64url');
    const idToken = `${segment({ alg: 'RS256', kid: 'k' })}.${segment({})}.sig`;
    const fetchImpl = (async (input: string | URL | Request) => {
      const url = String(input);
      if (url === discovery.jwks_uri) return keySet.fetchImpl(url);
      if (url === discovery.token_endpoint) {
        return Response.json({ access_token: 'a', id_token: idToken });
      }
      return Response.json(discovery);
    }) as typeof fetch;
    const service = login(issuer, fetchImpl);
    const transaction = service.createTransaction();
    const callback = new URL('https://app.example.test/callback');
    callback.searchParams.set('code', 'code');
    callback.searchParams.set('state', transaction.state);

    await expect(service.completeLogin(callback, transaction)).rejects.toThrow(
      'OIDC key set response is too large',
    );
    expect(keySet.state.cancelled).toBe(true);
    expect(keySet.state.sent).toBeLessThan(32);
  });

  it('stops reading an oversized discovery response at readiness', async () => {
    const { state, fetchImpl } = oversized();

    await expect(readiness(issuer, fetchImpl)).rejects.toThrow(
      'discovery document is too large',
    );
    expect(state.cancelled).toBe(true);
    expect(state.sent).toBeLessThan(32);
  });
});
