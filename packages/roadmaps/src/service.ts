/**
 * RoadmapService: the only write path for roadmaps, and the home of every
 * rule: one group per item, no cycles, owner sign-off by a person only,
 * attribution of every change, idempotent templates, derived readiness.
 *
 * Every call takes the acting {@link RoadmapActor} and runs in that actor's
 * tenant. Writes are serialized per database inside this process, so the
 * cycle check and the insert it guards cannot interleave. Across processes
 * the unique indexes keep duplicate links out, but two concurrent opposite
 * links could both pass the check; run writers for one tenant in one process
 * or add a database lock if that matters.
 *
 * @packageDocumentation
 */

import type { SmrtClassOptions } from '@happyvertical/smrt-core';
import { withTenant } from '@happyvertical/smrt-tenancy';
import { RoadmapBlockerCollection } from './collections/RoadmapBlockerCollection.js';
import { RoadmapChangeCollection } from './collections/RoadmapChangeCollection.js';
import { RoadmapGroupCollection } from './collections/RoadmapGroupCollection.js';
import { RoadmapItemCollection } from './collections/RoadmapItemCollection.js';
import { RoadmapWorkLinkCollection } from './collections/RoadmapWorkLinkCollection.js';
import {
  deriveStates,
  isProposed,
  isSatisfied,
  requirementsMap,
  transitiveRequirements,
  wouldCreateCycle,
} from './graph.js';
import type { RoadmapBlocker } from './models/RoadmapBlocker.js';
import type { RoadmapGroup } from './models/RoadmapGroup.js';
import type { RoadmapItem } from './models/RoadmapItem.js';
import { getRoadmapTemplate, listRoadmapTemplates } from './templates.js';
import {
  DEFAULT_ROADMAP_GROUPS,
  ROADMAP_ITEM_STATUSES,
  type RoadmapActor,
  type RoadmapChangeAction,
  RoadmapError,
  type RoadmapGroupSummary,
  type RoadmapItemStatus,
  type RoadmapItemView,
  type RoadmapNeededFor,
  type RoadmapSubject,
} from './types.js';

const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const KEY_RE = /^[a-z][a-z0-9_-]{0,63}$/;
const MAX_TITLE = 200;
const MAX_TEXT = 8000;
const MAX_TOKEN = 256;
const ROW_LIMIT = 10000;
/** Ledger note that marks a subject's one-time default-group seeding. */
const SEEDED_NOTE = 'default groups seeded';

/** Per-database tail of the in-process write queue. */
const writeQueues = new WeakMap<object, Promise<unknown>>();

/** Options for {@link RoadmapService}. */
export interface RoadmapServiceOptions {
  /** The database every call runs against. */
  db: SmrtClassOptions['db'];
  /** Clock override for deterministic tests. */
  now?: () => Date;
  /**
   * Seed the default groups the first time a subject is written to. Defaults
   * to true; pass false for hosts that want user-chosen groups only. An
   * explicit `seedGroups` call still seeds.
   */
  seedDefaultGroups?: boolean;
}

/** Input of {@link RoadmapService.addItem}. */
export interface AddRoadmapItemInput {
  /** Title; required. */
  title: string;
  /** The one group key; must exist for the subject. */
  groupKey: string;
  /** Description. */
  summary?: string;
  /** Initial status. Defaults to `not_started`. */
  status?: RoadmapItemStatus;
  /** Position; defaults to the end of the list. */
  sortOrder?: number;
  /** Evidence and notes. */
  evidence?: string;
  /** Mark as a milestone. */
  isMilestone?: boolean;
  /** Only a person may complete it. */
  needsOwnerSignOff?: boolean;
  /** Ids of items this one is blocked by. */
  requires?: string[];
}

/** Input of {@link RoadmapService.updateItem}. */
export interface UpdateRoadmapItemInput {
  /** New title. */
  title?: string;
  /** New description. */
  summary?: string;
  /** Move to another group. */
  groupKey?: string;
  /** New position. */
  sortOrder?: number;
  /** Milestone flag. */
  isMilestone?: boolean;
  /** Sign-off flag; only a person may clear it. */
  needsOwnerSignOff?: boolean;
}

/** Reference to outside work. */
export interface RoadmapWorkReference {
  /** What kind of work record. */
  externalType: string;
  /** The work record id. */
  externalId: string;
}

/** What {@link RoadmapService.reportLinkCompleted} changed. */
export interface ReportLinkCompletedResult {
  /** Links updated. */
  linksUpdated: number;
  /** Items that completed because all their links did. */
  itemsCompleted: string[];
  /** Items that needed an owner and now await sign-off. */
  signOffRequested: string[];
}

/** What {@link RoadmapService.applyTemplate} created. */
export interface ApplyTemplateResult {
  /** The template applied. */
  templateKey: string;
  /** Items created now. */
  itemsCreated: number;
  /** Items that already existed and were left untouched. */
  itemsExisting: number;
  /** Links created now. */
  linksCreated: number;
  /** Groups created now. */
  groupsCreated: number;
}

function invalid(message: string): never {
  throw new RoadmapError('ROADMAP_INVALID', message);
}

function text(value: unknown, name: string, max = MAX_TEXT): string {
  if (value === undefined || value === null) return '';
  if (typeof value !== 'string') invalid(`${name} must be text.`);
  const trimmed = (value as string).trim();
  if (trimmed.length > max) invalid(`${name} is longer than ${max}.`);
  return trimmed;
}

function requireToken(value: unknown, name: string): string {
  const out = text(value, name, MAX_TOKEN);
  if (!out) invalid(`${name} is required.`);
  return out;
}

function assertActor(actor: RoadmapActor): void {
  if (
    !actor ||
    typeof actor.tenantId !== 'string' ||
    !UUID_RE.test(actor.tenantId)
  )
    invalid('A roadmap actor must carry the UUID of its tenant.');
  if (actor.kind !== 'agent' && actor.kind !== 'person')
    invalid('A roadmap actor must be an agent or a person.');
  if (typeof actor.id !== 'string' || !actor.id.trim())
    invalid('A roadmap actor must carry an id.');
}

