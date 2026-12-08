import { describe, expect, it, vi } from 'vitest';
import { checkOidcReadiness } from './oidc-readiness.js';

const issuer = 'https://id.example.test/realm';
const context = {
  component: 'authentication',
  profile: 'cloud',
  provider: 'oidc',
};
const config = {
  defaultProvider: 'main',
  providers: { main: { issuer, clientId: 'c', clientSecret: 'shh-secret' } },
};

type Routes = Record<string, () => Response | Promise<Response>>;
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status });
function router(routes: Routes) {
  return vi.fn(async (url: string | URL | Request) => {
    const handler = routes[String(url)];
    if (!handler) throw new TypeError('connect ECONNREFUSED');
    return handler();
  }) as unknown as typeof fetch;
}
const good: Routes = {
  [`${issuer}/.well-known/openid-configuration`]: () =>
    json({ issuer, jwks_uri: `${issuer}/jwks` }),
  [`${issuer}/jwks`]: () => json({ keys: [{ kid: 'k' }] }),
};
const run = (routes: Routes, extra = {}) =>
  checkOidcReadiness(context, { config, fetch: router(routes), ...extra });

describe('OIDC readiness (default for oidc and hosted-identity)', () => {
  it('passes when discovery matches and the jwks_uri has keys', async () => {
    await expect(run(good)).resolves.toBe(true);
    await expect(
      checkOidcReadiness(
        { ...context, provider: 'hosted-identity' },
        { config, fetch: router(good) },
      ),
    ).resolves.toBe(true);
  });

  it('tolerates a trailing slash on the configured issuer', async () => {
    await expect(
      checkOidcReadiness(context, {
        config: {
          providers: { main: { issuer: `${issuer}/`, clientId: 'c' } },
        },
        fetch: router(good),
      }),
    ).resolves.toBe(true);
  });

  it('refuses with no configured provider', async () => {
    await expect(
      checkOidcReadiness(context, { config: {}, fetch: router(good) }),
    ).rejects.toThrow('no provider is configured');
  });

  it('refuses a non-OIDC provider context and a bad issuer URL', async () => {
    await expect(
      checkOidcReadiness({ ...context, provider: 'password' }, { config }),
    ).rejects.toThrow('only valid for oidc or hosted-identity');
    await expect(
      checkOidcReadiness(context, {
        config: { providers: { main: { issuer: 'nope', clientId: 'c' } } },
      }),
    ).rejects.toThrow('issuer must be an http(s) URL');
  });

  it('refuses an unreachable discovery document', async () => {
    await expect(run({})).rejects.toThrow(
      'OIDC readiness check failed for "main": discovery document unreachable.',
    );
  });

  it('refuses a non-200 discovery response and non-JSON bodies', async () => {
    const path = `${issuer}/.well-known/openid-configuration`;
    await expect(run({ [path]: () => json({}, 503) })).rejects.toThrow(
      'discovery document returned HTTP 503',
    );
    await expect(
      run({ [path]: () => new Response('<html>', { status: 200 }) }),
    ).rejects.toThrow('discovery document is not a JSON object');
  });

  it('refuses an issuer mismatch', async () => {
    const path = `${issuer}/.well-known/openid-configuration`;
    await expect(
      run({
        ...good,
        [path]: () =>
          json({
            issuer: 'https://evil.example.test',
            jwks_uri: `${issuer}/jwks`,
          }),
      }),
    ).rejects.toThrow('discovery issuer does not match');
    await expect(
      run({ ...good, [path]: () => json({ jwks_uri: `${issuer}/jwks` }) }),
    ).rejects.toThrow('discovery issuer does not match');
  });

  it('refuses a missing, unreachable or empty jwks_uri', async () => {
    const path = `${issuer}/.well-known/openid-configuration`;
    await expect(
      run({ ...good, [path]: () => json({ issuer }) }),
    ).rejects.toThrow('no usable jwks_uri');
    await expect(run({ [path]: good[path] })).rejects.toThrow(
      'jwks_uri unreachable',
    );
    await expect(
      run({ ...good, [`${issuer}/jwks`]: () => json({ keys: [] }) }),
    ).rejects.toThrow('jwks_uri published no keys');
  });

  it('refuses when the endpoint does not answer in time, without leaking secrets', async () => {
    const slow = vi.fn(
      (_url: string | URL | Request, init?: RequestInit) =>
        new Promise<Response>((_, reject) => {
          init?.signal?.addEventListener('abort', () =>
            reject(init.signal?.reason),
          );
        }),
    ) as unknown as typeof fetch;
    const error = await checkOidcReadiness(context, {
      config,
      fetch: slow,
      timeoutMs: 20,
    }).catch((e: Error) => e);
    expect((error as Error).message).toContain('discovery document timed out');
    expect((error as Error).message).not.toContain('shh-secret');
  });

  it('checks every provider when no default is named', async () => {
    const other = 'https://other.example.test';
    await expect(
      checkOidcReadiness(context, {
        config: {
          providers: {
            a: { issuer, clientId: 'c' },
            b: { issuer: other, clientId: 'c' },
          },
        },
        fetch: router(good),
      }),
    ).rejects.toThrow('for "b"');
  });
});
