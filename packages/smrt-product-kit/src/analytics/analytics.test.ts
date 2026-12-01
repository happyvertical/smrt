import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { enableAnalytics, publicAnalyticsVariables } from './index.js';

const ENV = {
  MATOMO_URL: 'https://matomo.example.test',
  MATOMO_SITE_ID: '7',
};

/** A fake Matomo: records POST bodies, never touches the network. */
function fakeMatomo() {
  const hits: Array<{ endpoint: string; params: URLSearchParams }> = [];
  const fetch = (async (endpoint: string, init: { body: URLSearchParams }) => {
    hits.push({ endpoint, params: new URLSearchParams(init.body) });
    return new Response(null);
  }) as unknown as typeof globalThis.fetch;
  return { hits, fetch };
}

/** A navigation source standing in for SvelteKit's afterNavigate. */
function fakeRouter() {
  let route: string | null = null;
  const callbacks: Array<() => void> = [];
  return {
    afterNavigate: (cb: () => void) => {
      callbacks.push(cb);
    },
    routeId: () => route,
    registered: () => callbacks.length,
    navigate(next: string | null) {
      route = next;
      for (const cb of callbacks) cb();
    },
  };
}

const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

beforeEach(() => {
  (globalThis as Record<string, unknown>).window = {
    location: { origin: 'https://app.example.test' },
  };
});
afterEach(() => {
  delete (globalThis as Record<string, unknown>).window;
});

describe('enableAnalytics', () => {
  it('reports a page view for a route template to Matomo when both variables are set', async () => {
    const matomo = fakeMatomo();
    const router = fakeRouter();
    const analytics = enableAnalytics({
      env: ENV,
      ...router,
      fetch: matomo.fetch,
    });
    expect(analytics.enabled).toBe(true);

    router.navigate('/blog/[slug]');
    await flush();

    expect(matomo.hits).toHaveLength(1);
    expect(matomo.hits[0].endpoint).toBe(
      'https://matomo.example.test/matomo.php',
    );
    const p = matomo.hits[0].params;
    expect(p.get('idsite')).toBe('7');
    expect(p.get('url')).toBe('https://app.example.test/blog/[slug]');
    expect(p.get('cookie')).toBe('0');
  });

  it('strips route groups and does not repeat the same page', async () => {
    const matomo = fakeMatomo();
    const router = fakeRouter();
    enableAnalytics({ env: ENV, ...router, fetch: matomo.fetch });
    router.navigate('/(app)/settings');
    router.navigate('/(app)/settings');
    router.navigate('/');
    await flush();
    expect(
      matomo.hits.map((h) => new URL(h.params.get('url') ?? '').pathname),
    ).toEqual(['/settings', '/']);
  });

  it('accepts the PUBLIC_ forms of the variables', () => {
    const analytics = enableAnalytics({
      env: {
        PUBLIC_MATOMO_URL: ENV.MATOMO_URL,
        PUBLIC_MATOMO_SITE_ID: ENV.MATOMO_SITE_ID,
      },
      ...fakeRouter(),
      fetch: fakeMatomo().fetch,
    });
    expect(analytics.enabled).toBe(true);
  });

  it.each([
    ['both unset', {}],
    ['url unset', { MATOMO_SITE_ID: '7' }],
    ['site id unset', { MATOMO_URL: ENV.MATOMO_URL }],
    ['blank values', { MATOMO_URL: ' ', MATOMO_SITE_ID: '' }],
    ['malformed site id', { ...ENV, MATOMO_SITE_ID: 'abc' }],
    ['url with a query', { ...ENV, MATOMO_URL: 'https://m.example.test/?x=1' }],
    ['non-http url', { ...ENV, MATOMO_URL: 'ftp://m.example.test' }],
  ])('does nothing when %s', async (_name, env) => {
    const matomo = fakeMatomo();
    const router = fakeRouter();
    const analytics = enableAnalytics({ env, ...router, fetch: matomo.fetch });
    expect(analytics.enabled).toBe(false);
    expect(router.registered()).toBe(0);
    router.navigate('/anything');
    expect(analytics.pageview('/anything')).toBe(false);
    await flush();
    expect(matomo.hits).toHaveLength(0);
  });

  it('does nothing outside a browser', () => {
    delete (globalThis as Record<string, unknown>).window;
    const router = fakeRouter();
    const analytics = enableAnalytics({
      env: ENV,
      ...router,
      fetch: fakeMatomo().fetch,
    });
    expect(analytics.enabled).toBe(false);
    expect(router.registered()).toBe(0);
  });

  it('does nothing in development unless explicitly allowed', async () => {
    const dev = fakeMatomo();
    expect(
      enableAnalytics({
        env: ENV,
        ...fakeRouter(),
        development: true,
        fetch: dev.fetch,
      }).enabled,
    ).toBe(false);
    const allowed = enableAnalytics({
      env: { ...ENV, PUBLIC_ANALYTICS_ALLOW_DEVELOPMENT: 'true' },
      ...fakeRouter(),
      development: true,
      fetch: dev.fetch,
    });
    expect(allowed.enabled).toBe(true);
  });

  it('refuses off-origin, absolute, query-bearing and fragment URLs', async () => {
    const matomo = fakeMatomo();
    const analytics = enableAnalytics({
      env: ENV,
      ...fakeRouter(),
      fetch: matomo.fetch,
    });
    for (const bad of [
      'https://evil.example.test/steal',
      '//evil.example.test/x',
      '/account?token=secret',
      '/account#section',
      'account',
      '',
      null,
    ]) {
      expect(analytics.pageview(bad)).toBe(false);
    }
    await flush();
    expect(matomo.hits).toHaveLength(0);
  });

  it('never sends the visitor path, query or any identifier', async () => {
    const matomo = fakeMatomo();
    const router = fakeRouter();
    (globalThis as Record<string, unknown>).window = {
      location: {
        origin: 'https://app.example.test',
        pathname: '/u/jane-doe',
        search: '?email=jane@example.test',
      },
    };
    enableAnalytics({ env: ENV, ...router, fetch: matomo.fetch });
    router.navigate('/u/[name]');
    await flush();
    const sent = matomo.hits[0].params.toString();
    expect(sent).not.toContain('jane');
    expect(sent).not.toContain('email');
    expect(matomo.hits[0].params.get('url')).toBe(
      'https://app.example.test/u/[name]',
    );
  });

  it('stops reporting after dispose', async () => {
    const matomo = fakeMatomo();
    const router = fakeRouter();
    const analytics = enableAnalytics({
      env: ENV,
      ...router,
      fetch: matomo.fetch,
    });
    analytics.dispose();
    router.navigate('/late');
    await flush();
    expect(matomo.hits).toHaveLength(0);
  });

  it('swallows transport failures', async () => {
    const router = fakeRouter();
    enableAnalytics({
      env: ENV,
      ...router,
      fetch: (async () => {
        throw new Error('network down');
      }) as unknown as typeof fetch,
    });
    expect(() => router.navigate('/x')).not.toThrow();
    await flush();
  });
});

describe('publicAnalyticsVariables', () => {
  it('passes only the two variables, and nothing when unset', () => {
    expect(
      publicAnalyticsVariables({ ...ENV, WORK_SUPPORT_SECRET: 'fake-secret' }),
    ).toEqual(ENV);
    expect(publicAnalyticsVariables({ MATOMO_URL: ENV.MATOMO_URL })).toEqual(
      {},
    );
  });
});
