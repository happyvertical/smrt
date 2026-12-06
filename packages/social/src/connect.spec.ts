import { getTestDatabase } from '@happyvertical/smrt-core/testing';
import { SecretService } from '@happyvertical/smrt-secrets';
import {
  disableTenancy,
  enableTenancy,
  withTenant,
} from '@happyvertical/smrt-tenancy';
import type { DatabaseInterface } from '@happyvertical/sql';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  completeSocialConnect,
  getSocialConnectProvider,
  isSocialConnectConfigured,
  SocialConnectError,
  socialConnectHrefs,
  startSocialConnect,
  X_TOKEN_URL,
  xConnectProvider,
  YOUTUBE_AUTHORIZE_URL,
  YOUTUBE_CHANNELS_URL,
  YOUTUBE_TOKEN_URL,
  youtubeConnectProvider,
} from './connect.js';
import { OAuthStateCollection, SocialAccountCollection } from './index.js';

const TEST_AMK =
  '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef';
const REDIRECT = 'https://work.example.com/app/marketing/social/callback/x';
const env = { X_CLIENT_ID: 'client-id', X_CLIENT_SECRET: 'client-secret' };

async function withDb<T>(fn: (db: DatabaseInterface) => Promise<T>) {
  const db = await getTestDatabase({
    classes: ['SocialAccount', 'OAuthState', 'Secret', 'SecretAuditLog'],
  });
  try {
    return await fn(db);
  } finally {
    await db.close?.();
  }
}

function xFetch(
  options: { tokenStatus?: number; meStatus?: number; refresh?: boolean } = {},
) {
  return vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    if (url === X_TOKEN_URL) {
      expect(init?.method).toBe('POST');
      const headers = init?.headers as Record<string, string>;
      expect(headers.authorization).toBe(
        `Basic ${Buffer.from('client-id:client-secret').toString('base64')}`,
      );
      const status = options.tokenStatus ?? 200;
      return new Response(
        JSON.stringify(
          status === 200
            ? {
                access_token: 'access-1',
                refresh_token: 'refresh-1',
                token_type: 'bearer',
                expires_in: 7200,
                scope: 'tweet.read tweet.write users.read offline.access',
              }
            : { error: 'invalid_request' },
        ),
        { status },
      );
    }
    const status = options.meStatus ?? 200;
    return new Response(
      JSON.stringify({
        data: { id: '42', username: 'happyvertical', name: 'Happy Vertical' },
      }),
      { status },
    );
  });
}

function queryFrom(authorizeUrl: string) {
  const url = new URL(authorizeUrl);
  return { url, state: url.searchParams.get('state') as string };
}