function assertSubject(subject: RoadmapSubject): RoadmapSubject {
  return {
    metaType: requireToken(subject?.metaType, 'metaType'),
    metaId: requireToken(subject?.metaId, 'metaId'),
  };
}

function assertStatus(status: unknown): RoadmapItemStatus {
  if (!ROADMAP_ITEM_STATUSES.includes(status as RoadmapItemStatus))
    invalid(`status must be one of ${ROADMAP_ITEM_STATUSES.join(', ')}.`);
  return status as RoadmapItemStatus;
}

function assertSortOrder(value: unknown): number {
  if (!Number.isSafeInteger(value)) invalid('sortOrder must be an integer.');
  return value as number;
}

/** Everything one subject's rules need, loaded once. */
interface Loaded {
  items: RoadmapItem[];
  links: RoadmapBlocker[];
  requires: Map<string, string[]>;
}

/** Roadmap rules and writes. See the module comment. */
export class RoadmapService {
  private readonly db: SmrtClassOptions['db'];
  private readonly clock: () => Date;
  private readonly autoSeed: boolean;
  private repos?: Promise<{
    items: RoadmapItemCollection;
    groups: RoadmapGroupCollection;
    blockers: RoadmapBlockerCollection;
    work: RoadmapWorkLinkCollection;
    changes: RoadmapChangeCollection;
  }>;

  constructor(options: RoadmapServiceOptions) {
    if (!options?.db) throw new TypeError('RoadmapService needs a db.');
    this.db = options.db;
    this.clock = options.now ?? (() => new Date());
    this.autoSeed = options.seedDefaultGroups !== false;
  }

  // ---------------------------------------------------------------------
  // Plumbing
  // ---------------------------------------------------------------------

  private collections() {
    this.repos ??= (async () => {
      const db = this.db;
      return {
        items: await RoadmapItemCollection.create({ db }),
        groups: await RoadmapGroupCollection.create({ db }),
        blockers: await RoadmapBlockerCollection.create({ db }),
        work: await RoadmapWorkLinkCollection.create({ db }),
        changes: await RoadmapChangeCollection.create({ db }),
      };
    })();
    return this.repos;
  }

  private async read<T>(actor: RoadmapActor, fn: () => Promise<T>): Promise<T> {
    assertActor(actor);
    return withTenant({ tenantId: actor.tenantId }, fn);
  }

  private async write<T>(
    actor: RoadmapActor,
    fn: () => Promise<T>,
  ): Promise<T> {
    assertActor(actor);
    const key = this.db as object;
    const prior = writeQueues.get(key) ?? Promise.resolve();
    const run = prior.then(
      () => withTenant({ tenantId: actor.tenantId }, fn),
      () => withTenant({ tenantId: actor.tenantId }, fn),
    );
    writeQueues.set(
      key,
      run.catch(() => undefined),
    );
    return run;
  }

  private async record(
    actor: RoadmapActor,
    subject: RoadmapSubject,
    itemId: string | null,
    action: RoadmapChangeAction,
    detail: { from?: string; to?: string; note?: string } = {},
  ): Promise<void> {
    const { changes } = await this.collections();
    await changes.create({
      tenantId: actor.tenantId,
      metaType: subject.metaType,
      metaId: subject.metaId,
      itemId,
      action,
      actorKind: actor.kind,
      actorId: actor.id,
      fromValue: detail.from ?? '',
      toValue: detail.to ?? '',
      note: detail.note ?? '',
      occurredAt: this.clock(),
    });
  }

  private stamp(item: RoadmapItem, actor: RoadmapActor): void {
    item.lastActorKind = actor.kind;
    item.lastActorId = actor.id;
  }

  private async loadItem(
    actor: RoadmapActor,
    itemId: string,
  ): Promise<RoadmapItem> {
    const id = String(itemId ?? '');
    if (UUID_RE.test(id)) {
      const { items } = await this.collections();
      const item = await items.get({ id }, { cache: false });
      if (item && item.tenantId === actor.tenantId) return item;
    }
    throw new RoadmapError('ROADMAP_NOT_FOUND', 'No such roadmap item.');
  }

  private async load(
    actor: RoadmapActor,
    subject: RoadmapSubject,
  ): Promise<Loaded> {
    const { items, blockers } = await this.collections();
    const where = {
      tenantId: actor.tenantId,
      metaType: subject.metaType,
      metaId: subject.metaId,
    };
    const rows = await items.list({ where, limit: ROW_LIMIT });
    const links = await blockers.list({ where, limit: ROW_LIMIT });
    rows.sort((a, b) => a.sortOrder - b.sortOrder);
    return { items: rows, links, requires: requirementsMap(links) };
  }

  private views(loaded: Loaded): RoadmapItemView[] {
    const states = deriveStates(
      loaded.items.map((item) => ({
        id: String(item.id),
        status: item.status,
        sortOrder: item.sortOrder,
        waitingNote: item.waitingNote,
        signOffPending:
          item.needsOwnerSignOff && item.signOffState === 'requested',
      })),
      loaded.requires,
    );
    return loaded.items.map((item) => {
      const id = String(item.id);
      return {
        id,
        metaType: item.metaType,
        metaId: item.metaId,
        groupKey: item.groupKey,
        title: item.title,
        summary: item.summary,
        status: item.status,
        sortOrder: item.sortOrder,
        evidence: item.evidence,
        isMilestone: item.isMilestone,
        needsOwnerSignOff: item.needsOwnerSignOff,
        signOffState: item.signOffState,
        waitingNote: item.waitingNote,
        waitingOwner: item.waitingOwner,
        templateKey: item.templateKey,
        templateItemKey: item.templateItemKey,
        lastActorKind: item.lastActorKind,
        lastActorId: item.lastActorId,
        requires: [...(loaded.requires.get(id) ?? [])],
        state: states.get(id) as RoadmapItemView['state'],
      };
    });
  }

