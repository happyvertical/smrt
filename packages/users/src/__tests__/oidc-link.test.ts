/**
 * OIDC account linking and existing-only sign-in (#5760). Every refusal must
 * leave the database exactly as it was.
 */

import { randomUUID } from 'node:crypto';
import type { DatabaseInterface } from '@happyvertical/smrt-core/migrations';
import {
  normalizeIdentityEmail,
  OidcIdentity,
} from '@happyvertical/smrt-profiles';
import {
  createIsolatedTestDb,
  type IsolatedTestDbResult,
} from '@happyvertical/smrt-vitest';
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'vitest';
import { SessionCollection } from '../collections/SessionCollection.js';
import { UserCollection } from '../collections/UserCollection.js';
import { SESSION_DATA_KEYS } from '../models/Session.js';
import {
  OidcLinkError,
  OidcLoginService,
} from '../services/OidcLoginService.js';
import { SessionService } from '../services/SessionService.js';
import { StepUpRequiredError } from '../step-up.js';
import {
  closeAllOidcServers,
  OIDC_USERS_TEST_SCHEMA,
  type OidcTestServer,
  prepareOidcEmailKeyBackfills,
  startOidcServer,
} from './helpers/oidc-test-server.js';

const PERSON = '@happyvertical/smrt-profiles:Person';
const EMAIL = 'dex.user@example.com';
const TABLES = [
  'users',
  'profiles',
  'oidc_identities',
  'oidc_profile_email_reservations',
  'sessions',
] as const;

async function seedPerson(db: DatabaseInterface, email: string) {
  const id = randomUUID();
  await db.query(
    `INSERT INTO profiles
      (id, slug, context, _meta_type, tenant_id, email, email_key, name)
     VALUES (?, ?, '', ?, NULL, ?, ?, 'Seed Person')`,
    id,
    `seed-${id}`,
    PERSON,
    email,
    normalizeIdentityEmail(email),
  );
  return id;
}

async function seedUser(
  db: DatabaseInterface,
  profileId: string,
  email: string,
) {
  const id = randomUUID();
  await db.query(
    `INSERT INTO users
      (id, slug, context, profile_id, email, email_key, status)
     VALUES (?, ?, '', ?, ?, ?, 'active')`,
    id,
    `seed-${id}`,
    profileId,
    email,
    normalizeIdentityEmail(email),
  );
  return id;
}

/** Every row of the tables a sign-in or link could touch, as comparable text. */
async function snapshot(db: DatabaseInterface) {
  const out: Record<string, string[]> = {};
  for (const table of TABLES) {
    const result = await db.query(`SELECT * FROM ${table} ORDER BY id`);
    // `data` carries the pending intent, which a link legitimately consumes.
    out[table] = result.rows.map((row) =>
      JSON.stringify(
        table === 'sessions' ? { ...row, data: null, updated_at: null } : row,
      ),
    );
  }
  return out;
}

