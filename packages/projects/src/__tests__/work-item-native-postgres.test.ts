import { randomUUID } from 'node:crypto';
import { getTestDatabase } from '@happyvertical/smrt-core';
import {
  disableTenancy,
  enableTenancy,
  withTenant,
} from '@happyvertical/smrt-tenancy';
import type { DatabaseInterface } from '@happyvertical/sql';
import { expect, it, vi } from 'vitest';
import { dropScratchDatabase } from '../../../core/src/__tests__/fixtures/postgres-scratch-database.js';
import {
  assertWorkItemClaimAllowsMove,
  WorkItemClaimsService,
} from '../claims/service.js';
import { WorkItemCollection } from '../collections/WorkItems.js';
import { WorkItemCommandService } from '../work-items/commands.js';
import { WorkItemClaimableService } from '../work-items/queue.js';
import { WorkItemWorkflowService } from '../workflows/index.js';
import {
  seedWorkItemClaimFixture,
  workItemClaimFixtureClasses,
} from './work-item-claim-fixture.js';

const pg = process.env.SMRT_TEST_POSTGRES_URL;

async function withScratchDatabase(
  run: (left: DatabaseInterface, right: DatabaseInterface) => Promise<void>,
) {
  if (!pg)
    throw new Error(
      'Set SMRT_TEST_POSTGRES_URL to a disposable server with CREATEDB.',
    );
  const name = `smrt_work_proof_${randomUUID().replaceAll('-', '')}`;
  const address = new URL(pg);
  address.pathname = `/${name}`;
  // Use the actual adapter so Vitest's automatic schema setup never touches
  // the administrative connection or races the explicit scratch migration.
  const { getDatabase } =
    await vi.importActual<typeof import('@happyvertical/sql')>(
      '@happyvertical/sql',
    );
  const admin = await getDatabase({
    type: 'postgres',
    url: pg,
    dbid: randomUUID(),
  });
  let left: DatabaseInterface | undefined;
  let right: DatabaseInterface | undefined;
  let created = false;
  enableTenancy();
  try {
    await admin.query(`CREATE DATABASE ${name}`);
    created = true;
    left = await getTestDatabase({
      type: 'postgres',
      url: address.href,
      classes: workItemClaimFixtureClasses,
    });
    right = await getDatabase({
      type: 'postgres',
      url: address.href,
      dbid: randomUUID(),
    });
    await run(left, right);
  } finally {
    disableTenancy();
    try {
      await Promise.allSettled([left?.close?.(), right?.close?.()]);
      if (created) await dropScratchDatabase(admin, name);
    } finally {
      await admin.close?.();
    }
  }
}

