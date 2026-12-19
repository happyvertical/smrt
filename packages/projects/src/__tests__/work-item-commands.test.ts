import { randomUUID } from 'node:crypto';
import { getTestDatabase } from '@happyvertical/smrt-core';
import {
  disableTenancy,
  enableTenancy,
  withTenant,
} from '@happyvertical/smrt-tenancy';
import type { DatabaseInterface } from '@happyvertical/sql';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  assertWorkItemClaimAllowsMove,
  WorkItemClaimsService,
} from '../claims/service.js';
import { CommentCollection } from '../collections/Comments.js';
import { RepositoryCollection } from '../collections/Repositories.js';
import { WorkItemCollection } from '../collections/WorkItems.js';
import {
  WorkItemEvent,
  WorkItemEventCollection,
} from '../models/WorkItemEvent.js';
import {
  type WorkItemCommandOptions,
  WorkItemCommandService,
} from '../work-items/commands.js';
import {
  WorkItemAccessDenied,
  type WorkItemCaller,
  WorkItemRequestConflict,
} from '../work-items/requests.js';
import { WorkItemWorkflowService } from '../workflows/index.js';
import {
  seedWorkItemClaimFixture,
  workItemClaimFixtureClasses,
} from './work-item-claim-fixture.js';

type Fixture = Awaited<ReturnType<typeof seedWorkItemClaimFixture>>;

