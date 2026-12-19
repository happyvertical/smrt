import { randomUUID } from 'node:crypto';
import {
  getChangesSince,
  getTestDatabase,
  ObjectRegistry,
} from '@happyvertical/smrt-core';
import {
  disableTenancy,
  enableTenancy,
  withTenant,
} from '@happyvertical/smrt-tenancy';
import type { DatabaseInterface } from '@happyvertical/sql';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { WorkItemClaimCollection } from '../claims/models.js';
import {
  assertWorkItemClaimAllowsMove,
  type WorkItemClaimsOptions,
  WorkItemClaimsService,
} from '../claims/service.js';
import { WorkItemCollection } from '../collections/WorkItems.js';
import {
  WorkItemEvent,
  WorkItemEventCollection,
} from '../models/WorkItemEvent.js';
import { WorkItemWorkflowService } from '../workflows/index.js';
import {
  seedWorkItemClaimFixture,
  workItemClaimFixtureClasses,
} from './work-item-claim-fixture.js';

type ClaimFixture = Awaited<ReturnType<typeof seedWorkItemClaimFixture>>;

it('fails closed on DuckDB because the required identity schema cannot migrate', async () => {
  const db = await getTestDatabase({ type: 'duckdb', classes: [] });
  try {
    await expect(
      getTestDatabase({
        db,
        type: 'duckdb',
        classes: workItemClaimFixtureClasses,
      }),
    ).rejects.toThrow(/group_members.group_id uses ON UPDATE CASCADE/);
    const authorize = vi.fn(() => true);
    expect(() => new WorkItemClaimsService({ db, authorize })).toThrow(
      /require the identity schema on SQLite or PostgreSQL/,
    );
    await expect(
      assertWorkItemClaimAllowsMove(db, {
        tenantId: randomUUID(),
        workItemId: randomUUID(),
        actorId: randomUUID(),
      }),
    ).rejects.toMatchObject({ code: 'unavailable' });
    expect(authorize).not.toHaveBeenCalled();
  } finally {
    await db.close?.();
  }
});

