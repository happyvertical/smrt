import { createHash, randomUUID } from 'node:crypto';
import { getTestDatabase, ObjectRegistry } from '@happyvertical/smrt-core';
import {
  backfillProfileEmailKeys,
  Person,
  ProfileTypeCollection,
} from '@happyvertical/smrt-profiles';
import { withSystemContext } from '@happyvertical/smrt-tenancy';
import { type DatabaseInterface, getDatabase } from '@happyvertical/sql';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MembershipCollection } from '../collections/MembershipCollection.js';
import { RoleCollection } from '../collections/RoleCollection.js';
import { TenantCollection } from '../collections/TenantCollection.js';
import { UserCollection } from '../collections/UserCollection.js';
import {
  MagicLinkError,
  MagicLinkService,
  RecipientActionLinkError,
  type RecipientActionLinkOptions,
  RecipientActionLinkService,
  type RecipientActionMutation,
  type RecipientActionScope,
  TenantService,
} from '../index.js';
import { backfillUserEmailKeys } from '../migrations/backfillUserEmailKeys.js';
import { TenantStatus, UserStatus } from '../types/index.js';

const table = 'users_recipient_action_links';
const requestId = 'respond-accept-request-1';

describe('scoped existing-recipient action links', () => {
  let db: DatabaseInterface;
  let admin: DatabaseInterface | undefined;
  let schema: string | undefined;
  let scope: RecipientActionScope;
  let foreignTenantId: string;
  let actorId: string;
  let service: RecipientActionLinkService;
  let authorizeIssuer: RecipientActionLinkOptions['authorizeIssuer'];
  let authorizeRecipient: RecipientActionLinkOptions['authorizeRecipient'];

  async function person(email: string) {
    const type = await withSystemContext(async () =>
      (await ProfileTypeCollection.create({ db })).getOrCreateGlobalBySlug(
        'person',
        { name: 'Person' },
      ),
    );
    const profile = new Person({
      db,
      tenantId: null,
      typeId: type.id as string,
      name: email,
      email,
      slug: randomUUID(),
    });
    await profile.initialize();
    await profile.save();
    const user = await (await UserCollection.create({ db })).create({
      email,
      profileId: profile.id as string,
      status: UserStatus.ACTIVE,
    });
    return {
      userId: user.id as string,
      profileId: profile.id as string,
      email,
    };
  }

  beforeEach(async () => {
    if (process.env.TEST_DB_ADAPTER === 'postgres') {
      if (!process.env.DATABASE_URL)
        throw new Error('Explicit isolated DATABASE_URL required');
      admin = await getDatabase({
        type: 'postgres',
        url: process.env.DATABASE_URL,
        dbid: randomUUID(),
      });
      schema = `recipient_${randomUUID().replaceAll('-', '')}`;
      await admin.query(`CREATE SCHEMA "${schema}"`);
      const url = new URL(process.env.DATABASE_URL);
      url.searchParams.set('options', `-c search_path=${schema},public`);
      db = await getDatabase({
        type: 'postgres',
        url: url.toString(),
        dbid: randomUUID(),
      });
      await getTestDatabase({ db });
    } else db = await getTestDatabase();
    await backfillProfileEmailKeys(db);
    await backfillUserEmailKeys(db);
    const tenants = await TenantCollection.create({ db });
    const tenant = await tenants.create({
      name: 'Destination',
      slug: randomUUID(),
    });
    foreignTenantId = (
      await tenants.create({ name: 'Foreign', slug: randomUUID() })
    ).id as string;
    actorId = (await person('issuer@example.com')).userId;
    scope = {
      tenantId: tenant.id as string,
      ...(await person('recipient@example.com')),
      resourceType: 'invitation',
      resourceId: randomUUID(),
      contextKey: 'share-123',
      version: 'v1',
    };
    await db.query(
      `CREATE TABLE host_share (id TEXT PRIMARY KEY, tenant_id TEXT NOT NULL, user_id TEXT NOT NULL, profile_id TEXT NOT NULL, version TEXT NOT NULL, active INTEGER NOT NULL, issuer_id TEXT NOT NULL, responses INTEGER NOT NULL, response_request TEXT NOT NULL)`,
    );
    await db.query(
      `INSERT INTO host_share VALUES (?, ?, ?, ?, ?, 1, ?, 0, '')`,
      scope.resourceId,
      scope.tenantId,
      scope.userId,
      scope.profileId,
      scope.version,
      actorId,
    );
    authorizeIssuer = async ({
      db: executor,
      scope: expected,
      actorId: issuer,
      action,
    }) => {
      const { rows } = await executor.query(
        'SELECT id FROM host_share WHERE id = ? AND tenant_id = ? AND issuer_id = ? AND user_id = ? AND profile_id = ? AND version = ? AND active = 1',
        expected.resourceId,
        expected.tenantId,
        issuer,
        expected.userId,
        expected.profileId,
        expected.version,
      );
      return (
        rows.length === 1 &&
        expected.contextKey === 'share-123' &&
        expected.resourceType === 'invitation' &&
        ['view', 'accept', 'decline'].includes(action.action)
      );
    };
    authorizeRecipient = async ({
      db: executor,
      scope: expected,
      purpose,
      requestId: operation,
      action,
    }) => {
      const lock =
        purpose === 'redeem' && process.env.TEST_DB_ADAPTER === 'postgres'
          ? ' FOR UPDATE'
          : '';
      const { rows } = await executor.query(
        `SELECT * FROM host_share WHERE id = ? AND tenant_id = ? AND user_id = ? AND profile_id = ? AND active = 1${lock}`,
        expected.resourceId,
        expected.tenantId,
        expected.userId,
        expected.profileId,
      );
      return (
        expected.contextKey === 'share-123' &&
        expected.resourceType === 'invitation' &&
        ['view', 'accept', 'decline'].includes(action.action) &&
        rows.length === 1 &&
        (purpose === 'receipt'
          ? rows[0].response_request === operation &&
            rows[0].version === 'v2' &&
            expected.version === 'v1'
          : rows[0].version === expected.version)
      );
    };
    service = bind(db);
  });
  afterEach(async () => {
    vi.useRealTimers();
    await db?.close?.();
    if (admin && schema)
      await admin.query(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`);
    await admin?.close?.();
    admin = undefined;
    schema = undefined;
  });
  const bind = (executor: DatabaseInterface) =>
    new RecipientActionLinkService({
      db: executor,
      authorizeIssuer,
      authorizeRecipient,
    });
  const withTx = <T>(work: (svc: RecipientActionLinkService) => Promise<T>) =>
    db.transaction((executor) => work(bind(executor)));
  const issueInput = () => ({
    actorId,
    scope,
    actions: [
      { action: 'view', mode: 'read' as const },
      { action: 'accept', mode: 'mutation' as const },
      { action: 'decline', mode: 'mutation' as const },
    ],
    expiresInSeconds: 60,
  });
  const issue = () => withTx((svc) => svc.issue(issueInput()));
  const state = async () => ({
    links: (await db.query(`SELECT * FROM ${table}`)).rows,
    host: (await db.query('SELECT * FROM host_share')).rows,
    users: (await db.query('SELECT * FROM users')).rows,
    memberships: (await db.query('SELECT * FROM memberships')).rows,
    sessions: (await db.query('SELECT * FROM sessions')).rows,
  });
  const mutation: RecipientActionMutation = async ({
    db: executor,
    scope: expected,
    requestId: operation,
  }) => {
    await executor.query(
      'UPDATE host_share SET responses = responses + 1, response_request = ?, version = ? WHERE id = ?',
      operation,
      'v2',
      expected.resourceId,
    );
  };
  const request = (token: string) => ({
    token,
    scope,
    action: 'accept',
    requestId,
  });
  async function refused(work: () => Promise<unknown>) {
    const before = await state();
    await expect(work()).rejects.toBeInstanceOf(RecipientActionLinkError);
    expect(await state()).toEqual(before);
  }

  it('issues digest-only, closes the generated surfaces and inspects without authority writes', async () => {
    const original = await state();
    const link = await issue();
    const row = (await db.query(`SELECT * FROM ${table}`)).rows[0];
    expect(row.token_digest).toBe(
      createHash('sha256').update(link.token).digest('hex'),
    );
    expect(JSON.stringify(row)).not.toContain(link.token);
    expect(ObjectRegistry.getConfig('UsersRecipientActionLink')).toMatchObject({
      api: false,
      cli: false,
      mcp: false,
      sensitive: true,
    });
    const minted = await state();
    expect(minted.users).toEqual(original.users);
    expect(minted.memberships).toEqual(original.memberships);
    expect(minted.sessions).toEqual(original.sessions);
    expect(minted.host).toEqual(original.host);
    expect(
      await service.inspect({ ...request(link.token), action: 'view' }),
    ).toEqual(scope);
    expect(await service.inspect(request(link.token))).toEqual(scope);
    expect(await state()).toEqual(minted);
    await refused(() =>
      withTx((svc) =>
        svc.redeem({ ...request(link.token), action: 'view' }, mutation),
      ),
    );
  });

  it('adds an empty ledger to existing identity storage and separates bearer credentials from authentication', async () => {
    const before = await state();
    await db.query(`DROP TABLE ${table}`);
    const upgraded = await getTestDatabase({
      db,
      classes: ['UsersRecipientActionLink'],
    });
    expect(upgraded).toBe(db);
    expect(await state()).toEqual(before);
    await expect(service.issue(issueInput())).rejects.toThrow(
      'caller transaction',
    );
    expect(await state()).toEqual(before);
    const magic = await MagicLinkService.create({
      db,
      secret: 'test-magic-separate-signing-secret',
    });
    const issued = await issue();
    await expect(magic.verify(issued.token)).rejects.toBeInstanceOf(
      MagicLinkError,
    );
    const login = await magic.generate(scope.email);
    await refused(() => service.inspect(request(login.token)));
    expect(await service.inspect(request(issued.token))).toEqual(scope);
  });

  it('refuses forged, malformed, foreign, wrong recipient, action, context and version', async () => {
    const link = await issue();
    const wrong = await person('different@example.com');
    for (const input of [
      { ...request(link.token), token: 'bogus' },
      { ...request(link.token), token: `ral1_${'x'.repeat(43)}` },
      { ...request(link.token), action: 'delete' },
      { ...request(link.token), scope: { ...scope, ...wrong } },
      {
        ...request(link.token),
        scope: { ...scope, email: 'different@example.com' },
      },
      {
        ...request(link.token),
        scope: { ...scope, tenantId: foreignTenantId },
      },
      { ...request(link.token), scope: { ...scope, resourceId: randomUUID() } },
      { ...request(link.token), scope: { ...scope, resourceType: 'foreign' } },
      { ...request(link.token), scope: { ...scope, contextKey: 'other' } },
      { ...request(link.token), scope: { ...scope, version: 'v2' } },
    ]) {
      await refused(() => service.inspect(input));
      await refused(() => withTx((svc) => svc.redeem(input, mutation)));
    }
    await refused(() =>
      withTx((svc) => svc.issue({ ...issueInput(), actorId: wrong.userId })),
    );
    await refused(() =>
      withTx((svc) =>
        svc.issue({
          ...issueInput(),
          actions: [{ action: 'view', mode: 'unknown' as never }],
        }),
      ),
    );
    await refused(() =>
      withTx((svc) => svc.issue({ ...issueInput(), expiresInSeconds: 0 })),
    );
    await refused(() =>
      withTx((svc) =>
        svc.revoke({ actorId: wrong.userId, linkId: link.linkId, scope }),
      ),
    );
  });

  it('rechecks current tenant, user, canonical binding, share and resource version', async () => {
    const link = await issue();
    const refuseBoth = async () => {
      await refused(() => service.inspect(request(link.token)));
      await refused(() =>
        withTx((svc) => svc.redeem(request(link.token), mutation)),
      );
    };
    await db.query('UPDATE host_share SET active = 0');
    await refuseBoth();
    await db.query('UPDATE host_share SET active = 1, version = ?', 'v2');
    await refuseBoth();
    await db.query('UPDATE host_share SET version = ?', 'v1');
    await db.query(
      'UPDATE users SET status = ? WHERE id = ?',
      UserStatus.INACTIVE,
      scope.userId,
    );
    await refuseBoth();
    await db.query(
      'UPDATE users SET status = ?, email = ?, email_key = ? WHERE id = ?',
      UserStatus.ACTIVE,
      'changed@example.com',
      'changed@example.com',
      scope.userId,
    );
    await refuseBoth();
    await db.query(
      'UPDATE users SET email = ?, email_key = ? WHERE id = ?',
      scope.email,
      scope.email,
      scope.userId,
    );
    await db.query(
      'UPDATE tenants SET status = ? WHERE id = ?',
      TenantStatus.INACTIVE,
      scope.tenantId,
    );
    await refuseBoth();
  });

  it('removes an issued link when the tenant owner deletes the destination tenant', async () => {
    const tenants = new TenantService(
      { db },
      { mode: 'flexible', maxTenants: 0, defaultName: 'x' },
    );
    await tenants.initialize();
    const owner = await (
      await RoleCollection.create({ db })
    ).findSystemRoleBySlug('owner');
    if (!owner?.id) throw new Error('Owner fixture lacks its role');
    await (await MembershipCollection.create({ db })).create({
      userId: actorId,
      tenantId: scope.tenantId,
      roleId: owner.id,
    });
    const link = await issue();
    await tenants.deleteTenant(actorId, scope.tenantId);
    expect(
      (await db.query(`SELECT id FROM ${table} WHERE id = ?`, link.linkId))
        .rows,
    ).toHaveLength(0);
    expect(
      await (await TenantCollection.create({ db })).get(scope.tenantId),
    ).toBeFalsy();
    expect(
      await (await UserCollection.create({ db })).get(scope.userId),
    ).toBeTruthy();
    expect(
      await (await TenantCollection.create({ db })).get(foreignTenantId),
    ).toBeTruthy();
    await refused(() => service.inspect(request(link.token)));
  });

  it('removes recipient links when an existing recipient is deleted, with rollback', async () => {
    const link = await issue();
    const before = await state();
    await expect(
      db.transaction(async (tx) => {
        expect(
          await (await UserCollection.create({ db: tx })).delete(scope.userId),
        ).toBe(true);
        expect(
          (await tx.query(`SELECT id FROM ${table} WHERE id = ?`, link.linkId))
            .rows,
        ).toHaveLength(0);
        throw new Error('cancel user deletion');
      }),
    ).rejects.toThrow('cancel user deletion');
    expect(await state()).toEqual(before);
    expect(
      await (await UserCollection.create({ db })).delete(scope.userId),
    ).toBe(true);
    expect(
      (await db.query(`SELECT id FROM ${table} WHERE id = ?`, link.linkId))
        .rows,
    ).toHaveLength(0);
    expect(
      await (await TenantCollection.create({ db })).get(scope.tenantId),
    ).toBeTruthy();
    await refused(() => service.inspect(request(link.token)));
  });

  it('expires and revokes individual links without granting any other actions', async () => {
    const revoked = await issue();
    await withTx((svc) =>
      svc.revoke({ actorId, linkId: revoked.linkId, scope }),
    );
    await refused(() => service.inspect(request(revoked.token)));
    await refused(() =>
      withTx((svc) => svc.redeem(request(revoked.token), mutation)),
    );
    const expired = await issue();
    await db.query(
      `UPDATE ${table} SET expires_at = ? WHERE id = ?`,
      new Date(0).toISOString(),
      expired.linkId,
    );
    await refused(() => service.inspect(request(expired.token)));
    await refused(() =>
      withTx((svc) => svc.redeem(request(expired.token), mutation)),
    );
    await refused(() => service.receipt(request(expired.token)));
  });

  it('rolls back callback writes under savepoint even when the caller catches the failure', async () => {
    const link = await issue();
    const before = await state();
    await withTx(async (svc) => {
      await expect(
        svc.redeem(request(link.token), async (context) => {
          await mutation(context);
          throw new Error('host failed');
        }),
      ).rejects.toThrow('host failed');
    });
    expect(await state()).toEqual(before);
    await expect(
      withTx(async (svc) => {
        await svc.redeem(request(link.token), mutation);
        throw new Error('outer failed');
      }),
    ).rejects.toThrow('outer failed');
    expect(await state()).toEqual(before);
    const proof = await withTx((svc) =>
      svc.redeem(request(link.token), mutation),
    );
    expect(await service.receipt(request(link.token))).toEqual(proof);
    await refused(() =>
      withTx((svc) => svc.redeem(request(link.token), mutation)),
    );
    await refused(() =>
      service.receipt({ ...request(link.token), requestId: 'other' }),
    );
    await refused(() =>
      service.receipt({ ...request(link.token), action: 'decline' }),
    );
    await refused(() => service.inspect(request(link.token)));
    await db.query('UPDATE host_share SET active = 0');
    await refused(() => service.receipt(request(link.token)));
  });

  it('allows only one concurrent mutation and recovers the receipt without executing again', async () => {
    const link = await issue();
    const results = await Promise.allSettled([
      withTx((svc) => svc.redeem(request(link.token), mutation)),
      withTx((svc) => svc.redeem(request(link.token), mutation)),
    ]);
    expect(
      results.filter((result) => result.status === 'fulfilled'),
    ).toHaveLength(1);
    expect(
      Number(
        (await db.query('SELECT responses FROM host_share')).rows[0].responses,
      ),
    ).toBe(1);
    const recovered = await service.receipt(request(link.token));
    expect(recovered.linkId).toBe(link.linkId);
    expect(recovered.requestId).toBe(requestId);
  });
});
