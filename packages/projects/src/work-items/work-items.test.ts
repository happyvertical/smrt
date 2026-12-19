import {
  durableAttentionActionHref,
  parseDurableAttentionFeed,
} from '@happyvertical/smrt-attention';
import { getTestDatabase } from '@happyvertical/smrt-core';
import {
  disableTenancy,
  enableTenancy,
  withTenant,
} from '@happyvertical/smrt-tenancy';
import type { DatabaseInterface } from '@happyvertical/sql';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import '../models/WorkItemEvent.js';
import '../models/WorkItemOrigin.js';
import '../models/WorkItemRequest.js';
import '../workflows/models.js';
import { ProjectCollection } from '../collections/Projects.js';
import { WorkItemCollection } from '../collections/WorkItems.js';
import { createWorkItemAttentionSource } from './attention.js';
import { WorkItemCreateService, WorkItemKeyConflict } from './create.js';
import {
  type AuthoritativeWorkItem,
  WorkItemExternalSourceService,
  WorkItemSourceConflict,
} from './external.js';
import { WorkItemKeySettingsService } from './key-settings.js';
import { WorkItemClaimableService } from './queue.js';
import { WorkItemAccessDenied, WorkItemRequestConflict } from './requests.js';

const tenantId = '11111111-1111-4111-8111-111111111111';
const otherTenant = '22222222-2222-4222-8222-222222222222';
const callerId = '33333333-3333-4333-8333-333333333333';
const caller = { tenantId, callerId };
const ref = {
  connectionId: 'installation-1',
  sourceType: 'issue',
  externalId: 'Opaque:/#037',
};
const active = {
  owner: 'local',
  status: 'active',
  revision: 1,
  title: 'Needs review',
  href: 'https://issues.example/037',
} as const;
const syncInput = { ref, requestKey: 'first' };
const classes = [
  'Project',
  'WorkItemKeySettings',
  'WorkItem',
  'WorkItemOrigin',
  'WorkItemEvent',
  'WorkItemRequest',
  'Workflow',
  'WorkItemType',
  'Lane',
  'WorkItemWorkflowPlacement',
];