describe.each([
  'sqlite',
  'pglite',
] as const)('work item claims (%s)', (type) => {
  let db: DatabaseInterface;
  let fixture: ClaimFixture;
  let claims: WorkItemClaimsService;
  let authorize: ReturnType<typeof vi.fn<WorkItemClaimsOptions['authorize']>>;

  beforeEach(async () => {
    db = await getTestDatabase({ type, classes: workItemClaimFixtureClasses });
    enableTenancy();
    fixture = await seedWorkItemClaimFixture(db);
    authorize = vi.fn(({ actor, operation }) =>
      operation === 'assign' || operation === 'expire' || operation === 'revoke'
        ? actor.userId === fixture.alice.userId
        : true,
    );
    claims = new WorkItemClaimsService({ db, authorize });
  });

  afterEach(async () => {
    vi.restoreAllMocks();
    disableTenancy();
    await db?.close?.();
  });

  const workItem = () =>
    withTenant({ tenantId: fixture.tenantId }, async () => {
      const items = await WorkItemCollection.create({ db });
      return items.get(fixture.workItemId, { cache: false });
    });

  const history = () =>
    withTenant({ tenantId: fixture.tenantId }, async () => {
      const events = await WorkItemEventCollection.create({ db });
      return events.list({
        where: { workItemId: fixture.workItemId },
        orderBy: 'version',
      });
    });

  const groupAssignment = async () =>
    claims.assign(fixture.alice, {
      workItemId: fixture.workItemId,
      expectedVersion: (await workItem())?.version ?? 0,
      target: { kind: 'group', groupId: fixture.groupId },
    });

  const timeout = () =>
    db.query(
      'UPDATE work_item_claims SET expires_at_ms = ? WHERE tenant_id = ? AND work_item_id = ?',
      1,
      fixture.tenantId,
      fixture.workItemId,
    );

  it('checks same-tenant person/group targets, privilege, and optimistic assignment version', async () => {
    const { alice, bob, outsider, foreign, foreignGroupId, workItemId } =
      fixture;
    const expectedVersion = (await workItem())?.version ?? 0;
    const assignPerson = (profileId: string) => ({
      workItemId,
      expectedVersion,
      target: { kind: 'person' as const, profileId },
    });
    await expect(
      claims.assign(bob, assignPerson(bob.profileId)),
    ).rejects.toMatchObject({ code: 'forbidden' });
    await expect(
      claims.assign(alice, assignPerson(foreign.profileId)),
    ).rejects.toMatchObject({ code: 'forbidden' });
    await expect(
      claims.assign(alice, {
        workItemId,
        expectedVersion,
        target: { kind: 'group', groupId: foreignGroupId },
      }),
    ).rejects.toMatchObject({ code: 'forbidden' });
    await expect(
      claims.assign(alice, assignPerson('malformed')),
    ).rejects.toMatchObject({ code: 'invalid_input' });
    await expect(
      claims.assign(alice, {
        workItemId,
        expectedVersion,
        target: { kind: 'other' } as never,
      }),
    ).rejects.toMatchObject({ code: 'invalid_input' });
    await expect(
      claims.assign(alice, assignPerson(bob.profileId)),
    ).resolves.toMatchObject({ profileId: bob.profileId, groupId: null });
    await expect(
      claims.assign(alice, assignPerson(bob.profileId)),
    ).rejects.toMatchObject({ code: 'conflict' });
    await expect(claims.isClaimable(bob, workItemId)).resolves.toBe(true);
    await expect(claims.isClaimable(outsider, workItemId)).resolves.toBe(false);
    await expect(
      claims.acquire(outsider, { workItemId }),
    ).rejects.toMatchObject({ code: 'forbidden' });
    await expect(
      claims.assign(alice, {
        workItemId,
        expectedVersion: expectedVersion + 1,
        target: null,
      }),
    ).resolves.toMatchObject({ profileId: null, groupId: null });
    expect((await history()).map((event) => event.type)).toEqual([
      'assignment_changed',
      'assignment_changed',
    ]);
  });

  it('uses the canonical item UUID for group eligibility and persistence', async () => {
    const { alice, outsider, workItemId } = fixture;
    await groupAssignment();
    const uppercaseId = workItemId.toUpperCase();
    await expect(
      claims.acquire(outsider, { workItemId: uppercaseId }),
    ).rejects.toMatchObject({ code: 'forbidden' });
    await expect(
      claims.acquire(alice, { workItemId: uppercaseId }),
    ).resolves.toMatchObject({ workItemId });
  });

  it('uses the original assignment and lease values across asynchronous callbacks', async () => {
    const { alice, bob, agent, tenantId, workItemId } = fixture;
    const unrelated = await withTenant({ tenantId }, async () => {
      const items = await WorkItemCollection.create({ db });
      return items.create({ tenantId, title: 'Unrelated item' });
    });
    const assignment = {
      workItemId,
      expectedVersion: (await workItem())?.version ?? 0,
      target: { kind: 'person' as const, profileId: alice.profileId },
    };
    authorize.mockImplementationOnce(async () => {
      assignment.target.profileId = bob.profileId;
      return true;
    });
    await expect(claims.assign(alice, assignment)).resolves.toMatchObject({
      workItemId,
      profileId: alice.profileId,
    });
    await groupAssignment();

    const acquisition = { workItemId, leaseMs: 60_000 };
    authorize.mockImplementationOnce(async () => {
      acquisition.leaseMs = 120_000;
      return true;
    });
    const acquisitionStarted = Date.now();
    const lease = await claims.acquire(agent, acquisition);
    expect(lease.workItemId).toBe(workItemId);
    expect(lease.expiresAtMs).toBeGreaterThanOrEqual(
      acquisitionStarted + 60_000,
    );
    expect(lease.expiresAtMs).toBeLessThanOrEqual(Date.now() + 60_000);

    const renewal = {
      workItemId,
      generation: lease.generation,
      version: lease.version,
      leaseMs: 90_000,
    };
    authorize.mockImplementationOnce(async () => {
      renewal.generation += 1;
      renewal.version += 1;
      renewal.leaseMs = 120_000;
      return true;
    });
    const renewalStarted = Date.now();
    const renewed = await claims.heartbeat(agent, renewal);
    expect(renewed.generation).toBe(lease.generation);
    expect(renewed.expiresAtMs).toBeGreaterThanOrEqual(renewalStarted + 90_000);
    expect(renewed.expiresAtMs).toBeLessThanOrEqual(Date.now() + 90_000);
    expect((await history()).map((event) => event.workItemId)).toEqual([
      workItemId,
      workItemId,
      workItemId,
      workItemId,
    ]);
    await withTenant({ tenantId }, async () => {
      const items = await WorkItemCollection.create({ db });
      expect(
        await items.get(String(unrelated.id), { cache: false }),
      ).toMatchObject({
        version: unrelated.version,
      });
    });
  });

  it('has one winning claimant and records the authenticated user identity', async () => {
    const { alice, bob, outsider, foreign, workItemId } = fixture;
    await groupAssignment();
    await expect(claims.isClaimable(alice, workItemId)).resolves.toBe(true);
    await expect(claims.isClaimable(outsider, workItemId)).resolves.toBe(false);
    await expect(claims.isClaimable(foreign, workItemId)).resolves.toBe(false);
    await expect(
      claims.acquire(
        { tenantId: alice.tenantId, userId: alice.profileId },
        { workItemId },
      ),
    ).rejects.toMatchObject({ code: 'forbidden' });

    const results = await Promise.allSettled([
      claims.acquire(alice, { workItemId }),
      claims.acquire(bob, { workItemId }),
    ]);
    const winners = results.filter((result) => result.status === 'fulfilled');
    expect(winners).toHaveLength(1);
    expect(
      results.find((result) => result.status === 'rejected'),
    ).toMatchObject({
      reason: { code: 'conflict' },
    });
    const claim = winners[0].value;
    const winner = claim.holderUserId === alice.userId ? alice : bob;
    expect(claim).toMatchObject({
      holderUserId: winner.userId,
      holderProfileId: winner.profileId,
      kind: 'human',
      state: 'active',
      expiresAtMs: null,
    });
    await expect(
      claims.heartbeat(winner, { ...claim, leaseMs: 60_000 }),
    ).rejects.toMatchObject({ code: 'unavailable' });
    await expect(claims.expire(alice, claim)).rejects.toMatchObject({
      code: 'conflict',
    });
    await expect(claims.acquire(winner, { workItemId })).rejects.toMatchObject({
      code: 'conflict',
    });
    expect((await history()).map((event) => event.type)).toEqual([
      'assignment_changed',
      'claim_acquired',
    ]);

    await expect(claims.release(winner, claim)).resolves.toMatchObject({
      state: 'released',
      generation: claim.generation,
    });
    await expect(claims.release(winner, claim)).rejects.toMatchObject({
      code: 'conflict',
    });
    expect((await history()).at(-1)).toMatchObject({
      type: 'claim_released',
      actorId: winner.userId,
    });
  });

  it('fences renewal, expiration, takeover, and replay under the executor clock', async () => {
    const { agent, alice, outsider, workItemId } = fixture;
    const before = Date.now();
    await expect(claims.acquire(agent, { workItemId })).rejects.toMatchObject({
      code: 'invalid_input',
    });
    await expect(
      claims.acquire(agent, { workItemId, leaseMs: -1 }),
    ).rejects.toMatchObject({ code: 'invalid_input' });
    await expect(
      claims.acquire(alice, { workItemId, leaseMs: 60_000 }),
    ).rejects.toMatchObject({ code: 'invalid_input' });
    const first = await claims.acquire(agent, { workItemId, leaseMs: 60_000 });
    expect(first.expiresAtMs).toBeGreaterThanOrEqual(before + 59_995);
    expect(first.expiresAtMs).toBeLessThanOrEqual(Date.now() + 60_005);
    await expect(
      claims.heartbeat(alice, { ...first, leaseMs: 90_000 }),
    ).rejects.toMatchObject({ code: 'forbidden' });
    const refreshed = await claims.heartbeat(agent, {
      ...first,
      leaseMs: 90_000,
    });
    expect(refreshed.generation).toBe(first.generation);
    expect(refreshed.version).toBeGreaterThan(first.version);
    expect(refreshed.expiresAtMs).toBeGreaterThan(first.expiresAtMs as number);
    await expect(claims.release(agent, first)).rejects.toMatchObject({
      code: 'conflict',
    });
    await timeout();
    await expect(
      claims.heartbeat(agent, { ...refreshed, leaseMs: 90_000 }),
    ).rejects.toMatchObject({ code: 'conflict' });
    await expect(claims.release(agent, refreshed)).rejects.toMatchObject({
      code: 'conflict',
    });
    await expect(claims.expire(outsider, refreshed)).rejects.toMatchObject({
      code: 'forbidden',
    });

    const replacement = await claims.acquire(alice, { workItemId });
    expect(replacement.generation).toBeGreaterThan(refreshed.generation);
    await expect(claims.release(agent, refreshed)).rejects.toMatchObject({
      code: 'conflict',
    });
    expect(JSON.parse((await history()).at(-1)?.data ?? '{}')).toMatchObject({
      expiredClaim: { generation: first.generation, state: 'expired' },
      claim: { generation: replacement.generation, state: 'active' },
    });

    await claims.release(alice, replacement);
    const successor = await claims.acquire(agent, {
      workItemId,
      leaseMs: 60_000,
    });
    await timeout();
    await expect(claims.expire(alice, successor)).resolves.toMatchObject({
      state: 'expired',
    });
    await expect(claims.expire(alice, successor)).rejects.toMatchObject({
      code: 'conflict',
    });
  });

  describe('global and cross-tenant person profiles', () => {
    const profileTenant = (profileId: string, tenantId: string | null) =>
      db.query(
        'UPDATE profiles SET tenant_id = ? WHERE id = ?',
        tenantId,
        profileId,
      );
    const assignTo = async (profileId: string) =>
      claims.assign(fixture.alice, {
        workItemId: fixture.workItemId,
        expectedVersion: (await workItem())?.version ?? 0,
        target: { kind: 'person', profileId },
      });

    it('lets a member with a global profile claim, hold and be assigned work', async () => {
      const { bob, workItemId } = fixture;
      await profileTenant(bob.profileId, null);
      await expect(claims.isClaimable(bob, workItemId)).resolves.toBe(true);
      await expect(assignTo(bob.profileId)).resolves.toMatchObject({
        profileId: bob.profileId,
      });
      const claim = await claims.acquire(bob, { workItemId });
      expect(claim).toMatchObject({
        holderUserId: bob.userId,
        holderProfileId: bob.profileId,
        kind: 'human',
      });
      await expect(claims.release(bob, claim)).resolves.toMatchObject({
        state: 'released',
      });
    });

    it('lets a member whose profile belongs to another workspace claim and be assigned work', async () => {
      const { bob, workItemId, foreign } = fixture;
      await profileTenant(bob.profileId, foreign.tenantId);
      await expect(assignTo(bob.profileId)).resolves.toMatchObject({
        profileId: bob.profileId,
      });
      await expect(claims.acquire(bob, { workItemId })).resolves.toMatchObject({
        holderProfileId: bob.profileId,
      });
    });

    it('refuses the same profile without an active membership in the item tenant', async () => {
      const { foreign, workItemId } = fixture;
      // `foreign` is a member of its own workspace only.
      await profileTenant(foreign.profileId, null);
      const actor = { tenantId: fixture.tenantId, userId: foreign.userId };
      await expect(claims.isClaimable(actor, workItemId)).resolves.toBe(false);
      await expect(claims.acquire(actor, { workItemId })).rejects.toMatchObject(
        { code: 'forbidden' },
      );
      await expect(assignTo(foreign.profileId)).rejects.toMatchObject({
        code: 'forbidden',
      });
      const { rows } = await db.query('SELECT id FROM work_item_claims');
      expect(rows).toHaveLength(0);
      // A membership in another workspace does not stand in for this one.
      await db.query(
        "UPDATE memberships SET status = 'suspended' WHERE user_id = ? AND tenant_id = ?",
        fixture.bob.userId,
        fixture.tenantId,
      );
      await profileTenant(fixture.bob.profileId, null);
      await expect(
        claims.acquire(fixture.bob, { workItemId }),
      ).rejects.toMatchObject({ code: 'forbidden' });
    });

    it('still refuses retired and inactive users with a global profile', async () => {
      const { bob, outsider, workItemId } = fixture;
      for (const person of [bob, outsider])
        await profileTenant(person.profileId, null);
      await db.query(
        "UPDATE users SET retired_at = '2020-01-01T00:00:00.000Z' WHERE id = ?",
        bob.userId,
      );
      await db.query(
        "UPDATE users SET status = 'suspended' WHERE id = ?",
        outsider.userId,
      );
      for (const person of [bob, outsider]) {
        await expect(claims.isClaimable(person, workItemId)).resolves.toBe(
          false,
        );
        await expect(
          claims.acquire(person, { workItemId }),
        ).rejects.toMatchObject({ code: 'forbidden' });
        await expect(assignTo(person.profileId)).rejects.toMatchObject({
          code: 'forbidden',
        });
      }
    });

    it('relies on one user per profile, so a profile cannot be linked to a second user', async () => {
      const { bob, outsider, workItemId } = fixture;
      await profileTenant(bob.profileId, null);
      await assignTo(bob.profileId);
      // The identity schema forbids sharing a profile, so a global profile can
      // never make a second user eligible for bob's assignment.
      await expect(
        db.query(
          'UPDATE users SET profile_id = ? WHERE id = ?',
          bob.profileId,
          outsider.userId,
        ),
      ).rejects.toThrow();
      await expect(
        claims.acquire(outsider, { workItemId }),
      ).rejects.toMatchObject({ code: 'forbidden' });
      await expect(claims.acquire(bob, { workItemId })).resolves.toMatchObject({
        holderUserId: bob.userId,
      });
    });

    it('keeps a service principal bound to a profile of its own tenant', async () => {
      const { agent, foreign, workItemId } = fixture;
      for (const tenant of [null, foreign.tenantId]) {
        await profileTenant(agent.profileId, tenant);
        await expect(
          claims.acquire(agent, { workItemId, leaseMs: 60_000 }),
        ).rejects.toMatchObject({ code: 'forbidden' });
        await expect(claims.isClaimable(agent, workItemId)).resolves.toBe(
          false,
        );
      }
      await profileTenant(agent.profileId, fixture.tenantId);
      await expect(
        claims.acquire(agent, { workItemId, leaseMs: 60_000 }),
      ).resolves.toMatchObject({ kind: 'agent' });
      // An agent is never assignable as a person, whatever its profile.
      await expect(assignTo(agent.profileId)).rejects.toMatchObject({
        code: 'forbidden',
      });
    });
  });

  describe('claim attribution', () => {
    const attribution = {
      runtime: 'Claude Code',
      session: 'work-qa-2026-12-16',
      branch: 'feat/work-phase-b-gaps',
      worktree: '/Users/will/Work/_trees/smrt/work-phase-b-gaps',
      reason: 'Picked up from the ready lane',
      handoff: JSON.stringify({ next: 'review', summary: 'done' }),
    };
    const row = async () =>
      withTenant({ tenantId: fixture.tenantId }, async () =>
        (await WorkItemClaimCollection.create({ db })).get(
          { tenantId: fixture.tenantId, workItemId: fixture.workItemId },
          { cache: false },
        ),
      );
    const latestData = async () =>
      JSON.parse((await history()).at(-1)?.data ?? '{}');

    it('round-trips through the claim row and the event of every transition', async () => {
      const { agent, alice, workItemId } = fixture;
      const first = await claims.acquire(agent, {
        workItemId,
        leaseMs: 60_000,
        attribution,
      });
      expect(first).toMatchObject(attribution);
      expect(await row()).toMatchObject(attribution);
      expect((await latestData()).attribution).toEqual(attribution);

      const fence = (claim: typeof first) => ({
        workItemId: claim.workItemId,
        generation: claim.generation,
        version: claim.version,
      });
      const renewed = await claims.heartbeat(agent, {
        ...fence(first),
        leaseMs: 90_000,
        attribution: { reason: 'Still working' },
      });
      expect(await row()).toMatchObject({
        ...attribution,
        reason: 'Still working',
      });
      expect((await latestData()).attribution).toEqual({
        reason: 'Still working',
      });

      const released = await claims.release(agent, {
        ...fence(renewed),
        attribution: { handoff: 'handed to review' },
      });
      expect(released).toMatchObject({
        state: 'released',
        runtime: attribution.runtime,
        handoff: 'handed to review',
      });
      expect(await latestData()).toMatchObject({
        attribution: { handoff: 'handed to review' },
      });

      // A new claim starts from its own attribution only.
      const next = await claims.acquire(alice, {
        workItemId,
        attribution: { branch: 'main' },
      });
      expect(next).toMatchObject({
        branch: 'main',
        runtime: null,
        session: null,
        handoff: null,
      });
      await claims.revoke(alice, {
        ...fence(next),
        attribution: { reason: 'Operator recovery' },
      });
      expect(await row()).toMatchObject({
        state: 'released',
        branch: 'main',
        reason: 'Operator recovery',
      });
      expect((await latestData()).attribution).toEqual({
        reason: 'Operator recovery',
      });

      const stale = await claims.acquire(agent, {
        workItemId,
        leaseMs: 60_000,
      });
      await timeout();
      await claims.expire(alice, {
        ...fence(stale),
        attribution: { reason: 'Lease timed out' },
      });
      expect((await latestData()).attribution).toEqual({
        reason: 'Lease timed out',
      });
    });

    it('leaves events without attribution unchanged and keeps the fence behaviour', async () => {
      const { alice, workItemId } = fixture;
      const claim = await claims.acquire(alice, { workItemId });
      expect(await latestData()).not.toHaveProperty('attribution');
      expect(claim).toMatchObject({ runtime: null, handoff: null });
      await expect(
        claims.release(alice, {
          ...claim,
          version: claim.version + 1,
          attribution: { runtime: 'x' },
        }),
      ).rejects.toMatchObject({ code: 'conflict' });
      expect(await row()).toMatchObject({ state: 'active', runtime: null });
    });

    it.each([
      ['oversized runtime', { runtime: 'x'.repeat(129) }],
      ['oversized handoff', { handoff: 'x'.repeat(8193) }],
      ['non-string session', { session: 42 }],
      ['object handoff', { handoff: { next: 'review' } }],
      ['empty branch', { branch: '   ' }],
      ['control characters in a branch', { branch: 'a\nb' }],
      ['a non-object attribution', 'Claude Code'],
    ])('rejects %s on every operation with invalid_input', async (_name, bad) => {
      const { agent, alice, workItemId } = fixture;
      const input = bad as never;
      await expect(
        claims.acquire(alice, { workItemId, attribution: input }),
      ).rejects.toMatchObject({ code: 'invalid_input' });
      const held = await claims.acquire(agent, { workItemId, leaseMs: 60_000 });
      await expect(
        claims.heartbeat(agent, {
          ...held,
          leaseMs: 60_000,
          attribution: input,
        }),
      ).rejects.toMatchObject({ code: 'invalid_input' });
      await expect(
        claims.release(agent, { ...held, attribution: input }),
      ).rejects.toMatchObject({ code: 'invalid_input' });
      await expect(
        claims.revoke(alice, { ...held, attribution: input }),
      ).rejects.toMatchObject({ code: 'invalid_input' });
      await expect(
        claims.expire(alice, { ...held, attribution: input }),
      ).rejects.toMatchObject({ code: 'invalid_input' });
      expect(await row()).toMatchObject({ state: 'active', runtime: null });
    });

    it('records attribution only from the explicit object, never from loose or row fields', async () => {
      const { alice, workItemId } = fixture;
      const held = await claims.acquire(alice, {
        workItemId,
        attribution: { runtime: 'Claude Code', branch: 'main' },
      });
      // A claim row spread as a fence carries non-null attribution fields.
      await claims.release(alice, { ...held, reason: 'loose' } as never);
      expect(await latestData()).not.toHaveProperty('attribution');
      expect(await row()).toMatchObject({
        state: 'released',
        runtime: 'Claude Code',
        reason: null,
      });
    });

    it('accepts the longest allowed values and multi-line reasons', async () => {
      const { alice, workItemId } = fixture;
      const claim = await claims.acquire(alice, {
        workItemId,
        attribution: {
          runtime: 'r'.repeat(128),
          handoff: 'h'.repeat(8192),
          reason: 'line one\nline two',
        },
      });
      expect(claim.reason).toBe('line one\nline two');
    });

    it('appends work item events to the tenant-ordered change feed', async () => {
      const { alice, workItemId, tenantId } = fixture;
      const before = (await getChangesSince(db, { since: 0 })).cursor;
      await claims.acquire(alice, { workItemId });
      const page = await getChangesSince(db, {
        since: before,
        tables: ['work_item_events'],
        tenantId,
      });
      expect(page.changes).toHaveLength(1);
      expect(page.changes[0]).toMatchObject({
        table: 'work_item_events',
        operation: 'create',
        tenantId,
      });
      const [event] = (await history()).slice(-1);
      expect(page.changes[0].rowId).toBe(event.id);
      const other = await getChangesSince(db, {
        since: before,
        tables: ['work_item_events'],
        tenantId: fixture.foreign.tenantId,
      });
      expect(other.changes).toEqual([]);
    });
  });

  it('revalidates group, membership, tenant and host authority on protected mutations', async () => {
    const { alice, bob, agent, groupId, workItemId } = fixture;
    await groupAssignment();
    const lease = await claims.acquire(agent, { workItemId, leaseMs: 60_000 });
    await expect(groupAssignment()).rejects.toMatchObject({ code: 'conflict' });
    await db.query(
      "UPDATE users SET status = 'suspended' WHERE id = ?",
      agent.userId,
    );
    await expect(claims.release(agent, lease)).rejects.toMatchObject({
      code: 'forbidden',
    });
    await db.query(
      "UPDATE users SET status = 'active' WHERE id = ?",
      agent.userId,
    );
    await db.query(
      'DELETE FROM group_members WHERE group_id = ? AND user_id = ?',
      groupId,
      agent.userId,
    );
    await expect(
      claims.heartbeat(agent, { ...lease, leaseMs: 60_000 }),
    ).rejects.toMatchObject({ code: 'forbidden' });
    await expect(claims.release(agent, lease)).rejects.toMatchObject({
      code: 'forbidden',
    });
    const version = (await workItem())?.version;
    await db.query(
      "UPDATE memberships SET status = 'inactive' WHERE tenant_id = ? AND user_id = ?",
      alice.tenantId,
      alice.userId,
    );
    await expect(claims.revoke(alice, lease)).rejects.toMatchObject({
      code: 'forbidden',
    });
    await db.query(
      "UPDATE memberships SET status = 'active' WHERE tenant_id = ? AND user_id = ?",
      alice.tenantId,
      alice.userId,
    );
    await db.query(
      "UPDATE tenants SET status = 'suspended' WHERE id = ?",
      alice.tenantId,
    );
    await expect(claims.revoke(alice, lease)).rejects.toMatchObject({
      code: 'forbidden',
    });
    await db.query(
      "UPDATE tenants SET status = 'active' WHERE id = ?",
      alice.tenantId,
    );
    await expect(claims.revoke(bob, lease)).rejects.toMatchObject({
      code: 'forbidden',
    });
    authorize.mockReturnValueOnce(false);
    await expect(claims.revoke(alice, lease)).rejects.toMatchObject({
      code: 'forbidden',
    });
    expect((await workItem())?.version).toBe(version);
    await expect(claims.revoke(alice, lease)).resolves.toMatchObject({
      state: 'released',
    });
    expect((await history()).at(-1)).toMatchObject({
      type: 'claim_revoked',
      actorId: alice.userId,
    });
  });

  it('refuses stale and expired workflow fences and an agent that omits them', async () => {
    const { alice, agent, workItemId, tenantId } = fixture;
    const transaction = db.transaction?.bind(db);
    if (!transaction) throw new Error('Claim fixtures require transactions.');
    const move = (actorId: string, generation?: number, version?: number) =>
      withTenant({ tenantId }, () =>
        transaction(async (tx) => {
          const items = await WorkItemCollection.create({ db: tx });
          await items.getForMutation({ tenantId, id: workItemId });
          await assertWorkItemClaimAllowsMove(tx, {
            tenantId,
            actorId,
            workItemId,
            claimGeneration: generation,
            claimVersion: version,
          });
        }),
      );
    await expect(move(agent.userId)).rejects.toMatchObject({
      code: 'conflict',
    });
    const lease = await claims.acquire(agent, { workItemId, leaseMs: 90_000 });
    await expect(move(alice.userId)).rejects.toMatchObject({
      code: 'conflict',
    });
    await expect(
      move(agent.userId, lease.generation, lease.version),
    ).resolves.toBeUndefined();
    const renewed = await claims.heartbeat(agent, {
      ...lease,
      leaseMs: 120_000,
    });
    await expect(
      move(agent.userId, lease.generation, lease.version),
    ).rejects.toMatchObject({ code: 'conflict' });
    await timeout();
    await expect(
      move(agent.userId, renewed.generation, renewed.version),
    ).rejects.toMatchObject({ code: 'conflict' });
    await expect(move(agent.userId)).rejects.toMatchObject({
      code: 'conflict',
    });
    await expect(move(alice.userId)).resolves.toBeUndefined();
  });

  it('renews an eligible agent lease after a guarded move into a non-claimable lane', async () => {
    const { alice, agent, outsider, tenantId, workItemId, workflowId, laneId } =
      fixture;
    const ongoingLaneId = randomUUID();
    const terminalLaneId = randomUUID();
    const workflow = new WorkItemWorkflowService(
      db,
      () => true,
      assertWorkItemClaimAllowsMove,
    );
    await withTenant({ tenantId }, () =>
      workflow.saveWorkflow(
        { tenantId, actorId: alice.userId },
        {
          id: workflowId,
          name: 'Issue workflow',
          defaultLaneId: laneId,
          ongoingLaneId,
          lanes: [
            {
              id: laneId,
              name: 'Ready',
              claimable: true,
              terminal: false,
              allowedTransitionLaneIds: [ongoingLaneId],
            },
            {
              id: ongoingLaneId,
              name: 'In progress',
              claimable: false,
              terminal: false,
              allowedTransitionLaneIds: [terminalLaneId],
            },
            {
              id: terminalLaneId,
              name: 'Complete',
              claimable: false,
              terminal: true,
              allowedTransitionLaneIds: [],
            },
          ],
        },
      ),
    );
    await groupAssignment();
    const lease = await claims.acquire(agent, { workItemId, leaseMs: 60_000 });
    const move = async (destination: string, fence: typeof lease) => {
      const item = await workItem();
      if (!item) throw new Error('Expected the fixture work item.');
      return withTenant({ tenantId }, () =>
        workflow.move(
          { tenantId, actorId: agent.userId },
          {
            workItemId,
            expectedVersion: item.version,
            laneId: destination,
            claimGeneration: fence.generation,
            claimVersion: fence.version,
          },
        ),
      );
    };

    await expect(move(ongoingLaneId, lease)).resolves.toMatchObject({
      lane: { id: ongoingLaneId, claimable: false },
    });
    await expect(claims.acquire(alice, { workItemId })).rejects.toMatchObject({
      code: 'unavailable',
    });
    await expect(
      claims.heartbeat(outsider, { ...lease, leaseMs: 120_000 }),
    ).rejects.toMatchObject({ code: 'forbidden' });

    const renewed = await claims.heartbeat(agent, {
      ...lease,
      leaseMs: 120_000,
    });
    expect(renewed.generation).toBe(lease.generation);
    expect(renewed.version).toBeGreaterThan(lease.version);
    expect(renewed.expiresAtMs).toBeGreaterThan(lease.expiresAtMs as number);
    await expect(
      claims.heartbeat(agent, { ...lease, leaseMs: 120_000 }),
    ).rejects.toMatchObject({ code: 'conflict' });

    await expect(move(terminalLaneId, renewed)).resolves.toMatchObject({
      lane: { id: terminalLaneId, terminal: true },
    });
    await expect(
      claims.heartbeat(agent, { ...renewed, leaseMs: 120_000 }),
    ).rejects.toMatchObject({ code: 'unavailable' });
    await expect(claims.release(agent, renewed)).resolves.toMatchObject({
      state: 'released',
    });
  });

  it('lets only the holder read its own live claim', async () => {
    const { alice, bob, agent, workItemId } = fixture;
    await expect(claims.current(agent, workItemId)).resolves.toBeNull();
    const lease = await claims.acquire(agent, {
      workItemId,
      leaseMs: 60_000,
      attribution: { runtime: 'Claude Code', branch: 'feat/x' },
    });
    const own = await claims.current(agent, workItemId);
    expect(own).toMatchObject({
      generation: lease.generation,
      version: lease.version,
      expiresAtMs: lease.expiresAtMs,
      runtime: 'Claude Code',
      branch: 'feat/x',
    });
    await expect(claims.current(bob, workItemId)).resolves.toBeNull();
    expect(authorize).toHaveBeenLastCalledWith(
      expect.objectContaining({ operation: 'current' }),
    );
    authorize.mockReturnValueOnce(false);
    await expect(claims.current(agent, workItemId)).rejects.toMatchObject({
      code: 'forbidden',
    });
    await timeout();
    await expect(claims.current(agent, workItemId)).resolves.toBeNull();
    await expect(claims.current(alice, randomUUID())).resolves.toBeNull();
  });

  it('replays a lost acquisition by request key to the same holder', async () => {
    const { bob, agent, workItemId } = fixture;
    const expectedVersion = (await workItem())?.version ?? 0;
    const input = {
      workItemId,
      expectedVersion,
      leaseMs: 60_000,
      requestKey: 'agent-run-1',
    };
    const first = await claims.acquire(agent, input);
    const afterFirst = await workItem();
    const eventsAfterFirst = (await history()).length;
    const replayed = await claims.acquire(agent, input);
    expect(replayed).toMatchObject({
      generation: first.generation,
      version: first.version,
      state: 'active',
    });
    expect((await workItem())?.version).toBe(afterFirst?.version);
    expect(await history()).toHaveLength(eventsAfterFirst);

    const renewed = await claims.heartbeat(agent, {
      ...first,
      leaseMs: 90_000,
    });
    await expect(claims.acquire(agent, input)).resolves.toMatchObject({
      generation: first.generation,
      version: renewed.version,
    });
    await expect(
      claims.acquire(agent, { ...input, leaseMs: 30_000 }),
    ).rejects.toMatchObject({ code: 'conflict' });
    await expect(
      claims.acquire(bob, { ...input, leaseMs: undefined }),
    ).rejects.toMatchObject({ code: 'conflict' });

    await claims.release(agent, renewed);
    await expect(claims.acquire(agent, input)).rejects.toMatchObject({
      code: 'conflict',
    });
    await expect(
      claims.acquire(agent, { ...input, requestKey: '' }),
    ).rejects.toMatchObject({ code: 'invalid_input' });
  });

  it('passes the requested lease to the host authorizer', async () => {
    const { agent, workItemId } = fixture;
    authorize.mockImplementation(
      ({ operation, leaseMs }) =>
        !(operation === 'acquire' || operation === 'heartbeat') ||
        (leaseMs ?? 0) <= 60_000,
    );
    await expect(
      claims.acquire(agent, { workItemId, leaseMs: 120_000 }),
    ).rejects.toMatchObject({ code: 'forbidden' });
    expect(authorize).toHaveBeenLastCalledWith(
      expect.objectContaining({ operation: 'acquire', leaseMs: 120_000 }),
    );
    await expect(
      claims.acquire(agent, { workItemId, leaseMs: 0 }),
    ).rejects.toMatchObject({ code: 'invalid_input' });
    const lease = await claims.acquire(agent, { workItemId, leaseMs: 60_000 });
    await expect(
      claims.heartbeat(agent, { ...lease, leaseMs: 90_000 }),
    ).rejects.toMatchObject({ code: 'forbidden' });
    expect(authorize).toHaveBeenLastCalledWith(
      expect.objectContaining({ operation: 'heartbeat', leaseMs: 90_000 }),
    );
    await claims.release(agent, lease);
    expect(authorize.mock.lastCall?.[0]).not.toHaveProperty('leaseMs');
  });

  it('reuses a caller transaction so release and move roll back with it', async () => {
    const { alice, agent, tenantId, workItemId, workflowId, laneId } = fixture;
    const terminalLaneId = randomUUID();
    const authorizeMove = () => true;
    const workflow = new WorkItemWorkflowService(
      db,
      authorizeMove,
      assertWorkItemClaimAllowsMove,
    );
    await withTenant({ tenantId }, () =>
      workflow.saveWorkflow(
        { tenantId, actorId: alice.userId },
        {
          id: workflowId,
          name: 'Issue workflow',
          defaultLaneId: laneId,
          ongoingLaneId: laneId,
          lanes: [
            {
              id: laneId,
              name: 'Ready',
              claimable: true,
              terminal: false,
              allowedTransitionLaneIds: [terminalLaneId],
            },
            {
              id: terminalLaneId,
              name: 'Complete',
              claimable: false,
              terminal: true,
              allowedTransitionLaneIds: [],
            },
          ],
        },
      ),
    );
    const lease = await claims.acquire(agent, { workItemId, leaseMs: 60_000 });
    const before = await workItem();
    const eventsBefore = (await history()).length;
    const transaction = db.transaction?.bind(db);
    if (!transaction || !before) throw new Error('Expected fixture state.');
    const closeOut = (abort: boolean) =>
      withTenant({ tenantId }, () =>
        transaction(async (tx) => {
          const scopedWorkflow = new WorkItemWorkflowService(
            tx,
            authorizeMove,
            assertWorkItemClaimAllowsMove,
          );
          const scopedClaims = new WorkItemClaimsService({ db: tx, authorize });
          await scopedWorkflow.move(
            { tenantId, actorId: agent.userId },
            {
              workItemId,
              expectedVersion: before.version,
              laneId: terminalLaneId,
              claimGeneration: lease.generation,
              claimVersion: lease.version,
            },
          );
          const released = await scopedClaims.release(agent, lease);
          expect(released.state).toBe('released');
          if (abort) throw new Error('abort enclosing write');
        }),
      );

    await expect(closeOut(true)).rejects.toThrow('abort enclosing write');
    expect((await workItem())?.version).toBe(before.version);
    expect(await history()).toHaveLength(eventsBefore);
    const placement = await db.query(
      'SELECT lane_id FROM work_item_workflow_placements WHERE work_item_id = ?',
      workItemId,
    );
    expect(String(placement.rows[0]?.lane_id)).toBe(laneId);
    const kept = await withTenant({ tenantId }, async () =>
      (await WorkItemClaimCollection.create({ db })).get(
        { tenantId, workItemId },
        { cache: false },
      ),
    );
    expect(kept).toMatchObject({
      state: 'active',
      generation: lease.generation,
      version: lease.version,
    });

    await expect(closeOut(false)).resolves.toBeUndefined();
    expect((await workItem())?.version).toBe(before.version + 2);
    expect((await history()).slice(-2).map((event) => event.type)).toEqual([
      'workflow.moved',
      'claim_released',
    ]);
  });

  it('rolls back the claim, assignment, item revision, and event when append fails', async () => {
    const { alice, groupId, workItemId } = fixture;
    const baseVersion = (await workItem())?.version ?? 0;
    const save = vi.spyOn(WorkItemEvent.prototype, 'save');
    save.mockRejectedValueOnce(new Error('history unavailable'));
    await expect(claims.acquire(alice, { workItemId })).rejects.toThrow(
      'history unavailable',
    );
    expect((await workItem())?.version).toBe(baseVersion);
    expect(await history()).toEqual([]);
    await expect(claims.isClaimable(alice, workItemId)).resolves.toBe(true);

    save.mockRejectedValueOnce(new Error('history unavailable'));
    await expect(groupAssignment()).rejects.toThrow('history unavailable');
    expect((await workItem())?.version).toBe(baseVersion);
    const { rows } = await db.query(
      'SELECT id FROM work_item_assignments WHERE work_item_id = ?',
      workItemId,
    );
    expect(rows).toHaveLength(0);
    await expect(
      claims.assign(alice, {
        workItemId,
        expectedVersion: baseVersion,
        target: { kind: 'group', groupId },
      }),
    ).resolves.toMatchObject({ groupId });
    await expect(claims.acquire(alice, { workItemId })).resolves.toMatchObject({
      state: 'active',
    });
  });

  it('keeps generated APIs and direct model persistence closed', async () => {
    for (const name of ['WorkItemClaim', 'WorkItemAssignment']) {
      expect(
        ObjectRegistry.getConfig(`@happyvertical/smrt-projects:${name}`),
      ).toMatchObject({
        api: false,
        mcp: false,
        cli: false,
      });
    }
    const { tenantId, workItemId } = fixture;
    await withTenant({ tenantId }, async () => {
      const collection = await WorkItemClaimCollection.create({ db });
      await expect(
        collection.create({ tenantId, workItemId, id: randomUUID() }),
      ).rejects.toThrow('WorkItemClaimsService');
    });
  });
});