describe.each([
  'sqlite',
  'pglite',
] as const)('work item commands (%s)', (type) => {
  let db: DatabaseInterface;
  let fixture: Fixture;
  let commands: WorkItemCommandService;
  let claims: WorkItemClaimsService;
  let authorize: ReturnType<typeof vi.fn<WorkItemCommandOptions['authorize']>>;
  let alice: WorkItemCaller;
  let bob: WorkItemCaller;
  let agent: WorkItemCaller;

  beforeEach(async () => {
    db = await getTestDatabase({
      type,
      classes: [
        ...workItemClaimFixtureClasses,
        '@happyvertical/smrt-projects:Repository',
      ],
    });
    enableTenancy();
    fixture = await seedWorkItemClaimFixture(db);
    const caller = (user: { tenantId: string; userId: string }) => ({
      tenantId: user.tenantId,
      callerId: user.userId,
    });
    alice = caller(fixture.alice);
    bob = caller(fixture.bob);
    agent = caller(fixture.agent);
    authorize = vi.fn(() => true);
    commands = new WorkItemCommandService({ db, authorize });
    claims = new WorkItemClaimsService({ db, authorize: () => true });
  });

  afterEach(async () => {
    vi.restoreAllMocks();
    disableTenancy();
    await db?.close?.();
  });

  const inTenant = <T>(run: () => Promise<T>) =>
    withTenant({ tenantId: fixture.tenantId }, run);

  const workItem = () =>
    inTenant(async () => {
      const items = await WorkItemCollection.create({ db });
      const item = await items.get(fixture.workItemId, { cache: false });
      if (!item) throw new Error('Expected the fixture work item.');
      return item;
    });

  const history = () =>
    inTenant(async () => {
      const events = await WorkItemEventCollection.create({ db });
      return events.list({
        where: { workItemId: fixture.workItemId },
        orderBy: 'version',
      });
    });

  const target = async () => ({
    workItemId: fixture.workItemId,
    expectedVersion: (await workItem()).version,
  });

  it('updates fields and labels under the expected version with one event', async () => {
    const before = await workItem();
    const result = await commands.update(alice, {
      ...(await target()),
      title: 'Renamed',
      body: 'Line one\nLine two',
      priority: 3,
      neededBy: '2027-01-02T03:04:05.000Z',
      addLabels: ['bug', 'ui', 'bug'],
    });
    expect(result).toEqual({
      workItemId: fixture.workItemId,
      version: before.version + 1,
      state: 'open',
    });
    const after = await workItem();
    expect(after).toMatchObject({
      title: 'Renamed',
      body: 'Line one\nLine two',
      priority: 3,
      labels: ['bug', 'ui'],
      version: before.version + 1,
    });
    expect(new Date(after.neededBy as Date).toISOString()).toBe(
      '2027-01-02T03:04:05.000Z',
    );
    await commands.update(alice, {
      ...(await target()),
      removeLabels: ['bug'],
      addLabels: ['backend'],
      neededBy: null,
    });
    expect(await workItem()).toMatchObject({
      labels: ['ui', 'backend'],
      neededBy: null,
    });
    const events = await history();
    expect(events.map((event) => event.type)).toEqual(['updated', 'updated']);
    expect(JSON.parse(events[0].data)).toMatchObject({
      changes: {
        title: { from: 'Claims proof', to: 'Renamed' },
        body: true,
        priority: { from: 0, to: 3 },
        labels: { added: ['bug', 'ui'], removed: [] },
      },
    });
    expect(events[0].actorId).toBe(alice.callerId);
    expect(JSON.parse(events[1].data).changes.labels).toEqual({
      added: ['backend'],
      removed: ['bug'],
    });
    expect(authorize).toHaveBeenCalledWith(
      expect.objectContaining({ caller: alice, operation: 'update' }),
    );
  });

  it('refuses stale versions, invalid input, denied callers and foreign tenants without writing', async () => {
    const before = await workItem();
    await expect(
      commands.update(alice, {
        workItemId: fixture.workItemId,
        expectedVersion: before.version + 1,
        title: 'Stale',
      }),
    ).rejects.toMatchObject({ code: 'conflict' });
    await expect(commands.update(alice, await target())).rejects.toBeInstanceOf(
      TypeError,
    );
    await expect(
      commands.update(alice, { ...(await target()), title: '' }),
    ).rejects.toBeInstanceOf(TypeError);
    await expect(
      commands.update(alice, {
        ...(await target()),
        addLabels: ['x'],
        removeLabels: ['x'],
      }),
    ).rejects.toBeInstanceOf(TypeError);
    await expect(
      commands.update(alice, { ...(await target()), priority: -1 }),
    ).rejects.toBeInstanceOf(TypeError);
    authorize.mockReturnValueOnce(false);
    await expect(
      commands.update(alice, { ...(await target()), title: 'Denied' }),
    ).rejects.toBeInstanceOf(WorkItemAccessDenied);
    await expect(
      commands.update(
        {
          tenantId: fixture.foreign.tenantId,
          callerId: fixture.foreign.userId,
        },
        { ...(await target()), title: 'Foreign' },
      ),
    ).rejects.toMatchObject({ code: 'conflict' });
    expect(await workItem()).toMatchObject({
      title: 'Claims proof',
      version: before.version,
    });
    expect(await history()).toEqual([]);
  });

  it('replays a request key without a second write and refuses reuse for other input', async () => {
    const input = {
      ...(await target()),
      title: 'Once',
      requestKey: 'update-1',
    };
    const first = await commands.update(alice, input);
    await expect(commands.update(alice, input)).resolves.toEqual(first);
    expect((await workItem()).version).toBe(first.version);
    expect(await history()).toHaveLength(1);
    await expect(
      commands.update(alice, { ...input, title: 'Twice' }),
    ).rejects.toBeInstanceOf(WorkItemRequestConflict);
    authorize.mockReturnValueOnce(false);
    await expect(commands.update(alice, input)).rejects.toBeInstanceOf(
      WorkItemAccessDenied,
    );
    const comment = { workItemId: fixture.workItemId, body: 'Hello' };
    const posted = await commands.comment(alice, {
      ...comment,
      requestKey: 'comment-1',
    });
    await expect(
      commands.comment(alice, { ...comment, requestKey: 'comment-1' }),
    ).resolves.toEqual(posted);
  });

  it('adds a comment written by the caller', async () => {
    const before = await workItem();
    const result = await commands.comment(bob, {
      workItemId: fixture.workItemId,
      body: 'Looks good\nShip it',
    });
    expect(result.version).toBe(before.version + 1);
    const comment = await inTenant(async () =>
      (await CommentCollection.create({ db })).get(result.commentId),
    );
    expect(comment).toMatchObject({
      workItemId: fixture.workItemId,
      body: 'Looks good\nShip it',
      author: bob.callerId,
    });
    expect((await workItem()).commentsCount).toBe(before.commentsCount + 1);
    const [event] = await history();
    expect(event).toMatchObject({ type: 'commented', actorId: bob.callerId });
    expect(JSON.parse(event.data)).toEqual({ commentId: result.commentId });
    await expect(
      commands.comment(bob, { workItemId: fixture.workItemId, body: '  ' }),
    ).rejects.toBeInstanceOf(TypeError);
    await expect(
      commands.comment(bob, {
        workItemId: fixture.workItemId,
        expectedVersion: before.version,
        body: 'Stale',
      }),
    ).rejects.toMatchObject({ code: 'conflict' });
  });

  it('assigns through the claims service with its event and the host authorizer', async () => {
    const result = await commands.assign(alice, {
      ...(await target()),
      target: { kind: 'group', groupId: fixture.groupId },
      requestKey: 'assign-1',
    });
    expect(result).toMatchObject({
      groupId: fixture.groupId,
      profileId: null,
      version: (await workItem()).version,
    });
    expect((await history()).map((event) => event.type)).toEqual([
      'assignment_changed',
    ]);
    expect(authorize).toHaveBeenCalledWith(
      expect.objectContaining({ operation: 'assign' }),
    );
    authorize.mockReturnValueOnce(false);
    await expect(
      commands.assign(alice, { ...(await target()), target: null }),
    ).rejects.toMatchObject({ code: 'forbidden' });
    await claims.acquire(fixture.bob, { workItemId: fixture.workItemId });
    await expect(
      commands.assign(alice, { ...(await target()), target: null }),
    ).rejects.toMatchObject({ code: 'conflict' });
  });

  it('closes and reopens, refusing a repeated transition', async () => {
    const closed = await commands.close(alice, {
      ...(await target()),
      reason: 'Done',
    });
    expect(closed.state).toBe('closed');
    expect((await workItem()).state).toBe('closed');
    await expect(commands.close(alice, await target())).rejects.toMatchObject({
      code: 'conflict',
    });
    const reopened = await commands.reopen(alice, await target());
    expect(reopened).toMatchObject({
      state: 'open',
      version: closed.version + 1,
    });
    const events = await history();
    expect(events.map((event) => event.type)).toEqual(['closed', 'reopened']);
    expect(JSON.parse(events[0].data)).toEqual({
      from: 'open',
      to: 'closed',
      reason: 'Done',
    });
  });

  it('refuses to close over a live claim unless its holder presents the fence', async () => {
    const lease = await claims.acquire(fixture.agent, {
      workItemId: fixture.workItemId,
      leaseMs: 60_000,
    });
    await expect(commands.close(alice, await target())).rejects.toMatchObject({
      code: 'conflict',
    });
    await expect(
      commands.close(alice, {
        ...(await target()),
        claimGeneration: lease.generation,
        claimVersion: lease.version,
      }),
    ).rejects.toMatchObject({ code: 'forbidden' });
    await expect(
      commands.close(agent, {
        ...(await target()),
        claimGeneration: lease.generation,
        claimVersion: lease.version + 1,
      }),
    ).rejects.toMatchObject({ code: 'conflict' });
    expect((await workItem()).state).toBe('open');

    // close(fence) then release(fence) in one caller transaction.
    const transaction = db.transaction?.bind(db);
    if (!transaction) throw new Error('Expected transactions.');
    const expectedVersion = (await workItem()).version;
    await inTenant(() =>
      transaction(async (tx) => {
        await new WorkItemCommandService({ db: tx, authorize }).close(agent, {
          workItemId: fixture.workItemId,
          expectedVersion,
          claimGeneration: lease.generation,
          claimVersion: lease.version,
        });
        await new WorkItemClaimsService({
          db: tx,
          authorize: () => true,
        }).release(fixture.agent, lease);
      }),
    );
    expect((await workItem()).state).toBe('closed');
    expect((await history()).slice(-2).map((event) => event.type)).toEqual([
      'closed',
      'claim_released',
    ]);
  });

  it('lets an administrator revoke and then close without the fence', async () => {
    const lease = await claims.acquire(fixture.agent, {
      workItemId: fixture.workItemId,
      leaseMs: 60_000,
    });
    const transaction = db.transaction?.bind(db);
    if (!transaction) throw new Error('Expected transactions.');
    const before = await workItem();
    await inTenant(() =>
      transaction(async (tx) => {
        await new WorkItemClaimsService({
          db: tx,
          authorize: () => true,
        }).revoke(fixture.alice, lease);
        await new WorkItemCommandService({ db: tx, authorize }).close(alice, {
          workItemId: fixture.workItemId,
          expectedVersion: before.version + 1,
        });
      }),
    );
    expect(await workItem()).toMatchObject({
      state: 'closed',
      version: before.version + 2,
    });
    expect((await history()).slice(-2).map((event) => event.type)).toEqual([
      'claim_revoked',
      'closed',
    ]);
  });

  it('lets an agent release first and then close without a fence', async () => {
    const lease = await claims.acquire(fixture.agent, {
      workItemId: fixture.workItemId,
      leaseMs: 60_000,
    });
    await claims.release(fixture.agent, lease);
    await expect(commands.close(agent, await target())).resolves.toMatchObject({
      state: 'closed',
    });
    await expect(
      commands.reopen(agent, {
        ...(await target()),
        claimGeneration: lease.generation,
        claimVersion: lease.version,
      }),
    ).rejects.toMatchObject({ code: 'conflict' });
  });

  it('composes a terminal move, close and release, and rolls all back with the caller', async () => {
    const { tenantId, workflowId, laneId, workItemId } = fixture;
    const terminalLaneId = randomUUID();
    const workflow = new WorkItemWorkflowService(
      db,
      () => true,
      assertWorkItemClaimAllowsMove,
    );
    await inTenant(() =>
      workflow.saveWorkflow(
        { tenantId, actorId: alice.callerId },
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
    const lease = await claims.acquire(fixture.agent, {
      workItemId,
      leaseMs: 60_000,
    });
    const before = await workItem();
    const eventsBefore = (await history()).length;
    const transaction = db.transaction?.bind(db);
    if (!transaction) throw new Error('Expected transactions.');
    const finish = (abort: boolean) =>
      inTenant(() =>
        transaction(async (tx) => {
          const fence = {
            claimGeneration: lease.generation,
            claimVersion: lease.version,
          };
          await new WorkItemWorkflowService(
            tx,
            () => true,
            assertWorkItemClaimAllowsMove,
          ).move(
            { tenantId, actorId: agent.callerId },
            {
              workItemId,
              expectedVersion: before.version,
              laneId: terminalLaneId,
              ...fence,
            },
          );
          await new WorkItemCommandService({ db: tx, authorize }).close(agent, {
            workItemId,
            expectedVersion: before.version + 1,
            ...fence,
          });
          await new WorkItemClaimsService({
            db: tx,
            authorize: () => true,
          }).release(fixture.agent, lease);
          if (abort) throw new Error('abort enclosing write');
        }),
      );
    await expect(finish(true)).rejects.toThrow('abort enclosing write');
    expect(await workItem()).toMatchObject({
      state: 'open',
      version: before.version,
    });
    expect(await history()).toHaveLength(eventsBefore);
    await expect(
      claims.current(fixture.agent, workItemId),
    ).resolves.toMatchObject({ generation: lease.generation, state: 'active' });

    await finish(false);
    expect(await workItem()).toMatchObject({
      state: 'closed',
      version: before.version + 3,
    });
    expect((await history()).slice(-3).map((event) => event.type)).toEqual([
      'workflow.moved',
      'closed',
      'claim_released',
    ]);
  });

  it('rolls back the item change when the event cannot be written', async () => {
    const before = await workItem();
    vi.spyOn(WorkItemEvent.prototype, 'save').mockRejectedValueOnce(
      new Error('history unavailable'),
    );
    await expect(
      commands.update(alice, { ...(await target()), title: 'Lost' }),
    ).rejects.toThrow('history unavailable');
    expect(await workItem()).toMatchObject({
      title: before.title,
      version: before.version,
    });
  });

  it('refuses repository-backed items', async () => {
    const repository = await inTenant(async () =>
      (await RepositoryCollection.create({ db })).create({
        owner: 'forge',
        name: 'remote',
      }),
    );
    await db.query(
      'UPDATE work_items SET repository_id = ? WHERE id = ?',
      repository.id,
      fixture.workItemId,
    );
    const before = await workItem();
    await expect(
      commands.update(alice, { ...(await target()), title: 'Remote' }),
    ).rejects.toMatchObject({ code: 'unavailable' });
    await expect(
      commands.assign(alice, { ...(await target()), target: null }),
    ).rejects.toMatchObject({ code: 'unavailable' });
    expect((await workItem()).version).toBe(before.version);
  });
});
