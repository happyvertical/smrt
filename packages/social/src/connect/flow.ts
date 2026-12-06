/**
 * Provider-agnostic social account connect flow.
 *
 * `startSocialConnect` builds the authorize URL and persists a single-use,
 * tenant-bound `OAuthState`. `completeSocialConnect` verifies the callback,
 * exchanges the code, reads the profile, stores the tokens in smrt-secrets
 * (via `SocialAccount.setCredentials`) and creates or updates the account in
 * `dry_run`. The host mounts two routes, supplies the tenant, and redirects.
 * No role checks live here; authorize before calling.
 */

import { createHash } from 'node:crypto';
import {
  beginConnect,
  ConnectError,
  type ConnectStateRecord,
  type ConnectStateStore,
  consumeConnect,
} from '@happyvertical/smrt-secrets/connect';
import { getCurrentTenant, withTenant } from '@happyvertical/smrt-tenancy';
import type { DatabaseInterface } from '@happyvertical/sql';
import { OAuthStateCollection } from '../collections/oauth-state-collection.js';
import { SocialAccountCollection } from '../collections/social-account-collection.js';
import type { OAuthState } from '../oauth-state.js';
import { getDefaultSocialAccountName } from '../server.js';
import type { SocialAccount } from '../social-account.js';
import { getSocialConnectProvider } from './registry.js';
import {
  type SocialClientCredentials,
  SocialConnectError,
  type SocialConnectErrorCode,
  type SocialConnectProvider,
} from './types.js';

export interface SocialConnectContext {
  db: DatabaseInterface;
  /** Defaults to the current tenant context. */
  tenantId?: string;
  /**
   * The signed-in user making the request. When start supplies it, complete
   * must supply the same user or the callback is rejected before the state is
   * consumed. Hosts should always pass it.
   */
  userId?: string;
  /** Platform id from the route, e.g. `x`. */
  platform: string;
  /** The callback URL registered with the platform. */
  redirectUri: string;
  /** Explicit credentials; otherwise read from the provider's env names. */
  client?: SocialClientCredentials;
  env?: Record<string, string | undefined>;
  fetch?: typeof fetch;
}

export interface StartSocialConnectOptions extends SocialConnectContext {
  scopes?: string[];
  /** State lifetime in ms. Default 10 minutes. */
  ttlMs?: number;
}

export interface CompleteSocialConnectOptions extends SocialConnectContext {
  /** The callback's query parameters. */
  query: { code?: string | null; state?: string | null; error?: string | null };
  /** Display name for a newly created account. */
  accountName?: string;
}

export interface CompletedSocialConnect {
  account: SocialAccount;
  created: boolean;
}

function resolveProvider(platform: string): SocialConnectProvider {
  const provider = getSocialConnectProvider(platform);
  if (!provider) {
    throw new SocialConnectError(
      'unsupported_platform',
      `Connecting ${platform} is not supported.`,
    );
  }
  return provider;
}

function resolveClient(
  provider: SocialConnectProvider,
  options: SocialConnectContext,
): SocialClientCredentials {
  if (options.client?.clientId && options.client.clientSecret) {
    return options.client;
  }
  const env = options.env ?? process.env;
  for (const names of [
    provider.clientEnv,
    ...(provider.clientEnvFallbacks ?? []),
  ]) {
    const clientId = env[names.clientId];
    const clientSecret = env[names.clientSecret];
    if (clientId && clientSecret) return { clientId, clientSecret };
  }
  throw new SocialConnectError(
    'missing_client_credentials',
    `${provider.label} is not configured: set ${provider.clientEnv.clientId} and ${provider.clientEnv.clientSecret}.`,
  );
}

function resolveTenantId(options: SocialConnectContext): string {
  const tenantId = options.tenantId ?? getCurrentTenant()?.tenantId;
  if (!tenantId) {
    throw new SocialConnectError(
      'missing_tenant',
      'A tenant is required to connect a social account.',
    );
  }
  return tenantId;
}

/**
 * The shared connect kernel's store contract over this package's `OAuthState`
 * table, so social connects use the same state lifecycle as every other
 * credential connect without a schema change.
 */
