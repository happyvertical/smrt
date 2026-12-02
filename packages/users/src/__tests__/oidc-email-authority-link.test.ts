/**
 * `existing-only` sign-in links an unbound identity by email authority
 * (#5849). Every refusal must leave the database exactly as it was.
 */

import { randomUUID } from 'node:crypto';
import {
  ensureSystemTables,
  migratePostgresSystemTimestamps,
} from '@happyvertical/smrt-core';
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
import type { LoginAuditEntry } from '../services/LoginAttemptLimiter.js';
import {
  GOOGLE_OIDC_ISSUER,
  isGoogleEmailAuthority,
  OidcLoginService,
} from '../services/OidcLoginService.js';
import {
  closeAllOidcServers,
  OIDC_USERS_TEST_SCHEMA,
  type OidcTestServer,
  prepareOidcEmailKeyBackfills,
  startOidcServer,
} from './helpers/oidc-test-server.js';

const PERSON = '@happyvertical/smrt-profiles:Person';
const EMAIL = 'family.guardian@gmail.com';
const GOOGLE_SUB = 'google-sub-1';
const TABLES = [
  'users',
  'profiles',
  'oidc_identities',
  'oidc_profile_email_reservations',
  'sessions',
] as const;

async function seedPerson(
  db: DatabaseInterface,
  email: string,
  tenantId: string | null = null,
) {
  const id = randomUUID();
  await db.query(
    `INSERT INTO profiles
      (id, slug, context, _meta_type, tenant_id, email, email_key, name)
     VALUES (?, ?, '', ?, ?, ?, ?, 'Seed Person')`,
    id,
    `seed-${id}`,
    PERSON,
    tenantId,
    email,
    normalizeIdentityEmail(email),
  );
  return id;
}

async function seedUser(
  db: DatabaseInterface,
  profileId: string,
  email: string,
  status = 'active',
) {
  const id = randomUUID();
  await db.query(
    `INSERT INTO users
      (id, slug, context, profile_id, email, email_key, status)
     VALUES (?, ?, '', ?, ?, ?, ?)`,
    id,
    `seed-${id}`,
    profileId,
    email,
    normalizeIdentityEmail(email),
    status,
  );
  return id;
}

async function seedIdentity(
  db: DatabaseInterface,
  profileId: string,
  issuer: string,
  subject: string,
  email: string,
) {
  await db.query(
    `INSERT INTO oidc_identities
      (id, slug, context, profile_id, provider, issuer, subject, identity_key, email)
     VALUES (?, ?, '', ?, 'google', ?, ?, ?, ?)`,
    randomUUID(),
    `seed-${randomUUID()}`,
    profileId,
    issuer,
    subject,
    OidcIdentity.buildIdentityKey(issuer, subject),
    email,
  );
}

async function snapshot(db: DatabaseInterface) {
  const out: Record<string, string[]> = {};
  for (const table of TABLES) {
    const result = await db.query(`SELECT * FROM ${table} ORDER BY id`);
    out[table] = result.rows.map((row) => JSON.stringify(row));
  }
  return out;
}

const AUDIT_TABLE_DDL = `CREATE TABLE IF NOT EXISTS "users_login_audit_events" (
  "id" TEXT PRIMARY KEY NOT NULL,
  "slug" TEXT NOT NULL,
  "context" TEXT NOT NULL DEFAULT '',
  "created_at" TIMESTAMP NOT NULL DEFAULT current_timestamp,
  "updated_at" TIMESTAMP NOT NULL DEFAULT current_timestamp,
  "_sync_origin_device_id" TEXT,
  "_sync_revision" BIGINT,
  "kind" TEXT,
  "outcome" TEXT,
  "subject_key_hash" TEXT,
  "source_key_hash" TEXT,
  "retry_after_seconds" INTEGER,
  "occurred_at" TIMESTAMP,
  "metadata" TEXT DEFAULT '{}'
);
CREATE UNIQUE INDEX IF NOT EXISTS "users_login_audit_events_slug_context_idx" ON "users_login_audit_events" ("slug", "context")`;

type Backend = 'sqlite' | 'pglite';

