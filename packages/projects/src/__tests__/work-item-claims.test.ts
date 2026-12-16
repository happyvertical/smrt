import { randomUUID } from 'node:crypto';
import { getTestDatabase, ObjectRegistry } from '@happyvertical/smrt-core';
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
