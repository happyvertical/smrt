import { randomUUID } from 'node:crypto';
import { getTestDatabase, ObjectRegistry } from '@happyvertical/smrt-core';
import { Person, ProfileTypeCollection } from '@happyvertical/smrt-profiles';
import {
  disableTenancy,
  enableTenancy,
  getCurrentTenant,
  getTenantId,
  isSuperAdminBypass,
  isSystemContext,
  withSystemContext,
  withTenant,
} from '@happyvertical/smrt-tenancy';
import { type DatabaseInterface, getDatabase } from '@happyvertical/sql';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { CredentialDelegationBindingCollection } from '../collections/CredentialDelegationBindingCollection.js';
import { CredentialIssuerAppointmentCollection } from '../collections/CredentialIssuerAppointmentCollection.js';
import { MembershipCollection } from '../collections/MembershipCollection.js';
import { ResourceGrantCollection } from '../collections/ResourceGrantCollection.js';
import { RoleCollection } from '../collections/RoleCollection.js';
import { TenantCollection } from '../collections/TenantCollection.js';
import { UserCollection } from '../collections/UserCollection.js';
import { CredentialDelegationBinding } from '../models/CredentialDelegationBinding.js';
import { CredentialIssuerAppointment } from '../models/CredentialIssuerAppointment.js';
import { CredentialDelegationService } from '../services/CredentialDelegationService.js';
import type {
  CredentialDelegationActor,
  CredentialDelegationBounds,
  CredentialDelegationCredential,
  CredentialDelegationPolicy,
} from '../services/credential-delegation-types.js';
import { ServicePrincipalService } from '../services/ServicePrincipalService.js';
import {
  getCurrentSessionPermissionContext,
  withPrincipalPermissionContext,
} from '../services/SessionPermissionContext.js';