describe('OIDC account linking and existing-only sign-in (#5760)', () => {
  const cleanup: Array<() => Promise<void>> = [];
  let server: OidcTestServer;
  let isolated: IsolatedTestDbResult;
  let db: DatabaseInterface;
  let clockOffsetMs = 0;
  let service: OidcLoginService;
  let strict: OidcLoginService;
  let sessions: SessionService;
  let rows: SessionCollection;
  let userId: string;
  let profileId: string;

  const build = (extra: Record<string, unknown> = {}) =>
    new OidcLoginService({
      db,
      now: () => new Date(Date.now() + clockOffsetMs),
      provider: {
        clientId: 'smrt-client',
        clientSecret: 'secret',
        issuer: server.issuer,
        kind: 'dex',
        redirectUri: `${server.issuer}/auth/dex/callback`,
      },
      providerName: 'dex',
      ...extra,
    });

  beforeEach(async () => {
    clockOffsetMs = 0;
    server = await startOidcServer();
    cleanup.push(server.close);
    isolated = await createIsolatedTestDb({ schema: OIDC_USERS_TEST_SCHEMA });
    await prepareOidcEmailKeyBackfills(isolated.db);
    cleanup.push(isolated.cleanup);
    db = isolated.db;
    service = build();
    strict = build({ provisioning: 'existing-only' });
    sessions = await SessionService.create({ db });
    rows = await SessionCollection.create({ db });
    profileId = await seedPerson(db, EMAIL);
    userId = await seedUser(db, profileId, EMAIL);
  });

  afterEach(async () => {
    while (cleanup.length > 0) await cleanup.pop()?.();
  });

  afterAll(async () => {
    await closeAllOidcServers();
  });

  const session = async (authMethod = 'password') =>
    (await sessions.createSession(userId, undefined, { authMethod })).sessionId;

  const startLink = async (sessionId: string, svc = service) => {
    const { url, state } = await svc.beginLink({ sessionId });
    server.setNonce(url.searchParams.get('nonce') as string);
    const callback = new URL(`${server.issuer}/auth/dex/callback`);
    callback.searchParams.set('code', 'link-code');
    callback.searchParams.set('state', state);
    return { url, state, callback };
  };

  const identityRows = async () =>
    (await db.query('SELECT * FROM oidc_identities')).rows;

  const signInCallback = (strictService: OidcLoginService) => {
    const tx = strictService.createTransaction();
    server.setNonce(tx.nonce);
    const callback = new URL(`${server.issuer}/auth/dex/callback`);
    callback.searchParams.set('code', 'sign-in-code');
    callback.searchParams.set('state', tx.state);
    return { tx, callback };
  };

  describe('link', () => {
    it('binds the verified identity to the signed-in person and mints nothing', async () => {
      const sessionId = await session();
      const before = await snapshot(db);
      const { callback } = await startLink(sessionId);

      const result = await service.completeLink({
        sessionId,
        callbackUrl: callback,
      });

      expect(result.created).toBe(true);
      expect(result.user.id).toBe(userId);
      expect(result.oidcIdentity.profileId).toBe(profileId);
      const after = await snapshot(db);
      expect(after.users).toEqual(before.users);
      expect(after.profiles).toEqual(before.profiles);
      expect(after.sessions).toEqual(before.sessions);
      expect(after.oidc_identities).toHaveLength(1);
      const row = await rows.get(sessionId);
      expect(row?.data?.[SESSION_DATA_KEYS.oidcLinkIntent]).toBeUndefined();
    });

    it('lets the linked identity sign in under existing-only, and only it', async () => {
      const sessionId = await session();
      const { callback } = await startLink(sessionId);
      await service.completeLink({ sessionId, callbackUrl: callback });

      const known = signInCallback(strict);
      const login = await strict.completeLogin(known.callback, known.tx);
      expect(login.user.id).toBe(userId);
      expect(login.created).toBe(false);

      server.setSubject('someone-else');
      const stranger = signInCallback(strict);
      const before = await snapshot(db);
      await expect(
        strict.completeLogin(stranger.callback, stranger.tx),
      ).rejects.toThrow();
      expect(await snapshot(db)).toEqual(before);
    });

    it('is idempotent for the same identity on the same person', async () => {
      const sessionId = await session();
      const first = await startLink(sessionId);
      await service.completeLink({ sessionId, callbackUrl: first.callback });
      const second = await startLink(sessionId);
      const again = await service.completeLink({
        sessionId,
        callbackUrl: second.callback,
      });
      expect(again.created).toBe(false);
      expect(await identityRows()).toHaveLength(1);
    });

    it('needs a recently authenticated, first-class session', async () => {
      const stale = await session();
      clockOffsetMs = 3600_000;
      await expect(
        service.beginLink({ sessionId: stale }),
      ).rejects.toBeInstanceOf(StepUpRequiredError);
      clockOffsetMs = 0;
      const device = await session('pin');
      await expect(
        service.beginLink({ sessionId: device }),
      ).rejects.toBeInstanceOf(StepUpRequiredError);
      await expect(
        service.beginLink({ sessionId: 'nope' }),
      ).rejects.toBeInstanceOf(StepUpRequiredError);
    });

    it('refuses to finish a link once the sign-in is no longer recent', async () => {
      const sessionId = await session();
      const { callback } = await startLink(sessionId);
      // Inside the intent's 10 minutes but past the 5-minute authentication window.
      clockOffsetMs = 6 * 60_000;
      const before = await snapshot(db);
      await expect(
        service.completeLink({ sessionId, callbackUrl: callback }),
      ).rejects.toBeInstanceOf(OidcLinkError);
      expect(await snapshot(db)).toEqual(before);
    });

    it('refuses a callback with no intent, and writes nothing', async () => {
      const sessionId = await session();
      const before = await snapshot(db);
      const callback = new URL(`${server.issuer}/auth/dex/callback`);
      callback.searchParams.set('code', 'x');
      callback.searchParams.set('state', 'forged');
      await expect(
        service.completeLink({ sessionId, callbackUrl: callback }),
      ).rejects.toBeInstanceOf(OidcLinkError);
      expect(await snapshot(db)).toEqual(before);
    });

    it('refuses a replayed callback', async () => {
      const sessionId = await session();
      const { callback } = await startLink(sessionId);
      await service.completeLink({ sessionId, callbackUrl: callback });
      const before = await snapshot(db);
      await expect(
        service.completeLink({ sessionId, callbackUrl: callback }),
      ).rejects.toBeInstanceOf(OidcLinkError);
      expect(await snapshot(db)).toEqual(before);
    });

    it('refuses another session completing the link, and the intent stays single use', async () => {
      const sessionId = await session();
      const other = await session();
      const { callback } = await startLink(sessionId);
      const before = await snapshot(db);
      await expect(
        service.completeLink({ sessionId: other, callbackUrl: callback }),
      ).rejects.toBeInstanceOf(OidcLinkError);
      expect(await snapshot(db)).toEqual(before);
    });

    it('refuses a forged state without spending the real intent', async () => {
      const sessionId = await session();
      const { callback } = await startLink(sessionId);
      const forged = new URL(callback);
      forged.searchParams.set('state', 'forged');
      const before = await snapshot(db);
      await expect(
        service.completeLink({ sessionId, callbackUrl: forged }),
      ).rejects.toBeInstanceOf(OidcLinkError);
      expect(await snapshot(db)).toEqual(before);
      const result = await service.completeLink({
        sessionId,
        callbackUrl: callback,
      });
      expect(result.created).toBe(true);
    });

    it('refuses a forged nonce', async () => {
      const sessionId = await session();
      const { callback } = await startLink(sessionId);
      server.setNonce('not-the-nonce');
      const before = await snapshot(db);
      await expect(
        service.completeLink({ sessionId, callbackUrl: callback }),
      ).rejects.toBeInstanceOf(OidcLinkError);
      expect(await snapshot(db)).toEqual(before);
    });

    it('refuses denied consent', async () => {
      const sessionId = await session();
      const { state } = await startLink(sessionId);
      const denied = new URL(`${server.issuer}/auth/dex/callback`);
      denied.searchParams.set('error', 'access_denied');
      denied.searchParams.set('state', state);
      const before = await snapshot(db);
      await expect(
        service.completeLink({ sessionId, callbackUrl: denied }),
      ).rejects.toBeInstanceOf(OidcLinkError);
      expect(await snapshot(db)).toEqual(before);
    });

    it('refuses an unverified, unasserted or different email', async () => {
      for (const arrange of [
        () => server.setEmailVerified(false),
        () => server.setEmailVerified(undefined),
        () => {
          server.setEmailVerified(true);
          server.setEmail('other@example.com');
        },
      ]) {
        const sessionId = await session();
        const { callback } = await startLink(sessionId);
        arrange();
        const before = await snapshot(db);
        await expect(
          service.completeLink({ sessionId, callbackUrl: callback }),
        ).rejects.toBeInstanceOf(OidcLinkError);
        expect(await snapshot(db)).toEqual(before);
      }
    });

    it('accepts the same address in another case', async () => {
      const sessionId = await session();
      const { callback } = await startLink(sessionId);
      server.setEmail('Dex.User@Example.com');
      const result = await service.completeLink({
        sessionId,
        callbackUrl: callback,
      });
      expect(result.created).toBe(true);
    });

    it('refuses an identity that belongs to someone else', async () => {
      const otherProfile = await seedPerson(db, 'other@example.com');
      await seedUser(db, otherProfile, 'other@example.com');
      await db.query(
        `INSERT INTO oidc_identities
          (id, slug, context, profile_id, provider, issuer, subject, identity_key, email)
         VALUES (?, ?, '', ?, 'dex', ?, 'dex-user-123', ?, 'other@example.com')`,
        randomUUID(),
        `seed-${randomUUID()}`,
        otherProfile,
        server.issuer,
        OidcIdentity.buildIdentityKey(server.issuer, 'dex-user-123'),
      );
      expect(await identityRows()).toHaveLength(1);
      const sessionId = await session();
      const { callback } = await startLink(sessionId);
      const before = await snapshot(db);
      await expect(
        service.completeLink({ sessionId, callbackUrl: callback }),
      ).rejects.toBeInstanceOf(OidcLinkError);
      expect(await snapshot(db)).toEqual(before);
    });

    it('refuses a second identity from the same issuer', async () => {
      const first = await session();
      const one = await startLink(first);
      await service.completeLink({
        sessionId: first,
        callbackUrl: one.callback,
      });
      server.setSubject('another-subject');
      const sessionId = await session();
      const two = await startLink(sessionId);
      const before = await snapshot(db);
      await expect(
        service.completeLink({ sessionId, callbackUrl: two.callback }),
      ).rejects.toBeInstanceOf(OidcLinkError);
      expect(await snapshot(db)).toEqual(before);
    });

    it('refuses once the account is no longer active', async () => {
      const sessionId = await session();
      const { callback } = await startLink(sessionId);
      await db.query(
        `UPDATE users SET status = 'suspended' WHERE id = ?`,
        userId,
      );
      const before = await snapshot(db);
      await expect(
        service.completeLink({ sessionId, callbackUrl: callback }),
      ).rejects.toBeInstanceOf(OidcLinkError);
      expect(await snapshot(db)).toEqual(before);
    });

    it("applies the app's own resolver when the link is finished", async () => {
      let eligible = true;
      const gated = build({
        resolveProfile: () => (eligible ? undefined : null),
      });
      const sessionId = await session();
      const { callback } = await startLink(sessionId, gated);
      eligible = false;
      const before = await snapshot(db);
      await expect(
        gated.completeLink({ sessionId, callbackUrl: callback }),
      ).rejects.toBeInstanceOf(OidcLinkError);
      expect(await snapshot(db)).toEqual(before);
    });

    it('refuses an app resolver that picks a different Profile than the session owner', async () => {
      const otherProfileId = await seedPerson(db, 'other@example.com');
      const { ProfileCollection } = await import(
        '@happyvertical/smrt-profiles'
      );
      const other = await (await ProfileCollection.create({ db })).get(
        { id: otherProfileId },
        { cache: false },
      );
      const gated = build({ resolveProfile: () => other });
      const sessionId = await session();
      const { callback } = await startLink(sessionId, gated);
      const before = await snapshot(db);
      await expect(
        gated.completeLink({ sessionId, callbackUrl: callback }),
      ).rejects.toBeInstanceOf(OidcLinkError);
      expect(await snapshot(db)).toEqual(before);
    });

    it('lets only one of two concurrent links of different subjects from one issuer win', async () => {
      const first = await session();
      const second = await session();
      const a = await service.beginLink({ sessionId: first });
      const b = await service.beginLink({ sessionId: second });
      const callbackFor = (start: { url: URL; state: string }, sub: string) => {
        const url = new URL(`${server.issuer}/auth/dex/callback`);
        url.searchParams.set(
          'code',
          `sub:${sub}|nonce:${start.url.searchParams.get('nonce')}`,
        );
        url.searchParams.set('state', start.state);
        return url;
      };
      const outcomes = await Promise.allSettled([
        service.completeLink({
          sessionId: first,
          callbackUrl: callbackFor(a, 'subject-a'),
        }),
        service.completeLink({
          sessionId: second,
          callbackUrl: callbackFor(b, 'subject-b'),
        }),
      ]);
      expect(outcomes.filter((o) => o.status === 'fulfilled')).toHaveLength(1);
      expect(await identityRows()).toHaveLength(1);
    });

    it('refuses an expired intent', async () => {
      const sessionId = await session();
      const { callback } = await startLink(sessionId);
      clockOffsetMs = 11 * 60_000;
      const before = await snapshot(db);
      await expect(
        service.completeLink({ sessionId, callbackUrl: callback }),
      ).rejects.toBeInstanceOf(OidcLinkError);
      expect(await snapshot(db)).toEqual(before);
    });
  });

  describe("provisioning: 'existing-only'", () => {
    it('rejects an unknown identity without any write, even beside a matching unowned Person', async () => {
      // A second, unowned global Person for the claim address is exactly what
      // default provisioning would adopt and mint a User for.
      await db.query(`DELETE FROM users WHERE id = ?`, userId);
      const before = await snapshot(db);
      const attempt = signInCallback(strict);
      await expect(
        strict.completeLogin(attempt.callback, attempt.tx),
      ).rejects.toThrow();
      expect(await snapshot(db)).toEqual(before);
    });

    it('rejects a brand-new address without creating a Profile or User', async () => {
      server.setEmail('new.person@example.com');
      const before = await snapshot(db);
      const attempt = signInCallback(strict);
      await expect(
        strict.completeLogin(attempt.callback, attempt.tx),
      ).rejects.toThrow();
      expect(await snapshot(db)).toEqual(before);
    });

    it('rejects a known identity whose email is unverified, changed, or whose account is inactive', async () => {
      const sessionId = await session();
      const link = await startLink(sessionId);
      await service.completeLink({ sessionId, callbackUrl: link.callback });

      for (const arrange of [
        () => server.setEmailVerified(false),
        () => server.setEmailVerified(undefined),
        () => {
          server.setEmailVerified(true);
          server.setEmail('changed@example.com');
        },
      ]) {
        server.setEmail(EMAIL);
        arrange();
        const before = await snapshot(db);
        const attempt = signInCallback(strict);
        await expect(
          strict.completeLogin(attempt.callback, attempt.tx),
        ).rejects.toThrow();
        expect(await snapshot(db)).toEqual(before);
      }

      server.setEmail(EMAIL);
      server.setEmailVerified(true);
      await db.query(
        `UPDATE users SET status = 'suspended' WHERE id = ?`,
        userId,
      );
      const before = await snapshot(db);
      const attempt = signInCallback(strict);
      await expect(
        strict.completeLogin(attempt.callback, attempt.tx),
      ).rejects.toThrow();
      expect(await snapshot(db)).toEqual(before);
    });

    it('lets an app resolver narrow the result', async () => {
      const sessionId = await session();
      const link = await startLink(sessionId);
      await service.completeLink({ sessionId, callbackUrl: link.callback });
      const narrowed = build({
        provisioning: 'existing-only',
        resolveProfile: () => null,
      });
      const attempt = signInCallback(narrowed);
      await expect(
        narrowed.completeLogin(attempt.callback, attempt.tx),
      ).rejects.toThrow();
    });

    it('leaves the default provisioning unchanged', async () => {
      await db.query(`DELETE FROM users WHERE id = ?`, userId);
      server.setSubject('open-sub');
      const attempt = signInCallback(service);
      const login = await service.completeLogin(attempt.callback, attempt.tx);
      expect(login.user.id).not.toBe(userId);
      expect(login.user.email).toBe(EMAIL);
    });
  });

  describe('unlink', () => {
    const link = async () => {
      const sessionId = await session();
      const { callback } = await startLink(sessionId);
      await service.completeLink({ sessionId, callbackUrl: callback });
    };
    const identity = () => ({ issuer: server.issuer, subject: 'dex-user-123' });

    it('removes the identity while another method remains', async () => {
      await link();
      const users = await UserCollection.create({ db });
      expect(
        await users.unlinkOidcIdentity(userId, identity(), {
          hasOtherSignInMethod: () => true,
        }),
      ).toBe(true);
      expect(await identityRows()).toHaveLength(0);
    });

    it('refuses to remove the last method and leaves the identity', async () => {
      await link();
      const users = await UserCollection.create({ db });
      await expect(
        users.unlinkOidcIdentity(userId, identity(), {
          hasOtherSignInMethod: async () => false,
        }),
      ).rejects.toThrow(/another sign-in method/i);
      expect(await identityRows()).toHaveLength(1);
    });

    it('lets only one of two concurrent removals of different issuers through', async () => {
      await link();
      await db.query(
        `INSERT INTO oidc_identities
          (id, slug, context, profile_id, provider, issuer, subject, identity_key, email)
         VALUES (?, ?, '', ?, 'other', 'https://other.example.com', 'o-sub', ?, ?)`,
        randomUUID(),
        `seed-${randomUUID()}`,
        profileId,
        OidcIdentity.buildIdentityKey('https://other.example.com', 'o-sub'),
        EMAIL,
      );
      const users = await UserCollection.create({ db });
      const none = { hasOtherSignInMethod: () => false };
      const outcomes = await Promise.allSettled([
        users.unlinkOidcIdentity(userId, identity(), none),
        users.unlinkOidcIdentity(
          userId,
          { issuer: 'https://other.example.com', subject: 'o-sub' },
          none,
        ),
      ]);
      expect(outcomes.filter((o) => o.status === 'fulfilled')).toHaveLength(1);
      expect(await identityRows()).toHaveLength(1);
    });

    it("never removes another person's identity", async () => {
      await link();
      const otherProfile = await seedPerson(db, 'other@example.com');
      const otherUser = await seedUser(db, otherProfile, 'other@example.com');
      const users = await UserCollection.create({ db });
      expect(
        await users.unlinkOidcIdentity(otherUser, identity(), {
          hasOtherSignInMethod: () => true,
        }),
      ).toBe(false);
      expect(await identityRows()).toHaveLength(1);
    });
  });
});
