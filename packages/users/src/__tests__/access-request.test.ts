/**
 * AccessRequest lifecycle tests
 *
 * Covers the "request access / waitlist" identity primitive end to end:
 * 1. Public-safe creation (email validation + normalization + dedup)
 * 2. State machine (approve / decline / cancel) with idempotency + invalid-
 *    transition guards
 * 3. Operator reads (list filters / get)
 * 4. Capability gating (authorize hook) — create stays public-safe
 * 5. Lifecycle events (created / approved / declined / graduated), best-effort
 * 6. Graduation across all three tenant paths (new / existing / none),
 *    idempotency, and create-or-link by email
 */

import { randomUUID } from 'node:crypto';
import { existsSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  getTestDatabase,
  isDatabaseTransactionActive,
} from '@happyvertical/smrt-core';
import { type DatabaseInterface, getDatabase } from '@happyvertical/sql';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MembershipCollection } from '../collections/MembershipCollection.js';
import { RoleCollection } from '../collections/RoleCollection.js';
import { TenantCollection } from '../collections/TenantCollection.js';
import { UserCollection } from '../collections/UserCollection.js';
import {
  ACCESS_REQUEST_CAPABILITIES,
  type AccessRequestAuthorizationContext,
  AccessRequestError,
  type AccessRequestEvent,
  AccessRequestService,
  type GraduateAccessRequestResult,
} from '../services/AccessRequestService.js';
import {
  AccessRequestStatus,
  DEFAULT_ROLE_SLUGS,
  MembershipStatus,
  UserStatus,
} from '../types/index.js';

