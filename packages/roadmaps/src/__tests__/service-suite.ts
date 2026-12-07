import type { DatabaseInterface } from '@happyvertical/smrt-core/migrations';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { RoadmapService } from '../service.js';
import {
  defineRoadmapTemplate,
  unregisterRoadmapTemplate,
} from '../templates.js';
import {
  DEFAULT_ROADMAP_GROUPS,
  RoadmapError,
  type RoadmapItemView,
  WORK_SCORECARD_AREA_GROUPS,
} from '../types.js';
import { actorOf, setup, subjectOf } from './helpers/fixture.js';

const code = (error: unknown) => (error as RoadmapError).code;

async function rejectsWith(promise: Promise<unknown>, expected: string) {
  const error = await promise.then(
    () => null,
    (e: unknown) => e,
  );
  expect(error, `expected ${expected}`).toBeInstanceOf(RoadmapError);
  expect(code(error)).toBe(expected);
}

/**
 * Roadmap service behaviour, run against SQLite and (optionally) PostgreSQL.
 * Every test uses a fresh tenant and subject, so a shared database is safe.
 */
export function serviceSuite(
  name: string,
  open: () => Promise<DatabaseInterface>,
  close: () => Promise<void>,
) {
  describe(name, () => {
    let db: DatabaseInterface;

    beforeAll(async () => {
      db = await open();
    });

    afterAll(async () => {
      await close();
    });

    describe('groups', () => {
      it('seeds the default groups once and idempotently', async () => {
        const { service, agent, subject } = setup(db);
        const first = await service.seedGroups(agent, subject);
        const again = await service.seedGroups(agent, subject);
        const expected = DEFAULT_ROADMAP_GROUPS.map((g) => g.key);
        expect(first.map((g) => g.key)).toEqual(expected);
        expect(again.map((g) => g.id)).toEqual(first.map((g) => g.id));
        expect(expected).toEqual([
          'product',
          'design',
          'legal',
          'financial',
          'support',
          'marketing',
          'operations',
        ]);
      });

      it('maps all eleven Work scorecard areas to exactly one default group', () => {
        const areas = Object.keys(WORK_SCORECARD_AREA_GROUPS);
        expect(areas).toHaveLength(11);
        const keys = new Set<string>(DEFAULT_ROADMAP_GROUPS.map((g) => g.key));
        for (const group of Object.values(WORK_SCORECARD_AREA_GROUPS))
          expect(keys.has(group)).toBe(true);
      });

      it('seeds on first write and lets a subject add and remove its own group', async () => {
        const { service, agent, subject } = setup(db);
        await service.addItem(agent, subject, {
          title: 'x',
          groupKey: 'legal',
        });
        const groups = await service.itemsByGroup(agent, subject);
        expect(groups.map((g) => g.key)).toEqual(
          DEFAULT_ROADMAP_GROUPS.map((g) => g.key),
        );
        await service.addGroup(agent, subject, {
          key: 'research',
          name: 'Research',
        });
        await rejectsWith(
          service.addGroup(agent, subject, { key: 'research', name: 'Again' }),
          'ROADMAP_CONFLICT',
        );
        await service.removeGroup(agent, subject, 'research');
        await rejectsWith(
          service.removeGroup(agent, subject, 'legal'),
          'ROADMAP_CONFLICT',
        );
      });

      it('shows the defaults with zero counts before anything is written', async () => {
        const { service, agent, subject } = setup(db);
        const groups = await service.itemsByGroup(agent, subject);
        expect(groups).toHaveLength(7);
        expect(groups.every((g) => g.counts.total === 0)).toBe(true);
      });
    });

    describe('items', () => {
      it('requires exactly one known group and a title', async () => {
        const { service, agent, subject } = setup(db);
        await rejectsWith(
          service.addItem(agent, subject, { title: 'x', groupKey: '' }),
          'ROADMAP_INVALID',
        );
        await rejectsWith(
          service.addItem(agent, subject, { title: 'x', groupKey: 'nope' }),
          'ROADMAP_INVALID',
        );
        await rejectsWith(
          service.addItem(agent, subject, { title: ' ', groupKey: 'legal' }),
          'ROADMAP_INVALID',
        );
      });

      it('writes nothing when an initial requirement is unknown', async () => {
        const { service, agent, subject } = setup(db);
        await rejectsWith(
          service.addItem(agent, subject, {
            title: 'x',
            groupKey: 'product',
            requires: [crypto.randomUUID()],
          }),
          'ROADMAP_NOT_FOUND',
        );
        expect(await service.listItems(agent, subject)).toEqual([]);
      });

      it('orders items, updates them, and attributes every change', async () => {
        const { service, agent, person, subject } = setup(db);
        const a = await service.addItem(agent, subject, {
          title: 'A',
          groupKey: 'product',
        });
        const b = await service.addItem(person, subject, {
          title: 'B',
          groupKey: 'design',
          isMilestone: true,
        });
        expect(a.sortOrder).toBe(0);
        expect(b.sortOrder).toBe(1);
        expect(a.lastActorKind).toBe('agent');
        expect(b.lastActorKind).toBe('person');
        const moved = await service.updateItem(person, a.id, {
          groupKey: 'support',
          sortOrder: 5,
        });
        expect(moved.groupKey).toBe('support');
        expect(moved.lastActorKind).toBe('person');
        const done = await service.setStatus(agent, a.id, 'done', 'shipped');
        expect(done.status).toBe('done');
        const history = await service.history(agent, subject, { itemId: a.id });
        expect(history.map((h) => h.action).sort()).toEqual([
          'item_added',
          'item_updated',
          'status_changed',
        ]);
        const changed = history.find((h) => h.action === 'status_changed');
        expect(changed).toMatchObject({
          actorKind: 'agent',
          actorId: 'agent-1',
          fromValue: 'not_started',
          toValue: 'done',
          note: 'shipped',
        });
        const all = await service.listItems(agent, subject);
        expect(all.map((i) => i.title)).toEqual(['B', 'A']);
      });

      it('removes an item with its links but not while others depend on it', async () => {
        const { service, agent, subject } = setup(db);
        const a = await service.addItem(agent, subject, {
          title: 'A',
          groupKey: 'product',
        });
        const b = await service.addItem(agent, subject, {
          title: 'B',
          groupKey: 'product',
          requires: [a.id],
        });
        await rejectsWith(service.removeItem(agent, a.id), 'ROADMAP_CONFLICT');
        await service.removeItem(agent, b.id);
        await service.removeItem(agent, a.id);
        expect(await service.listItems(agent, subject)).toEqual([]);
        const history = await service.history(agent, subject);
        expect(history.some((h) => h.action === 'item_removed')).toBe(true);
      });
    });

    describe('blocked-by links', () => {
      async function chain() {
        const ctx = setup(db);
        const mk = (title: string) =>
          ctx.service.addItem(ctx.agent, ctx.subject, {
            title,
            groupKey: 'product',
          });
        const [a, b, c] = [await mk('A'), await mk('B'), await mk('C')];
        return { ...ctx, a, b, c };
      }

      it('rejects a self-link, a direct cycle and a transitive cycle', async () => {
        const { service, agent, a, b, c } = await chain();
        await service.addBlocker(agent, b.id, a.id);
        await service.addBlocker(agent, c.id, b.id);
        await rejectsWith(
          service.addBlocker(agent, a.id, a.id),
          'ROADMAP_CYCLE',
        );
        await rejectsWith(
          service.addBlocker(agent, a.id, b.id),
          'ROADMAP_CYCLE',
        );
        await rejectsWith(
          service.addBlocker(agent, a.id, c.id),
          'ROADMAP_CYCLE',
        );
        // The refused links wrote nothing.
        const [viewA] = (
          await service.listItems(agent, {
            metaType: a.metaType,
            metaId: a.metaId,
          })
        ).filter((i) => i.id === a.id);
        expect(viewA.requires).toEqual([]);
      });

      it('is idempotent and refuses links across subjects', async () => {
        const { service, agent, a, b } = await chain();
        await service.addBlocker(agent, b.id, a.id);
        const again = await service.addBlocker(agent, b.id, a.id);
        expect(again.requires).toEqual([a.id]);
        const other = await service.addItem(agent, subjectOf(), {
          title: 'Elsewhere',
          groupKey: 'product',
        });
        await rejectsWith(
          service.addBlocker(agent, b.id, other.id),
          'ROADMAP_INVALID',
        );
      });

      it('blocks until the blocker is done or not applicable, and a reopen re-blocks', async () => {
        const { service, agent, subject, a, b, c } = await chain();
        await service.addBlocker(agent, b.id, a.id);
        await service.addBlocker(agent, c.id, b.id);
        const states = async () =>
          new Map(
            (await service.listItems(agent, subject)).map((i) => [
              i.title,
              i.state,
            ]),
          );
        let s = await states();
        expect(s.get('A')?.ready).toBe(true);
        expect(s.get('B')?.blockedByItemId).toBe(a.id);
        expect(s.get('C')?.blockedByItemId).toBe(b.id);

        await service.setStatus(agent, a.id, 'done');
        s = await states();
        expect(s.get('B')?.ready).toBe(true);
        expect(s.get('C')?.blocked).toBe(true);

        await service.setStatus(agent, b.id, 'not_applicable');
        s = await states();
        expect(s.get('C')?.ready).toBe(true);

        // Reopening A re-blocks B (derived on read, nothing stored to go stale).
        await service.setStatus(agent, b.id, 'not_started');
        await service.setStatus(agent, a.id, 'in_progress');
        s = await states();
        expect(s.get('B')?.blocked).toBe(true);
        expect(s.get('B')?.blockedByItemId).toBe(a.id);
        expect(s.get('C')?.blockedByItemId).toBe(b.id);
      });

      it('removes a link and unblocks', async () => {
        const { service, agent, a, b } = await chain();
        await service.addBlocker(agent, b.id, a.id);
        const after = await service.removeBlocker(agent, b.id, a.id);
        expect(after.state.blocked).toBe(false);
        await rejectsWith(
          service.removeBlocker(agent, b.id, a.id),
          'ROADMAP_NOT_FOUND',
        );
      });
    });

    describe('queries', () => {
      async function graph() {
        const ctx = setup(db);
        const { service, agent, subject } = ctx;
        const mk = (title: string, groupKey: string, extra = {}) =>
          service.addItem(agent, subject, { title, groupKey, ...extra });
        const base = await mk('Base', 'product');
        const left = await mk('Left', 'design');
        const right = await mk('Right', 'legal');
        const top = await mk('Top', 'operations', { isMilestone: true });
        const waits = await mk('Waits', 'support');
        await service.addBlocker(agent, left.id, base.id);
        await service.addBlocker(agent, right.id, base.id);
        await service.addBlocker(agent, top.id, left.id);
        await service.addBlocker(agent, top.id, right.id);
        await service.setWaiting(agent, waits.id, {
          note: 'Owner to pick a registrar',
          owner: 'will',
        });
        return { ...ctx, base, left, right, top, waits };
      }

      it('lists all items with state, ready, blocked and waiting', async () => {
        const { service, agent, subject, base, top, waits } = await graph();
        const all = await service.listItems(agent, subject);
        expect(all).toHaveLength(5);
        const ready = await service.readyToStart(agent, subject);
        expect(ready.map((i) => i.id)).toEqual([base.id]);
        const blocked = await service.blockedItems(agent, subject);
        expect(blocked.map((i) => i.title).sort()).toEqual([
          'Left',
          'Right',
          'Top',
        ]);
        expect(
          blocked.find((i) => i.id === top.id)?.state.blockedByItemId,
        ).toBeTruthy();
        const waiting = await service.waitingOnOwner(agent, subject);
        expect(waiting.map((i) => i.id)).toEqual([waits.id]);
        expect(waiting[0].waitingOwner).toBe('will');
        await service.clearWaiting(agent, waits.id);
        expect(await service.waitingOnOwner(agent, subject)).toEqual([]);
      });

      it('flattens "needed for" once per requirement and gives a go/no-go', async () => {
        const { service, agent, base, left, right, top } = await graph();
        const needed = await service.neededFor(agent, top.id);
        expect(needed.requirements.map((r) => r.title).sort()).toEqual([
          'Base',
          'Left',
          'Right',
        ]);
        expect(needed.counts).toEqual({ total: 3, satisfied: 0, open: 3 });
        expect(needed.go).toBe(false);
        for (const id of [base.id, left.id, right.id])
          await service.setStatus(agent, id, 'done');
        const after = await service.neededFor(agent, top.id);
        expect(after.counts).toEqual({ total: 3, satisfied: 3, open: 0 });
        expect(after.go).toBe(true);
        const leaf = await service.neededFor(agent, base.id);
        expect(leaf.counts.total).toBe(0);
        expect(leaf.go).toBe(true);
      });

      it('groups with counts', async () => {
        const { service, agent, subject, base } = await graph();
        await service.setStatus(agent, base.id, 'done');
        const groups = await service.itemsByGroup(agent, subject);
        const product = groups.find((g) => g.key === 'product');
        expect(product?.counts).toEqual({
          total: 1,
          done: 1,
          open: 0,
          notApplicable: 0,
          proposed: 0,
        });
        const design = groups.find((g) => g.key === 'design');
        expect(design?.counts.open).toBe(1);
      });
    });

    describe('owner sign-off', () => {
      async function gated() {
        const ctx = setup(db);
        const item = await ctx.service.addItem(ctx.agent, ctx.subject, {
          title: 'Sign the terms',
          groupKey: 'legal',
          needsOwnerSignOff: true,
        });
        return { ...ctx, item };
      }

      it('lets an agent attach evidence and request sign-off but never complete', async () => {
        const { service, agent, item } = await gated();
        const withEvidence = await service.attachEvidence(
          agent,
          item.id,
          'draft v3 at /terms',
        );
        expect(withEvidence.evidence).toContain('draft v3');
        const requested = await service.requestSignOff(
          agent,
          item.id,
          'ready to read',
        );
        expect(requested.signOffState).toBe('requested');
        expect(requested.state.signOffPending).toBe(true);
        expect(requested.status).toBe('not_started');
      });

      it('refuses an agent setting done or not_applicable directly', async () => {
        const { service, agent, item } = await gated();
        await rejectsWith(
          service.setStatus(agent, item.id, 'done'),
          'ROADMAP_SIGN_OFF_REQUIRES_PERSON',
        );
        await rejectsWith(
          service.setStatus(agent, item.id, 'not_applicable'),
          'ROADMAP_SIGN_OFF_REQUIRES_PERSON',
        );
        // Even after requesting.
        await service.requestSignOff(agent, item.id);
        await rejectsWith(
          service.setStatus(agent, item.id, 'done'),
          'ROADMAP_SIGN_OFF_REQUIRES_PERSON',
        );
      });

      it('refuses an agent confirming, and an agent clearing the flag to finish', async () => {
        const { service, agent, item } = await gated();
        await service.requestSignOff(agent, item.id);
        await rejectsWith(
          service.confirmSignOff(agent, item.id),
          'ROADMAP_SIGN_OFF_REQUIRES_PERSON',
        );
        await rejectsWith(
          service.updateItem(agent, item.id, { needsOwnerSignOff: false }),
          'ROADMAP_SIGN_OFF_REQUIRES_PERSON',
        );
        const [still] = await service.listItems(agent, {
          metaType: item.metaType,
          metaId: item.metaId,
        });
        expect(still.status).toBe('not_started');
        expect(still.needsOwnerSignOff).toBe(true);
      });

      it('refuses creating a sign-off item already closed by an agent', async () => {
        const { service, agent, subject } = setup(db);
        await rejectsWith(
          service.addItem(agent, subject, {
            title: 'x',
            groupKey: 'legal',
            needsOwnerSignOff: true,
            status: 'done',
          }),
          'ROADMAP_SIGN_OFF_REQUIRES_PERSON',
        );
      });

      it('lets a person confirm only after a request, which completes the item', async () => {
        const { service, agent, person, item } = await gated();
        await rejectsWith(
          service.confirmSignOff(person, item.id),
          'ROADMAP_CONFLICT',
        );
        await service.requestSignOff(agent, item.id, 'evidence');
        const done = await service.confirmSignOff(
          person,
          item.id,
          'looks right',
        );
        expect(done.status).toBe('done');
        expect(done.signOffState).toBe('confirmed');
        expect(done.lastActorKind).toBe('person');
        const history = await service.history(person, {
          metaType: item.metaType,
          metaId: item.metaId,
        });
        expect(
          history.find((h) => h.action === 'sign_off_confirmed'),
        ).toMatchObject({
          actorKind: 'person',
          note: 'looks right',
        });
      });

      it('lets a person close directly, and reopening resets sign-off', async () => {
        const { service, agent, person, item } = await gated();
        const done = await service.setStatus(person, item.id, 'done');
        expect(done.signOffState).toBe('confirmed');
        const reopened = await service.setStatus(agent, item.id, 'in_progress');
        expect(reopened.signOffState).toBe('none');
        await rejectsWith(
          service.setStatus(agent, item.id, 'done'),
          'ROADMAP_SIGN_OFF_REQUIRES_PERSON',
        );
      });

      it('only a person can waive the requirement', async () => {
        const { service, person, item } = await gated();
        const waived = await service.updateItem(person, item.id, {
          needsOwnerSignOff: false,
        });
        expect(waived.needsOwnerSignOff).toBe(false);
      });

      it('refuses requesting sign-off on an item that does not need it', async () => {
        const { service, agent, subject } = setup(db);
        const plain = await service.addItem(agent, subject, {
          title: 'plain',
          groupKey: 'product',
        });
        await rejectsWith(
          service.requestSignOff(agent, plain.id),
          'ROADMAP_CONFLICT',
        );
      });
    });

    describe('work links', () => {
      const ref = { externalType: 'work:Task', externalId: 'task-1' };

      it('completes an item when all its links complete', async () => {
        const { service, agent, subject } = setup(db);
        const item = await service.addItem(agent, subject, {
          title: 'Ship it',
          groupKey: 'product',
        });
        await service.linkWork(agent, item.id, ref);
        await service.linkWork(agent, item.id, ref);
        await service.linkWork(agent, item.id, {
          externalType: 'work:Task',
          externalId: 'task-2',
        });
        const first = await service.reportLinkCompleted(agent, ref);
        expect(first).toMatchObject({ linksUpdated: 1, itemsCompleted: [] });
        const second = await service.reportLinkCompleted(agent, {
          externalType: 'work:Task',
          externalId: 'task-2',
        });
        expect(second.itemsCompleted).toEqual([item.id]);
        const [view] = await service.listItems(agent, subject);
        expect(view.status).toBe('done');
        // Reporting again is a no-op.
        expect(
          (await service.reportLinkCompleted(agent, ref)).linksUpdated,
        ).toBe(0);
      });

      it('never completes a sign-off item; it requests sign-off instead', async () => {
        const { service, agent, person, subject } = setup(db);
        const item = await service.addItem(agent, subject, {
          title: 'Owner call',
          groupKey: 'legal',
          needsOwnerSignOff: true,
        });
        await service.linkWork(agent, item.id, ref);
        const result = await service.reportLinkCompleted(agent, ref);
        expect(result.itemsCompleted).toEqual([]);
        expect(result.signOffRequested).toEqual([item.id]);
        const [view] = await service.listItems(agent, subject);
        expect(view.status).toBe('not_started');
        expect(view.signOffState).toBe('requested');
        const done = await service.confirmSignOff(person, item.id);
        expect(done.status).toBe('done');
      });

      it('a reopened link does not reopen the item, and unlink works', async () => {
        const { service, agent, subject } = setup(db);
        const item = await service.addItem(agent, subject, {
          title: 'Ship it',
          groupKey: 'product',
        });
        await service.linkWork(agent, item.id, ref);
        await service.reportLinkCompleted(agent, ref);
        await service.reportLinkCompleted(agent, { ...ref, completed: false });
        const [view] = await service.listItems(agent, subject);
        expect(view.status).toBe('done');
        await service.unlinkWork(agent, item.id, ref);
        await rejectsWith(
          service.unlinkWork(agent, item.id, ref),
          'ROADMAP_NOT_FOUND',
        );
      });
    });

    describe('templates', () => {
      const key = 'test.template';

      beforeAll(() => {
        defineRoadmapTemplate({
          key,
          name: 'Test template',
          groups: [{ key: 'research', name: 'Research' }],
          items: [
            { key: 'a', title: 'A', group: 'product' },
            { key: 'b', title: 'B', group: 'research', requires: ['a'] },
            {
              key: 'c',
              title: 'C',
              group: 'legal',
              needsOwnerSignOff: true,
              isMilestone: true,
              requires: ['a', 'b'],
            },
          ],
        });
      });
      afterAll(() => unregisterRoadmapTemplate(key));

      it('rejects invalid templates at definition', () => {
        const bad = (
          items: Parameters<typeof defineRoadmapTemplate>[0]['items'],
        ) => defineRoadmapTemplate({ key: 'test.bad', name: 'Bad', items });
        expect(() =>
          bad([
            { key: 'a', title: 'A', group: 'product', requires: ['b'] },
            { key: 'b', title: 'B', group: 'product', requires: ['a'] },
          ]),
        ).toThrow(/cycle/);
        expect(() =>
          bad([{ key: 'a', title: 'A', group: 'product', requires: ['a'] }]),
        ).toThrow(/cycle/);
        expect(() => bad([{ key: 'a', title: 'A', group: 'nowhere' }])).toThrow(
          /unknown group/,
        );
        expect(() =>
          bad([{ key: 'a', title: 'A', group: 'product', requires: ['zz'] }]),
        ).toThrow(/unknown item/);
      });

      it('applies idempotently and never resets existing state', async () => {
        const { service, agent, person, subject } = setup(db);
        const first = await service.applyTemplate(agent, subject, key);
        expect(first).toMatchObject({
          itemsCreated: 3,
          itemsExisting: 0,
          linksCreated: 3,
          groupsCreated: 1,
        });
        const items = await service.listItems(agent, subject);
        const a = items.find(
          (i) => i.templateItemKey === 'a',
        ) as RoadmapItemView;
        const c = items.find(
          (i) => i.templateItemKey === 'c',
        ) as RoadmapItemView;
        expect(a.templateKey).toBe(key);
        await service.setStatus(agent, a.id, 'done');
        await service.requestSignOff(agent, c.id, 'evidence');
        await service.confirmSignOff(person, c.id);

        const second = await service.applyTemplate(agent, subject, key);
        expect(second).toMatchObject({
          itemsCreated: 0,
          itemsExisting: 3,
          linksCreated: 0,
          groupsCreated: 0,
        });
        const after = await service.listItems(agent, subject);
        expect(after).toHaveLength(3);
        expect(after.find((i) => i.id === a.id)?.status).toBe('done');
        const cAfter = after.find((i) => i.id === c.id);
        expect(cAfter?.status).toBe('done');
        expect(cAfter?.signOffState).toBe('confirmed');
      });

      it('routes template links through the cycle check', async () => {
        const { service, agent, subject } = setup(db);
        await service.applyTemplate(agent, subject, key);
        const items = await service.listItems(agent, subject);
        const a = items.find(
          (i) => i.templateItemKey === 'a',
        ) as RoadmapItemView;
        const c = items.find(
          (i) => i.templateItemKey === 'c',
        ) as RoadmapItemView;
        // Someone removes a template link and adds the reverse by hand; the
        // re-apply would restore the original and close a cycle, so it refuses.
        const b = items.find(
          (i) => i.templateItemKey === 'b',
        ) as RoadmapItemView;
        await service.removeBlocker(agent, c.id, a.id);
        await service.removeBlocker(agent, b.id, a.id);
        await service.addBlocker(agent, a.id, c.id);
        await rejectsWith(
          service.applyTemplate(agent, subject, key),
          'ROADMAP_CYCLE',
        );
      });

      it('refuses an unknown template and lists the registered ones', async () => {
        const { service, agent, subject } = setup(db);
        await rejectsWith(
          service.applyTemplate(agent, subject, 'no.such'),
          'ROADMAP_NOT_FOUND',
        );
        const keys = service.availableTemplates().map((t) => t.key);
        expect(keys).toContain(key);
        expect(keys).toContain('launch-readiness');
      });

      it('seeds the shipped launch-readiness template with its milestone', async () => {
        const { service, agent, subject } = setup(db);
        await service.applyTemplate(agent, subject, 'launch-readiness');
        const items = await service.listItems(agent, subject);
        const launch = items.find((i) => i.templateItemKey === 'launch');
        expect(launch?.isMilestone).toBe(true);
        expect(launch?.requires).toHaveLength(7);
        expect(launch?.state.blocked).toBe(true);
      });
    });

    describe('tenant scoping', () => {
      it("never shows, reaches or changes another tenant's roadmap", async () => {
        const one = setup(db);
        const subject = one.subject;
        const item = await one.service.addItem(one.agent, subject, {
          title: 'Mine',
          groupKey: 'product',
        });
        const otherTenant = crypto.randomUUID();
        const intruder = actorOf(otherTenant, 'person', 'intruder');
        expect(await one.service.listItems(intruder, subject)).toEqual([]);
        expect(await one.service.history(intruder, subject)).toEqual([]);
        await rejectsWith(
          one.service.setStatus(intruder, item.id, 'done'),
          'ROADMAP_NOT_FOUND',
        );
        await rejectsWith(
          one.service.updateItem(intruder, item.id, { title: 'hijack' }),
          'ROADMAP_NOT_FOUND',
        );
        await rejectsWith(
          one.service.removeItem(intruder, item.id),
          'ROADMAP_NOT_FOUND',
        );
        await rejectsWith(
          one.service.neededFor(intruder, item.id),
          'ROADMAP_NOT_FOUND',
        );
        const theirs = await one.service.addItem(intruder, subject, {
          title: 'Theirs',
          groupKey: 'product',
        });
        await rejectsWith(
          one.service.addBlocker(intruder, theirs.id, item.id),
          'ROADMAP_NOT_FOUND',
        );
        expect(
          (await one.service.listItems(one.agent, subject)).map((i) => i.title),
        ).toEqual(['Mine']);
        // A work report in one tenant never touches another tenant's links.
        await one.service.linkWork(one.agent, item.id, {
          externalType: 't',
          externalId: '1',
        });
        const result = await one.service.reportLinkCompleted(intruder, {
          externalType: 't',
          externalId: '1',
        });
        expect(result.linksUpdated).toBe(0);
      });

      it('refuses a malformed actor', async () => {
        const { service, subject } = setup(db);
        await rejectsWith(
          service.listItems(
            { tenantId: 'nope', kind: 'agent', id: 'x' },
            subject,
          ),
          'ROADMAP_INVALID',
        );
        await rejectsWith(
          service.listItems(
            { tenantId: crypto.randomUUID(), kind: 'robot' as never, id: 'x' },
            subject,
          ),
          'ROADMAP_INVALID',
        );
      });
    });

    describe('proposed items', () => {
      it('are never ready, never block and are not counted as required', async () => {
        const { service, agent, person, subject } = setup(db);
        const base = await service.addItem(agent, subject, {
          title: 'Base',
          groupKey: 'product',
        });
        const idea = await service.proposeItem(agent, subject, {
          title: 'Idea',
          groupKey: 'product',
        });
        expect(idea.status).toBe('proposed');
        expect(idea.state.ready).toBe(false);
        expect(idea.state.blocked).toBe(false);
        const target = await service.addItem(agent, subject, {
          title: 'Target',
          groupKey: 'product',
          requires: [base.id, idea.id],
        });
        const ready = await service.readyToStart(agent, subject);
        expect(ready.map((v) => v.id)).toEqual([base.id]);
        const needed = await service.neededFor(agent, target.id);
        expect(needed.requirements.map((v) => v.id)).toEqual([base.id]);
        expect(needed.counts.total).toBe(1);
        await service.setStatus(agent, base.id, 'done');
        const after = await service.neededFor(agent, target.id);
        expect(after.go).toBe(true);
        expect(
          (await service.listItems(agent, subject)).find(
            (v) => v.id === target.id,
          )?.state.ready,
        ).toBe(true);
        const groups = await service.itemsByGroup(agent, subject);
        expect(groups.find((g) => g.key === 'product')?.counts.proposed).toBe(
          1,
        );
        // Accepting makes it a real requirement.
        const accepted = await service.acceptItem(person, idea.id, 'yes');
        expect(accepted.status).toBe('not_started');
        expect((await service.neededFor(agent, target.id)).go).toBe(false);
      });

      it('must be accepted or removed, never advanced or re-proposed', async () => {
        const { service, agent, subject } = setup(db);
        const idea = await service.proposeItem(agent, subject, {
          title: 'Idea',
          groupKey: 'legal',
        });
        await rejectsWith(
          service.setStatus(agent, idea.id, 'done'),
          'ROADMAP_CONFLICT',
        );
        await rejectsWith(
          service.requestSignOff(agent, idea.id),
          'ROADMAP_CONFLICT',
        );
        const real = await service.addItem(agent, subject, {
          title: 'Real',
          groupKey: 'legal',
        });
        await rejectsWith(
          service.setStatus(agent, real.id, 'proposed'),
          'ROADMAP_INVALID',
        );
        await rejectsWith(
          service.acceptItem(agent, real.id),
          'ROADMAP_CONFLICT',
        );
        await service.removeItem(agent, idea.id);
        expect(await service.listItems(agent, subject)).toHaveLength(1);
      });
    });

    describe('default group seeding', () => {
      const key = 'test.reseed';
      beforeAll(() => {
        defineRoadmapTemplate({
          key,
          name: 'Reseed',
          groups: [{ key: 'lab', name: 'Lab' }],
          items: [{ key: 'only', title: 'Only', group: 'lab' }],
        });
      });
      afterAll(() => unregisterRoadmapTemplate(key));

      async function removeDefaults(
        s: ReturnType<typeof setup>,
        except: string[] = [],
      ) {
        await s.service.seedGroups(s.agent, s.subject);
        for (const g of DEFAULT_ROADMAP_GROUPS)
          if (!except.includes(g.key))
            await s.service.removeGroup(s.agent, s.subject, g.key);
      }

      it('keeps removed defaults removed across addItem, addGroup and applyTemplate', async () => {
        const s = setup(db);
        await removeDefaults(s, ['product']);
        await s.service.addItem(s.agent, s.subject, {
          title: 'x',
          groupKey: 'product',
        });
        await s.service.addGroup(s.agent, s.subject, {
          key: 'extra',
          name: 'E',
        });
        await s.service.applyTemplate(s.agent, s.subject, key);
        const keys = (await s.service.itemsByGroup(s.agent, s.subject)).map(
          (g) => g.key,
        );
        expect(keys.sort()).toEqual(['extra', 'lab', 'product']);
      });

      it('seeds the defaults at most once, even when every default is removed', async () => {
        const s = setup(db);
        await removeDefaults(s);
        await s.service.addGroup(s.agent, s.subject, {
          key: 'mine',
          name: 'Mine',
        });
        expect(
          (await s.service.itemsByGroup(s.agent, s.subject)).map((g) => g.key),
        ).toEqual(['mine']);
        // An explicit seedGroups still forces the defaults back.
        await s.service.seedGroups(s.agent, s.subject);
        expect((await s.service.itemsByGroup(s.agent, s.subject)).length).toBe(
          DEFAULT_ROADMAP_GROUPS.length + 1,
        );
      });

      it('skips seeding entirely with seedDefaultGroups: false', async () => {
        const s = setup(db);
        const service = new RoadmapService({ db, seedDefaultGroups: false });
        await rejectsWith(
          service.addItem(s.agent, s.subject, {
            title: 'x',
            groupKey: 'legal',
          }),
          'ROADMAP_INVALID',
        );
        await service.addGroup(s.agent, s.subject, {
          key: 'mine',
          name: 'Mine',
        });
        await service.addItem(s.agent, s.subject, {
          title: 'x',
          groupKey: 'mine',
        });
        expect(
          (await service.itemsByGroup(s.agent, s.subject)).map((g) => g.key),
        ).toEqual(['mine']);
      });

      it('writes a change record for every group creation, removal and rename', async () => {
        const s = setup(db);
        await s.service.addItem(s.agent, s.subject, {
          title: 'x',
          groupKey: 'legal',
        });
        await s.service.addGroup(s.agent, s.subject, {
          key: 'lab2',
          name: 'Lab 2',
        });
        await s.service.removeGroup(s.agent, s.subject, 'design');
        await s.service.applyTemplate(s.agent, s.subject, key);
        await s.service.renameGroup(s.person, s.subject, 'lab2', 'Lab Two');
        const rows = await s.service.history(s.agent, s.subject, {
          limit: 500,
        });
        const actions = rows.map((r) => `${r.action}:${r.toValue}`);
        expect(actions.some((a) => a.startsWith('group_added:product,'))).toBe(
          true,
        );
        expect(actions).toContain('group_added:lab2');
        expect(actions).toContain('group_added:lab');
        expect(rows.some((r) => r.action === 'group_removed')).toBe(true);
        const renamed = rows.find((r) => r.action === 'group_renamed');
        expect(renamed).toMatchObject({
          fromValue: 'Lab 2',
          toValue: 'Lab Two',
          actorKind: 'person',
          actorId: s.person.id,
        });
      });

      it('renames a group keeping its key, id and item membership', async () => {
        const s = setup(db);
        const item = await s.service.addItem(s.agent, s.subject, {
          title: 'x',
          groupKey: 'legal',
        });
        const before = (await s.service.seedGroups(s.agent, s.subject)).find(
          (g) => g.key === 'legal',
        );
        const renamed = await s.service.renameGroup(
          s.agent,
          s.subject,
          'legal',
          'Legal and Trust',
        );
        expect(renamed.key).toBe('legal');
        expect(renamed.id).toBe(before?.id);
        expect(renamed.name).toBe('Legal and Trust');
        const groups = await s.service.itemsByGroup(s.agent, s.subject);
        expect(groups.find((g) => g.key === 'legal')?.name).toBe(
          'Legal and Trust',
        );
        const items = await s.service.listItems(s.agent, s.subject);
        expect(items.find((i) => i.id === item.id)?.groupKey).toBe('legal');
        await rejectsWith(
          s.service.renameGroup(s.agent, s.subject, 'nope', 'X'),
          'ROADMAP_NOT_FOUND',
        );
        await rejectsWith(
          s.service.renameGroup(s.agent, s.subject, 'legal', ' '),
          'ROADMAP_INVALID',
        );
      });
    });

    describe('sign-off item removal', () => {
      it('lets only a person remove an item that needs owner sign-off', async () => {
        const { service, agent, person, subject } = setup(db);
        const item = await service.addItem(agent, subject, {
          title: 'Terms',
          groupKey: 'legal',
          needsOwnerSignOff: true,
        });
        await rejectsWith(
          service.removeItem(agent, item.id),
          'ROADMAP_SIGN_OFF_REQUIRES_PERSON',
        );
        // An agent cannot launder it by clearing the flag, nor by re-adding it done.
        await rejectsWith(
          service.updateItem(agent, item.id, { needsOwnerSignOff: false }),
          'ROADMAP_SIGN_OFF_REQUIRES_PERSON',
        );
        await rejectsWith(
          service.addItem(agent, subject, {
            title: 'Terms',
            groupKey: 'legal',
            needsOwnerSignOff: true,
            status: 'done',
          }),
          'ROADMAP_SIGN_OFF_REQUIRES_PERSON',
        );
        await service.removeItem(person, item.id);
        expect(await service.listItems(agent, subject)).toHaveLength(0);
      });

      it('refuses an agent removing an item that holds a recorded sign-off', async () => {
        const { service, agent, person, subject } = setup(db);
        const item = await service.addItem(agent, subject, {
          title: 'Terms',
          groupKey: 'legal',
          needsOwnerSignOff: true,
        });
        await service.requestSignOff(agent, item.id, 'v1');
        await rejectsWith(
          service.removeItem(agent, item.id),
          'ROADMAP_SIGN_OFF_REQUIRES_PERSON',
        );
        await service.confirmSignOff(person, item.id);
        await rejectsWith(
          service.removeItem(agent, item.id),
          'ROADMAP_SIGN_OFF_REQUIRES_PERSON',
        );
      });
    });
  });
}