function oauthStateStore(states: OAuthStateCollection): ConnectStateStore {
  const rows = new WeakMap<ConnectStateRecord, OAuthState>();
  const toRecord = (row: OAuthState): ConnectStateRecord => {
    const record: ConnectStateRecord = {
      state: row.state,
      kind: row.platform,
      codeVerifier: row.codeVerifier,
      redirectUri: row.redirectUri,
      scopes: row.scopes,
      tenantId: row.tenantId,
      initiatedByUserId: row.initiatedByUserId,
      returnTo: row.returnTo,
      expiresAt: row.expiresAt,
    };
    rows.set(record, row);
    return record;
  };
  return {
    async create(input) {
      return toRecord(
        await states.create({
          platform: input.kind as OAuthState['platform'],
          state: input.state,
          codeVerifier: input.codeVerifier,
          redirectUri: input.redirectUri,
          scopes: input.scopes,
          tenantId: input.tenantId,
          initiatedByUserId: input.initiatedByUserId,
          returnTo: input.returnTo ?? null,
          expiresAt: input.expiresAt,
        }),
      );
    },
    async findByState(state) {
      const row = await states.findByState(state);
      return row ? toRecord(row) : null;
    },
    async consume(record) {
      const row = rows.get(record);
      return row ? states.consume(row) : false;
    },
  };
}

/** The kernel's neutral error, surfaced as this package's public error. */
async function asSocialError<T>(fn: () => Promise<T>): Promise<T> {
  try {
    return await fn();
  } catch (error) {
    if (
      error instanceof ConnectError &&
      !(error instanceof SocialConnectError)
    ) {
      throw new SocialConnectError(
        error.code as SocialConnectErrorCode,
        error.message,
      );
    }
    throw error;
  }
}

function inTenant<T>(tenantId: string, fn: () => Promise<T>): Promise<T> {
  return getCurrentTenant()?.tenantId === tenantId
    ? fn()
    : withTenant({ tenantId }, fn);
}

/**
 * Collision-resistant slug for newly connected accounts so case-sensitive
 * platform IDs differing only in case or punctuation (`UC_a` vs `UC-A`) never
 * fold to the same `(slug, context)` upsert key in `SocialAccount.getSlug()`.
 */
function connectAccountSlug(
  tenantId: string,
  platform: string,
  platformUserId: string,
): string {
  const digest = createHash('sha256')
    .update(JSON.stringify([tenantId, platform, platformUserId]))
    .digest('hex')
    .slice(0, 32);
  const prefix = `${tenantId}-${platform}`
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/(^-|-$)/g, '');
  return `tenant-${prefix}-${digest}`;
}

/** Whether the provider's client credentials are available (for UI gating). */
export function isSocialConnectConfigured(
  platform: string,
  options: Pick<SocialConnectContext, 'client' | 'env'> = {},
): boolean {
  const provider = getSocialConnectProvider(platform);
  if (!provider) return false;
  try {
    resolveClient(provider, { ...options } as SocialConnectContext);
    return true;
  } catch {
    return false;
  }
}

/** Begin a connect: returns the URL to redirect the user to. */
export async function startSocialConnect(
  options: StartSocialConnectOptions,
): Promise<{ authorizeUrl: string }> {
  const provider = resolveProvider(options.platform);
  const client = resolveClient(provider, options);
  const tenantId = resolveTenantId(options);
  const scopes = options.scopes ?? provider.defaultScopes;

  const { state, codeChallenge } = await asSocialError(() =>
    inTenant(tenantId, async () =>
      beginConnect({
        store: oauthStateStore(
          await OAuthStateCollection.create({ db: options.db }),
        ),
        kind: provider.platform,
        tenantId,
        userId: options.userId ?? null,
        redirectUri: options.redirectUri,
        scopes,
        usesPkce: provider.usesPkce,
        ttlMs: options.ttlMs,
      }),
    ),
  );

  return {
    authorizeUrl: provider.buildAuthorizeUrl({
      client,
      redirectUri: options.redirectUri,
      state,
      scopes,
      codeChallenge,
    }),
  };
}