describe('smrt-social connect flow (X)', () => {
  afterEach(() => {
    disableTenancy();
    delete process.env.SMRT_SECRET_MASTER_KEY;
  });

  it('builds a PKCE authorize URL and persists a tenant-bound state', async () => {
    enableTenancy();
    await withDb(async (db) => {
      const { authorizeUrl } = await startSocialConnect({
        db,
        platform: 'x',
        tenantId: 'tenant-a',
        redirectUri: REDIRECT,
        env,
      });
      const { url, state } = queryFrom(authorizeUrl);
      expect(url.origin + url.pathname).toBe(
        'https://x.com/i/oauth2/authorize',
      );
      expect(url.searchParams.get('client_id')).toBe('client-id');
      expect(url.searchParams.get('redirect_uri')).toBe(REDIRECT);
      expect(url.searchParams.get('code_challenge_method')).toBe('S256');
      expect(url.searchParams.get('scope')).toContain('tweet.write');
      expect(authorizeUrl).not.toContain('client-secret');

      const stored = await withTenant({ tenantId: 'tenant-a' }, async () =>
        (await OAuthStateCollection.create({ db })).findByState(state),
      );
      expect(stored?.tenantId).toBe('tenant-a');
      expect(stored?.codeVerifier).toBeTruthy();
    });
  });

  it('connects the account, stores Garrula-shaped credentials in secrets, starts in dry_run', async () => {
    process.env.SMRT_SECRET_MASTER_KEY = TEST_AMK;
    enableTenancy();
    await withDb(async (db) => {
      const { authorizeUrl } = await startSocialConnect({
        db,
        platform: 'x',
        tenantId: 'tenant-a',
        redirectUri: REDIRECT,
        env,
      });
      const { state } = queryFrom(authorizeUrl);
      const fetchMock = xFetch();

      const { account, created } = await completeSocialConnect({
        db,
        platform: 'x',
        tenantId: 'tenant-a',
        redirectUri: REDIRECT,
        env,
        fetch: fetchMock as unknown as typeof fetch,
        query: { code: 'auth-code', state },
      });

      expect(created).toBe(true);
      expect(account.platformUsername).toBe('happyvertical');
      expect(account.publishMode).toBe('dry_run');
      expect(account.status).toBe('connected');
      expect(account.tokenExpiresAt).toBeInstanceOf(Date);
      // No token lands in a plain column.
      expect(account.accessToken).toBeNull();
      expect(account.refreshToken).toBeNull();

      const credentials = await withTenant({ tenantId: 'tenant-a' }, () =>
        account.getCredentials(),
      );
      expect(credentials).toMatchObject({
        authType: 'oauth2',
        accessToken: 'access-1',
        refreshToken: 'refresh-1',
        clientId: 'client-id',
        clientSecret: 'client-secret',
        userId: '42',
      });
      expect(typeof credentials?.expiresAt).toBe('string');

      // The PKCE verifier reached the token endpoint.
      const tokenCall = fetchMock.mock.calls.find(
        ([u]) => String(u) === X_TOKEN_URL,
      );
      const tokenBody = tokenCall?.[1]?.body as URLSearchParams | undefined;
      expect(tokenBody?.get('code_verifier')).toBeTruthy();
    });
  });

  it('reconnecting updates the same account and never widens its publish mode', async () => {
    process.env.SMRT_SECRET_MASTER_KEY = TEST_AMK;
    enableTenancy();
    await withDb(async (db) => {
      const run = async () => {
        const { authorizeUrl } = await startSocialConnect({
          db,
          platform: 'x',
          tenantId: 'tenant-a',
          redirectUri: REDIRECT,
          env,
        });
        return completeSocialConnect({
          db,
          platform: 'x',
          tenantId: 'tenant-a',
          redirectUri: REDIRECT,
          env,
          fetch: xFetch() as unknown as typeof fetch,
          query: { code: 'c', state: queryFrom(authorizeUrl).state },
        });
      };
      const first = await run();
      first.account.publishMode = 'stage_remote';
      await withTenant({ tenantId: 'tenant-a' }, () => first.account.save());
      const second = await run();
      expect(second.created).toBe(false);
      expect(second.account.id).toBe(first.account.id);
      expect(second.account.publishMode).toBe('stage_remote');
      const all = await withTenant({ tenantId: 'tenant-a' }, async () =>
        (await SocialAccountCollection.create({ db })).list({}),
      );
      expect(all).toHaveLength(1);
    });
  });

  it('rejects an unknown or mismatched state and a replayed state', async () => {
    process.env.SMRT_SECRET_MASTER_KEY = TEST_AMK;
    enableTenancy();
    await withDb(async (db) => {
      const { authorizeUrl } = await startSocialConnect({
        db,
        platform: 'x',
        tenantId: 'tenant-a',
        redirectUri: REDIRECT,
        env,
      });
      const { state } = queryFrom(authorizeUrl);
      const base = {
        db,
        platform: 'x',
        tenantId: 'tenant-a',
        redirectUri: REDIRECT,
        env,
        fetch: xFetch() as unknown as typeof fetch,
      };

      await expect(
        completeSocialConnect({
          ...base,
          query: { code: 'c', state: 'bogus' },
        }),
      ).rejects.toMatchObject({ code: 'invalid_state' });
      await expect(
        completeSocialConnect({ ...base, query: { code: 'c' } }),
      ).rejects.toMatchObject({ code: 'invalid_state' });
      // Another tenant cannot redeem tenant-a's state.
      await expect(
        completeSocialConnect({
          ...base,
          tenantId: 'tenant-b',
          query: { code: 'c', state },
        }),
      ).rejects.toMatchObject({ code: 'invalid_state' });
      // A different redirect URI does not match.
      await expect(
        completeSocialConnect({
          ...base,
          redirectUri: 'https://evil.example/cb',
          query: { code: 'c', state },
        }),
      ).rejects.toMatchObject({ code: 'invalid_state' });

      await completeSocialConnect({ ...base, query: { code: 'c', state } });
      await expect(
        completeSocialConnect({ ...base, query: { code: 'c', state } }),
      ).rejects.toMatchObject({ code: 'invalid_state' });
    });
  });

  it('burns the state on a refused grant and creates no account', async () => {
    process.env.SMRT_SECRET_MASTER_KEY = TEST_AMK;
    enableTenancy();
    await withDb(async (db) => {
      const { authorizeUrl } = await startSocialConnect({
        db,
        platform: 'x',
        tenantId: 'tenant-a',
        redirectUri: REDIRECT,
        env,
      });
      const { state } = queryFrom(authorizeUrl);
      const fetchMock = xFetch();
      const base = {
        db,
        platform: 'x',
        tenantId: 'tenant-a',
        redirectUri: REDIRECT,
        env,
        fetch: fetchMock as unknown as typeof fetch,
      };
      await expect(
        completeSocialConnect({
          ...base,
          query: { error: 'access_denied', state },
        }),
      ).rejects.toMatchObject({ code: 'access_denied' });
      expect(fetchMock).not.toHaveBeenCalled();
      await expect(
        completeSocialConnect({ ...base, query: { code: 'c', state } }),
      ).rejects.toMatchObject({ code: 'invalid_state' });
      const accounts = await withTenant({ tenantId: 'tenant-a' }, async () =>
        (await SocialAccountCollection.create({ db })).list({}),
      );
      expect(accounts).toHaveLength(0);
    });
  });

  it('binds the state to the initiating user and keeps tenants apart on upsert', async () => {
    process.env.SMRT_SECRET_MASTER_KEY = TEST_AMK;
    enableTenancy();
    await withDb(async (db) => {
      const common = { db, platform: 'x', redirectUri: REDIRECT, env };
      const start = async (tenantId: string, userId?: string) =>
        queryFrom(
          (await startSocialConnect({ ...common, tenantId, userId }))
            .authorizeUrl,
        ).state;
      const finish = (tenantId: string, state: string, userId?: string) =>
        completeSocialConnect({
          ...common,
          tenantId,
          userId,
          fetch: xFetch() as unknown as typeof fetch,
          query: { code: 'c', state },
        });

      const state = await start('tenant-a', 'user-1');
      await expect(finish('tenant-a', state, 'user-2')).rejects.toMatchObject({
        code: 'invalid_state',
      });
      await expect(finish('tenant-a', state)).rejects.toMatchObject({
        code: 'invalid_state',
      });
      // The rightful user can still complete (rejection did not consume it).
      const a = await finish('tenant-a', state, 'user-1');

      // The same X profile connected by another tenant gets its own account.
      const b = await finish(
        'tenant-b',
        await start('tenant-b', 'user-9'),
        'user-9',
      );
      expect(b.created).toBe(true);
      expect(b.account.id).not.toBe(a.account.id);
      expect(b.account.tenantId).toBe('tenant-b');
    });
  });

  it('rejects an expired state', async () => {
    enableTenancy();
    await withDb(async (db) => {
      const { authorizeUrl } = await startSocialConnect({
        db,
        platform: 'x',
        tenantId: 'tenant-a',
        redirectUri: REDIRECT,
        env,
        ttlMs: -1000,
      });
      await expect(
        completeSocialConnect({
          db,
          platform: 'x',
          tenantId: 'tenant-a',
          redirectUri: REDIRECT,
          env,
          query: { code: 'c', state: queryFrom(authorizeUrl).state },
        }),
      ).rejects.toMatchObject({ code: 'state_expired' });
    });
  });

  it('surfaces a token exchange failure without leaking the response', async () => {
    enableTenancy();
    await withDb(async (db) => {
      const { authorizeUrl } = await startSocialConnect({
        db,
        platform: 'x',
        tenantId: 'tenant-a',
        redirectUri: REDIRECT,
        env,
      });
      const error = await completeSocialConnect({
        db,
        platform: 'x',
        tenantId: 'tenant-a',
        redirectUri: REDIRECT,
        env,
        fetch: xFetch({ tokenStatus: 400 }) as unknown as typeof fetch,
        query: { code: 'c', state: queryFrom(authorizeUrl).state },
      }).catch((e) => e);
      expect(error).toBeInstanceOf(SocialConnectError);
      expect(error.code).toBe('token_exchange_failed');
      expect(error.message).not.toContain('invalid_request');
    });
  });

  it('requires configured client credentials, a tenant, and a known platform', async () => {
    enableTenancy();
    await withDb(async (db) => {
      const base = { db, redirectUri: REDIRECT, tenantId: 'tenant-a' };
      await expect(
        startSocialConnect({ ...base, platform: 'x', env: {} }),
      ).rejects.toMatchObject({ code: 'missing_client_credentials' });
      await expect(
        startSocialConnect({ db, redirectUri: REDIRECT, platform: 'x', env }),
      ).rejects.toMatchObject({ code: 'missing_tenant' });
      await expect(
        startSocialConnect({ ...base, platform: 'myspace', env }),
      ).rejects.toMatchObject({ code: 'unsupported_platform' });
    });
    expect(isSocialConnectConfigured('x', { env })).toBe(true);
    expect(isSocialConnectConfigured('x', { env: {} })).toBe(false);
    expect(
      isSocialConnectConfigured('x', {
        env: { TWITTER_CLIENT_ID: 'a', TWITTER_CLIENT_SECRET: 'b' },
      }),
    ).toBe(true);
  });

  it('exposes hrefs for SocialAccountSettings', () => {
    expect(socialConnectHrefs('/app/marketing/social/connect/')).toEqual({
      x: '/app/marketing/social/connect/x',
    });
    expect(
      socialConnectHrefs('/app/marketing/social/connect/', ['x', 'youtube']),
    ).toEqual({
      x: '/app/marketing/social/connect/x',
      youtube: '/app/marketing/social/connect/youtube',
    });
    expect(
      socialConnectHrefs('/app/marketing/social/connect/', [
        'youtube',
        'unknown',
      ]),
    ).toEqual({
      youtube: '/app/marketing/social/connect/youtube',
    });
    expect(xConnectProvider.clientEnv.clientId).toBe('X_CLIENT_ID');
    expect(youtubeConnectProvider.clientEnv.clientId).toBe('YOUTUBE_CLIENT_ID');
    expect(getSocialConnectProvider('youtube')).toBe(youtubeConnectProvider);
  });
});