it.skipIf(!pg)(
  'serializes group claims and a concurrent membership revocation across native connections',
  () =>
    withScratchDatabase(async (left, right) => {
      const { alice, bob, outsider, agent, workItemId, groupId } =
        await seedWorkItemClaimFixture(left);
      const allow = () => true;
      const assigning = new WorkItemClaimsService({
        db: left,
        authorize: allow,
      });
      const peer = new WorkItemClaimsService({ db: right, authorize: allow });
      const available = new WorkItemClaimableService({
        db: left,
        claims: assigning,
        authorizeRead: allow,
      });
      const initial = (await available.list(alice)).items.find(
        ({ id }) => id === workItemId,
      );
      if (!initial)
        throw new Error('Expected the fixture work item in the queue.');
      await assigning.assign(alice, {
        workItemId,
        expectedVersion: initial.version,
        target: { kind: 'group', groupId },
      });
      await expect(
        peer.acquire(outsider, { workItemId }),
      ).rejects.toMatchObject({
        code: 'forbidden',
      });

      const actors = [alice, bob];
      const outcomes = await Promise.allSettled([
        assigning.acquire(alice, { workItemId }),
        peer.acquire(bob, { workItemId }),
      ]);
      const winners = outcomes.flatMap((outcome, index) =>
        outcome.status === 'fulfilled'
          ? [{ actor: actors[index], claim: outcome.value }]
          : [],
      );
      expect(winners).toHaveLength(1);
      expect(
        outcomes.find((outcome) => outcome.status === 'rejected'),
      ).toMatchObject({
        reason: { code: 'conflict' },
      });

      const { actor, claim } = winners[0];
      const fence = {
        workItemId,
        generation: claim.generation,
        version: claim.version,
      };
      const pending = Promise.withResolvers<void>();
      const revocation = Promise.withResolvers<void>();
      const audited = new WorkItemClaimsService({
        db: left,
        authorize: () => {
          pending.resolve();
          return true;
        },
      });
      const revoked = right.transaction(async (tx) => {
        await tx.query(
          'DELETE FROM group_members WHERE group_id = ? AND user_id = ?',
          groupId,
          actor.userId,
        );
        revocation.resolve();
        await pending.promise;
      });
      await Promise.race([revocation.promise, revoked]);
      const release = audited
        .release(actor, fence)
        .finally(() => pending.resolve());
      // Release enters authorization before the membership write commits. Its later
      // membership check must see the committed revocation or wait for that write.
      await Promise.all([
        expect(release).rejects.toMatchObject({ code: 'forbidden' }),
        revoked,
      ]);
      const successor = actor.userId === alice.userId ? bob : alice;
      await peer.revoke(successor, fence);
      const replacement = await peer.acquire(successor, { workItemId });
      expect(replacement.generation).toBeGreaterThan(claim.generation);
      await expect(assigning.release(actor, fence)).rejects.toMatchObject({
        code: 'conflict',
      });
      await expect(
        peer.release(successor, {
          workItemId,
          generation: replacement.generation,
          version: replacement.version,
        }),
      ).resolves.toMatchObject({ state: 'released' });

      const lease = await assigning.acquire(agent, {
        workItemId,
        leaseMs: 30_000,
      });
      const agentFence = {
        workItemId,
        generation: lease.generation,
        version: lease.version,
      };
      const renewed = await peer.heartbeat(agent, {
        ...agentFence,
        leaseMs: 60_000,
      });
      expect(renewed.generation).toBe(agentFence.generation);
      expect(renewed.version).toBeGreaterThan(agentFence.version);
      await expect(
        assigning.heartbeat(agent, { ...agentFence, leaseMs: 60_000 }),
      ).rejects.toMatchObject({ code: 'conflict' });
      await peer.release(agent, { ...agentFence, version: renewed.version });
      const expiring = await assigning.acquire(agent, {
        workItemId,
        leaseMs: 1,
      });
      await right.query('SELECT pg_sleep(0.02)');
      const nextLease = await peer.acquire(agent, {
        workItemId,
        leaseMs: 30_000,
      });
      expect(nextLease.generation).toBeGreaterThan(expiring.generation);
      await expect(
        assigning.heartbeat(agent, {
          workItemId,
          generation: expiring.generation,
          version: expiring.version,
          leaseMs: 60_000,
        }),
      ).rejects.toMatchObject({ code: 'conflict' });
    }),
  60_000,
);

function authorizeTogether() {
  let entrants = 0;
  const ready = Promise.withResolvers<void>();
  return async () => {
    if (++entrants === 2) ready.resolve();
    await ready.promise;
    return true;
  };
}