  private subjectOf(item: RoadmapItem): RoadmapSubject {
    return { metaType: item.metaType, metaId: item.metaId };
  }

  // ---------------------------------------------------------------------
  // Reads
  // ---------------------------------------------------------------------

  /** All items of a subject, in list order, with derived state. */
  async listItems(
    actor: RoadmapActor,
    subject: RoadmapSubject,
  ): Promise<RoadmapItemView[]> {
    const s = assertSubject(subject);
    return this.read(actor, async () => this.views(await this.load(actor, s)));
  }

  /**
   * Everything an item needs, flattened: each transitive requirement once
   * (a diamond counts its shared requirement once), counts, and a go/no-go.
   */
  async neededFor(
    actor: RoadmapActor,
    itemId: string,
  ): Promise<RoadmapNeededFor> {
    return this.read(actor, async () => {
      const item = await this.loadItem(actor, itemId);
      const views = this.views(await this.load(actor, this.subjectOf(item)));
      const byId = new Map(views.map((view) => [view.id, view]));
      // Proposed items are not requirements; the walk does not pass through them.
      const requires = new Map(
        views.map((v) => [
          v.id,
          v.requires.filter((id) => {
            const target = byId.get(id);
            return target !== undefined && !isProposed(target.status);
          }),
        ]),
      );
      const ids = transitiveRequirements(String(item.id), requires);
      const requirements = ids
        .map((id) => byId.get(id))
        .filter((view): view is RoadmapItemView => view !== undefined);
      const satisfied = requirements.filter((view) =>
        isSatisfied(view.status),
      ).length;
      return {
        item: byId.get(String(item.id)) as RoadmapItemView,
        requirements,
        counts: {
          total: requirements.length,
          satisfied,
          open: requirements.length - satisfied,
        },
        go: satisfied === requirements.length,
      };
    });
  }

  /** Groups of a subject with counts and items. A subject never seeded shows the defaults as a preview. */
  async itemsByGroup(
    actor: RoadmapActor,
    subject: RoadmapSubject,
  ): Promise<RoadmapGroupSummary[]> {
    const s = assertSubject(subject);
    return this.read(actor, async () => {
      const views = this.views(await this.load(actor, s));
      const stored = await this.storedGroups(actor, s);
      const preview =
        stored.length === 0 &&
        this.autoSeed &&
        !(await this.wasSeeded(actor, s));
      const groups: { key: string; name: string; sortOrder: number }[] =
        !preview
          ? stored.map((g) => ({
              key: g.key,
              name: g.name,
              sortOrder: g.sortOrder,
            }))
          : DEFAULT_ROADMAP_GROUPS.map((g, index) => ({
              key: g.key,
              name: g.name,
              sortOrder: index,
            }));
      return groups.map((group) => {
        const items = views.filter((view) => view.groupKey === group.key);
        const done = items.filter((i) => i.status === 'done').length;
        const notApplicable = items.filter(
          (i) => i.status === 'not_applicable',
        ).length;
        const proposed = items.filter((i) => isProposed(i.status)).length;
        return {
          ...group,
          counts: {
            total: items.length,
            done,
            notApplicable,
            proposed,
            open: items.length - done - notApplicable - proposed,
          },
          items,
        };
      });
    });
  }

  /** Open, unblocked, not waiting, and not yet started. */
  async readyToStart(
    actor: RoadmapActor,
    subject: RoadmapSubject,
  ): Promise<RoadmapItemView[]> {
    return (await this.listItems(actor, subject)).filter(
      (view) => view.state.ready && view.status === 'not_started',
    );
  }

  /** Open items with an unsatisfied requirement; `state.blockedByItemId` names it. */
  async blockedItems(
    actor: RoadmapActor,
    subject: RoadmapSubject,
  ): Promise<RoadmapItemView[]> {
    return (await this.listItems(actor, subject)).filter(
      (view) => view.state.blocked,
    );
  }

  /** Open items with a free-text wait on the owner. */
  async waitingOnOwner(
    actor: RoadmapActor,
    subject: RoadmapSubject,
  ): Promise<RoadmapItemView[]> {
    return (await this.listItems(actor, subject)).filter(
      (view) => view.state.waitingOnOwner,
    );
  }

  /** The attribution ledger, newest first; optionally for one item. */
  async history(
    actor: RoadmapActor,
    subject: RoadmapSubject,
    options: { itemId?: string; limit?: number } = {},
  ) {
    const s = assertSubject(subject);
    return this.read(actor, async () => {
      const { changes } = await this.collections();
      const where: Record<string, string> = {
        tenantId: actor.tenantId,
        metaType: s.metaType,
        metaId: s.metaId,
      };
      if (options.itemId) where.itemId = options.itemId;
      const rows = await changes.list({ where, limit: ROW_LIMIT });
      rows.sort(
        (a, b) =>
          (b.occurredAt?.getTime() ?? 0) - (a.occurredAt?.getTime() ?? 0),
      );
      return rows.slice(0, Math.min(options.limit ?? 200, ROW_LIMIT));
    });
  }

  /** The registered templates, as plain summaries. */
  availableTemplates(): { key: string; name: string; items: number }[] {
    return listRoadmapTemplates().map((t) => ({
      key: t.key,
      name: t.name,
      items: t.items.length,
    }));
  }

  // ---------------------------------------------------------------------
  // Groups
  // ---------------------------------------------------------------------

  private async storedGroups(
    actor: RoadmapActor,
    subject: RoadmapSubject,
  ): Promise<RoadmapGroup[]> {
    const { groups } = await this.collections();
    const rows = await groups.list({
      where: {
        tenantId: actor.tenantId,
        metaType: subject.metaType,
        metaId: subject.metaId,
      },
      limit: ROW_LIMIT,
    });
    return rows.sort((a, b) => a.sortOrder - b.sortOrder);
  }