async function openBackend(
  backend: Backend,
): Promise<{ db: DatabaseInterface; cleanup: () => Promise<void> }> {
  if (backend === 'sqlite') {
    const isolated = await createIsolatedTestDb({
      schema: OIDC_USERS_TEST_SCHEMA,
    });
    await prepareOidcEmailKeyBackfills(isolated.db);
    return { db: isolated.db, cleanup: isolated.cleanup };
  }
  // Postgres semantics (real MVCC, row locks, transactions) in process.
  const { getDatabase, syncSchema } = await import('@happyvertical/sql');
  const pg = (await getDatabase({
    type: 'pglite',
    cache: false,
  } as never)) as unknown as DatabaseInterface & {
    close?: () => Promise<void>;
  };
  await syncSchema({ db: pg as never, schema: OIDC_USERS_TEST_SCHEMA });
  await migratePostgresSystemTimestamps(pg as never, {
    legacyTimezone: 'UTC',
  });
  await pg.query(
    'CREATE UNIQUE INDEX profile_types_slug_context_meta_type_global_idx ON profile_types (slug, context, _meta_type)',
  );
  await ensureSystemTables(pg as never);
  await prepareOidcEmailKeyBackfills(pg);
  return { db: pg, cleanup: async () => void (await pg.close?.()) };
}