const databases = ['sqlite', 'pglite'] as const;
describe.each(
  databases,
)('Work Item external and caller identities (%s)', (type) => {
  let db: DatabaseInterface;
  let source: AuthoritativeWorkItem | null;
  let canUseItem: boolean;
  let external: WorkItemExternalSourceService;
  let creation: WorkItemCreateService;

  beforeEach(async () => {
    db = await getTestDatabase({ type, url: ':memory:', classes });
    enableTenancy();
    source = active;
    canUseItem = true;
    external = new WorkItemExternalSourceService({
      db,
      resolveSource: async ({ caller, ref }) =>
        caller.tenantId === tenantId &&
        ref.connectionId.startsWith('installation-')
          ? source
          : null,
      authorizeItem: () => canUseItem,
    });
    creation = new WorkItemCreateService({ db, authorize: () => canUseItem });
  });

  afterEach(async () => {
    disableTenancy();
    await db?.close?.();
  });

  it('converges identical and independent requests to one identity and protects revisions around a tombstone', async () => {
    const outcomes = await Promise.all([
      external.sync(caller, syncInput),
      external.sync(caller, syncInput),
      external.sync(caller, { ...syncInput, requestKey: 'separate' }),
    ]);
    const [first] = outcomes;
    expect(
      outcomes.every(
        (outcome) => JSON.stringify(outcome) === JSON.stringify(first),
      ),
    ).toBe(true);
    expect(first).toMatchObject({
      owner: 'local',
      status: 'active',
      href: active.href,
    });
    expect(first).toHaveProperty('workItemId');
    source = { ...active, title: 'Conflict at same revision' };
    await expect(
      external.sync(caller, { ...syncInput, requestKey: 'rev-conflict' }),
    ).rejects.toBeInstanceOf(WorkItemSourceConflict);
    source = { ...active, revision: 2, title: 'Renamed' };
    expect(
      await external.sync(caller, { ...syncInput, requestKey: 'update' }),
    ).toEqual(first);
    source = { owner: 'local', status: 'deleted', revision: 3 };
    const deleted = await external.sync(caller, {
      ...syncInput,
      requestKey: 'delete',
    });
    expect(deleted).toEqual({
      owner: 'local',
      status: 'deleted',
      workItemId: 'workItemId' in first ? first.workItemId : null,
    });
    source = active;
    expect(await external.sync(caller, syncInput)).toEqual(deleted);
    expect(
      await external.sync(caller, { ...syncInput, requestKey: 'late' }),
    ).toEqual(deleted);
    source = { ...active, revision: 4, title: 'Restored' };
    expect(
      await external.sync(caller, { ...syncInput, requestKey: 'restore' }),
    ).toEqual(first);
    expect(await external.resolve(caller, ref)).toEqual(first);
    const { rows } = await db.query('SELECT title, version FROM work_items');
    expect(rows).toHaveLength(1);
    expect(rows[0]?.title).toBe('Restored');
    expect(Number(rows[0]?.version)).toBe(3);
  });

  it('keeps a deletion first, scopes opaque ids by connection and rejects unauthorized or malformed authority', async () => {
    source = { owner: 'local', status: 'deleted', revision: 2 };
    const deleted = { owner: 'local', status: 'deleted', workItemId: null };
    expect(await external.sync(caller, syncInput)).toEqual(deleted);
    source = active;
    expect(
      await external.sync(caller, { ...syncInput, requestKey: 'old' }),
    ).toEqual(deleted);
    const secondRef = { ...ref, connectionId: 'installation-2' };
    await expect(
      external.sync(caller, {
        ref: secondRef,
        requestKey: syncInput.requestKey,
      }),
    ).rejects.toBeInstanceOf(WorkItemRequestConflict);
    expect(
      await external.sync(caller, { ref: secondRef, requestKey: 'second' }),
    ).toMatchObject({ status: 'active' });
    await expect(
      external.sync(caller, {
        ref: { ...ref, connectionId: 'untrusted' },
        requestKey: 'deny',
      }),
    ).rejects.toBeInstanceOf(WorkItemAccessDenied);
    expect(
      await external.resolve({ ...caller, tenantId: otherTenant }, secondRef),
    ).toBeNull();
    await expect(
      withTenant({ tenantId: otherTenant }, () =>
        external.resolve(caller, secondRef),
      ),
    ).rejects.toThrow(/tenant/i);
    canUseItem = false;
    expect(await external.resolve(caller, secondRef)).toBeNull();
    await expect(
      external.sync(caller, { ref: secondRef, requestKey: 'second' }),
    ).rejects.toBeInstanceOf(WorkItemAccessDenied);
    canUseItem = true;
    const hinted = { ...ref, href: active.href };
    await expect(external.resolve(caller, hinted)).rejects.toBeInstanceOf(
      TypeError,
    );
    source = { ...active, href: 'https://user:secret@issues.example/037' };
    await expect(external.sync(caller, syncInput)).rejects.toBeInstanceOf(
      TypeError,
    );
    source = { ...active, revision: -1 };
    await expect(external.sync(caller, syncInput)).rejects.toBeInstanceOf(
      TypeError,
    );
  });

  it('returns the remote owner link and leaves no local item for Attention to duplicate', async () => {
    source = { owner: 'remote', href: 'https://owner.example/work/12' };
    expect(await external.resolve(caller, ref)).toEqual(source);
    expect(await external.sync(caller, syncInput)).toEqual(source);
    const { rows } = await db.query('SELECT id FROM work_items');
    expect(rows).toEqual([]);
  });

  it('refuses fresh and replayed remote handoffs while a native Work Item remains bound', async () => {
    const remote = {
      owner: 'remote',
      href: 'https://owner.example/work/12',
    } as const;
    const remoteInput = { ref, requestKey: 'remote-before-binding' };
    source = remote;
    expect(await external.sync(caller, remoteInput)).toEqual(remote);
    source = active;
    const local = await external.sync(caller, syncInput);
    expect(local).toMatchObject({ owner: 'local', status: 'active' });
    if (local.owner !== 'local' || local.status !== 'active')
      throw new Error('Expected local binding');

    source = remote;
    const fresh = { ref, requestKey: 'handoff-attempt' };
    for (const input of [fresh, remoteInput, syncInput]) {
      await expect(external.sync(caller, input)).rejects.toBeInstanceOf(
        WorkItemSourceConflict,
      );
    }
    await expect(external.resolve(caller, ref)).rejects.toBeInstanceOf(
      WorkItemSourceConflict,
    );
    canUseItem = false;
    expect(await external.resolve(caller, ref)).toBeNull();
    await expect(external.sync(caller, fresh)).rejects.toBeInstanceOf(
      WorkItemAccessDenied,
    );
    canUseItem = true;
    expect(
      (await db.query('SELECT id FROM work_item_requests')).rows,
    ).toHaveLength(2);
    expect(
      (await db.query('SELECT id FROM work_item_events')).rows,
    ).toHaveLength(1);
    expect(
      (await db.query('SELECT deleted_at FROM work_item_origins')).rows,
    ).toEqual([{ deleted_at: null }]);

    const queue = new WorkItemClaimableService({
      db,
      claims: { isClaimable: async () => true },
      authorizeRead: () => true,
    });
    const attention = createWorkItemAttentionSource({
      queue,
      authorize: () => true,
      resolveProject: () => null,
    });
    expect(await queue.list({ tenantId, userId: callerId })).toMatchObject({
      items: [{ id: local.workItemId, version: 0 }],
    });
    expect(
      await attention.list({ tenantId, subject: callerId, permissions: [] }),
    ).toMatchObject([{ id: `work-item-${local.workItemId}` }]);

    source = { owner: 'local', status: 'deleted', revision: 2 };
    await expect(external.sync(caller, fresh)).resolves.toMatchObject({
      owner: 'local',
      status: 'deleted',
      workItemId: local.workItemId,
    });
    source = remote;
    await expect(
      external.sync(caller, { ref, requestKey: 'handoff-after-tombstone' }),
    ).rejects.toBeInstanceOf(WorkItemSourceConflict);
    await expect(external.resolve(caller, ref)).rejects.toBeInstanceOf(
      WorkItemSourceConflict,
    );
    expect(
      (await db.query('SELECT id FROM work_item_requests')).rows,
    ).toHaveLength(3);
  });

  it('checks remote handoffs against an uncommitted native binding on the caller executor', async () => {
    const remote = {
      owner: 'remote',
      href: 'https://owner.example/work/12',
    } as const;
    const handoff = { ref, requestKey: 'transaction-handoff' };
    await expect(
      db.transaction?.(async (tx) => {
        const service = new WorkItemExternalSourceService({
          db: tx,
          resolveSource: async () => source,
          authorizeItem: () => true,
        });
        await service.sync(caller, syncInput);
        source = remote;
        await service.sync(caller, handoff);
      }),
    ).rejects.toBeInstanceOf(WorkItemSourceConflict);
    expect((await db.query('SELECT id FROM work_items')).rows).toHaveLength(0);
    expect(
      (await db.query('SELECT id FROM work_item_origins')).rows,
    ).toHaveLength(0);
    expect(
      (await db.query('SELECT id FROM work_item_events')).rows,
    ).toHaveLength(0);
    expect(
      (await db.query('SELECT id FROM work_item_requests')).rows,
    ).toHaveLength(0);
    expect(await external.sync(caller, handoff)).toEqual(remote);
  });

  it('rolls back source receipts, origin and item together on the caller executor', async () => {
    const makeBound = (tx: DatabaseInterface) =>
      new WorkItemExternalSourceService({
        db: tx,
        resolveSource: async () => source,
        authorizeItem: () => true,
      });
    await expect(
      db.transaction?.(async (tx) => {
        expect(await makeBound(tx).sync(caller, syncInput)).toMatchObject({
          status: 'active',
        });
        throw new Error('rollback external write');
      }),
    ).rejects.toThrow('rollback external write');
    expect((await db.query('SELECT id FROM work_items')).rows).toHaveLength(0);
    expect(
      (await db.query('SELECT id FROM work_item_origins')).rows,
    ).toHaveLength(0);
    expect(
      (await db.query('SELECT id FROM work_item_requests')).rows,
    ).toHaveLength(0);
    expect(await external.sync(caller, syncInput)).toMatchObject({
      status: 'active',
    });
  });

  it('deduplicates native retries per caller, rejects payload changes and joins caller rollback', async () => {
    const request = { requestKey: 'tablet-1', title: 'Native item' };
    const [one, replay] = await Promise.all([
      creation.create(caller, request),
      creation.create(caller, { ...request, priority: 0, projectId: null }),
    ]);
    expect(replay).toEqual(one);
    await expect(
      creation.create(caller, { ...request, body: 'new' }),
    ).rejects.toBeInstanceOf(WorkItemRequestConflict);
    const distinct = await creation.create(
      { ...caller, callerId: 'tablet-2' },
      request,
    );
    expect(distinct).not.toEqual(one);
    expect(
      await creation.create({ ...caller, tenantId: otherTenant }, request),
    ).not.toEqual(one);
    canUseItem = false;
    await expect(creation.create(caller, request)).rejects.toBeInstanceOf(
      WorkItemAccessDenied,
    );
    canUseItem = true;
    const second = { ...request, requestKey: 'rollback' };
    await expect(
      db.transaction?.(async (tx) => {
        const bound = new WorkItemCreateService({
          db: tx,
          authorize: () => true,
        });
        await bound.create(caller, second);
        throw new Error('caller rollback');
      }),
    ).rejects.toThrow('caller rollback');
    await creation.create(caller, second);
    const { rows } = await db.query('SELECT id FROM work_item_events');
    expect(rows).toHaveLength(4);
  });

  describe('human-readable keys', () => {
    const makeProject = (workItemKeyPrefix: string | null, tenant = tenantId) =>
      withTenant({ tenantId: tenant }, async () => {
        const projects = await ProjectCollection.create({ db });
        return String(
          (
            await projects.create({
              tenantId: tenant,
              title: `Project ${String(workItemKeyPrefix)}`,
              workItemKeyPrefix,
            })
          ).id,
        );
      });

    it('allocates distinct consecutive keys to repositoryless items, even concurrently', async () => {
      const projectId = await makeProject('WORK');
      const results = await Promise.all(
        [1, 2, 3, 4, 5].map((n) =>
          creation.create(caller, {
            requestKey: `k${String(n)}`,
            title: `Item ${String(n)}`,
            projectId,
          }),
        ),
      );
      expect(results.map((r) => r.key).sort()).toEqual([
        'WORK-1',
        'WORK-2',
        'WORK-3',
        'WORK-4',
        'WORK-5',
      ]);
      const { rows } = await db.query(
        'SELECT repository_id FROM work_items WHERE project_id = ?',
        projectId,
      );
      expect(rows.every((row) => row.repository_id == null)).toBe(true);
      const next = await creation.create(caller, {
        requestKey: 'k6',
        title: 'Next',
        projectId,
      });
      expect(next.key).toBe('WORK-6');
    });

    it('replays the same key, and leaves items without a prefix or project unkeyed', async () => {
      const projectId = await makeProject('WORK');
      const input = { requestKey: 'replay', title: 'Once', projectId };
      const first = await creation.create(caller, input);
      expect(await creation.create(caller, input)).toEqual(first);
      expect(first.key).toBe('WORK-1');
      const plain = await makeProject(null);
      expect(
        (
          await creation.create(caller, {
            requestKey: 'plain',
            title: 'No prefix',
            projectId: plain,
          })
        ).key,
      ).toBeNull();
      expect(
        (await creation.create(caller, { requestKey: 'loose', title: 'Loose' }))
          .key,
      ).toBeNull();
    });

    it('rolls the number back with a failed create and never reuses one', async () => {
      const projectId = await makeProject('WORK');
      await expect(
        db.transaction?.(async (tx) => {
          await new WorkItemCreateService({
            db: tx,
            authorize: () => true,
          }).create(caller, { requestKey: 'rb', title: 'Rollback', projectId });
          throw new Error('caller rollback');
        }),
      ).rejects.toThrow('caller rollback');
      const kept = await creation.create(caller, {
        requestKey: 'kept',
        title: 'Kept',
        projectId,
      });
      expect(kept.key).toBe('WORK-1');
    });

    it('accepts an explicit key only from a trusted caller and keeps it unique per tenant', async () => {
      const projectId = await makeProject('WORK');
      const request = { requestKey: 'carry', title: 'Carried', key: 'WORK-40' };
      await expect(
        creation.create(caller, { ...request, projectId }),
      ).rejects.toBeInstanceOf(WorkItemAccessDenied);
      const trusted = new WorkItemCreateService({
        db,
        authorize: () => true,
        authorizeExplicitKey: () => true,
      });
      const carried = await trusted.create(caller, { ...request, projectId });
      expect(carried.key).toBe('WORK-40');
      expect(await trusted.create(caller, { ...request, projectId })).toEqual(
        carried,
      );
      await expect(
        trusted.create(caller, {
          requestKey: 'dup',
          title: 'Duplicate',
          key: 'WORK-40',
        }),
      ).rejects.toBeInstanceOf(WorkItemKeyConflict);
      await expect(
        trusted.create(caller, {
          requestKey: 'bad',
          title: 'Bad',
          key: 'work 1',
        }),
      ).rejects.toBeInstanceOf(TypeError);
      // Allocation continues after the carried-over number.
      expect(
        (
          await trusted.create(caller, {
            requestKey: 'after',
            title: 'After',
            projectId,
          })
        ).key,
      ).toBe('WORK-41');
      // The same key is free in another tenant.
      expect(
        (
          await trusted.create(
            { ...caller, tenantId: otherTenant },
            { requestKey: 'carry', title: 'Other tenant', key: 'WORK-40' },
          )
        ).key,
      ).toBe('WORK-40');
    });

    describe('workspace keys for items without a project', () => {
      let allowSettings = true;
      let settings: WorkItemKeySettingsService;
      const trusted = () =>
        new WorkItemCreateService({
          db,
          authorize: () => true,
          authorizeExplicitKey: () => true,
        });
      beforeEach(() => {
        allowSettings = true;
        settings = new WorkItemKeySettingsService({
          db,
          authorize: () => allowSettings,
        });
      });
      const loose = (requestKey: string, service = creation) =>
        service.create(caller, { requestKey, title: requestKey });

      it('issues no key until a prefix is set, then distinct consecutive keys under concurrency', async () => {
        expect(await settings.getPrefix(caller)).toBeNull();
        expect((await loose('before')).key).toBeNull();
        await settings.setPrefix(caller, 'WORK');
        expect(await settings.getPrefix(caller)).toBe('WORK');
        const results = await Promise.all(
          ['a', 'b', 'c', 'd', 'e'].map((n) => loose(n)),
        );
        expect(results.map((r) => r.key).sort()).toEqual([
          'WORK-1',
          'WORK-2',
          'WORK-3',
          'WORK-4',
          'WORK-5',
        ]);
        // The workspace prefix is per tenant.
        expect(
          (
            await creation.create(
              { ...caller, tenantId: otherTenant },
              { requestKey: 'x', title: 'Other tenant' },
            )
          ).key,
        ).toBeNull();
      });

      it('replays the stored key, rolls a failed create back and finds the item by key', async () => {
        await settings.setPrefix(caller, 'WORK');
        const first = await loose('once');
        expect(await loose('once')).toEqual(first);
        expect(first.key).toBe('WORK-1');
        await expect(
          db.transaction?.(async (tx) => {
            await new WorkItemCreateService({
              db: tx,
              authorize: () => true,
            }).create(caller, { requestKey: 'rb', title: 'Rollback' });
            throw new Error('caller rollback');
          }),
        ).rejects.toThrow('caller rollback');
        expect((await loose('next')).key).toBe('WORK-2');
        const queue = new WorkItemClaimableService({
          db,
          claims: { isClaimable: async () => true },
          authorizeRead: () => true,
        });
        expect(
          await queue.getByKey({ tenantId, userId: callerId }, 'WORK-1'),
        ).toMatchObject({ id: first.workItemId, projectId: null });
      });

      it('leaves project items on their own sequence', async () => {
        await settings.setPrefix(caller, 'WORK');
        const projectId = await makeProject('OPS');
        expect(
          (
            await creation.create(caller, {
              requestKey: 'p',
              title: 'P',
              projectId,
            })
          ).key,
        ).toBe('OPS-1');
        const unkeyedProject = await makeProject(null);
        expect(
          (
            await creation.create(caller, {
              requestKey: 'q',
              title: 'Q',
              projectId: unkeyedProject,
            })
          ).key,
        ).toBeNull();
        expect((await loose('l')).key).toBe('WORK-1');
      });

      it('refuses a prefix that collides with a project prefix, in both directions', async () => {
        await makeProject('OPS');
        await expect(settings.setPrefix(caller, 'OPS')).rejects.toThrow(
          /already uses/,
        );
        await expect(settings.setPrefix(caller, 'work')).rejects.toThrow(
          /prefix/,
        );
        await settings.setPrefix(caller, 'WORK');
        await expect(makeProject('WORK')).rejects.toThrow(/workspace already/);
        // Clearing frees the prefix.
        await settings.setPrefix(caller, null);
        expect(await settings.getPrefix(caller)).toBeNull();
        expect(await makeProject('WORK')).toBeTruthy();
      });

      it('lets a trusted explicit key win without consuming the sequence', async () => {
        await settings.setPrefix(caller, 'WORK');
        const carried = await trusted().create(caller, {
          requestKey: 'carry',
          title: 'Carried',
          key: 'WORK-40',
        });
        expect(carried.key).toBe('WORK-40');
        const { rows } = await db.query(
          'SELECT sequence FROM work_item_key_settings WHERE tenant_id = ?',
          tenantId,
        );
        expect(Number(rows[0]?.sequence)).toBe(0);
        // Allocation continues after the carried-over number.
        expect((await loose('after')).key).toBe('WORK-41');
        await expect(
          trusted().create(caller, {
            requestKey: 'dup',
            title: 'Dup',
            key: 'WORK-40',
          }),
        ).rejects.toBeInstanceOf(WorkItemKeyConflict);
      });

      it('lets exactly one of a concurrent workspace and project save claim a prefix', async () => {
        const [workspace, project] = await Promise.allSettled([
          settings.setPrefix(caller, 'RACE'),
          makeProject('RACE'),
        ]);
        expect(
          [workspace, project].filter((r) => r.status === 'fulfilled'),
        ).toHaveLength(1);
        const { rows } = await db.query(
          'SELECT id FROM work_item_key_settings WHERE tenant_id = ?',
          tenantId,
        );
        expect(rows).toHaveLength(1);
      });

      it('survives two concurrent first uses of the settings row', async () => {
        await Promise.all([
          settings.setPrefix(caller, 'WORK'),
          settings.setPrefix(caller, 'WORK'),
          makeProject('OPS'),
        ]);
        const { rows } = await db.query(
          'SELECT id FROM work_item_key_settings WHERE tenant_id = ?',
          tenantId,
        );
        expect(rows).toHaveLength(1);
        expect(await settings.getPrefix(caller)).toBe('WORK');
      });

      it('keeps one tenant prefix and sequence apart from another', async () => {
        const other = { ...caller, tenantId: otherTenant };
        await settings.setPrefix(caller, 'WORK');
        await settings.setPrefix(other, 'WORK');
        expect((await loose('a')).key).toBe('WORK-1');
        expect((await loose('b')).key).toBe('WORK-2');
        expect(
          (await creation.create(other, { requestKey: 'a', title: 'a' })).key,
        ).toBe('WORK-1');
        await settings.setPrefix(other, null);
        expect(await settings.getPrefix(caller)).toBe('WORK');
        expect(await settings.getPrefix(other)).toBeNull();
      });

      it('skips numbers taken by carried-over keys and keeps the counter across a prefix change', async () => {
        await settings.setPrefix(caller, 'WORK');
        const projectId = await makeProject('OPS');
        // A project item carries over WORK-1; the workspace sequence must skip it.
        await trusted().create(caller, {
          requestKey: 'taken',
          title: 'Taken',
          projectId,
          key: 'WORK-1',
        });
        expect((await loose('a')).key).toBe('WORK-2');
        await settings.setPrefix(caller, 'DOCS');
        expect((await loose('b')).key).toBe('DOCS-3');
        await settings.setPrefix(caller, 'WORK');
        expect((await loose('c')).key).toBe('WORK-4');
      });

      it('requires permission to read or change the prefix', async () => {
        allowSettings = false;
        await expect(settings.setPrefix(caller, 'WORK')).rejects.toBeInstanceOf(
          WorkItemAccessDenied,
        );
        await expect(settings.getPrefix(caller)).rejects.toBeInstanceOf(
          WorkItemAccessDenied,
        );
        allowSettings = true;
        expect(await settings.getPrefix(caller)).toBeNull();
      });
    });

    it('maps a key taken between the check and the insert to a conflict', async () => {
      const trusted = new WorkItemCreateService({
        db,
        authorize: () => true,
        authorizeExplicitKey: () => true,
      });
      const original = WorkItemCollection.prototype.create;
      const spy = vi
        .spyOn(WorkItemCollection.prototype, 'create')
        .mockImplementationOnce(async function (
          this: WorkItemCollection,
          ...args
        ) {
          // The racing writer wins the unique index first.
          await original.call(this, {
            tenantId,
            title: 'Racer',
            key: 'RACE-1',
            keyNumber: null,
          });
          return original.apply(this, args);
        });
      await expect(
        trusted.create(caller, {
          requestKey: 'race',
          title: 'Loser',
          key: 'RACE-1',
        }),
      ).rejects.toBeInstanceOf(WorkItemKeyConflict);
      spy.mockRestore();
    });

    it('saves a project whose key sequence column is null and keeps allocating', async () => {
      const projectId = await makeProject('WORK');
      await creation.create(caller, { requestKey: 'a', title: 'A', projectId });
      await db.query(
        'UPDATE projects SET work_item_key_sequence = NULL WHERE id = ?',
        projectId,
      );
      await withTenant({ tenantId }, async () => {
        const projects = await ProjectCollection.create({ db });
        const project = await projects.get(
          { tenantId, id: projectId },
          { cache: false },
        );
        if (!project) throw new Error('missing project');
        project.title = 'Renamed';
        await project.save();
      });
      expect(
        (
          await creation.create(caller, {
            requestKey: 'b',
            title: 'B',
            projectId,
          })
        ).key,
      ).toBe('WORK-2');
    });

    it('enforces the prefix with a unique index as well as a check', async () => {
      const first = await makeProject('WORK');
      expect(first).toBeTruthy();
      const second = await makeProject('OPS');
      await expect(
        db.query(
          'UPDATE projects SET work_item_key_prefix = ? WHERE id = ?',
          'WORK',
          second,
        ),
      ).rejects.toThrow();
    });

    it('treats an empty prefix as no prefix', async () => {
      const projectId = await makeProject('');
      const { rows } = await db.query(
        'SELECT work_item_key_prefix FROM projects WHERE id = ?',
        projectId,
      );
      expect(rows[0]?.work_item_key_prefix).toBeNull();
      expect(
        (
          await creation.create(caller, {
            requestKey: 'e',
            title: 'E',
            projectId,
          })
        ).key,
      ).toBeNull();
    });

    it('skips a number already held by a carried-over key of another project', async () => {
      const first = await makeProject('WORK');
      const second = await makeProject('OPS');
      const trusted = new WorkItemCreateService({
        db,
        authorize: () => true,
        authorizeExplicitKey: () => true,
      });
      await trusted.create(caller, {
        requestKey: 'x',
        title: 'Foreign key',
        projectId: second,
        key: 'WORK-1',
      });
      expect(
        (
          await trusted.create(caller, {
            requestKey: 'y',
            title: 'Next',
            projectId: first,
          })
        ).key,
      ).toBe('WORK-2');
    });

    it('rejects a prefix that is malformed or used by another project in the tenant', async () => {
      await makeProject('WORK');
      await expect(makeProject('work')).rejects.toThrow(/prefix/);
      await expect(makeProject('WORK')).rejects.toThrow(/already uses/);
      expect(await makeProject('WORK', otherTenant)).toBeTruthy();
    });

    it('looks an item up by key only for a reader who may see it', async () => {
      const projectId = await makeProject('WORK');
      const { workItemId } = await creation.create(caller, {
        requestKey: 'find',
        title: 'Findable',
        projectId,
      });
      let readable = true;
      const queue = new WorkItemClaimableService({
        db,
        claims: { isClaimable: async () => true },
        authorizeRead: () => readable,
      });
      const actor = { tenantId, userId: callerId };
      expect(await queue.getByKey(actor, 'WORK-1')).toMatchObject({
        id: workItemId,
        key: 'WORK-1',
        projectId,
      });
      expect(await queue.getByKey(actor, 'WORK-2')).toBeNull();
      expect(
        await queue.getByKey({ ...actor, tenantId: otherTenant }, 'WORK-1'),
      ).toBeNull();
      readable = false;
      expect(await queue.getByKey(actor, 'WORK-1')).toBeNull();
      await expect(queue.getByKey(actor, 'nope')).rejects.toBeInstanceOf(
        TypeError,
      );
    });
  });

  it('filters visible claimable records in priority, due and id order and projects a v2-compatible local feed', async () => {
    const due = '2027-01-09T17:00:00.000Z';
    const later = '2027-01-10T17:00:00.000Z';
    const make = async (title: string, priority: number, neededBy?: string) =>
      (
        await creation.create(caller, {
          requestKey: title,
          title,
          priority,
          neededBy,
        })
      ).workItemId;
    const hidden = await make('Hidden', 100, due);
    const ineligible = await make('Ineligible', 50, due);
    const earliest = [
      await make('First', 10, due),
      await make('Tie', 10, due),
    ].sort();
    const after = await make('Later', 10, later);
    const blank = await make('No due date', 10);
    const low = await make('Low priority', 1, due);
    const queue = new WorkItemClaimableService({
      db,
      claims: {
        isClaimable: async (actor, id) =>
          actor.userId === callerId && id !== ineligible,
      },
      authorizeRead: (_actor, item) => item.id !== hidden,
    });
    const actor = { tenantId, userId: callerId };
    const { items } = await queue.list(actor, {
      projectId: null,
      minimumPriority: 10,
    });
    expect(items.map((item) => item.id)).toEqual([...earliest, after, blank]);
    expect(
      (await queue.list(actor, { minimumPriority: 10, dueBy: due })).items.map(
        (item) => item.id,
      ),
    ).toEqual(earliest);
    expect(
      (await queue.list({ ...actor, tenantId: otherTenant })).items,
    ).toEqual([]);
    await expect(
      queue.list(actor, { dueBy: 'tomorrow' }),
    ).rejects.toBeInstanceOf(TypeError);
    const attention = createWorkItemAttentionSource({
      queue,
      authorize: (scope) => scope.permissions.includes('attention.read'),
      resolveProject: () => null,
    });
    expect(
      await attention.list({ tenantId, subject: callerId, permissions: [] }),
    ).toBeNull();
    const rows = await attention.list({
      tenantId,
      subject: callerId,
      permissions: ['attention.read'],
    });
    expect(rows?.map((row) => row.id)).toEqual(
      [...earliest, after, blank, low].map((id) => `work-item-${id}`),
    );
    const config = { origin: 'https://service.example' };
    const feed = parseDurableAttentionFeed(
      {
        authority: { subject: callerId, grantId: callerId, expiresAt: later },
        company: { id: tenantId, name: 'Test company' },
        items: rows?.map(({ tenantId, subject: _subject, ...row }) => ({
          ...row,
          sourceId: attention.id,
          href: durableAttentionActionHref(config, {
            companyId: tenantId,
            id: row.id,
          }),
        })),
      },
      config,
    );
    expect(feed.items[0]).toMatchObject({
      id: `work-item-${earliest[0]}`,
      dueAt: due,
    });
  });
});