  /** Whether the defaults were ever seeded for a subject (a ledger marker). */
  private async wasSeeded(
    actor: RoadmapActor,
    subject: RoadmapSubject,
  ): Promise<boolean> {
    const { changes } = await this.collections();
    const rows = await changes.list({
      where: {
        tenantId: actor.tenantId,
        metaType: subject.metaType,
        metaId: subject.metaId,
        action: 'group_added',
        note: SEEDED_NOTE,
      },
      limit: 1,
    });
    return rows.length > 0;
  }

  /**
   * Seed the default groups at most once per subject (the first write), so
   * a host that removed defaults keeps them removed. `force` (an explicit
   * `seedGroups`) fills in any missing default. Writes a change record.
   * Returns how many groups were added.
   */
  private async ensureGroups(
    actor: RoadmapActor,
    subject: RoadmapSubject,
    force = false,
  ): Promise<number> {
    const stored = await this.storedGroups(actor, subject);
    if (!force) {
      if (!this.autoSeed || stored.length > 0) return 0;
      if (await this.wasSeeded(actor, subject)) return 0;
    }
    const have = new Set(stored.map((g) => g.key));
    const { groups } = await this.collections();
    const addedKeys: string[] = [];
    for (const [index, group] of DEFAULT_ROADMAP_GROUPS.entries()) {
      if (have.has(group.key)) continue;
      await groups.create({
        tenantId: actor.tenantId,
        ...subject,
        key: group.key,
        name: group.name,
        sortOrder: index,
      });
      addedKeys.push(group.key);
    }
    if (addedKeys.length > 0 || !(await this.wasSeeded(actor, subject)))
      await this.record(actor, subject, null, 'group_added', {
        to: addedKeys.join(','),
        note: SEEDED_NOTE,
      });
    return addedKeys.length;
  }

  /** Seed the default groups for a subject; fills in any that are missing. */
  async seedGroups(
    actor: RoadmapActor,
    subject: RoadmapSubject,
  ): Promise<RoadmapGroup[]> {
    const s = assertSubject(subject);
    return this.write(actor, async () => {
      await this.ensureGroups(actor, s, true);
      return this.storedGroups(actor, s);
    });
  }

  /** Rename a group's display name; its key and item membership stay. */
  async renameGroup(
    actor: RoadmapActor,
    subject: RoadmapSubject,
    key: string,
    name: string,
  ): Promise<RoadmapGroup> {
    const s = assertSubject(subject);
    const next = requireToken(name, 'name');
    return this.write(actor, async () => {
      const group = (await this.storedGroups(actor, s)).find(
        (g) => g.key === key,
      );
      if (!group) throw new RoadmapError('ROADMAP_NOT_FOUND', 'No such group.');
      const previous = group.name;
      if (previous === next) return group;
      group.name = next;
      await group.save();
      await this.record(actor, s, null, 'group_renamed', {
        from: previous,
        to: next,
        note: key,
      });
      return group;
    });
  }

  /** Add a custom group. A repeated key is refused. */
  async addGroup(
    actor: RoadmapActor,
    subject: RoadmapSubject,
    input: { key: string; name: string; sortOrder?: number },
  ): Promise<RoadmapGroup> {
    const s = assertSubject(subject);
    const key = text(input?.key, 'key', 64);
    if (!KEY_RE.test(key))
      invalid('key must be lower-case letters, digits, dashes or underscores.');
    const name = requireToken(input?.name, 'name');
    return this.write(actor, async () => {
      await this.ensureGroups(actor, s);
      const existing = await this.storedGroups(actor, s);
      if (existing.some((g) => g.key === key))
        throw new RoadmapError('ROADMAP_CONFLICT', `Group ${key} exists.`);
      const sortOrder =
        input.sortOrder === undefined
          ? existing.reduce((max, g) => Math.max(max, g.sortOrder), -1) + 1
          : assertSortOrder(input.sortOrder);
      const { groups } = await this.collections();
      const group = await groups.create({
        tenantId: actor.tenantId,
        ...s,
        key,
        name,
        sortOrder,
      });
      await this.record(actor, s, null, 'group_added', { to: key });
      return group;
    });
  }

  /** Remove a group that holds no items. */
  async removeGroup(
    actor: RoadmapActor,
    subject: RoadmapSubject,
    key: string,
  ): Promise<void> {
    const s = assertSubject(subject);
    return this.write(actor, async () => {
      const group = (await this.storedGroups(actor, s)).find(
        (g) => g.key === key,
      );
      if (!group) throw new RoadmapError('ROADMAP_NOT_FOUND', 'No such group.');
      const { items } = await this.collections();
      const used = await items.list({
        where: {
          tenantId: actor.tenantId,
          metaType: s.metaType,
          metaId: s.metaId,
          groupKey: key,
        },
        limit: 1,
      });
      if (used.length > 0)
        throw new RoadmapError(
          'ROADMAP_CONFLICT',
          `Group ${key} still holds items; move them first.`,
        );
      await group.delete();
      await this.record(actor, s, null, 'group_removed', { from: key });
    });
  }

  // ---------------------------------------------------------------------
  // Items
  // ---------------------------------------------------------------------