const YT_REDIRECT =
  'https://work.example.com/app/marketing/social/callback/youtube';
const ytEnv = {
  YOUTUBE_CLIENT_ID: 'yt-client-id',
  YOUTUBE_CLIENT_SECRET: 'yt-client-secret',
};

function ytFetch(
  options: {
    tokenStatus?: number;
    tokenBody?: Record<string, unknown>;
    channelsStatus?: number;
    channelsBody?: Record<string, unknown>;
    refreshToken?: string | null;
    customUrl?: string | null;
    title?: string | null;
    channelId?: string;
    emptyItems?: boolean;
  } = {},
) {
  return vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    if (url === YOUTUBE_TOKEN_URL) {
      expect(init?.method).toBe('POST');
      const headers = init?.headers as Record<string, string>;
      expect(headers['content-type']).toBe('application/x-www-form-urlencoded');
      expect(headers.authorization).toBeUndefined();
      const body = init?.body as URLSearchParams;
      expect(body.get('client_id')).toBe('yt-client-id');
      expect(body.get('client_secret')).toBe('yt-client-secret');
      expect(body.get('grant_type')).toBe('authorization_code');
      const status = options.tokenStatus ?? 200;
      if (status !== 200) {
        return new Response(
          JSON.stringify(
            options.tokenBody ?? {
              error: 'invalid_grant',
              error_description: 'leaked-token-secret-detail',
            },
          ),
          { status },
        );
      }
      const tokenPayload: Record<string, unknown> = options.tokenBody ?? {
        access_token: 'yt-access-1',
        token_type: 'Bearer',
        expires_in: 3600,
        scope:
          'https://www.googleapis.com/auth/youtube.upload https://www.googleapis.com/auth/youtube.readonly',
      };
      if (options.refreshToken !== null) {
        tokenPayload.refresh_token = options.refreshToken ?? 'yt-refresh-1';
      }
      return new Response(JSON.stringify(tokenPayload), { status });
    }

    expect(url).toBe(YOUTUBE_CHANNELS_URL);
    const status = options.channelsStatus ?? 200;
    if (status !== 200) {
      return new Response(
        JSON.stringify(
          options.channelsBody ?? {
            error: {
              code: status,
              message: 'leaked-channel-secret-detail',
            },
          },
        ),
        { status },
      );
    }
    if (options.emptyItems) {
      return new Response(JSON.stringify({ items: [] }), { status: 200 });
    }
    const snippet: Record<string, unknown> = {};
    if (options.title !== null) {
      snippet.title = options.title ?? 'Happy Vertical';
    }
    if (options.customUrl !== null) {
      snippet.customUrl = options.customUrl ?? '@happyvertical';
    }
    return new Response(
      JSON.stringify({
        items: [
          {
            id: options.channelId ?? 'UC-hv-123',
            snippet,
          },
        ],
      }),
      { status: 200 },
    );
  });
}