/** Finish a connect from the platform's callback. */
export async function completeSocialConnect(
  options: CompleteSocialConnectOptions,
): Promise<CompletedSocialConnect> {
  const provider = resolveProvider(options.platform);
  const client = resolveClient(provider, options);
  const tenantId = resolveTenantId(options);
  const fetchImpl = options.fetch ?? fetch;

  return inTenant(tenantId, async () => {
    // The state is burned first, including for a refused grant, so a
    // callback URL cannot be replayed.
    const { record: stored, code } = await asSocialError(async () =>
      consumeConnect({
        store: oauthStateStore(
          await OAuthStateCollection.create({ db: options.db }),
        ),
        kind: provider.platform,
        tenantId,
        userId: options.userId ?? null,
        redirectUri: options.redirectUri,
        query: options.query,
        label: provider.label,
      }),
    );

    const tokens = await provider.exchangeCode({
      client,
      redirectUri: stored.redirectUri,
      code,
      codeVerifier: stored.codeVerifier,
      fetch: fetchImpl,
    });
    const profile = await provider.fetchProfile(tokens.accessToken, fetchImpl);

    const accounts = await SocialAccountCollection.create({ db: options.db });
    const [existing] = await accounts.list({
      where: {
        platform: provider.platform,
        platformUserId: profile.id,
        tenantId,
      },
      limit: 1,
    });

    // Preserve an existing stored refreshToken if the provider omits it on a
    // reconnect (e.g. Google OAuth), and reject connections that still lack a
    // refresh token when the provider requires one for background publishing.
    let effectiveTokens = tokens;
    if (!effectiveTokens.refreshToken && existing) {
      const prior = await existing.getCredentials().catch(() => null);
      if (typeof prior?.refreshToken === 'string' && prior.refreshToken) {
        effectiveTokens = {
          ...effectiveTokens,
          refreshToken: prior.refreshToken,
        };
      }
    }
    if (provider.requiresRefreshToken && !effectiveTokens.refreshToken) {
      throw new SocialConnectError(
        'token_exchange_failed',
        `${provider.label} did not return a refresh token.`,
      );
    }

    const account =
      existing ??
      (await accounts.create({
        name:
          options.accountName ??
          getDefaultSocialAccountName(
            provider.platform,
            `@${profile.username}`,
          ),
        slug: connectAccountSlug(tenantId, provider.platform, profile.id),
        platform: provider.platform,
        // Pass platformUserId/username/url at creation time alongside the
        // collision-resistant slug so initial save is bound to exact identity.
        platformUserId: profile.id,
        platformUsername: profile.username,
        platformUrl: profile.url ?? null,
        publishMode: 'dry_run',
        tenantId,
      }));
    const created = !existing;

    account.platformUserId = profile.id;
    account.platformUsername = profile.username;
    account.platformUrl = profile.url ?? null;
    account.tokenExpiresAt = effectiveTokens.expiresAt ?? null;
    account.scopes = effectiveTokens.scopes.length
      ? effectiveTokens.scopes
      : stored.scopes;
    account.missingPermissions = [];
    account.status = 'connected';
    account.errorMessage = null;
    account.isActive = true;
    // publishMode stays as-is: newly connected accounts start in 'dry_run'
    // (safest default regardless of SocialPlatformSetup.defaultPublishMode);
    // a reconnect never widens an existing account.

    // setCredentials stores the payload in smrt-secrets and saves the account.
    await account.setCredentials(
      provider.toCredentials(effectiveTokens, profile, client),
      { description: `${provider.label} credentials for @${profile.username}` },
    );
    return { account, created };
  });
}

/** Hrefs for `SocialAccountSettings`: `<basePath>/<platform>` per provider. */
export function socialConnectHrefs(
  basePath: string,
  platforms?: string[],
): Record<string, string> {
  const base = basePath.replace(/\/$/, '');
  const hrefs: Record<string, string> = {};
  for (const platform of platforms ?? ['x']) {
    if (getSocialConnectProvider(platform))
      hrefs[platform] = `${base}/${platform}`;
  }
  return hrefs;
}