  /** Add an item. The default groups are seeded first if the subject has none. */
  async addItem(
    actor: RoadmapActor,
    subject: RoadmapSubject,
    input: AddRoadmapItemInput,
  ): Promise<RoadmapItemView> {
    const s = assertSubject(subject);
    const title = requireToken(input?.title, 'title');
    if (title.length > MAX_TITLE) invalid(`title is longer than ${MAX_TITLE}.`);
    const status = assertStatus(input.status ?? 'not_started');
    return this.write(actor, async () => {
      await this.ensureGroups(actor, s);
      const groupKey = await this.requireGroup(actor, s, input.groupKey);
      // Resolve every requirement before writing, so a bad id leaves nothing.
      for (const required of input.requires ?? []) {
        const blocker = await this.loadItem(actor, required);
        if (blocker.metaType !== s.metaType || blocker.metaId !== s.metaId)
          invalid('A blocker must belong to the same roadmap.');
      }
      if (
        input.needsOwnerSignOff &&
        actor.kind !== 'person' &&
        (status === 'done' || status === 'not_applicable')
      )
        throw new RoadmapError(
          'ROADMAP_SIGN_OFF_REQUIRES_PERSON',
          'Only a person can close an item that needs owner sign-off.',
        );
      const loaded = await this.load(actor, s);
      const sortOrder =
        input.sortOrder === undefined
          ? loaded.items.reduce((max, i) => Math.max(max, i.sortOrder), -1) + 1
          : assertSortOrder(input.sortOrder);
      const { items } = await this.collections();
      const item = await items.create({
        tenantId: actor.tenantId,
        ...s,
        groupKey,
        title,
        summary: text(input.summary, 'summary'),
        status,
        evidence: text(input.evidence, 'evidence'),
        isMilestone: input.isMilestone === true,
        needsOwnerSignOff: input.needsOwnerSignOff === true,
        signOffState:
          input.needsOwnerSignOff === true &&
          status === 'done' &&
          actor.kind === 'person'
            ? 'confirmed'
            : 'none',
        sortOrder,
        lastActorKind: actor.kind,
        lastActorId: actor.id,
      });
      const id = String(item.id);
      await this.record(actor, s, id, 'item_added', { to: title });
      for (const blocker of input.requires ?? [])
        await this.addBlockerInner(actor, id, blocker);
      return this.viewOf(actor, s, id);
    });
  }

  /**
   * Propose an item: added as `proposed`, so it is never ready, never blocks
   * and is never counted as required until someone accepts it.
   */
  async proposeItem(
    actor: RoadmapActor,
    subject: RoadmapSubject,
    input: Omit<AddRoadmapItemInput, 'status'>,
  ): Promise<RoadmapItemView> {
    return this.addItem(actor, subject, { ...input, status: 'proposed' });
  }

  /** Accept a proposed item: it becomes `not_started`. Person or agent. */
  async acceptItem(
    actor: RoadmapActor,
    itemId: string,
    note?: string,
  ): Promise<RoadmapItemView> {
    return this.write(actor, async () => {
      const item = await this.loadItem(actor, itemId);
      const s = this.subjectOf(item);
      if (!isProposed(item.status))
        throw new RoadmapError(
          'ROADMAP_CONFLICT',
          'Only a proposed item can be accepted.',
        );
      item.status = 'not_started';
      this.stamp(item, actor);
      await item.save();
      await this.record(actor, s, String(item.id), 'item_accepted', {
        from: 'proposed',
        to: 'not_started',
        note: text(note, 'note'),
      });
      return this.viewOf(actor, s, String(item.id));
    });
  }

  private async requireGroup(
    actor: RoadmapActor,
    subject: RoadmapSubject,
    key: unknown,
  ): Promise<string> {
    const groupKey = text(key, 'groupKey', 64);
    if (!groupKey) invalid('An item needs exactly one group (groupKey).');
    const groups = await this.storedGroups(actor, subject);
    if (!groups.some((g) => g.key === groupKey))
      invalid(`Unknown group ${groupKey} for this roadmap.`);
    return groupKey;
  }

  private async viewOf(
    actor: RoadmapActor,
    subject: RoadmapSubject,
    id: string,
  ): Promise<RoadmapItemView> {
    const view = this.views(await this.load(actor, subject)).find(
      (v) => v.id === id,
    );
    if (!view)
      throw new RoadmapError('ROADMAP_NOT_FOUND', 'No such roadmap item.');
    return view;
  }

  /** Change an item's title, summary, group, position or flags (not its status). */
  async updateItem(
    actor: RoadmapActor,
    itemId: string,
    patch: UpdateRoadmapItemInput,
  ): Promise<RoadmapItemView> {
    return this.write(actor, async () => {
      const item = await this.loadItem(actor, itemId);
      const s = this.subjectOf(item);
      const changed: string[] = [];
      if (patch.title !== undefined) {
        const title = requireToken(patch.title, 'title');
        if (title.length > MAX_TITLE)
          invalid(`title is longer than ${MAX_TITLE}.`);
        item.title = title;
        changed.push('title');
      }
      if (patch.summary !== undefined) {
        item.summary = text(patch.summary, 'summary');
        changed.push('summary');
      }
      if (patch.groupKey !== undefined) {
        item.groupKey = await this.requireGroup(actor, s, patch.groupKey);
        changed.push('group');
      }
      if (patch.sortOrder !== undefined) {
        item.sortOrder = assertSortOrder(patch.sortOrder);
        changed.push('sortOrder');
      }
      if (patch.isMilestone !== undefined) {
        item.isMilestone = patch.isMilestone === true;
        changed.push('isMilestone');
      }
      if (patch.needsOwnerSignOff !== undefined) {
        const next = patch.needsOwnerSignOff === true;
        if (item.needsOwnerSignOff && !next && actor.kind !== 'person')
          throw new RoadmapError(
            'ROADMAP_SIGN_OFF_REQUIRES_PERSON',
            'Only a person can waive owner sign-off.',
          );
        if (!next) item.signOffState = 'none';
        item.needsOwnerSignOff = next;
        changed.push('needsOwnerSignOff');
      }
      if (changed.length === 0) return this.viewOf(actor, s, String(item.id));
      this.stamp(item, actor);
      await item.save();
      await this.record(actor, s, String(item.id), 'item_updated', {
        to: changed.join(','),
      });
      return this.viewOf(actor, s, String(item.id));
    });
  }

