import { clearCache, setConfig } from '@happyvertical/smrt-config';
import {
  createIsolatedTestDb,
  type IsolatedTestDbResult,
} from '@happyvertical/smrt-vitest';
import { afterAll, afterEach, describe, expect, it, vi } from 'vitest';
import {
  OidcLoginService,
  OidcSignInRefusedError,
} from '../services/OidcLoginService.js';
import {
  evaluateOidcSignInAllowlist,
  resolveOidcSignInAllowlist,
} from '../services/oidc-signin-allowlist.js';
import { createOidcCallbackHandler } from '../sveltekit/index.js';
import {
  closeAllOidcServers,
  OIDC_USERS_TEST_SCHEMA,
  type OidcTestServerOptions,
  prepareOidcEmailKeyBackfills,
  startOidcServer,
} from './helpers/oidc-test-server.js';

const ENV_KEYS = [
  'SMRT_USERS_OIDC_ALLOWED_EMAILS',
  'SMRT_USERS_OIDC_ALLOWED_SUBJECTS',
  'SMRT_USERS_OIDC_ALLOWED_GROUPS',
  'SMRT_USERS_OIDC_GROUPS_CLAIM',
];

describe('OIDC sign-in allowlist', () => {
  const cleanup: Array<() => Promise<void>> = [];

  afterEach(async () => {
    clearCache();
    for (const key of ENV_KEYS) delete process.env[key];
    vi.restoreAllMocks();
    while (cleanup.length > 0) await cleanup.pop()?.();
  });
  afterAll(async () => {
    await closeAllOidcServers();
  });

  async function setup(
    allowlist: Record<string, unknown> | undefined,
    serverOptions: OidcTestServerOptions = {},
  ) {
    if (allowlist) {
      setConfig({ packages: { users: { auth: { oidc: { allowlist } } } } });
    }
    const server = await startOidcServer(serverOptions);
    cleanup.push(server.close);
    const isolated: IsolatedTestDbResult = await createIsolatedTestDb({
      schema: OIDC_USERS_TEST_SCHEMA,
    });
    await prepareOidcEmailKeyBackfills(isolated.db);
    cleanup.push(isolated.cleanup);
    const { db } = isolated;
    const service = new OidcLoginService({
      db,
      provider: {
        clientId: 'smrt-client',
        issuer: server.issuer,
        kind: 'dex',
        redirectUri: `${server.issuer}/auth/dex/callback`,
        tokenEndpointAuthMethod: 'none',
      },
      providerName: 'dex',
    });
    const transaction = service.createTransaction('/');
    server.setNonce(transaction.nonce);
    const callbackUrl = new URL(`${server.issuer}/auth/dex/callback`);
    callbackUrl.searchParams.set('code', 'authorization-code');
    callbackUrl.searchParams.set('state', transaction.state);
    return { server, db, service, transaction, callbackUrl };
  }

  async function rowCount(
    db: IsolatedTestDbResult['db'],
    table: string,
  ): Promise<number> {
    const rows = (await db.query(
      `SELECT COUNT(*) AS n FROM ${table}`,
    )) as unknown as { rows: Array<{ n: number | string }> };
    return Number(rows.rows[0]?.n ?? 0);
  }

  it('admits a verified email on the allowlist', async () => {
    const t = await setup({ emails: ['Dex.User@Example.com'] });
    const result = await t.service.completeLogin(t.callbackUrl, t.transaction);
    expect(result.user.email).toBe('dex.user@example.com');
  });

  it('admits by subject and by group', async () => {
    const bySub = await setup({ subjects: ['dex-user-123'] });
    await expect(
      bySub.service.completeLogin(bySub.callbackUrl, bySub.transaction),
    ).resolves.toMatchObject({ created: true });

    const byGroup = await setup(
      { groups: ['pilot'] },
      { idTokenGroups: ['staff', 'pilot'] },
    );
    await expect(
      byGroup.service.completeLogin(byGroup.callbackUrl, byGroup.transaction),
    ).resolves.toMatchObject({ created: true });
  });

  it('refuses everyone else before any profile, user, or session row exists', async () => {
    const t = await setup({ emails: ['owner@example.com'] });
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    await expect(
      t.service.completeLogin(t.callbackUrl, t.transaction),
    ).rejects.toBeInstanceOf(OidcSignInRefusedError);
    expect(await rowCount(t.db, 'profiles')).toBe(0);
    expect(await rowCount(t.db, 'users')).toBe(0);
    expect(await rowCount(t.db, 'sessions')).toBe(0);
    warn.mockRestore();
  });

  it('refuses an email match whose email is not verified', async () => {
    const t = await setup(
      { emails: ['dex.user@example.com'] },
      { idTokenEmailVerified: false },
    );
    await expect(
      t.service.completeLogin(t.callbackUrl, t.transaction),
    ).rejects.toBeInstanceOf(OidcSignInRefusedError);
    expect(await rowCount(t.db, 'profiles')).toBe(0);
    expect(await rowCount(t.db, 'users')).toBe(0);
  });

  it('keeps current behaviour when no allowlist is configured', async () => {
    const t = await setup(undefined);
    await expect(
      t.service.completeLogin(t.callbackUrl, t.transaction),
    ).resolves.toMatchObject({ created: true });
  });

  it('reads the allowlist from env, which overrides config lists', async () => {
    process.env.SMRT_USERS_OIDC_ALLOWED_EMAILS = 'someone@else.test';
    const t = await setup({ emails: ['dex.user@example.com'] });
    await expect(
      t.service.completeLogin(t.callbackUrl, t.transaction),
    ).rejects.toBeInstanceOf(OidcSignInRefusedError);
  });

  it('answers a refusal with a generic 403 from the callback handler', async () => {
    const t = await setup({ emails: ['owner@example.com'] });
    const jar = new Map<string, string>();
    const { encodeOidcTransaction } = await import(
      '../services/OidcLoginService.js'
    );
    jar.set('smrt_oidc_dex', encodeOidcTransaction(t.transaction));
    const handler = createOidcCallbackHandler({
      db: t.db,
      provider: 'dex',
      providers: {
        dex: {
          clientId: 'smrt-client',
          issuer: t.server.issuer,
          kind: 'dex',
          redirectUri: `${t.server.issuer}/auth/dex/callback`,
          tokenEndpointAuthMethod: 'none',
        },
      },
    });
    const response = await handler({
      cookies: {
        delete: (name: string) => jar.delete(name),
        get: (name: string) => jar.get(name),
        set: (name: string, value: string) => jar.set(name, value),
      },
      request: new Request(t.callbackUrl),
      url: t.callbackUrl,
    } as never);
    expect(response.status).toBe(403);
    const body = await response.text();
    expect(body).toBe('This account is not permitted to sign in.');
    expect(body).not.toContain('example.com');
  });
});