describe('smrt-social connect flow (YouTube)', () => {
  afterEach(() => {
    disableTenancy();
    delete process.env.SMRT_SECRET_MASTER_KEY;
  });

  it('builds a Google PKCE offline consent authorize URL and persists tenant-bound state', async () => {
    enableTenancy();
    await withDb(async (db) => {
      const { authorizeUrl } = await startSocialConnect({
        db,
        platform: 'youtube',
        tenantId: 'tenant-a',
        userId: 'user-1',
        redirectUri: YT_REDIRECT,
        env: ytEnv,
      });
      const { url, state } = queryFrom(authorizeUrl);
      expect(url.origin + url.pathname).toBe(YOUTUBE_AUTHORIZE_URL);
      expect(url.searchParams.get('client_id')).toBe('yt-client-id');
      expect(url.searchParams.get('redirect_uri')).toBe(YT_REDIRECT);
      expect(url.searchParams.get('code_challenge_method')).toBe('S256');
      expect(url.searchParams.get('code_challenge')).toBeTruthy();
      expect(url.searchParams.get('access_type')).toBe('offline');
      expect(url.searchParams.get('prompt')).toBe('consent');
      const scopes = (url.searchParams.get('scope') ?? '').split(' ');
      expect(scopes).toContain(
        'https://www.googleapis.com/auth/youtube.upload',
      );
      expect(scopes).toContain(
        'https://www.googleapis.com/auth/youtube.readonly',
      );
      expect(authorizeUrl).not.toContain('yt-client-secret');

      const stored = await withTenant({ tenantId: 'tenant-a' }, async () =>
        (await OAuthStateCollection.create({ db })).findByState(state),
      );
      expect(stored?.tenantId).toBe('tenant-a');
      expect(stored?.platform).toBe('youtube');
      expect(stored?.initiatedByUserId).toBe('user-1');
      expect(stored?.codeVerifier).toBeTruthy();
    });
  });

  it('exchanges code via form body, strips leading @ from customUrl, and stores Garrula-compatible credentials in dry_run', async () => {
    process.env.SMRT_SECRET_MASTER_KEY = TEST_AMK;
    enableTenancy();
    await withDb(async (db) => {
      const { authorizeUrl } = await startSocialConnect({
        db,
        platform: 'youtube',
        tenantId: 'tenant-a',
        userId: 'user-1',
        redirectUri: YT_REDIRECT,
        env: ytEnv,
      });
      const { state } = queryFrom(authorizeUrl);
      const fetchMock = ytFetch({ customUrl: '@happyvertical' });

      const { account, created } = await completeSocialConnect({
        db,
        platform: 'youtube',
        tenantId: 'tenant-a',
        userId: 'user-1',
        redirectUri: YT_REDIRECT,
        env: ytEnv,
        fetch: fetchMock as unknown as typeof fetch,
        query: { code: 'yt-code', state },
      });

      expect(created).toBe(true);
      expect(account.platform).toBe('youtube');
      expect(account.platformUserId).toBe('UC-hv-123');
      expect(account.platformUsername).toBe('happyvertical');
      expect(account.name).toBe('YouTube @happyvertical');
      expect(account.platformUrl).toBe(
        'https://www.youtube.com/@happyvertical',
      );
      expect(account.publishMode).toBe('dry_run');
      expect(account.status).toBe('connected');
      expect(account.tokenExpiresAt).toBeInstanceOf(Date);
      expect(account.accessToken).toBeNull();
      expect(account.refreshToken).toBeNull();

      const credentials = await withTenant({ tenantId: 'tenant-a' }, () =>
        account.getCredentials(),
      );
      expect(credentials).toMatchObject({
        authType: 'oauth2',
        accessToken: 'yt-access-1',
        refreshToken: 'yt-refresh-1',
        clientId: 'yt-client-id',
        clientSecret: 'yt-client-secret',
        channelId: 'UC-hv-123',
      });
      expect(typeof credentials?.expiresAt).toBe('string');

      const tokenCall = fetchMock.mock.calls.find(
        ([u]) => String(u) === YOUTUBE_TOKEN_URL,
      );
      const tokenBody = tokenCall?.[1]?.body as URLSearchParams | undefined;
      expect(tokenBody?.get('code_verifier')).toBeTruthy();
      expect(tokenBody?.get('code')).toBe('yt-code');
      expect(tokenBody?.get('redirect_uri')).toBe(YT_REDIRECT);
    });
  });

  it('falls back to snippet.title or channel id when customUrl is absent', async () => {
    process.env.SMRT_SECRET_MASTER_KEY = TEST_AMK;
    enableTenancy();
    await withDb(async (db) => {
      const start = async () =>
        queryFrom(
          (
            await startSocialConnect({
              db,
              platform: 'youtube',
              tenantId: 'tenant-a',
              redirectUri: YT_REDIRECT,
              env: ytEnv,
            })
          ).authorizeUrl,
        ).state;

      const titled = await completeSocialConnect({
        db,
        platform: 'youtube',
        tenantId: 'tenant-a',
        redirectUri: YT_REDIRECT,
        env: ytEnv,
        fetch: ytFetch({
          channelId: 'UC-no-handle',
          title: 'Bentley News',
          customUrl: null,
        }) as unknown as typeof fetch,
        query: { code: 'c1', state: await start() },
      });
      expect(titled.account.platformUsername).toBe('Bentley News');
      expect(titled.account.platformUrl).toBe(
        'https://www.youtube.com/channel/UC-no-handle',
      );

      const idOnly = await completeSocialConnect({
        db,
        platform: 'youtube',
        tenantId: 'tenant-a',
        redirectUri: YT_REDIRECT,
        env: ytEnv,
        fetch: ytFetch({
          channelId: 'UC-id-only',
          title: null,
          customUrl: null,
        }) as unknown as typeof fetch,
        query: { code: 'c2', state: await start() },
      });
      expect(idOnly.account.platformUsername).toBe('UC-id-only');
      expect(idOnly.account.platformUrl).toBe(
        'https://www.youtube.com/channel/UC-id-only',
      );

      // Two distinct channels without customUrl sharing the same snippet.title
      // (and even identical accountName) must not collide on name-derived slugs.
      const dup1 = await completeSocialConnect({
        db,
        platform: 'youtube',
        tenantId: 'tenant-a',
        redirectUri: YT_REDIRECT,
        accountName: 'Shared Team YouTube',
        env: ytEnv,
        fetch: ytFetch({
          channelId: 'UC-dup-1',
          title: 'Shared Title',
          customUrl: null,
          refreshToken: 'refresh-dup-1',
        }) as unknown as typeof fetch,
        query: { code: 'c3', state: await start() },
      });
      const dup2 = await completeSocialConnect({
        db,
        platform: 'youtube',
        tenantId: 'tenant-a',
        redirectUri: YT_REDIRECT,
        accountName: 'Shared Team YouTube',
        env: ytEnv,
        fetch: ytFetch({
          channelId: 'UC-dup-2',
          title: 'Shared Title',
          customUrl: null,
          refreshToken: 'refresh-dup-2',
        }) as unknown as typeof fetch,
        query: { code: 'c4', state: await start() },
      });
      expect(dup1.created).toBe(true);
      expect(dup2.created).toBe(true);
      expect(dup2.account.id).not.toBe(dup1.account.id);
      expect(
        await withTenant({ tenantId: 'tenant-a' }, () =>
          dup1.account.getCredentials(),
        ),
      ).toMatchObject({ refreshToken: 'refresh-dup-1', channelId: 'UC-dup-1' });
      expect(
        await withTenant({ tenantId: 'tenant-a' }, () =>
          dup2.account.getCredentials(),
        ),
      ).toMatchObject({ refreshToken: 'refresh-dup-2', channelId: 'UC-dup-2' });

      // Case-sensitive and punctuation-equivalent YouTube channel IDs
      // (`UC_Abc_1` vs `UC-abc-1`) must not collide on normalized slugs.
      const norm1 = await completeSocialConnect({
        db,
        platform: 'youtube',
        tenantId: 'tenant-a',
        redirectUri: YT_REDIRECT,
        env: ytEnv,
        fetch: ytFetch({
          channelId: 'UC_Abc_1',
          title: 'Channel One',
          customUrl: null,
          refreshToken: 'refresh-norm-1',
        }) as unknown as typeof fetch,
        query: { code: 'c5', state: await start() },
      });
      const norm2 = await completeSocialConnect({
        db,
        platform: 'youtube',
        tenantId: 'tenant-a',
        redirectUri: YT_REDIRECT,
        env: ytEnv,
        fetch: ytFetch({
          channelId: 'UC-abc-1',
          title: 'Channel Two',
          customUrl: null,
          refreshToken: 'refresh-norm-2',
        }) as unknown as typeof fetch,
        query: { code: 'c6', state: await start() },
      });
      expect(norm1.created).toBe(true);
      expect(norm2.created).toBe(true);
      expect(norm2.account.id).not.toBe(norm1.account.id);
      expect(norm2.account.slug).not.toBe(norm1.account.slug);
      expect(
        await withTenant({ tenantId: 'tenant-a' }, () =>
          norm1.account.getCredentials(),
        ),
      ).toMatchObject({
        refreshToken: 'refresh-norm-1',
        channelId: 'UC_Abc_1',
      });
      expect(
        await withTenant({ tenantId: 'tenant-a' }, () =>
          norm2.account.getCredentials(),
        ),
      ).toMatchObject({
        refreshToken: 'refresh-norm-2',
        channelId: 'UC-abc-1',
      });

      // Reconnecting UC_Abc_1 updates norm1 without touching norm2.
      const norm1Reconnect = await completeSocialConnect({
        db,
        platform: 'youtube',
        tenantId: 'tenant-a',
        redirectUri: YT_REDIRECT,
        env: ytEnv,
        fetch: ytFetch({
          channelId: 'UC_Abc_1',
          title: 'Channel One Updated',
          customUrl: null,
          refreshToken: null,
          tokenBody: {
            access_token: 'yt-access-norm1-rotated',
            token_type: 'Bearer',
            expires_in: 3600,
          },
        }) as unknown as typeof fetch,
        query: { code: 'c7', state: await start() },
      });
      expect(norm1Reconnect.created).toBe(false);
      expect(norm1Reconnect.account.id).toBe(norm1.account.id);
      expect(
        await withTenant({ tenantId: 'tenant-a' }, () =>
          norm1Reconnect.account.getCredentials(),
        ),
      ).toMatchObject({
        accessToken: 'yt-access-norm1-rotated',
        refreshToken: 'refresh-norm-1',
      });
    });
  });

  it('requires refresh_token on initial connect and preserves stored refreshToken on reconnect when omitted', async () => {
    process.env.SMRT_SECRET_MASTER_KEY = TEST_AMK;
    enableTenancy();
    await withDb(async (db) => {
      const start = async () =>
        queryFrom(
          (
            await startSocialConnect({
              db,
              platform: 'youtube',
              tenantId: 'tenant-a',
              redirectUri: YT_REDIRECT,
              env: ytEnv,
            })
          ).authorizeUrl,
        ).state;

      // Initial connect without refresh_token fails and creates no account.
      await expect(
        completeSocialConnect({
          db,
          platform: 'youtube',
          tenantId: 'tenant-a',
          redirectUri: YT_REDIRECT,
          env: ytEnv,
          fetch: ytFetch({ refreshToken: null }) as unknown as typeof fetch,
          query: { code: 'c', state: await start() },
        }),
      ).rejects.toMatchObject({ code: 'token_exchange_failed' });

      await expect(
        completeSocialConnect({
          db,
          platform: 'youtube',
          tenantId: 'tenant-a',
          redirectUri: YT_REDIRECT,
          env: ytEnv,
          fetch: ytFetch({ refreshToken: '' }) as unknown as typeof fetch,
          query: { code: 'c', state: await start() },
        }),
      ).rejects.toMatchObject({ code: 'token_exchange_failed' });

      const noneCreated = await withTenant({ tenantId: 'tenant-a' }, async () =>
        (await SocialAccountCollection.create({ db })).list({}),
      );
      expect(noneCreated).toHaveLength(0);

      // Initial connect succeeds with a refresh_token.
      const first = await completeSocialConnect({
        db,
        platform: 'youtube',
        tenantId: 'tenant-a',
        redirectUri: YT_REDIRECT,
        env: ytEnv,
        fetch: ytFetch({
          refreshToken: 'yt-refresh-initial',
        }) as unknown as typeof fetch,
        query: { code: 'c', state: await start() },
      });
      first.account.publishMode = 'private_or_scheduled';
      await withTenant({ tenantId: 'tenant-a' }, () => first.account.save());

      // Reconnect where Google omits refresh_token preserves the stored one and publishMode.
      const second = await completeSocialConnect({
        db,
        platform: 'youtube',
        tenantId: 'tenant-a',
        redirectUri: YT_REDIRECT,
        env: ytEnv,
        fetch: ytFetch({
          refreshToken: null,
          tokenBody: {
            access_token: 'yt-access-rotated',
            token_type: 'Bearer',
            expires_in: 3600,
          },
        }) as unknown as typeof fetch,
        query: { code: 'c2', state: await start() },
      });
      expect(second.created).toBe(false);
      expect(second.account.id).toBe(first.account.id);
      expect(second.account.publishMode).toBe('private_or_scheduled');
      const preservedCreds = await withTenant({ tenantId: 'tenant-a' }, () =>
        second.account.getCredentials(),
      );
      expect(preservedCreds).toMatchObject({
        accessToken: 'yt-access-rotated',
        refreshToken: 'yt-refresh-initial',
      });

      // Reconnecting an existing YouTube account that lacks any stored
      // refreshToken when Google omits refresh_token still fails closed.
      await withTenant({ tenantId: 'tenant-a' }, async () => {
        const legacy = await (
          await SocialAccountCollection.create({ db })
        ).create({
          name: 'Legacy YouTube',
          platform: 'youtube',
          platformUserId: 'UC-legacy-no-refresh',
          platformUsername: 'legacy',
          tenantId: 'tenant-a',
        });
        await legacy.setCredentials({
          authType: 'oauth2',
          accessToken: 'old-access',
          clientId: 'yt-client-id',
          clientSecret: 'yt-client-secret',
        });
      });
      await expect(
        completeSocialConnect({
          db,
          platform: 'youtube',
          tenantId: 'tenant-a',
          redirectUri: YT_REDIRECT,
          env: ytEnv,
          fetch: ytFetch({
            channelId: 'UC-legacy-no-refresh',
            refreshToken: null,
          }) as unknown as typeof fetch,
          query: { code: 'c3', state: await start() },
        }),
      ).rejects.toMatchObject({ code: 'token_exchange_failed' });
    });
  });

  it('keeps tenants apart for the same YouTube channel', async () => {
    process.env.SMRT_SECRET_MASTER_KEY = TEST_AMK;
    enableTenancy();
    await withDb(async (db) => {
      const start = async (tenantId: string, userId: string) =>
        queryFrom(
          (
            await startSocialConnect({
              db,
              platform: 'youtube',
              tenantId,
              userId,
              redirectUri: YT_REDIRECT,
              env: ytEnv,
            })
          ).authorizeUrl,
        ).state;

      const stateA = await start('tenant-a', 'user-a');
      // Tenant B cannot redeem Tenant A's state.
      await expect(
        completeSocialConnect({
          db,
          platform: 'youtube',
          tenantId: 'tenant-b',
          userId: 'user-a',
          redirectUri: YT_REDIRECT,
          env: ytEnv,
          fetch: ytFetch() as unknown as typeof fetch,
          query: { code: 'c', state: stateA },
        }),
      ).rejects.toMatchObject({ code: 'invalid_state' });

      const a = await completeSocialConnect({
        db,
        platform: 'youtube',
        tenantId: 'tenant-a',
        userId: 'user-a',
        redirectUri: YT_REDIRECT,
        env: ytEnv,
        fetch: ytFetch({
          channelId: 'UC-shared',
          refreshToken: 'refresh-a',
        }) as unknown as typeof fetch,
        query: { code: 'ca', state: stateA },
      });

      const b = await completeSocialConnect({
        db,
        platform: 'youtube',
        tenantId: 'tenant-b',
        userId: 'user-b',
        redirectUri: YT_REDIRECT,
        env: ytEnv,
        fetch: ytFetch({
          channelId: 'UC-shared',
          refreshToken: 'refresh-b',
        }) as unknown as typeof fetch,
        query: { code: 'cb', state: await start('tenant-b', 'user-b') },
      });

      expect(b.created).toBe(true);
      expect(b.account.id).not.toBe(a.account.id);
      expect(b.account.tenantId).toBe('tenant-b');
      expect(
        await withTenant({ tenantId: 'tenant-a' }, () =>
          a.account.getCredentials(),
        ),
      ).toMatchObject({ refreshToken: 'refresh-a' });
      expect(
        await withTenant({ tenantId: 'tenant-b' }, () =>
          b.account.getCredentials(),
        ),
      ).toMatchObject({ refreshToken: 'refresh-b' });

      // Cross-tenant secret read is blocked: tenant-b cannot decrypt/read tenant-a's secret.
      expect(a.account.credentialSecretId).toBeTruthy();
      await expect(
        withTenant({ tenantId: 'tenant-b' }, () =>
          SecretService.create({ db }).then((s) =>
            s.retrieveForTenant(
              'tenant-b',
              String(a.account.credentialSecretId),
            ),
          ),
        ),
      ).rejects.toThrow();
    });
  });

  it('redacts upstream HTTP errors, rejects empty channels.list, and handles OAuth access_denied', async () => {
    process.env.SMRT_SECRET_MASTER_KEY = TEST_AMK;
    enableTenancy();
    await withDb(async (db) => {
      const start = async () =>
        queryFrom(
          (
            await startSocialConnect({
              db,
              platform: 'youtube',
              tenantId: 'tenant-a',
              redirectUri: YT_REDIRECT,
              env: ytEnv,
            })
          ).authorizeUrl,
        ).state;

      // 4xx/5xx token exchange body is redacted.
      for (const status of [400, 502]) {
        const err = await completeSocialConnect({
          db,
          platform: 'youtube',
          tenantId: 'tenant-a',
          redirectUri: YT_REDIRECT,
          env: ytEnv,
          fetch: ytFetch({ tokenStatus: status }) as unknown as typeof fetch,
          query: { code: 'c', state: await start() },
        }).catch((e) => e);
        expect(err).toBeInstanceOf(SocialConnectError);
        expect(err.code).toBe('token_exchange_failed');
        expect(err.message).toContain(String(status));
        expect(err.message).not.toContain('leaked-token-secret-detail');
        expect(err.message).not.toContain('invalid_grant');
      }

      // 200 OK without access_token fails with token_exchange_failed.
      await expect(
        completeSocialConnect({
          db,
          platform: 'youtube',
          tenantId: 'tenant-a',
          redirectUri: YT_REDIRECT,
          env: ytEnv,
          fetch: ytFetch({
            tokenStatus: 200,
            tokenBody: { token_type: 'Bearer' },
            refreshToken: null,
          }) as unknown as typeof fetch,
          query: { code: 'c', state: await start() },
        }),
      ).rejects.toMatchObject({ code: 'token_exchange_failed' });

      // 4xx/5xx channels.list body is redacted.
      const profileErr = await completeSocialConnect({
        db,
        platform: 'youtube',
        tenantId: 'tenant-a',
        redirectUri: YT_REDIRECT,
        env: ytEnv,
        fetch: ytFetch({ channelsStatus: 403 }) as unknown as typeof fetch,
        query: { code: 'c', state: await start() },
      }).catch((e) => e);
      expect(profileErr).toBeInstanceOf(SocialConnectError);
      expect(profileErr.code).toBe('profile_lookup_failed');
      expect(profileErr.message).toContain('403');
      expect(profileErr.message).not.toContain('leaked-channel-secret-detail');

      // Empty items[] fails with profile_lookup_failed.
      await expect(
        completeSocialConnect({
          db,
          platform: 'youtube',
          tenantId: 'tenant-a',
          redirectUri: YT_REDIRECT,
          env: ytEnv,
          fetch: ytFetch({ emptyItems: true }) as unknown as typeof fetch,
          query: { code: 'c', state: await start() },
        }),
      ).rejects.toMatchObject({ code: 'profile_lookup_failed' });

      // access_denied burns state and makes zero HTTP calls.
      const deniedState = await start();
      const fetchMock = ytFetch();
      await expect(
        completeSocialConnect({
          db,
          platform: 'youtube',
          tenantId: 'tenant-a',
          redirectUri: YT_REDIRECT,
          env: ytEnv,
          fetch: fetchMock as unknown as typeof fetch,
          query: { error: 'access_denied', state: deniedState },
        }),
      ).rejects.toMatchObject({ code: 'access_denied' });
      expect(fetchMock).not.toHaveBeenCalled();
      await expect(
        completeSocialConnect({
          db,
          platform: 'youtube',
          tenantId: 'tenant-a',
          redirectUri: YT_REDIRECT,
          env: ytEnv,
          fetch: fetchMock as unknown as typeof fetch,
          query: { code: 'c', state: deniedState },
        }),
      ).rejects.toMatchObject({ code: 'invalid_state' });
    });

    expect(isSocialConnectConfigured('youtube', { env: ytEnv })).toBe(true);
    expect(isSocialConnectConfigured('youtube', { env: {} })).toBe(false);
    expect(
      isSocialConnectConfigured('youtube', {
        env: { YOUTUBE_CLIENT_ID: 'only-id' },
      }),
    ).toBe(false);
  });
});