  /**
   * Set an item's status. Reopening a done item re-blocks its dependants
   * (derived on read). An item that needs owner sign-off can be closed
   * (`done` or `not_applicable`) only by a person.
   */
  async setStatus(
    actor: RoadmapActor,
    itemId: string,
    status: RoadmapItemStatus,
    note?: string,
  ): Promise<RoadmapItemView> {
    const next = assertStatus(status);
    return this.write(actor, async () => {
      const item = await this.loadItem(actor, itemId);
      const s = this.subjectOf(item);
      const from = item.status;
      if (from === next) return this.viewOf(actor, s, String(item.id));
      if (next === 'proposed')
        invalid(
          'Use proposeItem to suggest an item; status cannot move back to proposed.',
        );
      if (isProposed(from))
        throw new RoadmapError(
          'ROADMAP_CONFLICT',
          'A proposed item must be accepted (acceptItem) or removed first.',
        );
      const closing = next === 'done' || next === 'not_applicable';
      if (closing && item.needsOwnerSignOff && actor.kind !== 'person')
        throw new RoadmapError(
          'ROADMAP_SIGN_OFF_REQUIRES_PERSON',
          'Only a person can close an item that needs owner sign-off; request sign-off instead.',
        );
      if (closing && item.needsOwnerSignOff) item.signOffState = 'confirmed';
      if (!closing && (from === 'done' || from === 'not_applicable'))
        item.signOffState = 'none';
      item.status = next;
      this.stamp(item, actor);
      await item.save();
      await this.record(actor, s, String(item.id), 'status_changed', {
        from,
        to: next,
        note: text(note, 'note'),
      });
      return this.viewOf(actor, s, String(item.id));
    });
  }

  /** Remove an item nothing depends on, with its links. The ledger keeps its rows. */
  async removeItem(actor: RoadmapActor, itemId: string): Promise<void> {
    return this.write(actor, async () => {
      const item = await this.loadItem(actor, itemId);
      if (
        actor.kind !== 'person' &&
        (item.needsOwnerSignOff || item.signOffState !== 'none')
      )
        throw new RoadmapError(
          'ROADMAP_SIGN_OFF_REQUIRES_PERSON',
          'Only a person can remove an item that needs owner sign-off.',
        );
      const s = this.subjectOf(item);
      const id = String(item.id);
      const { work } = await this.collections();
      const loaded = await this.load(actor, s);
      const dependants = loaded.links.filter((l) => l.blockedByItemId === id);
      if (dependants.length > 0)
        throw new RoadmapError(
          'ROADMAP_CONFLICT',
          'Other items are blocked by this one; remove those links first.',
        );
      for (const link of loaded.links.filter((l) => l.itemId === id))
        await link.delete();
      const workLinks = await work.list({
        where: { tenantId: actor.tenantId, itemId: id },
        limit: ROW_LIMIT,
      });
      for (const link of workLinks) await link.delete();
      await item.delete();
      await this.record(actor, s, id, 'item_removed', { from: item.title });
    });
  }

  // ---------------------------------------------------------------------
  // Blocked-by links and waiting
  // ---------------------------------------------------------------------

  private async addBlockerInner(
    actor: RoadmapActor,
    itemId: string,
    blockedByItemId: string,
  ): Promise<void> {
    const item = await this.loadItem(actor, itemId);
    const blocker = await this.loadItem(actor, blockedByItemId);
    const s = this.subjectOf(item);
    if (blocker.metaType !== s.metaType || blocker.metaId !== s.metaId)
      invalid('A blocker must belong to the same roadmap.');
    const id = String(item.id);
    const blockerId = String(blocker.id);
    const loaded = await this.load(actor, s);
    if (
      loaded.links.some(
        (l) => l.itemId === id && l.blockedByItemId === blockerId,
      )
    )
      return;
    if (wouldCreateCycle(id, blockerId, loaded.requires))
      throw new RoadmapError(
        'ROADMAP_CYCLE',
        id === blockerId
          ? 'An item cannot be blocked by itself.'
          : 'That link would make a cycle: the blocker already needs this item.',
      );
    const { blockers } = await this.collections();
    await blockers.create({
      tenantId: actor.tenantId,
      ...s,
      itemId: id,
      blockedByItemId: blockerId,
    });
    await this.record(actor, s, id, 'blocker_added', { to: blockerId });
  }

  /** Make `itemId` blocked by `blockedByItemId`. Cycles and self-links are refused. */
  async addBlocker(
    actor: RoadmapActor,
    itemId: string,
    blockedByItemId: string,
  ): Promise<RoadmapItemView> {
    return this.write(actor, async () => {
      await this.addBlockerInner(actor, itemId, blockedByItemId);
      const item = await this.loadItem(actor, itemId);
      return this.viewOf(actor, this.subjectOf(item), String(item.id));
    });
  }

  /** Remove a "blocked by" link. */
  async removeBlocker(
    actor: RoadmapActor,
    itemId: string,
    blockedByItemId: string,
  ): Promise<RoadmapItemView> {
    return this.write(actor, async () => {
      const item = await this.loadItem(actor, itemId);
      const s = this.subjectOf(item);
      const loaded = await this.load(actor, s);
      const link = loaded.links.find(
        (l) =>
          l.itemId === String(item.id) && l.blockedByItemId === blockedByItemId,
      );
      if (!link) throw new RoadmapError('ROADMAP_NOT_FOUND', 'No such link.');
      await link.delete();
      await this.record(actor, s, String(item.id), 'blocker_removed', {
        from: blockedByItemId,
      });
      return this.viewOf(actor, s, String(item.id));
    });
  }

  /** Record a wait outside the roadmap, e.g. on the owner. */
  async setWaiting(
    actor: RoadmapActor,
    itemId: string,
    waiting: { note: string; owner?: string },
  ): Promise<RoadmapItemView> {
    const note = requireToken(waiting?.note, 'note');
    const owner = text(waiting.owner ?? 'owner', 'owner', MAX_TOKEN);
    return this.write(actor, async () => {
      const item = await this.loadItem(actor, itemId);
      item.waitingNote = note;
      item.waitingOwner = owner;
      this.stamp(item, actor);
      await item.save();
      const s = this.subjectOf(item);
      await this.record(actor, s, String(item.id), 'waiting_set', {
        to: owner,
        note,
      });
      return this.viewOf(actor, s, String(item.id));
    });
  }