describe('AccessRequest', () => {
  let dbPath: string;
  let db: { type: 'sqlite'; url: string };
  let events: AccessRequestEvent[];
  let service: AccessRequestService;
  let users: UserCollection;
  let tenants: TenantCollection;
  let roles: RoleCollection;
  let memberships: MembershipCollection;

  beforeEach(async () => {
    dbPath = join(tmpdir(), `smrt-access-request-${randomUUID()}.db`);
    db = { type: 'sqlite', url: dbPath };
    events = [];
    service = await AccessRequestService.create({
      db,
      onEvent: (event) => {
        events.push(event);
      },
    });
    users = await UserCollection.create({ db });
    tenants = await TenantCollection.create({ db });
    roles = await RoleCollection.create({ db });
    memberships = await MembershipCollection.create({ db });
  });

  afterEach(() => {
    if (existsSync(dbPath)) {
      try {
        rmSync(dbPath, { force: true });
      } catch (err) {
        console.warn(`Test cleanup warning: failed to remove ${dbPath}:`, err);
      }
    }
  });

  const eventTypes = () => events.map((e) => e.type);

  describe('createAccessRequest (public-safe)', () => {
    it('creates a REQUESTED record, normalizing the email and storing context', async () => {
      const request = await service.createAccessRequest({
        email: '  Jane@Example.COM ',
        name: 'Jane Doe',
        source: 'www',
        context: { company: 'Acme', intendedUse: 'evaluation' },
        tenantHint: { org: 'acme' },
      });

      expect(request.email).toBe('jane@example.com');
      expect(request.name).toBe('Jane Doe');
      expect(request.source).toBe('www');
      expect(request.status).toBe(AccessRequestStatus.REQUESTED);
      expect(request.isOpen()).toBe(true);
      expect(request.getRequestContext()).toEqual({
        company: 'Acme',
        intendedUse: 'evaluation',
      });
      expect(request.getTenantHint()).toEqual({ org: 'acme' });
      expect(request.requestedAt).toBeInstanceOf(Date);
      expect(eventTypes()).toEqual(['access-request.created']);
    });

    it('rejects an invalid email', async () => {
      await expect(
        service.createAccessRequest({ email: 'not-an-email' }),
      ).rejects.toMatchObject({
        name: 'AccessRequestError',
        code: 'INVALID_EMAIL',
      });
      expect(events).toHaveLength(0);
    });

    it('is idempotent on an open email: merges context, no duplicate, no second event', async () => {
      const first = await service.createAccessRequest({
        email: 'dup@example.com',
        context: { a: 1 },
      });
      const second = await service.createAccessRequest({
        email: 'DUP@example.com',
        name: 'Filled Later',
        context: { b: 2 },
      });

      expect(second.id).toBe(first.id);
      expect(second.name).toBe('Filled Later');
      expect(second.getRequestContext()).toEqual({ a: 1, b: 2 });

      const all = await service.collection.findByEmail('dup@example.com');
      expect(all).toHaveLength(1);
      // Only the first creation emits `created`.
      expect(eventTypes()).toEqual(['access-request.created']);
    });

    it('keeps separate rows for different emails that share a display name', async () => {
      // Regression: slug derives from `name`, so without an id-based conflict key
      // two "Jane Doe" submissions would upsert over each other.
      const a = await service.createAccessRequest({
        email: 'jane1@example.com',
        name: 'Jane Doe',
      });
      const b = await service.createAccessRequest({
        email: 'jane2@example.com',
        name: 'Jane Doe',
      });

      expect(b.id).not.toBe(a.id);
      const all = await service.listAccessRequests({});
      const janes = all.filter((r) => r.name === 'Jane Doe');
      expect(janes).toHaveLength(2);
      expect(janes.map((r) => r.email).sort()).toEqual([
        'jane1@example.com',
        'jane2@example.com',
      ]);
    });

    it('does not dedup against a non-open (decided) request', async () => {
      const first = await service.createAccessRequest({
        email: 'reopen@example.com',
      });
      await service.declineAccessRequest(first.id as string);

      const second = await service.createAccessRequest({
        email: 'reopen@example.com',
      });

      expect(second.id).not.toBe(first.id);
      expect(second.status).toBe(AccessRequestStatus.REQUESTED);
      const all = await service.collection.findByEmail('reopen@example.com');
      expect(all).toHaveLength(2);
    });
  });

  describe('state machine', () => {
    it('approves REQUESTED → APPROVED and records the operator', async () => {
      const request = await service.createAccessRequest({
        email: 'approve@example.com',
      });
      const approved = await service.approveAccessRequest(
        request.id as string,
        {
          by: 'operator-1',
          note: 'looks legit',
        },
      );

      expect(approved.status).toBe(AccessRequestStatus.APPROVED);
      expect(approved.decidedBy).toBe('operator-1');
      expect(approved.note).toBe('looks legit');
      expect(approved.decidedAt).toBeInstanceOf(Date);
      expect(eventTypes()).toContain('access-request.approved');
    });

    it('approve is idempotent', async () => {
      const request = await service.createAccessRequest({
        email: 'idem-approve@example.com',
      });
      await service.approveAccessRequest(request.id as string);
      const again = await service.approveAccessRequest(request.id as string);
      expect(again.status).toBe(AccessRequestStatus.APPROVED);
      // Only one approved event (the second call is a no-op).
      expect(
        eventTypes().filter((t) => t === 'access-request.approved'),
      ).toHaveLength(1);
    });

    it('declines from REQUESTED and from APPROVED', async () => {
      const a = await service.createAccessRequest({ email: 'd1@example.com' });
      const declinedFromRequested = await service.declineAccessRequest(
        a.id as string,
        { by: 'op', reason: 'spam' },
      );
      expect(declinedFromRequested.status).toBe(AccessRequestStatus.DECLINED);
      expect(declinedFromRequested.note).toBe('spam');

      const b = await service.createAccessRequest({ email: 'd2@example.com' });
      await service.approveAccessRequest(b.id as string);
      const declinedFromApproved = await service.declineAccessRequest(
        b.id as string,
      );
      expect(declinedFromApproved.status).toBe(AccessRequestStatus.DECLINED);
    });

    it('cancels from REQUESTED', async () => {
      const request = await service.createAccessRequest({
        email: 'cancel@example.com',
      });
      const canceled = await service.cancelAccessRequest(request.id as string, {
        reason: 'changed mind',
      });
      expect(canceled.status).toBe(AccessRequestStatus.CANCELED);
      expect(canceled.note).toBe('changed mind');
      expect(eventTypes()).toContain('access-request.canceled');
    });

    it('throws on invalid transitions from a terminal state', async () => {
      const request = await service.createAccessRequest({
        email: 'terminal@example.com',
      });
      await service.declineAccessRequest(request.id as string);

      await expect(
        service.approveAccessRequest(request.id as string),
      ).rejects.toMatchObject({ code: 'INVALID_TRANSITION' });
      await expect(
        service.cancelAccessRequest(request.id as string),
      ).rejects.toMatchObject({ code: 'INVALID_TRANSITION' });
    });

    it('throws NOT_FOUND for an unknown id', async () => {
      await expect(
        service.approveAccessRequest('does-not-exist'),
      ).rejects.toMatchObject({ code: 'NOT_FOUND' });
    });
  });

  describe('operator reads', () => {
    it('lists with status, email, and source filters', async () => {
      const r1 = await service.createAccessRequest({
        email: 'list1@example.com',
        source: 'www',
      });
      await service.createAccessRequest({
        email: 'list2@example.com',
        source: 'sdk',
      });
      await service.approveAccessRequest(r1.id as string);

      const requested = await service.listAccessRequests({
        status: AccessRequestStatus.REQUESTED,
      });
      expect(requested.map((r) => r.email)).toEqual(['list2@example.com']);

      const bySource = await service.listAccessRequests({ source: 'www' });
      expect(bySource.map((r) => r.email)).toEqual(['list1@example.com']);

      const byEmail = await service.listAccessRequests({
        email: 'LIST2@example.com',
      });
      expect(byEmail).toHaveLength(1);

      const multi = await service.listAccessRequests({
        status: [AccessRequestStatus.REQUESTED, AccessRequestStatus.APPROVED],
      });
      expect(multi).toHaveLength(2);
    });

    it('gets a request by id', async () => {
      const created = await service.createAccessRequest({
        email: 'get@example.com',
      });
      const fetched = await service.getAccessRequest(created.id as string);
      expect(fetched?.id).toBe(created.id);
      expect(await service.getAccessRequest('nope')).toBeNull();
    });
  });

  describe('capability gating', () => {
    it('gates operator methods but leaves create public-safe', async () => {
      const calls: AccessRequestAuthorizationContext[] = [];
      let deny = false;
      const gated = await AccessRequestService.create({
        db,
        authorize: (ctx) => {
          calls.push(ctx);
          if (deny) throw new Error('forbidden');
        },
      });

      // create() never calls the authorizer.
      const request = await gated.createAccessRequest({
        email: 'gate@example.com',
      });
      expect(calls).toHaveLength(0);

      // read → access-requests:read
      await gated.listAccessRequests({ by: 'op' });
      expect(calls.at(-1)).toMatchObject({
        capability: ACCESS_REQUEST_CAPABILITIES.READ,
        by: 'op',
      });

      // manage → access-requests:manage
      await gated.approveAccessRequest(request.id as string, { by: 'op' });
      expect(calls.at(-1)).toMatchObject({
        capability: ACCESS_REQUEST_CAPABILITIES.MANAGE,
        by: 'op',
        accessRequestId: request.id,
      });

      // a throwing authorizer denies operator methods…
      deny = true;
      await expect(
        gated.declineAccessRequest(request.id as string),
      ).rejects.toThrow('forbidden');
      // …but create remains callable.
      await expect(
        gated.createAccessRequest({ email: 'still-open@example.com' }),
      ).resolves.toBeDefined();
    });
  });

  describe('events are best-effort', () => {
    it('swallows a throwing event handler so the transition still persists', async () => {
      const svc = await AccessRequestService.create({
        db,
        onEvent: () => {
          throw new Error('handler boom');
        },
      });
      const request = await svc.createAccessRequest({
        email: 'besteffort@example.com',
      });
      expect(request.status).toBe(AccessRequestStatus.REQUESTED);
      // The record is persisted despite the handler throwing.
      const fetched = await svc.getAccessRequest(request.id as string);
      expect(fetched).not.toBeNull();
    });
  });

  describe('graduation', () => {
    it('new-tenant path: creates user + tenant + owner membership', async () => {
      const request = await service.createAccessRequest({
        email: 'newtenant@example.com',
        name: 'New Tenant Owner',
      });
      await service.approveAccessRequest(request.id as string, { by: 'op' });

      const result = await service.graduateAccessRequest(request.id as string, {
        by: 'op',
        tenant: { create: { name: 'Acme Inc' } },
      });

      expect(result.created).toBe(true);
      expect(result.user.email).toBe('newtenant@example.com');
      expect(result.user.status).toBe(UserStatus.ACTIVE);
      expect(result.tenant?.name).toBe('Acme Inc');
      expect(result.membership).toBeDefined();

      const ownerRole = await roles.findBySlug(DEFAULT_ROLE_SLUGS.OWNER);
      expect(result.membership?.roleId).toBe(ownerRole?.id);
      expect(result.membership?.status).toBe(MembershipStatus.ACTIVE);

      expect(result.accessRequest.status).toBe(AccessRequestStatus.GRADUATED);
      expect(result.accessRequest.resultingUserId).toBe(result.user.id);
      expect(eventTypes()).toContain('access-request.graduated');

      // No duplicate user.
      const allUsers = await users.findByEmail('newtenant@example.com');
      expect(allUsers).not.toBeNull();
    });

    it('existing-tenant path: enrolls the user with the requested role', async () => {
      const tenant = await tenants.create({ name: 'Existing Org' });
      await tenant.save();

      const request = await service.createAccessRequest({
        email: 'existing@example.com',
      });
      await service.approveAccessRequest(request.id as string);

      const result = await service.graduateAccessRequest(request.id as string, {
        tenant: {
          tenantId: tenant.id as string,
          role: DEFAULT_ROLE_SLUGS.ADMIN,
        },
      });

      expect(result.tenant?.id).toBe(tenant.id);
      const adminRole = await roles.findBySlug(DEFAULT_ROLE_SLUGS.ADMIN);
      expect(result.membership?.roleId).toBe(adminRole?.id);
      expect(result.membership?.tenantId).toBe(tenant.id);
    });

    it('existing-tenant path defaults to the member role', async () => {
      const tenant = await tenants.create({ name: 'Default Role Org' });
      await tenant.save();

      const request = await service.createAccessRequest({
        email: 'defaultrole@example.com',
      });
      await service.approveAccessRequest(request.id as string);
      const result = await service.graduateAccessRequest(request.id as string, {
        tenant: { tenantId: tenant.id as string },
      });

      const memberRole = await roles.findBySlug(DEFAULT_ROLE_SLUGS.MEMBER);
      expect(result.membership?.roleId).toBe(memberRole?.id);
    });

    it('no-tenant path: user only, no membership', async () => {
      const request = await service.createAccessRequest({
        email: 'notenant@example.com',
      });
      await service.approveAccessRequest(request.id as string);

      const result = await service.graduateAccessRequest(request.id as string, {
        tenant: 'none',
      });

      expect(result.user.email).toBe('notenant@example.com');
      expect(result.membership).toBeUndefined();
      expect(result.tenant).toBeUndefined();

      const userMemberships = await memberships.findByUser(
        result.user.id as string,
      );
      expect(userMemberships).toHaveLength(0);
    });

    it('defaults to the no-tenant path when no tenant option is given', async () => {
      const request = await service.createAccessRequest({
        email: 'implicitnone@example.com',
      });
      await service.approveAccessRequest(request.id as string);
      const result = await service.graduateAccessRequest(request.id as string);
      expect(result.membership).toBeUndefined();
      expect(result.tenant).toBeUndefined();
    });

    it('is idempotent: a second graduate returns the same user without duplicating', async () => {
      const request = await service.createAccessRequest({
        email: 'idem-grad@example.com',
      });
      await service.approveAccessRequest(request.id as string);

      const first = await service.graduateAccessRequest(request.id as string, {
        tenant: 'none',
      });
      const second = await service.graduateAccessRequest(request.id as string, {
        tenant: 'none',
      });

      expect(second.user.id).toBe(first.user.id);
      expect(second.created).toBe(false);
      // Only one graduated event (the second call short-circuits).
      expect(
        eventTypes().filter((t) => t === 'access-request.graduated'),
      ).toHaveLength(1);
    });

    it('idempotent re-graduation returns the existing membership for an existing tenant', async () => {
      const tenant = await tenants.create({ name: 'Idem Tenant' });
      await tenant.save();
      const request = await service.createAccessRequest({
        email: 'idem-tenant@example.com',
      });
      await service.approveAccessRequest(request.id as string);

      const first = await service.graduateAccessRequest(request.id as string, {
        tenant: { tenantId: tenant.id as string },
      });
      const second = await service.graduateAccessRequest(request.id as string, {
        tenant: { tenantId: tenant.id as string },
      });

      expect(second.membership?.id).toBe(first.membership?.id);
      const all = await memberships.findByUserAndTenant(
        first.user.id as string,
        tenant.id as string,
      );
      expect(all).not.toBeNull();
    });

    it('links an existing user by email instead of creating a duplicate', async () => {
      const existing = await users.create({
        email: 'preexisting@example.com',
        status: UserStatus.PENDING,
      });

      const request = await service.createAccessRequest({
        email: 'preexisting@example.com',
      });
      await service.approveAccessRequest(request.id as string);

      const result = await service.graduateAccessRequest(request.id as string, {
        tenant: 'none',
        activate: UserStatus.ACTIVE,
      });

      expect(result.created).toBe(false);
      expect(result.user.id).toBe(existing.id);
      expect(result.user.status).toBe(UserStatus.ACTIVE);
    });

    it('does not silently change an existing linked user status without explicit activate', async () => {
      const existing = await users.create({
        email: 'suspended@example.com',
        status: UserStatus.SUSPENDED,
      });

      const request = await service.createAccessRequest({
        email: 'suspended@example.com',
      });
      await service.approveAccessRequest(request.id as string);

      // No `activate` passed → the existing suspended account is left untouched.
      const result = await service.graduateAccessRequest(request.id as string, {
        tenant: 'none',
      });

      expect(result.created).toBe(false);
      expect(result.user.id).toBe(existing.id);
      expect(result.user.status).toBe(UserStatus.SUSPENDED);
    });

    it('requires approval before graduation unless allowFromRequested is set', async () => {
      const request = await service.createAccessRequest({
        email: 'fromrequested@example.com',
      });

      await expect(
        service.graduateAccessRequest(request.id as string, { tenant: 'none' }),
      ).rejects.toMatchObject({ code: 'INVALID_TRANSITION' });

      const result = await service.graduateAccessRequest(request.id as string, {
        tenant: 'none',
        allowFromRequested: true,
      });
      expect(result.user.email).toBe('fromrequested@example.com');
      expect(result.accessRequest.status).toBe(AccessRequestStatus.GRADUATED);
    });

    it('throws when graduating a declined request', async () => {
      const request = await service.createAccessRequest({
        email: 'declined-grad@example.com',
      });
      await service.declineAccessRequest(request.id as string);
      await expect(
        service.graduateAccessRequest(request.id as string, {
          tenant: 'none',
          allowFromRequested: true,
        }),
      ).rejects.toMatchObject({ code: 'INVALID_TRANSITION' });
    });

    it('throws TENANT_NOT_FOUND for an unknown existing tenant', async () => {
      const request = await service.createAccessRequest({
        email: 'badtenant@example.com',
      });
      await service.approveAccessRequest(request.id as string);
      await expect(
        service.graduateAccessRequest(request.id as string, {
          tenant: { tenantId: 'no-such-tenant' },
        }),
      ).rejects.toMatchObject({ code: 'TENANT_NOT_FOUND' });
    });

    it('rejects an invalid role without leaving an orphan tenant or user', async () => {
      // codex review #1713: a bad role slug used to create the tenant first, then
      // throw ROLE_NOT_FOUND — orphaning the tenant (and the just-created user).
      // Tenant option is now validated before any write.
      const request = await service.createAccessRequest({
        email: 'badrole@example.com',
      });
      await service.approveAccessRequest(request.id as string);

      const tenantsBefore = (await tenants.findActive()).length;
      const usersBefore = await users.findByEmail('badrole@example.com');

      await expect(
        service.graduateAccessRequest(request.id as string, {
          tenant: {
            create: { name: 'Should Not Persist' },
            role: 'nonexistent',
          },
        }),
      ).rejects.toMatchObject({ code: 'ROLE_NOT_FOUND' });

      // No orphan tenant, no orphan user, and the request is still ungraduated.
      expect((await tenants.findActive()).length).toBe(tenantsBefore);
      expect(await tenants.findBySlug('should-not-persist')).toBeNull();
      expect(usersBefore).toBeNull();
      expect(await users.findByEmail('badrole@example.com')).toBeNull();
      const reloaded = await service.getAccessRequest(request.id as string);
      expect(reloaded?.status).toBe(AccessRequestStatus.APPROVED);
    });

    it('exposes AccessRequestError for instanceof checks', async () => {
      const error = await service
        .approveAccessRequest('missing')
        .catch((e) => e);
      expect(error).toBeInstanceOf(AccessRequestError);
    });
  });
});