describe('CredentialDelegationService (#5788)', () => {
  let db: DatabaseInterface;
  let admin: DatabaseInterface | undefined;
  let schema: string | undefined;
  let tenantId: string;
  let foreignTenantId: string;
  let human: CredentialDelegationActor;
  let issuer: CredentialDelegationActor;
  let child: CredentialDelegationActor;
  let authority: CredentialDelegationBounds;
  let parent: CredentialDelegationCredential;
  let childCredential: CredentialDelegationCredential;
  let auditFails: boolean;
  let ownerEligible: boolean;
  let resourceAllowed: boolean;
  let contextAllowed: boolean;
  let collectionResources: boolean;
  let tenancyEnabled: boolean;
  let expectedPrincipalId: string | undefined;
  let tenancyOnlyAuthentication: boolean;
  let assertPolicyContexts: boolean;
  let scopeSamples: {
    system: boolean;
    bypass: boolean;
    tenant: string | undefined;
  }[];
  const dimensions = [
    'projectIds',
    'portfolioIds',
    'repositoryIds',
    'workItemIds',
    'mailAccountIds',
  ];
  const ceiling = (): CredentialDelegationBounds => ({
    capabilities: ['read', 'write'],
    resources: Object.fromEntries(dimensions.map((key) => [key, ['a', 'b']])),
    expiresAt: new Date(Date.now() + 86400000).toISOString(),
    maxLeaseSeconds: 3600,
  });
  const requested = (): CredentialDelegationBounds => ({
    ...structuredClone(authority),
    capabilities: ['read'],
    maxLeaseSeconds: 300,
    expiresAt: new Date(Date.now() + 3600000).toISOString(),
    resources: Object.fromEntries(dimensions.map((key) => [key, ['a']])),
  });
  beforeEach(async () => {
    if (process.env.TEST_DB_ADAPTER === 'postgres') {
      if (!process.env.DATABASE_URL)
        throw new Error('Explicit isolated DATABASE_URL required');
      admin = await getDatabase({
        type: 'postgres',
        url: process.env.DATABASE_URL,
        dbid: randomUUID(),
      });
      schema = `delegation_${randomUUID().replaceAll('-', '')}`;
      await admin.query(`CREATE SCHEMA "${schema}"`);
      const url = new URL(process.env.DATABASE_URL);
      url.searchParams.set('options', `-c search_path=${schema},public`);
      db = await getDatabase({
        type: 'postgres',
        url: url.toString(),
        dbid: randomUUID(),
      });
      await getTestDatabase({ db });
    } else
      db = await getTestDatabase(
        process.env.SMRT_DELEGATION_DIALECT === 'duckdb'
          ? { type: 'duckdb', url: ':memory:', omitForeignKeyConstraints: true }
          : process.env.SMRT_TEST_PGLITE
            ? { type: 'pglite' }
            : {},
      );
    tenancyOnlyAuthentication = false;
    expectedPrincipalId = undefined;
    tenancyEnabled = false;
    collectionResources = false;
    assertPolicyContexts = true;
    scopeSamples = [];
    auditFails = false;
    ownerEligible = true;
    resourceAllowed = true;
    contextAllowed = true;
    tenantId = (
      await (
        await TenantCollection.create({ db })
      ).create({ name: 'Delegation', slug: randomUUID() })
    ).id as string;
    foreignTenantId = (
      await (
        await TenantCollection.create({ db })
      ).create({ name: 'Foreign', slug: randomUUID() })
    ).id as string;
    await (await RoleCollection.create({ db })).seedSystemRoles({
      seedPermissions: false,
    });
    const type = await withSystemContext(async () =>
      (await ProfileTypeCollection.create({ db })).getOrCreateGlobalBySlug(
        'person',
        { name: 'Person' },
      ),
    );
    const email = `${randomUUID()}@example.com`;
    const person = new Person({
      db,
      tenantId: null,
      typeId: type.id as string,
      name: 'Owner',
      email,
      slug: randomUUID(),
    });
    await person.initialize();
    await person.save();
    const user = await (await UserCollection.create({ db })).create({
      email,
      profileId: person.id as string,
    });
    human = {
      kind: 'human',
      tenantId,
      userId: user.id as string,
      profileId: person.id as string,
      credentialId: null,
    };
    const ownerRole = await (await RoleCollection.create({ db })).get({
      slug: 'owner',
      isSystem: true,
    });
    await (await MembershipCollection.create({ db })).create({
      tenantId,
      userId: human.userId,
      roleId: ownerRole?.id as string,
    });
    const principals = await ServicePrincipalService.create({
      db,
      transaction: 'caller',
    });
    const issuerUser = await principals.createServicePrincipal({
      tenantId,
      key: 'issuer',
      roleSlug: 'member',
    });
    const childUser = await principals.createServicePrincipal({
      tenantId,
      key: 'child',
      roleSlug: 'member',
    });
    issuer = {
      kind: 'service',
      tenantId,
      userId: issuerUser.userId,
      profileId: issuerUser.profileId,
      credentialId: 'host:parent',
    };
    child = {
      kind: 'service',
      tenantId,
      userId: childUser.userId,
      profileId: childUser.profileId,
      credentialId: 'host:child',
    };
    authority = ceiling();
    parent = {
      id: issuer.credentialId as string,
      tenantId,
      userId: issuer.userId,
      profileId: issuer.profileId,
      kind: 'service',
      issuer: true,
      state: 'issued',
      custodyPolicyId: 'signed-policy-v1',
      bounds: structuredClone(authority),
    };
    childCredential = {
      id: child.credentialId as string,
      tenantId,
      userId: child.userId,
      profileId: child.profileId,
      kind: 'service',
      issuer: false,
      state: 'issued',
      custodyPolicyId: parent.custodyPolicyId,
      bounds: requested(),
    };
    await db.query(
      'CREATE TABLE delegation_test_credentials (id TEXT PRIMARY KEY, payload TEXT NOT NULL)',
    );
    await db.query(
      'CREATE TABLE delegation_test_audit (id TEXT PRIMARY KEY, payload TEXT NOT NULL)',
    );
    await store(db, parent);
  });
  afterEach(async () => {
    vi.restoreAllMocks();
    if (tenancyEnabled) disableTenancy();
    await db?.close?.();
    if (admin && schema) {
      await admin.query(`DROP SCHEMA "${schema}" CASCADE`);
      await admin.close?.();
    }
    admin = undefined;
    schema = undefined;
  });
  async function store(
    tx: DatabaseInterface,
    credential: CredentialDelegationCredential,
  ) {
    const old = await tx.query(
      'SELECT id FROM delegation_test_credentials WHERE id = ?',
      credential.id,
    );
    if (old.rows.length)
      await tx.query(
        'UPDATE delegation_test_credentials SET payload = ? WHERE id = ?',
        JSON.stringify(credential),
        credential.id,
      );
    else
      await tx.query(
        'INSERT INTO delegation_test_credentials (id, payload) VALUES (?, ?)',
        credential.id,
        JSON.stringify(credential),
      );
  }
  function policy(
    tx: DatabaseInterface,
    actor: CredentialDelegationActor | null,
  ): CredentialDelegationPolicy {
    function assertPolicyScope(executor: DatabaseInterface) {
      expect(executor).toBe(tx);
      const sample = {
        system: isSystemContext(),
        bypass: isSuperAdminBypass(),
        tenant: getTenantId(),
      };
      scopeSamples.push(sample);
      if (expectedPrincipalId) {
        expect(getCurrentSessionPermissionContext()?.userId).toBe(
          expectedPrincipalId,
        );
        expect(getCurrentSessionPermissionContext()?.permissions).toEqual([
          'read',
        ]);
        expect(getCurrentTenant()?.userId).toBe(expectedPrincipalId);
        expect([...getCurrentTenant()!.permissions]).toEqual(['read']);
      }
      if (assertPolicyContexts) {
        expect(sample.system).toBe(false);
        expect(sample.bypass).toBe(false);
      }
    }
    return {
      version: '1',
      resourceDimensions: dimensions,
      delegableCapabilities: ['read', 'write'],
      authenticate: async (executor) => {
        assertPolicyScope(executor);
        if (tenancyOnlyAuthentication) {
          const actual = getCurrentTenant();
          return actual?.userId && actor
            ? { ...actor, userId: actual.userId }
            : null;
        }
        return actor;
      },
      isHumanOwner: async ({ db: executor, actor: owner }) => {
        assertPolicyScope(executor);
        const { rows } = await executor.query(
          'SELECT m.id FROM memberships m JOIN roles r ON r.id = m.role_id WHERE m.tenant_id = ? AND m.user_id = ? AND m.status = ? AND r.slug = ?',
          owner.tenantId,
          owner.userId,
          'active',
          'owner',
        );
        return ownerEligible && rows.length === 1;
      },
      resolveCredential: async ({ db: executor, credentialId, lock }) => {
        assertPolicyScope(executor);
        expect(lock).toBe(true);
        await executor.query(
          'UPDATE delegation_test_credentials SET id = id WHERE id = ?',
          credentialId,
        );
        const { rows } = await executor.query(
          'SELECT payload FROM delegation_test_credentials WHERE id = ?',
          credentialId,
        );
        return rows[0] ? JSON.parse(rows[0].payload) : null;
      },
      resolveIssuerBounds: async ({ db: executor }) => {
        assertPolicyScope(executor);
        return structuredClone(authority);
      },
      validateResources: async ({ db: executor, tenantId: tenant, bounds }) => {
        assertPolicyScope(executor);
        if (collectionResources) {
          const resources = await ResourceGrantCollection.create({
            db: executor,
          });
          for (const id of bounds.resources.projectIds ?? [])
            if (!(await resources.get({ id }, { cache: false }))) return false;
          return resourceAllowed && tenant === tenantId;
        }
        return (
          resourceAllowed &&
          tenant === tenantId &&
          Object.values(bounds.resources).every(
            (ids) => ids === null || ids.every((id) => ['a', 'b'].includes(id)),
          )
        );
      },
      authorizeContext: async ({ db: executor }) => {
        assertPolicyScope(executor);
        if (
          tenancyOnlyAuthentication &&
          !getCurrentTenant()?.permissions.has('read')
        )
          return false;
        return contextAllowed;
      },
      audit: async ({ db: executor, event }) => {
        assertPolicyScope(executor);
        expect(Object.isFrozen(event.actor)).toBe(true);
        await executor.query(
          'INSERT INTO delegation_test_audit (id,payload) VALUES (?,?)',
          randomUUID(),
          JSON.stringify(event),
        );
        if (auditFails) throw new Error('Audit failure');
      },
    };
  }
  function run<T>(
    fn: (
      service: CredentialDelegationService,
      tx: DatabaseInterface,
    ) => Promise<T>,
    actor: CredentialDelegationActor | null = human,
  ) {
    return db.transaction(async (tx) =>
      fn(
        await CredentialDelegationService.create({
          db: tx,
          transaction: 'caller',
          policy: policy(tx, actor),
        }),
        tx,
      ),
    );
  }
  const appointmentInput = () => ({
    humanActor: human,
    tenantId,
    issuerUserId: issuer.userId,
    bounds: structuredClone(authority),
    custodyPolicyId: parent.custodyPolicyId,
    idempotencyKey: 'appointment-key',
  });
  const appoint = () => run((service) => service.appoint(appointmentInput()));
  const bindingInput = (appointmentId: string) => ({
    authenticatedIssuer: issuer,
    appointmentId,
    parentCredentialId: parent.id,
    childCredentialId: childCredential.id,
    requestedBounds: structuredClone(childCredential.bounds),
    idempotencyKey: 'binding-key',
  });
  async function bind(appointmentId: string) {
    return run(async (service, tx) => {
      await store(tx, childCredential);
      return service.bindChild(bindingInput(appointmentId));
    }, issuer);
  }
  const validate = () =>
    run(
      (service) =>
        service.validateBinding({
          childCredentialId: childCredential.id,
          authenticatedChild: child,
        }),
      child,
    );

  it('creates/replays immutable owner appointment and child with distinct actor/provenance on exact executor', async () => {
    const first = await appoint();
    expect(await appoint()).toEqual(first);
    expect(Object.isFrozen(first.bounds.resources)).toBe(true);
    const bound = await withTenant({ tenantId: foreignTenantId }, () =>
      bind(first.id),
    );
    expect(bound).toMatchObject({
      issuerUserId: issuer.userId,
      childUserId: child.userId,
      executionCredentialId: parent.id,
      approvingHumanUserId: human.userId,
      approvingHumanProfileId: human.profileId,
    });
    expect(await bind(first.id)).toEqual(bound);
    expect(await validate()).toEqual(bound);
    expect(
      (await db.query('SELECT id FROM delegation_test_audit')).rows,
    ).toHaveLength(2);
  });
  it('requires current authenticated human owner, exact tenant/profile, active human and active issuer', async () => {
    await expect(
      run((s) => s.appoint(appointmentInput()), null),
    ).rejects.toMatchObject({ status: 403 });
    await expect(
      run((s) => s.appoint(appointmentInput()), issuer),
    ).rejects.toMatchObject({ status: 403 });
    await expect(
      run((s) =>
        s.appoint({
          ...appointmentInput(),
          humanActor: { ...human, profileId: randomUUID() },
        }),
      ),
    ).rejects.toMatchObject({ status: 403 });
    ownerEligible = false;
    await expect(appoint()).rejects.toMatchObject({ status: 403 });
    ownerEligible = true;
    await db.query(
      'UPDATE users SET status = ? WHERE id = ?',
      'suspended',
      human.userId,
    );
    await expect(appoint()).rejects.toMatchObject({ status: 403 });
    await db.query(
      'UPDATE users SET status = ? WHERE id = ?',
      'active',
      human.userId,
    );
    await expect(
      run((s) =>
        s.appoint({ ...appointmentInput(), tenantId: foreignTenantId }),
      ),
    ).rejects.toMatchObject({ status: 403 });
    await (
      await ServicePrincipalService.create({ db, transaction: 'caller' })
    ).retireServicePrincipal({ tenantId, userId: issuer.userId });
    await expect(appoint()).rejects.toMatchObject({ status: 403 });
  });
  it.each(
    dimensions,
  )('attenuates %s: subset, finite/null, empty, tenant ownership and explicit dimensions', async (dimension) => {
    const a = await appoint();
    childCredential.bounds.resources[dimension] = ['b'];
    expect(await bind(a.id)).toBeDefined();
    // Each new issuance is independent; an identical retry cannot change its ceilings.
    childCredential.id = `child:${dimension}:wide`;
    childCredential.bounds.resources[dimension] = null;
    await expect(bind(a.id)).rejects.toThrow(/ceiling/u);
    childCredential.bounds.resources[dimension] = ['foreign'];
    await expect(bind(a.id)).rejects.toThrow();
    childCredential.bounds.resources[dimension] = [];
    await expect(bind(a.id)).rejects.toThrow(/replay/u);
    const input = bindingInput(a.id);
    delete input.requestedBounds.resources[dimension];
    await expect(run((s) => s.bindChild(input), issuer)).rejects.toThrow(
      /explicit/u,
    );
  });
  it('supports explicit workspace bounds and empty resources without widening finite parents', async () => {
    authority.resources = Object.fromEntries(dimensions.map((k) => [k, null]));
    parent.bounds = structuredClone(authority);
    await store(db, parent);
    childCredential.bounds.resources = Object.fromEntries(
      dimensions.map((k) => [k, []]),
    );
    const a = await appoint();
    const b = await bind(a.id);
    expect(b.bounds.resources.projectIds).toEqual([]);
    childCredential.id = 'host:second';
    childCredential.bounds.resources.projectIds = null;
    await expect(
      run(async (s, tx) => {
        await store(tx, childCredential);
        return s.bindChild({ ...bindingInput(a.id), idempotencyKey: 'second' });
      }, issuer),
    ).resolves.toMatchObject({ bounds: { resources: { projectIds: null } } });
  });
  it('preserves traditional Tenancy identity and grants across concurrent and nested callback scopes', async () => {
    tenancyOnlyAuthentication = true;
    expect(getCurrentSessionPermissionContext()).toBeUndefined();
    const callerUsers = new Map();
    for (const actor of [human, issuer, child])
      callerUsers.set(
        actor.userId,
        await (await UserCollection.create({ db })).get({ id: actor.userId }),
      );
    const asCaller = async <T>(
      actor: CredentialDelegationActor,
      fn: () => Promise<T>,
      permissions = ['read'],
    ) => {
      const user = callerUsers.get(actor.userId);
      return withTenant(
        {
          tenantId: actor.tenantId,
          userId: actor.userId,
          user,
          permissions: new Set(permissions),
        },
        fn,
      );
    };
    const a = await asCaller(human, appoint);
    await asCaller(issuer, () => bind(a.id));
    expect(await asCaller(child, validate)).toMatchObject({
      childUserId: child.userId,
      approvingHumanUserId: human.userId,
    });
    await db.transaction(async (tx) => {
      const adapter = policy(tx, issuer);
      const ordinary = adapter.authorizeContext;
      const seen: string[][] = [];
      let shared: CredentialDelegationService;
      adapter.authorizeContext = async (input) => {
        const before = getCurrentTenant();
        const grants = [...before!.permissions].sort();
        expect(before?.userId).toBe(issuer.userId);
        expect((before?.user as { id?: string })?.id).toBe(issuer.userId);
        // Reenter the SAME service under a foreign ambient identity. It must
        // not leak into its authenticated operation, or corrupt the outer call.
        await withTenant(
          {
            tenantId: foreignTenantId,
            userId: human.userId,
            permissions: new Set(['foreign-grant']),
            superAdminBypass: true,
          },
          async () => {
            await expect(
              shared.validateIssuer({
                appointmentId: a.id,
                authenticatedIssuer: issuer,
                parentCredentialId: parent.id,
              }),
            ).rejects.toThrow();
          },
        );
        await Promise.resolve();
        expect(getCurrentTenant()).toBe(before);
        expect([...getCurrentTenant()!.permissions].sort()).toEqual(grants);
        seen.push(grants);
        return ordinary(input);
      };
      shared = await CredentialDelegationService.create({
        db: tx,
        transaction: 'caller',
        policy: adapter,
      });
      await Promise.all([
        asCaller(
          issuer,
          () =>
            shared.validateIssuer({
              appointmentId: a.id,
              authenticatedIssuer: issuer,
              parentCredentialId: parent.id,
            }),
          ['read'],
        ),
        asCaller(
          issuer,
          () =>
            shared.validateIssuer({
              appointmentId: a.id,
              authenticatedIssuer: issuer,
              parentCredentialId: parent.id,
            }),
          ['read', 'write'],
        ),
      ]);
      expect(seen).toContainEqual(['read']);
      expect(seen).toContainEqual(['read', 'write']);
      expect(seen).toHaveLength(2);
    });
    expect(getCurrentSessionPermissionContext()).toBeUndefined();
    expect(getCurrentTenant()).toBeUndefined();
  });
  it('replays identical valid bindings after the creation lease horizon while retaining fresh denials', async () => {
    const now = Date.now();
    childCredential.bounds.expiresAt = new Date(now + 600000).toISOString();
    childCredential.bounds.maxLeaseSeconds = 300;
    const a = await appoint();
    const original = await bind(a.id);
    const clock = vi.spyOn(Date, 'now').mockReturnValue(now + 360000);
    try {
      await expect(bind(a.id)).resolves.toEqual(original);
      // A NEW child still cannot start with a five-minute lease and four minutes left.
      const originalId = childCredential.id;
      childCredential.id = 'host:late-new-child';
      await expect(
        run(async (s, tx) => {
          await store(tx, childCredential);
          return s.bindChild({
            ...bindingInput(a.id),
            idempotencyKey: 'late-new',
          });
        }, issuer),
      ).rejects.toThrow(/lease/u);
      childCredential.id = originalId;
      childCredential.bounds.maxLeaseSeconds = 200;
      await expect(bind(a.id)).rejects.toMatchObject({ status: 409 });
      childCredential.bounds.maxLeaseSeconds = 300;
      parent.state = 'revoked';
      await store(db, parent);
      await expect(bind(a.id)).rejects.toThrow(/parent/u);
      parent.state = 'issued';
      await store(db, parent);
      clock.mockReturnValue(now + 600001);
      await expect(bind(a.id)).rejects.toThrow(/expiry/u);
    } finally {
      clock.mockRestore();
    }
  });
  it('keeps host policy callbacks tenant-scoped and restores inherited system context after foreign resource denial', async () => {
    // Use a real required-tenant collection, not an explicit raw-SQL tenant test.
    const grants = await ResourceGrantCollection.create({ db });
    const own = await withSystemContext(() =>
      grants.create({
        tenantId,
        userId: human.userId,
        resourceType: 'project',
        resourceId: 'own',
        permission: 'read',
      }),
    );
    const foreign = await withSystemContext(() =>
      grants.create({
        tenantId: foreignTenantId,
        userId: human.userId,
        resourceType: 'project',
        resourceId: 'foreign',
        permission: 'read',
      }),
    );
    authority.resources.projectIds = null;
    parent.bounds.resources.projectIds = null;
    await store(db, parent);
    // Collect assertions after the actual foreign get: this independently proves
    // the old implementation could mint a foreign-resource binding.
    assertPolicyContexts = false;
    const a = await appoint();
    collectionResources = true;
    enableTenancy();
    tenancyEnabled = true;
    childCredential.bounds.resources.projectIds = [own.id as string];
    await withPrincipalPermissionContext(
      {
        db,
        tenantId,
        userId: issuer.userId,
        permissions: ['read'],
        postgresRls: false,
      },
      async () => {
        expectedPrincipalId = issuer.userId;
        await withTenant(
          {
            tenantId: foreignTenantId,
            userId: human.userId,
            permissions: new Set(['foreign-grant']),
            superAdminBypass: true,
          },
          async () => {
            await withSystemContext(async () => {
              expect(isSystemContext()).toBe(true);
              await bind(a.id);
              childCredential.id = 'host:foreign-resource-child';
              childCredential.bounds.resources.projectIds = [
                foreign.id as string,
              ];
              await expect(
                run(async (s, tx) => {
                  await store(tx, childCredential);
                  return s.bindChild({
                    ...bindingInput(a.id),
                    idempotencyKey: 'foreign-resource-child',
                  });
                }, issuer),
              ).rejects.toThrow();
              expect(isSystemContext()).toBe(true);
            });
            expect(getTenantId()).toBe(foreignTenantId);
            expect(isSuperAdminBypass()).toBe(true);
          },
        );
        expectedPrincipalId = undefined;
      },
    );
    expect(scopeSamples.length).toBeGreaterThan(0);
    expect(
      scopeSamples.every(
        (sample) =>
          !sample.system && !sample.bypass && sample.tenant === tenantId,
      ),
    ).toBe(true);
  });
  it('validates the root without a child, keeping root workspace approval separate from finite child ceilings', async () => {
    // Host root credential has its own explicit workspace approval; appointment
    // only permits children in project a. No fake parent binding or human role.
    parent.bounds.resources = Object.fromEntries(
      dimensions.map((key) => [key, null]),
    );
    authority.resources = Object.fromEntries(
      dimensions.map((key) => [key, null]),
    );
    await store(db, parent);
    const a = await run((s) =>
      s.appoint({
        ...appointmentInput(),
        bounds: {
          ...structuredClone(authority),
          resources: Object.fromEntries(dimensions.map((key) => [key, ['a']])),
        },
      }),
    );
    const proof = await run(
      (s) =>
        s.validateIssuer({
          appointmentId: a.id,
          authenticatedIssuer: issuer,
          parentCredentialId: parent.id,
        }),
      issuer,
    );
    expect(proof.parentBounds.resources.projectIds).toBeNull();
    expect(proof.issuerBounds.resources.projectIds).toBeNull();
    expect(proof.appointment.bounds.resources.projectIds).toEqual(['a']);
    expect(proof.issuer.userId).toBe(issuer.userId);
    expect(proof.appointment.approvingHumanUserId).toBe(human.userId);
    expect(Object.isFrozen(proof)).toBe(true);
    expect(
      await (await CredentialDelegationBindingCollection.create({ db })).list(),
    ).toHaveLength(0);
    childCredential.bounds.resources.projectIds = ['b'];
    await expect(bind(a.id)).rejects.toThrow(/ceiling/u);
    ownerEligible = false;
    await expect(
      run(
        (s) =>
          s.validateIssuer({
            appointmentId: a.id,
            authenticatedIssuer: issuer,
            parentCredentialId: parent.id,
          }),
        issuer,
      ),
    ).rejects.toThrow(/owner/u);
  });
  it('denies unknown fields/capabilities, malformed time/lease, expiry and capability widening', async () => {
    await expect(
      run((s) =>
        s.appoint({ ...appointmentInput(), extra: true } as Parameters<
          typeof s.appoint
        >[0]),
      ),
    ).rejects.toMatchObject({ status: 400 });
    const a = await appoint();
    for (const patch of [
      { capabilities: ['issuer'] },
      { capabilities: ['*'] },
      { resources: { ...childCredential.bounds.resources, unknownIds: [] } },
      { expiresAt: null },
      { expiresAt: 'yesterday' },
      { maxLeaseSeconds: 0 },
      { maxLeaseSeconds: 0.5 },
      { maxLeaseSeconds: Number.NaN },
      { maxLeaseSeconds: 7200 },
      { expiresAt: new Date(Date.now() + 172800000).toISOString() },
    ]) {
      const changed = {
        ...bindingInput(a.id),
        requestedBounds: { ...childCredential.bounds, ...patch },
      };
      await expect(run((s) => s.bindChild(changed), issuer)).rejects.toThrow();
    }
    parent.bounds.capabilities = ['write'];
    await store(db, parent);
    await expect(bind(a.id)).rejects.toThrow(/ceiling/u);
  });
  it('refuses owner/issuer/human/self targets, mismatched authentication, custody and issuer chaining', async () => {
    const a = await appoint();
    const impersonated = { ...issuer, profileId: human.profileId };
    await expect(
      run(
        (s) =>
          s.bindChild({
            ...bindingInput(a.id),
            authenticatedIssuer: impersonated,
          }),
        impersonated,
      ),
    ).rejects.toThrow(/profile/u);
    await expect(
      run((s) => s.bindChild(bindingInput(a.id)), child),
    ).rejects.toMatchObject({ status: 403 });
    for (const patch of [
      { kind: 'owner' as const },
      { issuer: true },
      { userId: issuer.userId, profileId: issuer.profileId },
      { userId: human.userId, profileId: human.profileId },
      { custodyPolicyId: 'other' },
    ]) {
      const original = structuredClone(childCredential);
      Object.assign(childCredential, patch);
      await expect(bind(a.id)).rejects.toMatchObject({ status: 403 });
      childCredential = original;
    }
    await expect(
      run(
        (s) =>
          s.bindChild({ ...bindingInput(a.id), childCredentialId: parent.id }),
        issuer,
      ),
    ).rejects.toThrow(/Self/u);
    await bind(a.id);
    const childAppointment = await run((s) =>
      s.appoint({
        ...appointmentInput(),
        issuerUserId: child.userId,
        idempotencyKey: 'child-appointment',
      }),
    );
    const original = structuredClone(childCredential);
    childCredential.issuer = true;
    await store(db, childCredential);
    await expect(
      run(
        (s) =>
          s.validateIssuer({
            appointmentId: childAppointment.id,
            authenticatedIssuer: child,
            parentCredentialId: child.credentialId as string,
          }),
        child,
      ),
    ).rejects.toThrow(/delegated/u);
    await expect(
      run(
        (s) =>
          s.bindChild({
            ...bindingInput(childAppointment.id),
            authenticatedIssuer: child,
            parentCredentialId: child.credentialId as string,
            childCredentialId: 'third',
          }),
        child,
      ),
    ).rejects.toThrow(/delegated/u);
    childCredential = original;
  });
  it('rolls back appointment, binding, host child and audit on sink or caller failure; replay changes deny', async () => {
    auditFails = true;
    await expect(appoint()).rejects.toThrow('Audit failure');
    expect(
      (
        await (
          await CredentialIssuerAppointmentCollection.create({ db })
        ).list()
      ).length,
    ).toBe(0);
    auditFails = false;
    const a = await appoint();
    auditFails = true;
    await expect(bind(a.id)).rejects.toThrow('Audit failure');
    expect(
      (
        await db.query(
          'SELECT id FROM delegation_test_credentials WHERE id = ?',
          childCredential.id,
        )
      ).rows,
    ).toHaveLength(0);
    expect(
      (
        await (
          await CredentialDelegationBindingCollection.create({ db })
        ).list()
      ).length,
    ).toBe(0);
    auditFails = false;
    await expect(
      run(async (s, tx) => {
        await store(tx, childCredential);
        await s.bindChild(bindingInput(a.id));
        throw new Error('Caller abort');
      }, issuer),
    ).rejects.toThrow('Caller abort');
    expect(
      (
        await db.query(
          'SELECT id FROM delegation_test_credentials WHERE id = ?',
          childCredential.id,
        )
      ).rows,
    ).toHaveLength(0);
    await bind(a.id);
    await expect(
      run((s) =>
        s.appoint({ ...appointmentInput(), custodyPolicyId: 'changed' }),
      ),
    ).rejects.toMatchObject({ status: 409 });
    await expect(
      run(
        (s) => s.bindChild({ ...bindingInput(a.id), idempotencyKey: 'other' }),
        issuer,
      ),
    ).rejects.toMatchObject({ status: 409 });
  });
  it.each([
    'parent-revoked',
    'parent-orphaned',
    'parent-expired',
    'child-pending',
    'child-revoked',
    'owner-loss',
    'owner-suspended',
    'issuer-retired',
    'tenant-inactive',
    'appointment-revoked',
    'context-deny',
    'resource-deny',
    'outage',
  ])('fresh validation fails closed on %s', async (failure) => {
    const a = await appoint();
    await bind(a.id);
    expect(await validate()).toBeDefined();
    if (failure === 'parent-revoked') parent.state = 'revoked';
    if (failure === 'parent-orphaned') parent.state = 'orphaned';
    if (failure === 'parent-expired')
      parent.bounds.expiresAt = new Date(0).toISOString();
    if (failure.startsWith('parent-')) await store(db, parent);
    if (failure === 'child-pending') childCredential.state = 'pending';
    if (failure === 'child-revoked') childCredential.state = 'revoked';
    if (failure.startsWith('child-')) await store(db, childCredential);
    if (failure === 'owner-loss') ownerEligible = false;
    if (failure === 'owner-suspended')
      await db.query(
        'UPDATE users SET status = ? WHERE id = ?',
        'suspended',
        human.userId,
      );
    if (failure === 'issuer-retired')
      await (
        await ServicePrincipalService.create({ db, transaction: 'caller' })
      ).retireServicePrincipal({ tenantId, userId: issuer.userId });
    if (failure === 'tenant-inactive')
      await db.query(
        'UPDATE tenants SET status = ? WHERE id = ?',
        'suspended',
        tenantId,
      );
    if (failure === 'appointment-revoked')
      await run((s) =>
        s.revokeAppointment({
          humanActor: human,
          appointmentId: a.id,
          reason: 'Owner withdrew',
        }),
      );
    if (failure === 'context-deny') contextAllowed = false;
    if (failure === 'resource-deny') resourceAllowed = false;
    if (failure === 'outage')
      await db.query('DROP TABLE delegation_test_credentials');
    await expect(validate()).rejects.toThrow();
    if (!failure.startsWith('child-'))
      await expect(
        run(
          (s) =>
            s.validateIssuer({
              appointmentId: a.id,
              authenticatedIssuer: issuer,
              parentCredentialId: parent.id,
            }),
          issuer,
        ),
      ).rejects.toThrow();
    else
      await expect(
        run(
          (s) =>
            s.validateIssuer({
              appointmentId: a.id,
              authenticatedIssuer: issuer,
              parentCredentialId: parent.id,
            }),
          issuer,
        ),
      ).resolves.toBeDefined();
    if (failure === 'appointment-revoked')
      await expect(bind(a.id)).rejects.toMatchObject({ status: 403 });
  });
  it('requires human owner to revoke and serializes tenant before credential resolution, with terminal replay', async () => {
    const a = await appoint();
    await expect(
      run(
        (s) =>
          s.revokeAppointment({
            humanActor: human,
            appointmentId: a.id,
            reason: 'x',
          }),
        issuer,
      ),
    ).rejects.toThrow();
    await run((s) =>
      s.revokeAppointment({
        humanActor: human,
        appointmentId: a.id,
        reason: 'x',
      }),
    );
    await run((s) =>
      s.revokeAppointment({
        humanActor: human,
        appointmentId: a.id,
        reason: 'x',
      }),
    );
    await expect(bind(a.id)).rejects.toMatchObject({ status: 403 });
  });
  it('rejects authority shrinkage, parent rotation, child tampering and stale clock revival', async () => {
    const a = await appoint();
    await bind(a.id);
    const original = structuredClone(authority);
    authority.resources.projectIds = [];
    await expect(validate()).rejects.toThrow(/ceiling/u);
    authority = original;
    childCredential.bounds.capabilities = ['write'];
    await store(db, childCredential);
    await expect(validate()).rejects.toThrow(/bounds/u);
    childCredential.bounds.capabilities = ['read'];
    await store(db, childCredential);
    // A future effective clock may deny earlier; a stale one cannot revive authority.
    await expect(
      run(
        (s) =>
          s.validateBinding({
            childCredentialId: childCredential.id,
            authenticatedChild: child,
            now: new Date(
              Date.parse(childCredential.bounds.expiresAt as string) - 1,
            ),
          }),
        child,
      ),
    ).resolves.toBeDefined();
    await expect(
      run(
        (s) =>
          s.validateBinding({
            childCredentialId: childCredential.id,
            authenticatedChild: child,
            now: new Date(
              Date.parse(childCredential.bounds.expiresAt as string) + 1,
            ),
          }),
        child,
      ),
    ).rejects.toThrow(/expiry/u);
    parent.id = 'host:rotated-parent';
    await store(db, parent);
    await db.query(
      'DELETE FROM delegation_test_credentials WHERE id = ?',
      issuer.credentialId,
    );
    await expect(validate()).rejects.toThrow(/unavailable/u);
  });
  it('has no generated write surface and no transaction creation in the service', () => {
    expect(CredentialIssuerAppointment).toBeDefined();
    expect(CredentialDelegationBinding).toBeDefined();
    for (const model of [
      'CredentialIssuerAppointment',
      'CredentialDelegationBinding',
    ]) {
      const registration = ObjectRegistry.getClassInPackage(
        '@happyvertical/smrt-users',
        model,
      );
      expect(registration?.config).toMatchObject({
        api: { include: [] },
        mcp: { include: [] },
        cli: false,
      });
    }
    expect(CredentialDelegationService.prototype).not.toHaveProperty(
      'updateAppointment',
    );
  });
  it('serializes issuance versus revocation and invalidates children without cleanup', async () => {
    const a = await appoint();
    const results = await Promise.allSettled([
      bind(a.id),
      run((s) =>
        s.revokeAppointment({
          humanActor: human,
          appointmentId: a.id,
          reason: 'Concurrent revoke',
        }),
      ),
    ]);
    // Embedded single-connection adapters may refuse a competing transaction.
    // Retry only after both transactions have settled/rolled back.
    expect(results.some((result) => result.status === 'fulfilled')).toBe(true);
    await run((s) =>
      s.revokeAppointment({
        humanActor: human,
        appointmentId: a.id,
        reason: 'Concurrent revoke',
      }),
    );
    await expect(bind(a.id)).rejects.toThrow();
    await expect(validate()).rejects.toThrow();
  });
  it('arbitrates concurrent idempotent issuance without duplicate binding/audit', async () => {
    const a = await appoint();
    const results = await Promise.allSettled([bind(a.id), bind(a.id)]);
    expect(results.some((result) => result.status === 'fulfilled')).toBe(true);
    await bind(a.id);
    expect(
      await (await CredentialDelegationBindingCollection.create({ db })).list(),
    ).toHaveLength(1);
    expect(
      (await db.query('SELECT id FROM delegation_test_audit')).rows,
    ).toHaveLength(2);
  });
});