describe('Work Item Attention project scope', () => {
  it('forwards only matching native project coordinates and validates the external project ref', async () => {
    const projectId = '44444444-4444-4444-8444-444444444444';
    const workItemId = '55555555-5555-4555-8555-555555555555';
    const foreignProject = '66666666-6666-4666-8666-666666666666';
    const externalProjectRef = {
      product: 'work',
      tenantId: otherTenant,
      projectId: foreignProject,
    };
    const scope = {
      tenantId,
      subject: callerId,
      permissions: ['attention.read'],
    };
    const row = {
      id: workItemId,
      projectId,
      title: 'Pending work',
      priority: 0,
      version: 0,
      neededBy: null,
    };
    const build = (projectTenantId: string) =>
      createWorkItemAttentionSource({
        queue: { list: async () => ({ items: [row] }) },
        authorize: () => true,
        resolveProject: () => ({
          tenantId: projectTenantId,
          id: projectId,
          name: 'Native project',
          externalProjectRef,
        }),
      });
    expect(await build(otherTenant).list(scope)).toEqual([]);
    expect(await build(tenantId).list(scope)).toMatchObject([
      {
        id: `work-item-${workItemId}`,
        tenantId,
        projectId,
        projectName: 'Native project',
        externalProjectRef,
      },
    ]);
  });
});