  /** Clear the wait outside the roadmap. */
  async clearWaiting(
    actor: RoadmapActor,
    itemId: string,
  ): Promise<RoadmapItemView> {
    return this.write(actor, async () => {
      const item = await this.loadItem(actor, itemId);
      const s = this.subjectOf(item);
      if (item.waitingNote) {
        const from = item.waitingOwner;
        item.waitingNote = '';
        item.waitingOwner = '';
        this.stamp(item, actor);
        await item.save();
        await this.record(actor, s, String(item.id), 'waiting_cleared', {
          from,
        });
      }
      return this.viewOf(actor, s, String(item.id));
    });
  }

  // ---------------------------------------------------------------------
  // Evidence and owner sign-off
  // ---------------------------------------------------------------------

  /** Append evidence to an item. Open to agents and people. */
  async attachEvidence(
    actor: RoadmapActor,
    itemId: string,
    evidence: string,
  ): Promise<RoadmapItemView> {
    const added = requireToken(evidence, 'evidence');
    return this.write(actor, async () => {
      const item = await this.loadItem(actor, itemId);
      item.evidence = item.evidence ? `${item.evidence}\n${added}` : added;
      if (item.evidence.length > MAX_TEXT * 4) invalid('evidence is too long.');
      this.stamp(item, actor);
      await item.save();
      const s = this.subjectOf(item);
      await this.record(actor, s, String(item.id), 'evidence_added', {
        note: added,
      });
      return this.viewOf(actor, s, String(item.id));
    });
  }

  /**
   * Ask the owner to sign an item off, optionally attaching evidence. Open to
   * agents and people; it never completes the item.
   */
  async requestSignOff(
    actor: RoadmapActor,
    itemId: string,
    evidence?: string,
  ): Promise<RoadmapItemView> {
    const added = text(evidence, 'evidence');
    return this.write(actor, async () => {
      const item = await this.loadItem(actor, itemId);
      const s = this.subjectOf(item);
      if (!item.needsOwnerSignOff)
        throw new RoadmapError(
          'ROADMAP_CONFLICT',
          'This item does not need owner sign-off.',
        );
      if (isSatisfied(item.status) || isProposed(item.status))
        throw new RoadmapError(
          'ROADMAP_CONFLICT',
          'The item is already closed or still only proposed.',
        );
      if (added)
        item.evidence = item.evidence ? `${item.evidence}\n${added}` : added;
      item.signOffState = 'requested';
      this.stamp(item, actor);
      await item.save();
      await this.record(actor, s, String(item.id), 'sign_off_requested', {
        note: added,
      });
      return this.viewOf(actor, s, String(item.id));
    });
  }

  /** Confirm a requested sign-off and close the item. Only a person may. */
  async confirmSignOff(
    actor: RoadmapActor,
    itemId: string,
    note?: string,
  ): Promise<RoadmapItemView> {
    return this.write(actor, async () => {
      const item = await this.loadItem(actor, itemId);
      const s = this.subjectOf(item);
      if (actor.kind !== 'person')
        throw new RoadmapError(
          'ROADMAP_SIGN_OFF_REQUIRES_PERSON',
          'Only a person can confirm owner sign-off.',
        );
      if (!item.needsOwnerSignOff || item.signOffState !== 'requested')
        throw new RoadmapError(
          'ROADMAP_CONFLICT',
          'Sign-off has not been requested for this item.',
        );
      const from = item.status;
      item.status = 'done';
      item.signOffState = 'confirmed';
      this.stamp(item, actor);
      await item.save();
      await this.record(actor, s, String(item.id), 'sign_off_confirmed', {
        from,
        to: 'done',
        note: text(note, 'note'),
      });
      return this.viewOf(actor, s, String(item.id));
    });
  }

  // ---------------------------------------------------------------------
  // Work links
  // ---------------------------------------------------------------------

  /** Link an item to outside work by reference. A repeat is a no-op. */
  async linkWork(
    actor: RoadmapActor,
    itemId: string,
    ref: RoadmapWorkReference,
  ): Promise<RoadmapItemView> {
    const externalType = requireToken(ref?.externalType, 'externalType');
    const externalId = requireToken(ref?.externalId, 'externalId');
    return this.write(actor, async () => {
      const item = await this.loadItem(actor, itemId);
      const s = this.subjectOf(item);
      const { work } = await this.collections();
      const [existing] = await work.list({
        where: {
          tenantId: actor.tenantId,
          itemId: String(item.id),
          externalType,
          externalId,
        },
        limit: 1,
      });
      if (!existing) {
        await work.create({
          tenantId: actor.tenantId,
          itemId: String(item.id),
          externalType,
          externalId,
        });
        await this.record(actor, s, String(item.id), 'work_linked', {
          to: `${externalType}:${externalId}`,
        });
      }
      return this.viewOf(actor, s, String(item.id));
    });
  }

  /** Remove a work link. */
  async unlinkWork(
    actor: RoadmapActor,
    itemId: string,
    ref: RoadmapWorkReference,
  ): Promise<RoadmapItemView> {
    const externalType = requireToken(ref?.externalType, 'externalType');
    const externalId = requireToken(ref?.externalId, 'externalId');
    return this.write(actor, async () => {
      const item = await this.loadItem(actor, itemId);
      const s = this.subjectOf(item);
      const { work } = await this.collections();
      const [existing] = await work.list({
        where: {
          tenantId: actor.tenantId,
          itemId: String(item.id),
          externalType,
          externalId,
        },
        limit: 1,
      });
      if (!existing)
        throw new RoadmapError('ROADMAP_NOT_FOUND', 'No such work link.');
      await existing.delete();
      await this.record(actor, s, String(item.id), 'work_unlinked', {
        from: `${externalType}:${externalId}`,
      });
      return this.viewOf(actor, s, String(item.id));
    });
  }