describe.each([
  'sqlite',
  'pglite',
] as const)('OIDC email-authority link under existing-only (#5849) on %s', (backend) => {
  const cleanup: Array<() => Promise<void>> = [];
  let server: OidcTestServer;
  let db: DatabaseInterface;
  let audit: LoginAuditEntry[];
  let profileId: string;
  let userId: string;

  const build = (
    extra: Record<string, unknown> = {},
    overrides: { local?: OidcTestServer } = {},
  ) =>
    new OidcLoginService({
      db,
      audit: { record: async (entry) => void audit.push(entry) },
      provider: overrides.local
        ? {
            clientId: 'smrt-client',
            clientSecret: 'secret',
            issuer: overrides.local.issuer,
            redirectUri: `${overrides.local.issuer}/auth/cb`,
          }
        : {
            clientId: 'smrt-client',
            clientSecret: 'secret',
            discoveryUrl: `${server.issuer}/.well-known/openid-configuration`,
            issuer: GOOGLE_OIDC_ISSUER,
            redirectUri: `${server.issuer}/auth/cb`,
          },
      providerName: 'google',
      provisioning: 'existing-only',
      ...extra,
    });

  const signIn = (svc: OidcLoginService, srv: OidcTestServer = server) => {
    const tx = svc.createTransaction();
    srv.setNonce(tx.nonce);
    const callback = new URL(`${srv.issuer}/auth/cb`);
    callback.searchParams.set('code', `sign-in-${randomUUID()}`);
    callback.searchParams.set('state', tx.state);
    return svc.completeLogin(callback, tx);
  };

  /** A second provider on its own, non-Google issuer. */
  const startPlainServer = async () => {
    const plain = await startOidcServer();
    cleanup.push(plain.close);
    plain.setSubject(GOOGLE_SUB);
    plain.setEmail(EMAIL);
    return plain;
  };

  const identityRows = async () =>
    (await db.query('SELECT * FROM oidc_identities')).rows;

  const expectRefusedWithoutWrites = async (
    svc: OidcLoginService,
    srv: OidcTestServer = server,
  ): Promise<void> => {
    const before = await snapshot(db);
    await expect(signIn(svc, srv)).rejects.toThrow();
    expect(await snapshot(db)).toEqual(before);
    expect(audit).toHaveLength(0);
  };

  beforeEach(async () => {
    audit = [];
    server = await startOidcServer({ issuerClaim: GOOGLE_OIDC_ISSUER });
    cleanup.push(server.close);
    const opened = await openBackend(backend);
    cleanup.push(opened.cleanup);
    db = opened.db;
    for (const statement of AUDIT_TABLE_DDL.split(';\n'))
      await db.query(statement);
    server.setSubject(GOOGLE_SUB);
    server.setEmail(EMAIL);
    profileId = await seedPerson(db, EMAIL);
    userId = await seedUser(db, profileId, EMAIL);
  });

  afterEach(async () => {
    while (cleanup.length > 0) await cleanup.pop()?.();
  });

  afterAll(async () => {
    await closeAllOidcServers();
  });

  it('links a Gmail address on first sign-in, then signs in by the binding', async () => {
    const svc = build();
    const first = await signIn(svc);
    expect(first.user.id).toBe(userId);
    expect(first.created).toBe(false);
    const rows = await identityRows();
    expect(rows).toHaveLength(1);
    expect(rows[0].profile_id).toBe(profileId);
    expect(rows[0].issuer).toBe(GOOGLE_OIDC_ISSUER);
    expect(audit).toHaveLength(1);
    expect(audit[0].metadata).toMatchObject({
      linkedBy: 'email-authority',
      provider: 'google',
    });

    // Second sign-in matches the binding; no second link, no second event,
    // and it holds with auto-link switched off.
    const strict = build({ emailAuthority: false });
    const again = await signIn(strict);
    expect(again.user.id).toBe(userId);
    expect(await identityRows()).toHaveLength(1);
    expect(audit).toHaveLength(1);
    await signIn(svc);
    expect(audit).toHaveLength(1);
  });

  it('keeps a Gmail link when the claim is another case of the same address', async () => {
    server.setEmail('Family.Guardian@GMAIL.com');
    const result = await signIn(build());
    expect(result.user.id).toBe(userId);
    expect(await identityRows()).toHaveLength(1);
  });

  it('links a Workspace address whose hd equals its domain', async () => {
    const email = 'teacher@school.example.org';
    const workspaceProfile = await seedPerson(db, email);
    const workspaceUser = await seedUser(db, workspaceProfile, email);
    server.setEmail(email);
    server.setSubject('workspace-sub');
    server.setHostedDomain('School.Example.org');
    const result = await signIn(build());
    expect(result.user.id).toBe(workspaceUser);
    expect(await identityRows()).toHaveLength(1);
  });

  it('refuses a Workspace address whose hd differs', async () => {
    const email = 'teacher@school.example.org';
    const workspaceProfile = await seedPerson(db, email);
    await seedUser(db, workspaceProfile, email);
    server.setEmail(email);
    server.setHostedDomain('other.example.org');
    await expectRefusedWithoutWrites(build());
  });

  it('refuses a verified non-Google-domain address that has no hd', async () => {
    const email = 'teacher@school.example.org';
    const workspaceProfile = await seedPerson(db, email);
    await seedUser(db, workspaceProfile, email);
    server.setEmail(email);
    await expectRefusedWithoutWrites(build());
  });

  it('refuses when email_verified is false or missing', async () => {
    for (const value of [false, undefined]) {
      server.setEmailVerified(value);
      await expectRefusedWithoutWrites(build());
    }
  });

  it('refuses when there is no User for the address', async () => {
    server.setEmail('nobody@gmail.com');
    await expectRefusedWithoutWrites(build());
    // A Person with no User is not an account either.
    await seedPerson(db, 'person.only@gmail.com');
    server.setEmail('person.only@gmail.com');
    await expectRefusedWithoutWrites(build());
  });

  it('refuses when two Persons share the address', async () => {
    await db.query(
      'DROP INDEX IF EXISTS "profiles_slug_context_meta_type_idx"',
    );
    await db.query(
      `INSERT INTO profiles (id, slug, context, _meta_type, tenant_id, email, email_key, name)
       VALUES (?, ?, '', ?, NULL, ?, ?, 'Twin')`,
      randomUUID(),
      `twin-${randomUUID()}`,
      PERSON,
      EMAIL,
      normalizeIdentityEmail(EMAIL),
    );
    await expectRefusedWithoutWrites(build());
  });

  it('refuses when two Users own the Profile', async () => {
    await db.query('DROP INDEX IF EXISTS "users_profile_id_idx"');
    if (backend === 'pglite') {
      await db.query(
        'ALTER TABLE users DROP CONSTRAINT IF EXISTS users_profile_id_key',
      );
    }
    await db.query(
      `INSERT INTO users (id, slug, context, profile_id, email, email_key, status)
       VALUES (?, ?, '', ?, ?, NULL, 'active')`,
      randomUUID(),
      `dup-${randomUUID()}`,
      profileId,
      'second.owner@gmail.com',
    );
    await expectRefusedWithoutWrites(build());
  });

  it('refuses an inactive, retired or service-principal User', async () => {
    for (const patch of [
      `status = 'suspended'`,
      `status = 'pending'`,
      `principal_kind = 'service'`,
      `retired_at = CURRENT_TIMESTAMP`,
    ]) {
      await db.query(`UPDATE users SET ${patch} WHERE id = ?`, userId);
      await expectRefusedWithoutWrites(build());
      await db.query(
        `UPDATE users SET status = 'active', principal_kind = NULL, retired_at = NULL WHERE id = ?`,
        userId,
      );
    }
  });

  it('refuses a tenant-scoped Person', async () => {
    await db.query(
      `UPDATE profiles SET tenant_id = ? WHERE id = ?`,
      randomUUID(),
      profileId,
    );
    await expectRefusedWithoutWrites(build());
  });

  it('refuses a User already bound to another subject of the issuer', async () => {
    await seedIdentity(
      db,
      profileId,
      GOOGLE_OIDC_ISSUER,
      'other-google-sub',
      EMAIL,
    );
    const before = await snapshot(db);
    await expect(signIn(build())).rejects.toThrow();
    expect(await snapshot(db)).toEqual(before);
    expect(audit).toHaveLength(0);
  });

  it('refuses a subject already bound to someone else', async () => {
    const otherEmail = 'someone.else@gmail.com';
    const otherProfile = await seedPerson(db, otherEmail);
    await seedUser(db, otherProfile, otherEmail);
    await seedIdentity(
      db,
      otherProfile,
      GOOGLE_OIDC_ISSUER,
      GOOGLE_SUB,
      otherEmail,
    );
    const before = await snapshot(db);
    await expect(signIn(build())).rejects.toThrow();
    expect(await snapshot(db)).toEqual(before);
    expect(audit).toHaveLength(0);
  });

  it('runs the host hook before any write and honours its refusal', async () => {
    const calls: string[] = [];
    // Hearth-style: guardians only, never a learner.
    const guardiansOnly = build({
      resolveProfile: ({ claims }: { claims: { email?: string } }) => {
        calls.push(claims.email ?? '');
        return claims.email === EMAIL ? null : undefined;
      },
    });
    await expectRefusedWithoutWrites(guardiansOnly);
    expect(calls.length).toBeGreaterThan(0);

    // A hook that agrees lets the link through; one that names a different
    // Profile cannot redirect it.
    const other = await seedPerson(db, 'learner@gmail.com');
    const OtherProfile = await (
      await import('@happyvertical/smrt-profiles')
    ).ProfileCollection.create({ db });
    const learnerProfile = await OtherProfile.get({ id: other });
    await expectRefusedWithoutWrites(
      build({ resolveProfile: () => learnerProfile }),
    );
    const agreed = await signIn(build({ resolveProfile: () => undefined }));
    expect(agreed.user.id).toBe(userId);
  });

  it('restores strict behaviour when emailAuthority is false', async () => {
    await expectRefusedWithoutWrites(build({ emailAuthority: false }));
  });

  it('never links a non-Google issuer by default', async () => {
    const plain = await startPlainServer();
    await expectRefusedWithoutWrites(build({}, { local: plain }), plain);
  });

  it('lets a host name its own authority for another provider', async () => {
    const plain = await startPlainServer();
    const svc = build(
      {
        emailAuthority: (claims: { email?: string }) => claims.email === EMAIL,
      },
      { local: plain },
    );
    const result = await signIn(svc, plain);
    expect(result.user.id).toBe(userId);
    expect(audit).toHaveLength(1);
    // The predicate is never reached for an unverified email.
    await db.query('DELETE FROM oidc_identities');
    audit.length = 0;
    plain.setEmailVerified(false);
    await expectRefusedWithoutWrites(
      build({ emailAuthority: () => true }, { local: plain }),
      plain,
    );
  });

  it('does not change open provisioning', async () => {
    const before = await snapshot(db);
    await expect(signIn(build({ provisioning: 'open' }))).rejects.toThrow();
    expect(await snapshot(db)).toEqual(before);
  });

  it('does not block sign-in when the audit sink is unavailable', async () => {
    const result = await signIn(
      build({
        audit: {
          record: async () => {
            throw new Error('sink down');
          },
        },
      }),
    );
    expect(result.user.id).toBe(userId);
    expect(await identityRows()).toHaveLength(1);
  });

  it('yields exactly one binding for two concurrent first sign-ins', async () => {
    const svc = build();
    const code = (n: number) => `sub:${GOOGLE_SUB}|nonce:n-${n}`;
    const start = (n: number) => {
      const tx = { ...svc.createTransaction(), nonce: `n-${n}` };
      const callback = new URL(`${server.issuer}/auth/cb`);
      callback.searchParams.set('code', code(n));
      callback.searchParams.set('state', tx.state);
      return svc.completeLogin(callback, tx);
    };
    const results = await Promise.allSettled([start(1), start(2)]);
    expect(results.some((r) => r.status === 'fulfilled')).toBe(true);
    expect(await identityRows()).toHaveLength(1);
    const winners = results.filter((r) => r.status === 'fulfilled');
    for (const w of winners) {
      expect(
        (w as PromiseFulfilledResult<{ user: { id: string } }>).value.user.id,
      ).toBe(userId);
    }
    // A later sign-in reuses the binding.
    expect((await signIn(build({ emailAuthority: false }))).user.id).toBe(
      userId,
    );
    expect(await identityRows()).toHaveLength(1);
  });

  /** Replace the Google-claiming server (the builders read `server`). */
  const useServer = async (options: Parameters<typeof startOidcServer>[0]) => {
    server = await startOidcServer({
      issuerClaim: GOOGLE_OIDC_ISSUER,
      ...options,
    });
    cleanup.push(server.close);
    server.setSubject(GOOGLE_SUB);
  };

  describe('hosted domain comes from the ID token only', () => {
    const WORKSPACE = 'teacher@school.example.org';
    beforeEach(async () => {
      const workspaceProfile = await seedPerson(db, WORKSPACE);
      await seedUser(db, workspaceProfile, WORKSPACE);
    });

    it('refuses an hd that only userinfo supplies, even when it matches', async () => {
      await useServer({
        includeEmailInIdToken: false,
        userInfoHostedDomain: 'school.example.org',
      });
      server.setEmail(WORKSPACE);
      await expectRefusedWithoutWrites(build());
    });

    it('refuses an ID token without hd while userinfo has one', async () => {
      await useServer({
        includeEmailInIdToken: false,
        userInfoHostedDomain: 'school.example.org',
      });
      server.setEmail(WORKSPACE);
      server.setHostedDomain(undefined);
      await expectRefusedWithoutWrites(build());
    });

    it('refuses an ID token hd that differs from the address domain', async () => {
      server.setEmail(WORKSPACE);
      server.setHostedDomain('other.example.org');
      await expectRefusedWithoutWrites(build());
    });

    it('still honours the ID token hd when the email came from userinfo', async () => {
      await useServer({
        includeEmailInIdToken: false,
        userInfoHostedDomain: 'evil.example.org',
      });
      server.setEmail(WORKSPACE);
      server.setHostedDomain('school.example.org');
      const result = await signIn(build());
      expect(result.user.email).toBe(WORKSPACE);
      expect(await identityRows()).toHaveLength(1);
    });
  });

  describe('email canonicalization', () => {
    let other: string;
    beforeEach(async () => {
      // A neighbouring account whose address a trick must never reach.
      const plusProfile = await seedPerson(db, 'name+x@gmail.com');
      other = await seedUser(db, plusProfile, 'name+x@gmail.com');
      const dotted = await seedPerson(db, 'n.ame@gmail.com');
      await seedUser(db, dotted, 'n.ame@gmail.com');
      const base = await seedPerson(db, 'name@gmail.com');
      userId = await seedUser(db, base, 'name@gmail.com');
    });

    const boundTo = async () =>
      (await identityRows()).map((row) => row.profile_id);

    it('matches case, and refuses padded or non-printable claims', async () => {
      server.setEmail('Name@GMAIL.com');
      const result = await signIn(build());
      expect(result.user.id).toBe(userId);
      expect(await identityRows()).toHaveLength(1);
      await db.query('DELETE FROM oidc_identities');
      audit.length = 0;
      for (const claim of ['  name@gmail.com  ', 'name@gmail.com\t']) {
        server.setEmail(claim);
        await expectRefusedWithoutWrites(build());
      }
    });

    it('treats plus-addresses and dots as different accounts, never folding them', async () => {
      server.setEmail('name+x@gmail.com');
      const plus = await signIn(build());
      expect(plus.user.id).toBe(other);
      expect(plus.user.id).not.toBe(userId);
      await db.query('DELETE FROM oidc_identities');
      audit.length = 0;
      server.setEmail('name+y@gmail.com');
      await expectRefusedWithoutWrites(build());
      server.setEmail('na.me@gmail.com');
      await expectRefusedWithoutWrites(build());
      server.setEmail('n.ame@gmail.com');
      const dotted = await signIn(build());
      expect(dotted.user.id).not.toBe(userId);
      expect(await boundTo()).toHaveLength(1);
    });

    it('does not apply Unicode compatibility folding', async () => {
      for (const claim of [
        '\uFF4Eame@gmail.com', // fullwidth n
        'name@gma\u0131l.com', // dotless i in the domain
        'name@gmail.com\u200b', // zero-width space
        'name@gmail.com.', // trailing dot
      ]) {
        server.setEmail(claim);
        await expectRefusedWithoutWrites(build());
      }
    });

    it('refuses lookalikes that case folding would merge into another key', async () => {
      // U+212A KELVIN SIGN lowercases to "k", so the canonical key alone would
      // map it onto kim@gmail.com. Authority linking requires printable ASCII.
      const kim = await seedPerson(db, 'kim@gmail.com');
      await seedUser(db, kim, 'kim@gmail.com');
      for (const claim of ['\u212Aim@gmail.com', 'kim@gmail.com\u00e9']) {
        server.setEmail(claim);
        await expectRefusedWithoutWrites(build());
      }
    });
  });

  it('binds exactly one of two different subjects racing for one account', async () => {
    const svc = build();
    const start = (sub: string, n: number) => {
      const tx = { ...svc.createTransaction(), nonce: `race-${n}` };
      const callback = new URL(`${server.issuer}/auth/cb`);
      callback.searchParams.set('code', `sub:${sub}|nonce:race-${n}`);
      callback.searchParams.set('state', tx.state);
      return svc.completeLogin(callback, tx);
    };
    const results = await Promise.allSettled([
      start('subject-a', 1),
      start('subject-b', 2),
    ]);
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    expect(results.filter((r) => r.status === 'rejected')).toHaveLength(1);
    const rows = await identityRows();
    expect(rows).toHaveLength(1);
    expect(rows[0].profile_id).toBe(profileId);
    expect((await db.query('SELECT id FROM users')).rows).toHaveLength(1);
    expect((await db.query('SELECT id FROM profiles')).rows).toHaveLength(1);
    expect(audit).toHaveLength(1);
  });

  it('re-checks one identity per issuer after the owner row lock', async () => {
    // Stands in for another process committing a different subject of this
    // issuer between the candidate check and the locked binding: the second
    // hook call (the owner authorizer's) writes it, on the same transaction,
    // right before the framework takes the owner lock and re-reads.
    let calls = 0;
    const svc = build({
      resolveProfile: async (context: { db: DatabaseInterface }) => {
        calls += 1;
        if (calls === 2) {
          await seedIdentity(
            context.db,
            profileId,
            GOOGLE_OIDC_ISSUER,
            'racing-other-subject',
            EMAIL,
          );
        }
        return undefined;
      },
    });
    const before = await snapshot(db);
    await expect(signIn(svc)).rejects.toThrow();
    expect(calls).toBeGreaterThanOrEqual(2);
    expect(await snapshot(db)).toEqual(before);
    expect(audit).toHaveLength(0);
  });

  it('rolls everything back when the sign-in fails after the identity row', async () => {
    const guard =
      backend === 'sqlite'
        ? [
            `CREATE TRIGGER fail_user_write BEFORE UPDATE ON users BEGIN SELECT RAISE(ABORT, 'injected failure'); END`,
          ]
        : [
            `CREATE FUNCTION fail_user_write() RETURNS trigger AS $$ BEGIN RAISE EXCEPTION 'injected failure'; END $$ LANGUAGE plpgsql`,
            `CREATE TRIGGER fail_user_write BEFORE UPDATE ON users FOR EACH ROW EXECUTE FUNCTION fail_user_write()`,
          ];
    for (const statement of guard) await db.query(statement);
    const before = await snapshot(db);
    await expect(signIn(build())).rejects.toThrow();
    expect(await snapshot(db)).toEqual(before);
    expect(await identityRows()).toHaveLength(0);
    expect(audit).toHaveLength(0);
    // Once the fault is gone the same sign-in links normally.
    await db.query(
      backend === 'sqlite'
        ? 'DROP TRIGGER fail_user_write'
        : 'DROP TRIGGER fail_user_write ON users',
    );
    expect((await signIn(build())).user.id).toBe(userId);
    expect(await identityRows()).toHaveLength(1);
  });

  it('refuses a replayed callback: one binding and no extra rows', async () => {
    await useServer({ singleUseCodes: true });
    server.setEmail(EMAIL);
    const svc = build();
    const tx = svc.createTransaction();
    server.setNonce(tx.nonce);
    const callback = new URL(`${server.issuer}/auth/cb`);
    callback.searchParams.set('code', 'one-shot');
    callback.searchParams.set('state', tx.state);
    await svc.completeLogin(callback, tx);
    const after = await snapshot(db);
    await expect(svc.completeLogin(callback, tx)).rejects.toThrow();
    expect(await snapshot(db)).toEqual(after);
    expect(await identityRows()).toHaveLength(1);
    expect(audit).toHaveLength(1);
  });

  it('writes the default durable audit event when no sink is supplied', async () => {
    const result = await signIn(build({ audit: undefined }));
    expect(result.user.id).toBe(userId);
    const events = (await db.query('SELECT * FROM users_login_audit_events'))
      .rows;
    expect(events).toHaveLength(1);
    expect(events[0].kind).toBe('oidc');
    expect(events[0].outcome).toBe('succeeded');
    expect(JSON.parse(String(events[0].metadata))).toMatchObject({
      linkedBy: 'email-authority',
      provider: 'google',
      issuer: GOOGLE_OIDC_ISSUER,
    });
    // The next sign-in uses the binding and records no second link.
    await signIn(build({ audit: undefined }));
    expect(
      (await db.query('SELECT id FROM users_login_audit_events')).rows,
    ).toHaveLength(1);
  });

  it('still signs in when the default audit table is missing', async () => {
    await db.query('DROP TABLE users_login_audit_events');
    const result = await signIn(build({ audit: undefined }));
    expect(result.user.id).toBe(userId);
    expect(await identityRows()).toHaveLength(1);
  });
});