it.skipIf(!pg)(
  'serializes competing WIP moves and deletion of a lane against its first placement',
  () =>
    withScratchDatabase(async (left, right) => {
      const { alice, bob, tenantId } = await seedWorkItemClaimFixture(left);
      const owner = { tenantId, actorId: alice.userId };
      const operator = { tenantId, actorId: bob.userId };
      const setup = new WorkItemWorkflowService(
        left,
        () => true,
        assertWorkItemClaimAllowsMove,
      );
      await withTenant({ tenantId }, async () => {
        const defaultLaneId = randomUUID();
        const ongoingLaneId = randomUUID();
        const removableLaneId = randomUUID();
        const definition = {
          id: randomUUID(),
          name: 'Concurrent workflow',
          defaultLaneId,
          ongoingLaneId,
          lanes: [
            {
              id: defaultLaneId,
              name: 'Ready',
              claimable: true,
              terminal: false,
              allowedTransitionLaneIds: [ongoingLaneId],
            },
            {
              id: ongoingLaneId,
              name: 'Doing',
              claimable: true,
              terminal: false,
              wipLimit: 1,
              allowedTransitionLaneIds: [],
            },
            {
              id: removableLaneId,
              name: 'Spare',
              claimable: true,
              terminal: false,
              allowedTransitionLaneIds: [],
            },
          ],
        };
        const workItemTypeId = randomUUID();
        await setup.saveWorkflow(owner, definition);
        await setup.saveWorkItemType(owner, {
          id: workItemTypeId,
          name: 'Job',
        });
        const items = await WorkItemCollection.create({ db: left });
        const [first, second, unplaced] = await Promise.all(
          ['First move', 'Second move', 'Late placement'].map(async (title) =>
            String((await items.create({ title, tenantId })).id),
          ),
        );
        const defaults = { workflowId: definition.id, workItemTypeId };
        for (const workItemId of [first, second])
          await setup.place(owner, {
            ...defaults,
            workItemId,
            expectedVersion: 0,
          });

        const moveTogether = authorizeTogether();
        const one = new WorkItemWorkflowService(
          left,
          moveTogether,
          assertWorkItemClaimAllowsMove,
        );
        const two = new WorkItemWorkflowService(
          right,
          moveTogether,
          assertWorkItemClaimAllowsMove,
        );
        const input = { laneId: ongoingLaneId, expectedVersion: 1 };
        const moves = await Promise.allSettled([
          one.move(owner, { ...input, workItemId: first }),
          two.move(operator, { ...input, workItemId: second }),
        ]);
        expect(
          moves.filter(({ status }) => status === 'fulfilled'),
        ).toHaveLength(1);
        expect(moves.find(({ status }) => status === 'rejected')).toMatchObject(
          { reason: { code: 'capacity' } },
        );
        const lanes = await Promise.all(
          [first, second].map(
            async (id) => (await setup.getPlacement(owner, id))?.lane?.id,
          ),
        );
        expect(lanes.sort()).toEqual([defaultLaneId, ongoingLaneId].sort());

        const editTogether = authorizeTogether();
        const editor = new WorkItemWorkflowService(
          left,
          editTogether,
          assertWorkItemClaimAllowsMove,
        );
        const creator = new WorkItemWorkflowService(
          right,
          editTogether,
          assertWorkItemClaimAllowsMove,
        );
        const [deleted, placed] = await Promise.allSettled([
          editor.saveWorkflow(owner, {
            ...definition,
            lanes: definition.lanes.filter(({ id }) => id !== removableLaneId),
          }),
          creator.place(operator, {
            ...defaults,
            workItemId: unplaced,
            expectedVersion: 0,
            laneId: removableLaneId,
          }),
        ]);
        const actual = await setup.getPlacement(owner, unplaced);
        if (deleted.status === 'fulfilled') {
          expect(placed).toMatchObject({
            status: 'rejected',
            reason: { code: 'missing' },
          });
          expect(deleted.value.lanes.map(({ id }) => id)).not.toContain(
            removableLaneId,
          );
          expect(actual).toBeNull();
        } else {
          expect(deleted).toMatchObject({ reason: { code: 'in-use' } });
          expect(placed.status).toBe('fulfilled');
          expect(actual?.lane?.id).toBe(removableLaneId);
        }
      });
    }),
  60_000,
);

it.skipIf(!pg)(
  'accepts concurrent unversioned comments across connections and fences versioned ones',
  () =>
    withScratchDatabase(async (left, right) => {
      const { alice, bob, tenantId, workItemId } =
        await seedWorkItemClaimFixture(left);
      const allow = () => true;
      const commands = [left, right].map(
        (db) => new WorkItemCommandService({ db, authorize: allow }),
      );
      const callers = [alice, bob].map(({ tenantId, userId }) => ({
        tenantId,
        callerId: userId,
      }));
      const read = () =>
        withTenant({ tenantId }, async () => {
          const items = await WorkItemCollection.create({ db: left });
          const item = await items.get(workItemId, { cache: false });
          if (!item) throw new Error('Expected the fixture work item.');
          return item;
        });
      const before = await read();
      const count = 8;
      const outcomes = await withTenant({ tenantId }, () =>
        Promise.allSettled(
          Array.from({ length: count }, (_, index) =>
            commands[index % 2].comment(callers[index % 2], {
              workItemId,
              body: `Comment ${String(index)}`,
            }),
          ),
        ),
      );
      expect(outcomes.filter(({ status }) => status === 'rejected')).toEqual(
        [],
      );
      const after = await read();
      expect(after.version).toBe(before.version + count);
      expect(after.commentsCount).toBe(before.commentsCount + count);

      const versioned = await withTenant({ tenantId }, () =>
        Promise.allSettled(
          [0, 1].map((index) =>
            commands[index].comment(callers[index], {
              workItemId,
              expectedVersion: after.version,
              body: `Versioned ${String(index)}`,
            }),
          ),
        ),
      );
      expect(
        versioned.filter(({ status }) => status === 'fulfilled'),
      ).toHaveLength(1);
      expect(
        versioned.find(({ status }) => status === 'rejected'),
      ).toMatchObject({ reason: { code: 'conflict' } });
    }),
);