  /**
   * The Work side reports that a linked record finished (or reopened, with
   * `completed: false`). An open item whose links are all complete completes
   * with them, unless it needs owner sign-off: then sign-off is requested
   * and a person still has to confirm. Reopening a link never reopens an
   * item.
   */
  async reportLinkCompleted(
    actor: RoadmapActor,
    ref: RoadmapWorkReference & { completed?: boolean },
  ): Promise<ReportLinkCompletedResult> {
    const externalType = requireToken(ref?.externalType, 'externalType');
    const externalId = requireToken(ref?.externalId, 'externalId');
    const completed = ref.completed !== false;
    return this.write(actor, async () => {
      const { work } = await this.collections();
      const links = await work.list({
        where: { tenantId: actor.tenantId, externalType, externalId },
        limit: ROW_LIMIT,
      });
      const result: ReportLinkCompletedResult = {
        linksUpdated: 0,
        itemsCompleted: [],
        signOffRequested: [],
      };
      const touched = new Set<string>();
      for (const link of links) {
        if (link.completed === completed) continue;
        link.completed = completed;
        link.completedAt = completed ? this.clock() : null;
        await link.save();
        result.linksUpdated += 1;
        touched.add(link.itemId);
      }
      if (!completed) return result;
      for (const itemId of touched) {
        const item = await this.loadItem(actor, itemId);
        if (isSatisfied(item.status) || isProposed(item.status)) continue;
        const all = await work.list({
          where: { tenantId: actor.tenantId, itemId },
          limit: ROW_LIMIT,
        });
        if (all.some((l) => !l.completed)) continue;
        const s = this.subjectOf(item);
        const note = `all ${all.length} linked work item(s) complete`;
        await this.record(actor, s, itemId, 'work_link_completed', {
          to: `${externalType}:${externalId}`,
          note,
        });
        if (item.needsOwnerSignOff) {
          if (item.signOffState !== 'requested') {
            item.signOffState = 'requested';
            item.evidence = item.evidence ? `${item.evidence}\n${note}` : note;
            this.stamp(item, actor);
            await item.save();
            await this.record(actor, s, itemId, 'sign_off_requested', { note });
          }
          result.signOffRequested.push(itemId);
          continue;
        }
        const from = item.status;
        item.status = 'done';
        item.evidence = item.evidence ? `${item.evidence}\n${note}` : note;
        this.stamp(item, actor);
        await item.save();
        await this.record(actor, s, itemId, 'status_changed', {
          from,
          to: 'done',
          note,
        });
        result.itemsCompleted.push(itemId);
      }
      return result;
    });
  }

  // ---------------------------------------------------------------------
  // Templates
  // ---------------------------------------------------------------------

  /**
   * Apply a registered template to a subject. Idempotent by template and item
   * key: existing items keep their status, evidence and sign-off state, and a
   * second apply creates nothing. Template links go through the same cycle
   * check as any other link.
   */
  async applyTemplate(
    actor: RoadmapActor,
    subject: RoadmapSubject,
    templateKey: string,
  ): Promise<ApplyTemplateResult> {
    const s = assertSubject(subject);
    const template = getRoadmapTemplate(String(templateKey ?? ''));
    if (!template)
      throw new RoadmapError(
        'ROADMAP_NOT_FOUND',
        `No template ${String(templateKey)}.`,
      );
    return this.write(actor, async () => {
      const result: ApplyTemplateResult = {
        templateKey: template.key,
        itemsCreated: 0,
        itemsExisting: 0,
        linksCreated: 0,
        groupsCreated: 0,
      };
      await this.ensureGroups(actor, s);
      const have = new Set(
        (await this.storedGroups(actor, s)).map((g) => g.key),
      );
      const { groups, items, blockers } = await this.collections();
      let nextGroup = have.size;
      for (const group of template.groups ?? []) {
        if (have.has(group.key)) continue;
        await groups.create({
          tenantId: actor.tenantId,
          ...s,
          key: group.key,
          name: group.name,
          sortOrder: nextGroup++,
        });
        result.groupsCreated += 1;
        await this.record(actor, s, null, 'group_added', {
          to: group.key,
          note: `template ${template.key}`,
        });
      }
      const loaded = await this.load(actor, s);
      const idByKey = new Map<string, string>();
      for (const item of loaded.items)
        if (item.templateKey === template.key && item.templateItemKey)
          idByKey.set(item.templateItemKey, String(item.id));
      let sortOrder =
        loaded.items.reduce((max, i) => Math.max(max, i.sortOrder), -1) + 1;
      for (const entry of template.items) {
        if (idByKey.has(entry.key)) {
          result.itemsExisting += 1;
          continue;
        }
        const created = await items.create({
          tenantId: actor.tenantId,
          ...s,
          groupKey: entry.group,
          title: entry.title,
          summary: entry.summary ?? '',
          isMilestone: entry.isMilestone === true,
          needsOwnerSignOff: entry.needsOwnerSignOff === true,
          templateKey: template.key,
          templateItemKey: entry.key,
          sortOrder: sortOrder++,
          lastActorKind: actor.kind,
          lastActorId: actor.id,
        });
        idByKey.set(entry.key, String(created.id));
        result.itemsCreated += 1;
      }
      const requires = requirementsMap(
        (await this.load(actor, s)).links,
      ) as Map<string, string[]>;
      for (const entry of template.items) {
        const itemId = idByKey.get(entry.key) as string;
        for (const required of entry.requires ?? []) {
          const blockerId = idByKey.get(required) as string;
          if ((requires.get(itemId) ?? []).includes(blockerId)) continue;
          if (wouldCreateCycle(itemId, blockerId, requires))
            throw new RoadmapError(
              'ROADMAP_CYCLE',
              `Template ${template.key} would make a cycle with existing links.`,
            );
          await blockers.create({
            tenantId: actor.tenantId,
            ...s,
            itemId,
            blockedByItemId: blockerId,
          });
          requires.set(itemId, [...(requires.get(itemId) ?? []), blockerId]);
          result.linksCreated += 1;
        }
      }
      await this.record(actor, s, null, 'template_applied', {
        to: template.key,
        note: `${result.itemsCreated} item(s), ${result.linksCreated} link(s) created`,
      });
      return result;
    });
  }
}