const graduationDialects =
  process.env.TEST_DB_ADAPTER === 'postgres'
    ? (['postgres'] as const)
    : process.env.SMRT_TEST_PGLITE_MODULE
      ? (['pglite'] as const)
      : (['sqlite', 'duckdb'] as const);

describe.each(graduationDialects)('atomic keyed graduation (%s)', (type) => {
  let db: DatabaseInterface;
  let admin: DatabaseInterface | undefined;
  let schema: string | undefined;
  let service: AccessRequestService;
  let id: string;
  let events: AccessRequestEvent[];
  const key = 'host-operation-1';
  const tenant = { create: { name: 'Host workspace' } };

  beforeEach(async () => {
    if (type === 'postgres') {
      if (!process.env.DATABASE_URL)
        throw new Error('Explicit isolated DATABASE_URL required');
      admin = await getDatabase({
        type: 'postgres',
        url: process.env.DATABASE_URL,
        dbid: randomUUID(),
      });
      schema = `access_request_${randomUUID().replaceAll('-', '')}`;
      await admin.query(`CREATE SCHEMA "${schema}"`);
      const url = new URL(process.env.DATABASE_URL);
      url.searchParams.set('options', `-c search_path=${schema},public`);
      db = await getDatabase({
        type: 'postgres',
        url: url.toString(),
        dbid: randomUUID(),
      });
      await getTestDatabase({ db });
    } else {
      db = await getTestDatabase({
        type,
        // This fixture measures transaction affinity, not FK enforcement. DuckDB
        // cannot materialize the unrelated API-key cascading foreign key.
        omitForeignKeyConstraints: type === 'duckdb',
      });
    }
    await db.query(
      'CREATE TABLE test_graduation_receipts (request_id TEXT PRIMARY KEY, tenant_id TEXT NOT NULL)',
    );
    events = [];
    service = await AccessRequestService.create({
      db,
      onEvent: (event) => {
        events.push(event);
      },
    });
    const request = await service.createAccessRequest({
      email: 'atomic@example.com',
      context: { graduationReceipt: key },
    });
    id = request.id as string;
    await service.approveAccessRequest(id);
  });

  afterEach(async () => {
    await db?.close?.();
    if (admin && schema) await admin.query(`DROP SCHEMA "${schema}" CASCADE`);
    await admin?.close?.();
    admin = undefined;
    schema = undefined;
  });

  it('rolls back authority and host receipt, then resumes and replays the exact result', async () => {
    const writeReceipt = async (
      result: { tenant?: { id?: string | null } },
      tx: DatabaseInterface,
    ) => {
      await tx.query(
        'INSERT INTO test_graduation_receipts (request_id, tenant_id) VALUES (?, ?)',
        id,
        result.tenant?.id,
      );
    };
    await expect(
      service.graduateAccessRequest(id, {
        tenant,
        idempotencyKey: key,
        onGraduate: async (result, tx) => {
          await writeReceipt(result, tx);
          throw new Error('host failed');
        },
      }),
    ).rejects.toThrow('host failed');
    expect((await service.getAccessRequest(id))?.status).toBe(
      AccessRequestStatus.APPROVED,
    );
    expect((await service.getAccessRequest(id))?.graduationReceipt).toBeNull();
    expect(
      await (await UserCollection.create({ db })).findByEmail(
        'atomic@example.com',
      ),
    ).toBeNull();
    expect(
      await (await TenantCollection.create({ db })).findBySlug(
        'host-workspace',
      ),
    ).toBeNull();
    expect(
      await db.get('test_graduation_receipts', { request_id: id }),
    ).toBeNull();
    expect(
      events.filter(({ type }) => type === 'access-request.graduated'),
    ).toHaveLength(0);

    const first = await service.graduateAccessRequest(id, {
      tenant,
      idempotencyKey: key,
      onGraduate: writeReceipt,
    });
    const restarted = await AccessRequestService.create({ db });
    const replay = await restarted.graduateAccessRequest(id, {
      idempotencyKey: key,
      onGraduate: () => {
        throw new Error('unexpected replay');
      },
    });
    expect(replay.user.id).toBe(first.user.id);
    expect(replay.tenant?.id).toBe(first.tenant?.id);
    expect(replay.membership?.id).toBe(first.membership?.id);
    expect(replay.created).toBe(false);
    expect(
      await db.get('test_graduation_receipts', { request_id: id }),
    ).toMatchObject({ tenant_id: first.tenant?.id });
    expect(
      events.filter(({ type }) => type === 'access-request.graduated'),
    ).toHaveLength(1);
    await expect(
      restarted.graduateAccessRequest(id, { idempotencyKey: 'other' }),
    ).rejects.toMatchObject({ code: 'GRADUATION_CONFLICT' });
    // Returned objects use the live root executor, even after graduation exits.
    first.accessRequest.note = 'reviewed';
    await first.accessRequest.save();
  });

  it('serializes duplicate deliveries and authorizes replay', async () => {
    let callbacks = 0;
    const other = await AccessRequestService.create({ db });
    const options = {
      tenant,
      idempotencyKey: key,
      onGraduate: () => {
        callbacks++;
      },
    };
    const [first, second] = await Promise.all([
      service.graduateAccessRequest(id, options),
      other.graduateAccessRequest(id, options),
    ]);
    expect(callbacks).toBe(1);
    expect(first.tenant?.id).toBe(second.tenant?.id);
    expect(first.membership?.id).toBe(second.membership?.id);
    const denied = await AccessRequestService.create({
      db,
      authorize: () => {
        throw new Error('denied');
      },
    });
    await expect(denied.graduateAccessRequest(id, options)).rejects.toThrow(
      'denied',
    );
    expect(callbacks).toBe(1);
  });

  it('allows only one competing operation to graduate the request', async () => {
    const other = await AccessRequestService.create({ db });
    const callbacks: string[] = [];
    const outcomes = await Promise.allSettled([
      service.graduateAccessRequest(id, {
        tenant,
        idempotencyKey: key,
        onGraduate: () => {
          callbacks.push(key);
        },
      }),
      other.graduateAccessRequest(id, {
        tenant: { create: { name: 'Other workspace' } },
        idempotencyKey: 'other',
        onGraduate: () => {
          callbacks.push('other');
        },
      }),
    ]);
    expect(callbacks).toHaveLength(1);
    expect(
      outcomes.filter(({ status }) => status === 'fulfilled'),
    ).toHaveLength(1);
    expect(outcomes.find(({ status }) => status === 'rejected')).toMatchObject({
      reason: { code: 'GRADUATION_CONFLICT' },
    });
    const replay = await service.graduateAccessRequest(id, {
      idempotencyKey: callbacks[0],
    });
    expect(
      await (await MembershipCollection.create({ db })).findByUser(
        replay.user.id as string,
      ),
    ).toHaveLength(1);
  });

  it('fails closed for a missing graduation result and for a nested keyed operation', async () => {
    if (!db.transaction)
      throw new Error('Test requires a transactional executor');
    await db.transaction(async (tx) => {
      const nested = await AccessRequestService.create({ db: tx });
      await expect(
        nested.graduateAccessRequest(id, { idempotencyKey: key }),
      ).rejects.toMatchObject({ code: 'GRADUATION_CONFLICT' });
    });
    expect((await service.getAccessRequest(id))?.status).toBe(
      AccessRequestStatus.APPROVED,
    );
    const result = await service.graduateAccessRequest(id, {
      idempotencyKey: key,
      tenant,
    });
    // Simulate a missing historical result without exercising membership
    // revocation (a separate mutation contract).
    await db.query(
      'DELETE FROM memberships WHERE id = ?',
      result.membership?.id,
    );
    await expect(
      service.graduateAccessRequest(id, { idempotencyKey: key }),
    ).rejects.toMatchObject({ code: 'GRADUATION_CONFLICT' });
    expect(
      await (await MembershipCollection.create({ db })).findByUser(
        result.user.id as string,
      ),
    ).toHaveLength(0);
  });

  it.each([
    { field: 'userId', replay: false },
    { field: 'tenantId', replay: false },
    { field: 'userId', replay: true },
    { field: 'tenantId', replay: true },
  ] as const)('refuses a mismatched root membership $field (replay: $replay)', async ({
    field,
    replay,
  }) => {
    const onGraduate = vi.fn(
      async (result: GraduateAccessRequestResult, tx: DatabaseInterface) => {
        await tx.query(
          'INSERT INTO test_graduation_receipts (request_id, tenant_id) VALUES (?, ?)',
          id,
          result.tenant?.id,
        );
      },
    );
    const options = { tenant, idempotencyKey: key, onGraduate };
    if (replay) await service.graduateAccessRequest(id, options);
    const eventCount = events.length;

    // Inject only a synthetic association on the root readback. The
    // transaction, stored receipt, and real membership stay intact.
    const mismatchedId = randomUUID();
    let injected = false;
    const get = MembershipCollection.prototype.get;
    const rootRead = vi
      .spyOn(MembershipCollection.prototype, 'get')
      .mockImplementation(async function (this: MembershipCollection, ...args) {
        const membership = await get.apply(this, args);
        if (
          membership &&
          this.db === db &&
          !isDatabaseTransactionActive(this.db)
        ) {
          membership[field] = mismatchedId;
          injected = true;
        }
        return membership;
      });
    const outcome = await service
      .graduateAccessRequest(id, replay ? {} : options)
      .then(
        (value) => ({ value }),
        (error: unknown) => ({ error }),
      )
      .finally(() => rootRead.mockRestore());
    expect(injected).toBe(true);
    expect(outcome).toEqual({
      error: expect.objectContaining({
        code: 'GRADUATION_CONFLICT',
        message: 'Graduation result is no longer available.',
      }),
    });
    expect(JSON.stringify(outcome)).not.toContain(mismatchedId);
    expect(events).toHaveLength(eventCount);

    const stored = await service.getAccessRequest(id);
    expect(stored?.status).toBe(AccessRequestStatus.GRADUATED);
    const receipt = stored?.getGraduationReceipt();
    expect(receipt?.key).toBe(key);
    expect(
      await db.get('test_graduation_receipts', { request_id: id }),
    ).toMatchObject({ tenant_id: receipt?.tenantId });

    const result = await service.graduateAccessRequest(id, options);
    expect(result.created).toBe(false);
    expect(result.membership?.id).toBe(receipt?.membershipId);
    expect(result.membership?.tenantId).toBe(result.tenant?.id);
    expect(result.membership?.userId).toBe(result.user.id);
    expect(onGraduate).toHaveBeenCalledTimes(1);
    expect(events).toHaveLength(eventCount);
  });

  it('rejects invalid keys and does not claim a legacy graduation', async () => {
    await expect(
      service.graduateAccessRequest(id, { idempotencyKey: '' }),
    ).rejects.toMatchObject({ code: 'INVALID_IDEMPOTENCY_KEY' });
    await expect(
      service.graduateAccessRequest(id, { onGraduate: () => {} }),
    ).rejects.toMatchObject({ code: 'INVALID_IDEMPOTENCY_KEY' });
    await service.graduateAccessRequest(id);
    await expect(
      service.graduateAccessRequest(id, { idempotencyKey: key }),
    ).rejects.toMatchObject({ code: 'GRADUATION_CONFLICT' });
  });
});