describe('isGoogleEmailAuthority', () => {
  const claims = (over: Record<string, unknown>) => ({
    sub: 's',
    iss: GOOGLE_OIDC_ISSUER,
    email: 'a@gmail.com',
    email_verified: true as boolean | undefined,
    ...over,
  });

  it('accepts Google-owned domains and a matching hosted domain', () => {
    expect(isGoogleEmailAuthority(claims({}))).toBe(true);
    expect(isGoogleEmailAuthority(claims({ email: 'A@GoogleMail.com' }))).toBe(
      true,
    );
    expect(
      isGoogleEmailAuthority(
        claims({ email: 'a@School.org', hd: 'school.ORG' }),
      ),
    ).toBe(true);
  });

  it('refuses everything else', () => {
    for (const over of [
      { iss: 'accounts.google.com' },
      { iss: `${GOOGLE_OIDC_ISSUER}/` },
      { iss: 'https://login.example.com' },
      { email_verified: false },
      { email_verified: undefined },
      { email: 'a@school.org' },
      { email: 'a@school.org', hd: 'other.org' },
      { email: 'a@sub.gmail.com' },
      { email: 'a@evilgmail.com' },
      { email: 'a@b@gmail.com' },
      { email: undefined },
    ]) {
      expect(isGoogleEmailAuthority(claims(over))).toBe(false);
    }
  });
});