describe('allowlist resolution and evaluation', () => {
  const claims = { sub: 's1', iss: 'https://id.test' };

  it('is off with no config and no env, and ignores blank env', () => {
    expect(resolveOidcSignInAllowlist(undefined, {})).toBeNull();
    expect(
      resolveOidcSignInAllowlist(undefined, {
        SMRT_USERS_OIDC_ALLOWED_EMAILS: ' , ',
      }),
    ).toBeNull();
  });

  it('fails closed for a declared but empty allowlist', () => {
    const list = resolveOidcSignInAllowlist({}, {});
    expect(list).not.toBeNull();
    expect(
      evaluateOidcSignInAllowlist(list!, {
        ...claims,
        email: 'a@b.test',
        email_verified: true,
      }).allowed,
    ).toBe(false);
  });

  it('fails closed for a malformed allowlist value, never open', () => {
    for (const bad of [null, 'a@b.test', ['a@b.test'], false]) {
      const list = resolveOidcSignInAllowlist(bad as never, {});
      expect(list).not.toBeNull();
      expect(
        evaluateOidcSignInAllowlist(list!, {
          ...claims,
          email: 'a@b.test',
          email_verified: true,
        }).allowed,
      ).toBe(false);
    }
  });

  it('pins a subject to its issuer with the issuer|sub form', () => {
    const list = resolveOidcSignInAllowlist(
      { subjects: ['https://id.test|s1'] },
      {},
    )!;
    expect(evaluateOidcSignInAllowlist(list, claims).allowed).toBe(true);
    expect(
      evaluateOidcSignInAllowlist(list, {
        ...claims,
        iss: 'https://other.test',
      }).allowed,
    ).toBe(false);
  });

  it('parses comma separated env and a custom groups claim name', () => {
    const list = resolveOidcSignInAllowlist(undefined, {
      SMRT_USERS_OIDC_ALLOWED_EMAILS: 'A@b.test, c@d.test',
      SMRT_USERS_OIDC_ALLOWED_GROUPS: 'g1',
      SMRT_USERS_OIDC_GROUPS_CLAIM: 'roles',
    })!;
    expect([...list.emails]).toEqual(['a@b.test', 'c@d.test']);
    expect(list.groupsClaim).toBe('roles');
    expect(
      evaluateOidcSignInAllowlist(list, { ...claims, groups: ['g1'] }),
    ).toEqual({ allowed: true, via: 'group' });
  });

  it('never admits by email without email_verified === true', () => {
    const list = resolveOidcSignInAllowlist({ emails: ['a@b.test'] }, {})!;
    for (const flag of [false, undefined]) {
      expect(
        evaluateOidcSignInAllowlist(list, {
          ...claims,
          email: 'a@b.test',
          email_verified: flag,
        }).allowed,
      ).toBe(false);
    }
  });
});
