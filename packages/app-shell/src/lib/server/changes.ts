// Changes waiting (#5178): the owner's batch of structural changes.
//
// Every structural command an assistant, tool, REST call or import makes
// becomes a CARD here instead of reaching the live app. The cards are the
// source of truth; the draft copy (drafts.ts, `AppDraft` + a second host) is a
// private working copy derived from the ACTIVE cards by the ChangeEngine
// (engine/change-engine.ts): appending at the tail executes on it directly,
// anything else (remove, put back, quick edit) rebuilds it from live. Live
// structure stays frozen while changes wait; live records keep working.
//
// Nothing here applies anything. `requestApply` only records an `apply-batch`
// Approval pinned to the digest the owner reviewed; the live change happens in
// `applyApproved`, which only approvals.ts calls (it owns the engine's
// `approved` flag) from the owner's own Apply click. `undoOwnBatch` is the
// owner's Undo click. Neither is reachable from a tool, `/mcp` or the assistant
// (`invariants.test.ts`).
import { createHash, randomUUID } from 'node:crypto';
import {
  getBusinessSettings,
  isBusinessSettingsPatch,
  mergeBusinessSettingValues,
  missingApplySettings,
  workbookSettingRequirements,
} from '../../engine/business-settings.ts';
import type { BatchCommand } from '../../engine/change-engine.ts';
import type { WorkbookSaleSeed } from '../../engine/definition.ts';
import {
  WORKBOOK_LOOKUP,
  WORKBOOK_RECEIPT,
  WORKBOOK_ROW,
  WORKBOOK_SOURCE_DIGEST,
  WORKBOOK_SOURCE_SHEET,
} from '../../engine/import-bookkeeping.ts';
import {
  type AppHost,
  type BatchBlocker,
  type BatchCheck,
  batchDigest,
  type ChangeResult,
  type Command,
  createSqliteChangeEngine,
  EngineError,
  type PublishResult,
  STRUCTURAL_COMMANDS,
} from '../../engine/index.ts';
import { AppDraftCollection } from '../objects/AppDraft.ts';
import { AppImportCollection } from '../objects/AppImport.ts';
import {
  type ChangeBatch,
  ChangeBatchCollection,
} from '../objects/ChangeBatch.ts';
import {
  type ChangeCard,
  ChangeCardCollection,
  type ChangeCardSource,
} from '../objects/ChangeCard.ts';
import {
  type CloudWorkbookImport,
  CloudWorkbookImportCollection,
  saveCloudWorkbookImport,
} from '../objects/CloudWorkbookImport.ts';
import { applySummary, CHANGES_WAITING_NAME } from '../ui/changes.ts';
import { commandSummary, versionSummary } from '../ui/command-summary.ts';
import { asSettingsOwner, assistantSettings } from './agent-cli/service.ts';
import { isWelcomeTemplateAttempt } from './agent-cli/settings.ts';
import {
  type ApplyNowInput,
  applyNowEligible,
  isAdditiveCommand,
} from './apply-now.ts';
import {
  type ApprovalAction,
  type PendingApproval,
  requestApproval,
} from './approvals.ts';
import type { ImportPublication } from './approved-import.ts';
import {
  type CheckClock,
  type CheckScheduler,
  createCheckScheduler,
} from './check-scheduler.ts';
import {
  type DraftPublishResult,
  discardNow,
  previewDraft,
  publishApproved,
  startDraftWith,
} from './drafts.ts';
import { publish } from './events.ts';
import {
  getCloudWorkbookDb,
  getDraftSlot,
  getHost,
  getLiveStore,
  getShellDb,
  requireLocalProfile,
  shellProfile,
} from './host.ts';
import {
  assertOwner,
  type Principal,
  principalFor,
  requireOwner,
  runAs,
} from './owner.ts';
import { publicChangeResult } from './results.ts';
import { createTenantQueue } from './tenant-queue.ts';

const WORKING_COPY_NAME = CHANGES_WAITING_NAME;
const WELCOME_TEMPLATE_GROUP = 'welcome-template:';
const isCloudWorkbookCard = (card: ChangeCard) =>
  card.source === 'import' && card.cardGroup.startsWith('cloud-import:');
const DEPENDS_ON_REMOVED =
  'This change needs one you removed. Put that one back, or remove this one too.';
const engine = createSqliteChangeEngine();

// ---------- shapes ----------

export interface CardCheck {
  code: BatchBlocker['code'];
  message: string;
  /** `depends_on_removed`: the card whose removal caused it ("Put it back" restores that one). */
  cause?: string;
}

export interface CardComment {
  kind: 'comment';
  role: 'owner' | 'assistant';
  text: string;
  at: string;
  state?: 'revising' | 'done';
}

/** A choice the owner can click; a choice with a command makes a NEW card. */
export interface ReviewChoice {
  label: string;
  command?: Command;
  /** Plain words for what the choice adds (shown next to the button). */
  summary?: string;
}

export interface ReviewQuestion {
  kind: 'question';
  id: string;
  text: string;
  choices: ReviewChoice[];
  state: 'open' | 'answered';
  answered?: number;
}

export interface QuestionView {
  id: string;
  text: string;
  choices: { label: string; adds: boolean; summary?: string }[];
  state: 'open' | 'answered';
  answered?: number;
}

export interface ChangeCardView {
  id: string;
  position: number;
  group: string;
  source: ChangeCardSource;
  summary: string;
  workbookTable?: import('../ui/types.ts').WorkbookTableSummary;
  status: 'active' | 'removed';
  revision: number;
  /** An adopted draft's change: it has no commands and cannot be removed or edited. */
  opaque: boolean;
  /** The engine commands (empty for an opaque card). */
  commands: Command[];
  checks: CardCheck[];
  /** The assistant's review questions (never blocking). Commands stay on the server. */
  questions: QuestionView[];
  /** The owner's comments on this card and the assistant's answers, oldest first. */
  comments: CardComment[];
  /** The assistant is changing this card for a comment right now. */
  revising: boolean;
  threadId: string;
  messageId: string;
  /** Whether Remove / quick edit are offered. */
  editable: boolean;
}

export interface ChangesState {
  batchId: string | null;
  status: 'none' | 'open' | 'held';
  /** Active cards: the one number the owner sees. */
  count: number;
  generation: number;
  /** `batchDigest` of the last check; Apply's `expect`. Empty when there is nothing to apply. */
  digest: string;
  /** `stale`: a change is waiting for its check; `checking`: the check is running. */
  checkState: 'none' | 'ok' | 'blocked' | 'stale' | 'checking';
  canApply: boolean;
  /** `applyNowEligible` for these changes: the chat reply may offer "Apply now". */
  applyNow: boolean;
  blockers: (BatchBlocker | (CardCheck & { cardId: string }))[];
  /** Records the changes would overwrite: shown and pinned, never blocking. */
  overwrites: {
    recordsUpdated: number;
    recordsMerged: number;
    archivedValues: number;
    archivedTables: number;
  } | null;
  /** Why the copy cannot change now (a workbook import owns it), or null. */
  held: string | null;
  heldReason?: 'workbook_import' | 'cloud_workbook_import';
  orphanWorkbookRevision?: string;
  liveVersion: number;
  baseVersion: number;
  cards: ChangeCardView[];
  /** A discarded set that "Put them back" restores, or null. */
  discarded: { batchId: string; count: number; generation: number } | null;
  /** The last applied batch, for History's Undo. */
  lastApplied: {
    batchId: string;
    appliedAt: string;
    versions: number[];
    undone: boolean;
    undoDigest: string;
    count: number;
  } | null;
}

export interface CardInput {
  commands: Command[];
  source: Exclude<ChangeCardSource, 'import'>;
  group?: string;
  /** One line for the card when its commands' own summaries would be noise. */
  summary?: string;
  threadId?: string;
  messageId?: string;
}

/** The answer a structural command gives instead of applying to live. */
export interface WaitingResult {
  waiting: true;
  cardId: string;
  count: number;
  /** The engine's own result of running the command on the working copy. */
  result: Omit<ChangeResult, 'snapshot'>;
  summary: string;
}

/**
 * Structural commands that are NOT changes waiting: History's own undo and
 * clean up. They act on live, only when nothing waits, and only the owner's
 * History routes may run them (`builder.ts`); a risky one is still an
 * Approval.
 */
const MAINTENANCE: ReadonlySet<string> = new Set(['undo', 'undoTo', 'cleanUp']);
export const isMaintenanceCommand = (command: { type?: unknown }): boolean =>
  typeof command.type === 'string' && MAINTENANCE.has(command.type);

// ---------- plumbing ----------

/** Run changes work one at a time per tenant (the batch, its cards and the working copy move together). */
const serial = createTenantQueue();

const iso = (value: unknown): string =>
  value instanceof Date ? value.toISOString() : String(value ?? '');

function readArray<T>(text: string): T[] {
  if (!text) return [];
  try {
    const value = JSON.parse(text);
    return Array.isArray(value) ? (value as T[]) : [];
  } catch {
    return [];
  }
}

function readObject(text: string): Record<string, unknown> {
  if (!text) return {};
  try {
    const value = JSON.parse(text);
    return value && typeof value === 'object' && !Array.isArray(value)
      ? (value as Record<string, unknown>)
      : {};
  } catch {
    return {};
  }
}

async function batches() {
  return ChangeBatchCollection.create({ db: await getShellDb() });
}
async function cardsColl() {
  return ChangeCardCollection.create({ db: await getShellDb() });
}
async function drafts() {
  return AppDraftCollection.create({ db: await getShellDb() });
}

async function cardsOf(batchId: string): Promise<ChangeCard[]> {
  const rows = await (await cardsColl()).list({
    where: { batchId },
    limit: 5000,
  });
  return rows.sort((a, b) => Number(a.position) - Number(b.position));
}

const isActive = (c: ChangeCard) => c.status === 'active';

function emit(batch: ChangeBatch | null, status: string, count: number): void {
  publish({
    type: 'changes',
    status: status as 'changed' | 'applied' | 'discarded' | 'undone',
    batchId: (batch?.id as string) ?? '',
    count,
    generation: Number(batch?.generation ?? 0),
  });
}

// ---------- batch lookup and adoption ----------

async function findBatch(
  tenantId: string,
  status: 'open' | 'held',
): Promise<ChangeBatch | null> {
  const rows = await (await batches()).list({
    where: { tenantId, status },
    limit: 10,
  });
  return (
    rows.sort((a, b) => (iso(a.createdAt) < iso(b.createdAt) ? 1 : -1))[0] ??
    null
  );
}

/**
 * End a batch whose copy is gone for good. An import's cards drop their
 * commands (the loaded rows are large and never come back: "Put them back" is
 * not offered for an import).
 */
async function retireBatch(
  batch: ChangeBatch,
  status: 'changed' | 'discarded' = 'discarded',
): Promise<void> {
  scheduler.cancel(batch.id as string);
  importIndex.delete(batch.id as string);
  for (const card of await cardsOf(batch.id as string)) {
    if (card.source !== 'import' || card.commands === '[]') continue;
    card.commands = '[]';
    await card.save();
  }
  batch.status = 'discarded';
  batch.draftId = '';
  await batch.save();
  emit(batch, status, 0);
}

/** One card per version of an adopted draft, appended for versions not yet carded. */
async function syncOpaqueCards(
  batch: ChangeBatch,
  host: AppHost,
  owner: Principal,
): Promise<void> {
  const chain = await host.draftChain().catch(() => null);
  if (!chain) return;
  const coll = await cardsColl();
  const cards = await cardsOf(batch.id as string);
  const opaque = cards.filter((c) => c.opaque);
  const records = new Map(
    [chain.base, ...chain.versions].map((v) => [v.version, v]),
  );
  for (let i = opaque.length; i < chain.versions.length; i++) {
    const rec = chain.versions[i];
    const card = await coll.create({
      batchId: batch.id as string,
      position: cards.length + (i - opaque.length),
      source: batch.status === 'held' ? 'import' : 'api',
      commands: '[]',
      draftVersions: JSON.stringify([rec.version]),
      summary: rec.migration?.steps.some(
        (step) => step.op === 'appendWorkbookSales',
      )
        ? rec.summary
        : versionSummary(
            rec.summary,
            records.get(rec.parent ?? -1)?.definition,
            rec.definition,
          ),
      status: 'active',
      revision: 1,
      opaque: true,
      createdBy: owner.id,
      createdAt: new Date().toISOString(),
    });
    await card.save();
    batch.checkState = 'stale';
    batch.generation = Number(batch.generation) + 1;
    await batch.save();
  }
}

/**
 * The owner's current batch, reconciled with what the draft tables say:
 * a publish that finished but whose batch mark was lost is marked applied; a
 * draft opened before changes waiting existed (or by an import) is adopted as
 * opaque cards. Null when nothing waits. Call inside `serial`.
 */
async function syncBatch(owner: Principal): Promise<ChangeBatch | null> {
  const coll = await batches();
  let batch =
    (await findBatch(owner.tenantId, 'open')) ??
    (await findBatch(owner.tenantId, 'held'));
  const slot = await getDraftSlot();
  // A held batch is a workbook import's own copy: when that copy is gone (the
  // import failed, was cancelled, repeated or discarded) its cards go with it.
  if (batch?.status === 'held' && (!slot || slot.id !== batch.draftId)) {
    await retireBatch(batch);
    batch = null;
  }
  if (batch?.draftId) {
    const row = await (await drafts()).get(batch.draftId);
    if (row?.status === 'published' && !slot) {
      importIndex.delete(batch.id as string);
      batch.status = 'applied';
      batch.appliedAt = iso(row.endedAt) || new Date().toISOString();
      batch.appliedVersions = row.publishedVersions || '[]';
      await batch.save();
      emit(batch, 'applied', 0);
      batch = null;
    } else if (row?.status === 'discarded' && !slot) {
      // `discarded` is a copy someone closed on purpose (an import's Discard);
      // `rebuilt` is only ours. A restart leaves the row open, not discarded.
      const opaque = (await cardsOf(batch.id as string)).some((c) => c.opaque);
      if (opaque || row.note === 'discarded') {
        await retireBatch(batch);
        batch = null;
      }
    }
  }
  if (batch) {
    if (slot && slot.id === batch.draftId) {
      const want = slot.hold ? 'held' : 'open';
      const importing = importIndex.has(batch.id as string);
      // An import's draft grows while it is held: keep carding it until the
      // hold ends (including the last growth). An adopted draft that is not
      // held stays as it was adopted; later changes are ordinary cards.
      if (
        (slot.hold || batch.status === 'held') &&
        slot.host &&
        !importing &&
        !(await cardsOf(batch.id as string)).some((c) => !c.opaque)
      )
        await syncOpaqueCards(batch, slot.host, owner);
      if (batch.status !== want) {
        batch.status = want;
        await batch.save();
      }
    }
    return batch;
  }
  if (!slot) return null;
  // A draft nobody made through changes waiting: adopt it as opaque cards.
  const row = await (await drafts()).get(slot.id);
  batch = await coll.create({
    tenantId: owner.tenantId,
    appId: 'app',
    status: slot.hold ? 'held' : 'open',
    baseVersion: Number(
      row?.baseVersion ?? slot.host?.draft?.baseVersion ?? -1,
    ),
    draftId: slot.id,
    checkState: 'stale',
    createdBy: owner.id,
    createdAt: new Date().toISOString(),
  });
  await batch.save();
  if (slot.host) await syncOpaqueCards(batch, slot.host, owner);
  return batch;
}

// ---------- the working copy ----------

/** Keep live's freeze in step with whether anything waits. */
async function syncFreeze(waiting: boolean): Promise<void> {
  const live = await getHost();
  if (live.frozen !== waiting) live.setFrozen(waiting);
}

async function setBatchDraft(batch: ChangeBatch, id: string): Promise<void> {
  batch.draftId = id;
  await batch.save();
}

type ReplacedHook = (from: string, to: string) => Promise<void>;
let replacedHook: ReplacedHook | null = null;
/** Register (or clear) the follower of a rebuilt working copy's new id. */
export function setWorkingCopyReplaced(hook: ReplacedHook | null): void {
  replacedHook = hook;
}

/**
 * Rebuild the working copy from the active cards: a fresh fork of live with
 * their commands replayed in order. A card whose command no longer applies
 * gets a `depends_on_removed` check; the rest still apply. With no active
 * cards the copy is thrown away and live thaws.
 */
async function rebuild(
  batch: ChangeBatch,
  owner: Principal,
  cause = '',
): Promise<BatchBlocker[]> {
  const slot = await getDraftSlot();
  if (slot && slot.id !== batch.draftId)
    throw new EngineError(
      `another draft ("${slot.name}") is open; finish or discard it first`,
      'refused',
    );
  const cards = await cardsOf(batch.id as string);
  const active = cards.filter(isActive);
  if (active.some((c) => c.opaque))
    throw new EngineError(
      'these changes were started before changes waiting existed and cannot be edited one by one; apply or discard them',
      'refused',
    );
  if (slot) await discardNow(slot.id, { rebuilding: true });
  const live = await getHost();
  if (!active.length) {
    scheduler.cancel(batch.id as string);
    batch.draftId = '';
    batch.checkState = 'none';
    batch.digest = '';
    batch.checkResult = '';
    await batch.save();
    await syncFreeze(false);
    return [];
  }
  // An import's provenance hides replay after the LAST load: its tables look
  // each other up by a field the hide makes invisible (the order it ran in).
  const commands: BatchCommand[] = [];
  const hides: BatchCommand[] = [];
  for (const card of active) {
    for (const { workbookSaleSeed, ...command } of readArray<StoredCommand>(
      card.commands,
    )) {
      const replay: BatchCommand = { key: card.id as string, command };
      if (
        card.source === 'import' &&
        command.type === 'hideField' &&
        IMPORT_PROVENANCE.has(command.field)
      ) {
        hides.push(replay);
        continue;
      }
      if (
        card.source === 'import' &&
        command.type === 'defineSalePosting' &&
        workbookSaleSeed
      ) {
        // Restore the import order before validating the completed projection.
        commands.push(...hides.splice(0));
        replay.workbookSaleSeed = workbookSaleSeed;
      }
      commands.push(replay);
    }
  }
  commands.push(...hides);
  const outcome: { blockers: BatchBlocker[]; applied: Map<string, number[]> } =
    {
      blockers: [],
      applied: new Map(),
    };
  try {
    await startDraftWith(
      async ({ dir, store, live: base }) => {
        const result = await engine.rebuild(
          principalFor(owner, base.def),
          base,
          {
            draftDir: dir,
            store,
            commands,
            author: owner.id,
          },
        );
        outcome.blockers = result.blockers;
        for (const a of result.applied)
          outcome.applied.set(a.key, [
            ...(outcome.applied.get(a.key) ?? []),
            a.version,
          ]);
        return result.draft;
      },
      WORKING_COPY_NAME,
      owner.id,
    );
  } catch (e) {
    // startDraft thaws live on failure; changes still wait, so freeze again.
    await syncFreeze(true);
    batch.draftId = '';
    await batch.save();
    throw e;
  }
  const fresh = await getDraftSlot();
  batch.draftId = fresh?.id ?? '';
  batch.baseVersion = live.version;
  await batch.save();
  // The copy has a new identity: whoever remembered the old one (a workbook
  // import's review) follows it here, inside the changes queue.
  if (slot && fresh && slot.id !== fresh.id)
    await replacedHook?.(slot.id, fresh.id).catch(() => {});
  // Summaries come from what the copy recorded; blockers from what failed.
  const host = fresh?.host;
  const chain = host ? await host.draftChain() : null;
  const records = new Map(
    chain ? [chain.base, ...chain.versions].map((v) => [v.version, v]) : [],
  );
  const failed = new Map(
    outcome.blockers.map((b) => [b.key as string, b] as const),
  );
  for (const card of active) {
    const versions = outcome.applied.get(card.id as string) ?? [];
    const summaries = versions
      .map((v) => records.get(v))
      .filter((r): r is NonNullable<typeof r> => !!r)
      .map((r) =>
        versionSummary(
          r.summary,
          records.get(r.parent ?? -1)?.definition,
          r.definition,
        ),
      );
    if (summaries.length && !fixedSummary(card))
      card.summary = summaries.join('; ');
    card.draftVersions = JSON.stringify(versions);
    const blocker = failed.get(card.id as string);
    // A card flagged before stays tied to the card whose removal flagged it.
    const before = blockingChecks(card).find(
      (k) => k.code === 'depends_on_removed',
    );
    const kept = before?.cause ?? cause;
    card.checks = JSON.stringify(
      blocker
        ? [
            {
              code: blocker.code,
              message: DEPENDS_ON_REMOVED,
              ...(kept ? { cause: kept } : {}),
            },
          ]
        : [],
    );
    await card.save();
  }
  return outcome.blockers;
}

/** An import's table card, or a card that loads records, keeps the summary it was made with. */
const fixedSummary = (card: ChangeCard): boolean =>
  card.source === 'import' ||
  readArray<Command>(card.commands).some((c) => c.type === 'loadRecords');

/** The working copy of `batch`, rebuilding it when it is missing (a restart, a failed rebuild). */
async function workingCopy(
  batch: ChangeBatch,
  owner: Principal,
): Promise<AppHost> {
  const slot = await getDraftSlot();
  if (slot && slot.id === batch.draftId) {
    if (slot.hold) throw new EngineError(slot.hold, 'refused');
    if (!slot.host)
      throw new EngineError(
        `the changes waiting cannot be used: ${slot.problem ?? 'the copy is not open'}. Discard them to carry on.`,
        'refused',
      );
    return slot.host;
  }
  await rebuild(batch, owner);
  const fresh = await getDraftSlot();
  if (!fresh?.host)
    throw new EngineError('there are no changes waiting', 'not_found');
  return fresh.host;
}

// ---------- checks ----------

const blockingChecks = (c: ChangeCard): CardCheck[] =>
  readArray<CardCheck>(c.checks);

/** What a rebuild (not the exact check) flagged: only this survives a re-check. */
const rebuildChecks = (c: ChangeCard): CardCheck[] =>
  blockingChecks(c).filter((k) => k.code === 'depends_on_removed');

export type OwnedBlocker = BatchBlocker & { cardId?: string };

/**
 * Hand each exact-check blocker to the card(s) whose working-copy versions it
 * names (`versions`); the rest (base_moved, an unattributable replay failure)
 * stay with the whole batch.
 */
function ownBlockers(
  blockers: BatchBlocker[],
  active: ChangeCard[],
): { byCard: Map<string, CardCheck[]>; general: BatchBlocker[] } {
  const byCard = new Map<string, CardCheck[]>();
  const general: BatchBlocker[] = [];
  for (const b of blockers) {
    const owners = active.filter((c) =>
      readArray<number>(c.draftVersions).some((v) => b.versions?.includes(v)),
    );
    if (!owners.length) {
      general.push(b);
      continue;
    }
    for (const c of owners)
      byCard.set(c.id as string, [
        ...(byCard.get(c.id as string) ?? []),
        { code: b.code, message: b.message },
      ]);
  }
  return { byCard, general };
}

// The pipeline: every batch mutation (re)starts a debounce; when it fires the
// exact checks run on the working copy, serialised with every other changes
// job, and the result is stored only if the batch's `generation` is still the
// one it was scheduled for. It only READS the batch and writes check results:
// it cannot apply, approve or edit a card (`invariants.test.ts` pins that).
const owners = new Map<string, Principal>();

/** Where slice 5's assistant review chains after the exact checks. Data only. */
export interface AfterChecksInfo {
  batchId: string;
  generation: number;
  owner: Principal;
  /** True when the exact checks passed (no blockers). */
  ok: boolean;
  /** False once a later change made this generation stale; discard what you computed. */
  isCurrent: () => Promise<boolean>;
}
export type AfterChecksHook = (info: AfterChecksInfo) => Promise<void> | void;
let afterChecks: AfterChecksHook | null = null;
/** Register (or clear) the hook run after each stored check, outside the changes queue. */
export function setAfterChecks(hook: AfterChecksHook | null): void {
  afterChecks = hook;
}

async function runChecksJob(
  batchId: string,
  generation: number,
): Promise<void> {
  const owner = owners.get(batchId);
  if (!owner) return;
  // In the owner's own tenant context, whatever timer or chain fired the job.
  await runAs(owner, () => checksJob(owner, batchId, generation));
}

async function checksJob(
  owner: Principal,
  batchId: string,
  generation: number,
): Promise<void> {
  let info: AfterChecksInfo | null = null;
  await serial(async () => {
    const coll = await batches();
    const batch = await coll.get(batchId);
    // A newer change (a higher generation) owns the next job: this one is stale.
    if (
      !batch ||
      batch.status !== 'open' ||
      Number(batch.generation) !== generation
    )
      return;
    const active = (await cardsOf(batchId)).filter(isActive);
    const slot = await getDraftSlot();
    if (!active.length || !slot || slot.id !== batch.draftId || !slot.host)
      return;
    if (slot.hold) return;
    batch.checkState = 'checking';
    await batch.save();
    let check: BatchCheck;
    let setup: BatchBlocker[];
    try {
      const live = await getHost();
      check = await engine.checkBatch(
        principalFor(owner, live.def),
        live,
        slot.host,
      );
      setup = await workbookSetupBlockers(
        owner,
        batch.draftId,
        active,
        slot.host,
      );
    } catch {
      batch.checkState = 'stale';
      await batch.save();
      return;
    }
    const now = await coll.get(batchId);
    if (!now || Number(now.generation) !== generation) return;
    const { byCard, general } = ownBlockers(
      [...check.blockers, ...setup],
      active,
    );
    let cardBlocked = false;
    for (const card of active) {
      const next = [
        ...rebuildChecks(card),
        ...(byCard.get(card.id as string) ?? []),
      ];
      if (next.length) cardBlocked = true;
      const text = JSON.stringify(next);
      if (text !== card.checks) {
        card.checks = text;
        await card.save();
      }
    }
    batch.digest = check.reviewDigest
      ? batchDigest(
          check.reviewDigest,
          active.map((c) => ({
            id: c.id as string,
            revision: Number(c.revision),
          })),
        )
      : '';
    batch.checkState =
      check.ok && !setup.length && !cardBlocked ? 'ok' : 'blocked';
    batch.checkResult = JSON.stringify({
      blockers: general,
      overwrites: {
        recordsUpdated: check.overwrites.recordsUpdated,
        recordsMerged: check.overwrites.recordsMerged,
        archivedValues: check.overwrites.archivedValues,
        archivedTables: check.overwrites.archivedTables,
      },
    });
    await batch.save();
    emit(batch, 'changed', active.length);
    info = {
      batchId,
      generation,
      owner,
      ok: check.ok && !setup.length,
      isCurrent: async () => {
        const row = await (await batches()).get(batchId);
        return (
          !!row &&
          row.status === 'open' &&
          Number(row.generation) === generation
        );
      },
    };
  });
  const hook = afterChecks;
  if (info && hook)
    void Promise.resolve()
      .then(() => hook(info as AfterChecksInfo))
      .catch(() => {});
}

let scheduler: CheckScheduler = createCheckScheduler({ run: runChecksJob });

/** (Re)start the debounced exact checks for this batch's current generation. */
function scheduleChecks(batch: ChangeBatch, owner: Principal): void {
  owners.set(batch.id as string, owner);
  scheduler.schedule(batch.id as string, Number(batch.generation));
}

/** Test seam: change the debounce delay or clock (a fake scheduler). Cancels what is pending. */
export function configureChecks(opts: {
  delayMs?: number;
  clock?: CheckClock;
}): void {
  scheduler.cancelAll();
  scheduler = createCheckScheduler({ run: runChecksJob, ...opts });
}
/** Fire any pending debounce now and wait for the jobs (tests, shutdown). */
export const flushChecks = (): Promise<void> => scheduler.flush();
/** Drop pending debounces (test harness close). */
export const cancelChecks = (): void => scheduler.cancelAll();
/** Test seam: run the job for `generation` as if its timer had fired. */
export const runChecksFor = (batchId: string, generation: number) =>
  runChecksJob(batchId, generation);

// ---------- state ----------

const MAX_REVISING_MS = 10 * 60_000;

/** Review questions live in `questions`; the comment thread in `comments`. */
const questionsOf = (card: ChangeCard): ReviewQuestion[] =>
  readArray<ReviewQuestion>(card.questions).filter(
    (e): e is ReviewQuestion =>
      !!e && typeof e === 'object' && e.kind === 'question',
  );
/**
 * Comments of v0.62.14 were kept inside `questions` (kind `comment`): read
 * those too, oldest first. The next write stores them in `comments` only.
 */
const commentsOf = (card: ChangeCard): CardComment[] => {
  const legacy = readArray<CardComment>(card.questions).filter(
    (e): e is CardComment =>
      !!e && typeof e === 'object' && e.kind === 'comment',
  );
  const own = readArray<CardComment>(card.comments).filter(
    (e): e is CardComment =>
      !!e && typeof e === 'object' && e.kind === 'comment',
  );
  return [...legacy, ...own];
};
const isRevising = (comments: CardComment[]): boolean => {
  const last = [...comments].reverse().find((c) => c.role === 'owner');
  return (
    last?.state === 'revising' &&
    Date.now() - Date.parse(last.at) < MAX_REVISING_MS
  );
};

/** A load's rows are data, not something the browser reads: the summary carries their count. */
function withoutRows({
  workbookSaleSeed: _seed,
  ...command
}: StoredCommand): Command {
  return command.type === 'loadRecords' ? { ...command, rows: [] } : command;
}

function viewOf(card: ChangeCard): ChangeCardView {
  const opaque = !!card.opaque;
  const comments = commentsOf(card);
  const commands = readArray<Command>(card.commands);
  const workbookTable =
    card.source === 'import' && !opaque
      ? workbookTableSummary(commands)
      : undefined;
  return {
    id: card.id as string,
    position: Number(card.position),
    group: card.cardGroup.startsWith(WELCOME_TEMPLATE_GROUP)
      ? ''
      : card.cardGroup,
    source: card.source,
    summary: card.summary,
    ...(workbookTable ? { workbookTable } : {}),
    status: card.status,
    revision: Number(card.revision),
    opaque,
    commands: commands.map(withoutRows),
    checks: readArray<CardCheck>(card.checks),
    questions: questionsOf(card).map((q) => ({
      id: q.id,
      text: q.text,
      choices: q.choices.map((c) => ({
        label: c.label,
        adds: !!c.command,
        ...(c.command && c.summary ? { summary: c.summary } : {}),
      })),
      state: q.state,
      ...(q.answered !== undefined ? { answered: q.answered } : {}),
    })),
    comments,
    revising: isRevising(comments),
    threadId: card.threadId,
    messageId: card.messageId,
    editable: !opaque && !isCloudWorkbookCard(card),
  };
}

function undoDigestOf(batch: ChangeBatch, liveVersion: number): string {
  return createHash('sha256')
    .update(`${batch.id}|${batch.appliedVersions}|${liveVersion}`)
    .digest('hex');
}

const COPY_LOST =
  'Your changes could not be set up again after a restart. Discard them and make them again.';

/**
 * An open batch with active cards but no working copy (the process stopped
 * mid-rebuild): rebuild the copy from the stored cards, then queue fresh checks.
 * If that fails the batch is marked blocked in plain words; Apply stays off and
 * Discard all still works. Call inside `serial`.
 */
async function recoverWorkingCopy(
  batch: ChangeBatch,
  owner: Principal,
): Promise<Awaited<ReturnType<typeof getDraftSlot>>> {
  const active = (await cardsOf(batch.id as string)).filter(isActive);
  if (!active.length) return null;
  try {
    await rebuild(batch, owner);
    batch.checkState = 'stale';
    batch.digest = '';
    await batch.save();
  } catch {
    batch.checkState = 'blocked';
    batch.digest = '';
    batch.checkResult = JSON.stringify({
      blockers: [
        {
          code: 'replay_failed',
          message: COPY_LOST,
        },
      ],
      overwrites: null,
    });
    await batch.save();
  }
  return getDraftSlot();
}

/** Scope the private workbook by the browser owner's active app and exact draft. */
async function cloudWorkbookForBatch(owner: Principal, batch: ChangeBatch) {
  if (!batch.draftId) return null;
  const db = await getCloudWorkbookDb();
  if (!db) return null;
  const app = await (await getLiveStore()).appRow();
  if (typeof app.id !== 'string') return null;
  const imports = await CloudWorkbookImportCollection.create({ db });
  const [row] = await imports.list({
    where: {
      id: app.id,
      draftId: batch.draftId,
      tenantId: owner.tenantId,
    },
    select: [
      'id',
      'ownerId',
      'importId',
      'revision',
      'status',
      'draftId',
      'expiresMs',
      'generation',
      'baseVersion',
    ],
    limit: 1,
  });
  return row ?? null;
}

async function clearCloudWorkbook(owner: Principal, batch: ChangeBatch) {
  const candidate = await cloudWorkbookForBatch(owner, batch);
  if (
    typeof candidate?.id !== 'string' ||
    candidate.ownerId !== owner.id ||
    candidate.status === 'published'
  )
    return;
  const imports = await CloudWorkbookImportCollection.create({
    db: await getShellDb(),
  });
  const row = await imports.get(candidate.id);
  if (!row || row.revision !== candidate.revision || row.status === 'published')
    return;
  await discardCloudWorkbookSource(row);
}

async function discardCloudWorkbookSource(row: CloudWorkbookImport) {
  row.status = 'discarded';
  row.workbook = '';
  row.reviewData = '';
  row.revisionNote = '';
  await saveCloudWorkbookImport(row);
}

/** Finish the source clear if the draft discard was persisted before an interruption. */
async function reconcileDiscardedCloudWorkbook(owner: Principal) {
  const db = await getCloudWorkbookDb();
  if (!db) return;
  const app = await (await getLiveStore()).appRow();
  if (typeof app.id !== 'string') return;
  const collection = await CloudWorkbookImportCollection.create({ db });
  const [candidate] = await collection.list({
    where: {
      id: app.id,
      ownerId: owner.id,
      tenantId: owner.tenantId,
      status: 'review',
    },
    select: ['draftId', 'revision', 'baseVersion'],
    limit: 1,
  });
  if (!candidate?.draftId) return;
  const draft = await (await drafts()).get(candidate.draftId);
  if (
    draft?.status !== 'discarded' ||
    draft.note !== 'discarded' ||
    draft.createdBy !== owner.id ||
    Number(draft.baseVersion) !== Number(candidate.baseVersion)
  )
    return;
  const row = await collection.get(app.id);
  if (
    !row ||
    row.ownerId !== owner.id ||
    row.tenantId !== owner.tenantId ||
    row.status !== 'review' ||
    row.revision !== candidate.revision ||
    row.draftId !== candidate.draftId
  )
    return;
  await discardCloudWorkbookSource(row);
}

async function orphanCloudWorkbook(owner: Principal) {
  const db = await getCloudWorkbookDb();
  if (!db) return null;
  const app = await (await getLiveStore()).appRow();
  if (typeof app.id !== 'string') return null;
  const collection = await CloudWorkbookImportCollection.create({ db });
  const [row] = await collection.list({
    where: {
      id: app.id,
      ownerId: owner.id,
      tenantId: owner.tenantId,
      'status in': ['pending', 'failed'],
      'workbook !=': '',
    },
    select: ['id', 'revision'],
    limit: 1,
  });
  return row ?? null;
}

async function stateOf(owner: Principal): Promise<ChangesState> {
  const live = await getHost();
  let batch = await syncBatch(owner);
  await reconcileDiscardedCloudWorkbook(owner);
  if (batch) {
    const workbook = await cloudWorkbookForBatch(owner, batch);
    if (
      workbook?.ownerId === owner.id &&
      workbook.status !== 'published' &&
      Number(workbook.expiresMs) <= Date.now()
    ) {
      const slot = await getDraftSlot();
      if (slot?.id === batch.draftId) await discardNow(slot.id);
      await clearCloudWorkbook(owner, batch);
      await retireBatch(batch);
      await syncFreeze(false);
      batch = null;
    }
  }
  if (batch && batch.status === 'open') {
    let slot = await getDraftSlot();
    // A stop between closing the old working copy and opening its replacement
    // leaves cards (and a stale or even "ok" result) but no copy: rebuild it
    // from the stored cards, never touching live, and check again.
    if (!slot && !batch.checkResult.includes(COPY_LOST))
      slot = await recoverWorkingCopy(batch, owner);
    if (
      (batch.checkState === 'stale' || batch.checkState === 'checking') &&
      !scheduler.busy(batch.id as string) &&
      slot?.host &&
      !slot.hold &&
      slot.id === batch.draftId
    )
      // An adopted draft, or a restart: nothing is scheduled yet. Queue the
      // checks (the owner sees "Checking…" and an event follows); never block here.
      scheduleChecks(batch, owner);
  }
  const coll = await batches();
  let discarded: ChangesState['discarded'] = null;
  let lastApplied: ChangesState['lastApplied'] = null;
  const finished = await coll.list({
    where: { tenantId: owner.tenantId },
    limit: 200,
  });
  const sorted = finished.sort((a, b) =>
    iso(a.createdAt) < iso(b.createdAt) ? 1 : -1,
  );
  if (!batch) {
    const gone = sorted.find((b) => b.status === 'discarded');
    if (gone) {
      const gone_ = await cardsOf(gone.id as string);
      // An import is started again from its workbook, never put back.
      const n = gone_.some((c) => c.source === 'import')
        ? 0
        : gone_.filter((c) => isActive(c) && !c.opaque).length;
      if (n)
        discarded = {
          batchId: gone.id as string,
          count: n,
          generation: Number(gone.generation),
        };
    }
  }
  const applied = sorted.find((b) => b.status === 'applied');
  if (applied) {
    const versions = readArray<number>(applied.appliedVersions);
    lastApplied = {
      batchId: applied.id as string,
      appliedAt: iso(applied.appliedAt),
      versions,
      undone: !!applied.undoneAt,
      undoDigest: undoDigestOf(applied, live.version),
      count: (await cardsOf(applied.id as string)).filter(isActive).length,
    };
  }
  if (!batch) {
    const workbook = await orphanCloudWorkbook(owner);
    return {
      batchId: null,
      status: 'none',
      count: 0,
      ...(workbook ? { orphanWorkbookRevision: workbook.revision } : {}),
      generation: 0,
      digest: '',
      checkState: 'none',
      canApply: false,
      applyNow: false,
      blockers: [],
      overwrites: null,
      held: null,
      liveVersion: live.version,
      baseVersion: live.version,
      cards: [],
      discarded,
      lastApplied,
    };
  }
  const cards = await cardsOf(batch.id as string);
  const active = cards.filter(isActive);
  const result = readObject(batch.checkResult);
  const slot = await getDraftSlot();
  const held = batch.status === 'held' ? (slot?.hold ?? 'held') : null;
  const checkState = (batch.checkState || 'none') as ChangesState['checkState'];
  const rechecking = checkState === 'stale' || checkState === 'checking';
  const generalBlockers = Array.isArray(result.blockers)
    ? (result.blockers as BatchBlocker[])
    : [];
  const blockers: ChangesState['blockers'] = [
    // Confirmation makes the previous setup check stale. Show the check in
    // progress until this generation revalidates the workbook requirements.
    ...generalBlockers.filter(
      ({ code }) => !rechecking || code !== 'business_setup_required',
    ),
    ...active.flatMap((c) =>
      blockingChecks(c).map((k) => ({ ...k, cardId: c.id as string })),
    ),
  ];
  const canApply =
    active.length > 0 &&
    checkState === 'ok' &&
    !!batch.digest &&
    !held &&
    !blockers.length;
  const overwrites =
    (result.overwrites as ChangesState['overwrites'] | undefined) ?? null;
  return {
    batchId: batch.id as string,
    status: batch.status === 'held' ? 'held' : 'open',
    count: active.length,
    generation: Number(batch.generation),
    digest: batch.digest,
    checkState,
    canApply,
    applyNow:
      canApply &&
      !active.some(isCloudWorkbookCard) &&
      applyNowEligible({
        cards: active.map((c) => ({
          status: c.status,
          source: c.source,
          opaque: !!c.opaque,
          commands: readArray<Command>(c.commands),
        })),
        overwrites,
      }),
    blockers,
    overwrites,
    held,
    ...(held && slot?.holdReason ? { heldReason: slot.holdReason } : {}),
    liveVersion: live.version,
    baseVersion: Number(batch.baseVersion),
    cards: cards.map(viewOf),
    discarded,
    lastApplied,
  };
}

/** The changes waiting, for the owner. */
export async function changesState(): Promise<ChangesState> {
  const owner = await assertOwner();
  return serial(() => stateOf(owner));
}

/** How many changes wait now (0 for none). */
export async function waitingCount(): Promise<number> {
  const owner = await assertOwner();
  return serial(async () => {
    const batch = await syncBatch(owner);
    if (!batch) return 0;
    return (await cardsOf(batch.id as string)).filter(isActive).length;
  });
}

/**
 * The refusal for a History change (Undo, Undo to here, Clean up) while
 * changes wait: live structure is frozen until they are applied or discarded.
 */
export async function refuseWhileChangesWait(): Promise<void> {
  const n = await waitingCount();
  if (n > 0)
    throw new EngineError(
      `Apply or discard your ${n} waiting change${n === 1 ? '' : 's'} first.`,
      'refused',
    );
}

/**
 * The copy structure is planned and described against: the working copy while
 * changes wait, else live. For tool planning and the assistant's describe,
 * never for a write.
 */
export async function structureHost(): Promise<AppHost> {
  const owner = await assertOwner();
  return serial(async () => {
    const batch = await syncBatch(owner);
    if (!batch) return getHost();
    const cards = await cardsOf(batch.id as string);
    if (!cards.some(isActive)) return getHost();
    return workingCopy(batch, owner);
  });
}

// ---------- mutations ----------

function checkGeneration(batch: ChangeBatch, expected: unknown): void {
  if (expected === undefined || expected === null) return;
  if (!Number.isInteger(expected))
    throw new EngineError('generation must be a whole number', 'invalid');
  if (expected !== Number(batch.generation))
    throw new EngineError(
      'the changes waiting changed in another window; reload to see them',
      'refused',
    );
}

async function bump(batch: ChangeBatch): Promise<void> {
  batch.generation = Number(batch.generation) + 1;
  batch.checkState = 'stale';
  await batch.save();
}

async function ensureOpenBatch(owner: Principal): Promise<ChangeBatch> {
  const existing = await syncBatch(owner);
  if (existing) {
    if (existing.status === 'held') {
      const slot = await getDraftSlot();
      throw new EngineError(
        slot?.hold ?? 'a workbook import owns these changes for now',
        'refused',
      );
    }
    return existing;
  }
  const row = await (await batches()).create({
    tenantId: owner.tenantId,
    appId: 'app',
    status: 'open',
    createdBy: owner.id,
    createdAt: new Date().toISOString(),
  });
  await row.save();
  return row;
}

async function nextPosition(batch: ChangeBatch): Promise<number> {
  const cards = await cardsOf(batch.id as string);
  return cards.reduce((n, c) => Math.max(n, Number(c.position) + 1), 0);
}

// ---------- a workbook import's part (#5207) ----------
//
// The import loads into the working copy it holds (`slot.hold`); each command
// it runs is recorded here as part of ONE card per table (its definition,
// fields, loads and provenance hides), so the owner sees, removes and applies
// the import like any other change. This only RECORDS: nothing here applies,
// approves or reaches live, and it refuses unless the import holds the copy.

/** Per held batch: the next card position and each table's card, so a load never rescans the cards. */
const importIndex = new Map<
  string,
  { next: number; tables: Map<string, string> }
>();

const IMPORT_PROVENANCE = new Set([
  WORKBOOK_ROW,
  WORKBOOK_LOOKUP,
  WORKBOOK_SOURCE_DIGEST,
  WORKBOOK_SOURCE_SHEET,
  WORKBOOK_RECEIPT,
]);
const rowWord = (n: number) => `${n} ${n === 1 ? 'record' : 'records'}`;

/** Count from full workbook commands before rows are removed from the view. */
function workbookTableSummary(commands: Command[]) {
  const first = commands[0];
  if (first?.type !== 'defineModel') return undefined;
  const label = first.label ?? first.name;
  const fields = new Set(
    Object.keys(first.fields ?? {}).filter((k) => !IMPORT_PROVENANCE.has(k)),
  );
  let rows = 0;
  for (const c of commands) {
    if (c.type === 'addField' && !IMPORT_PROVENANCE.has(c.field))
      fields.add(c.field);
    if (c.type === 'loadRecords') rows += c.rows.length;
  }
  return { label, fields: fields.size, rows };
}

/** Preserve the stored card summary for other consumers. */
function importSummary(commands: Command[]): string {
  const table = workbookTableSummary(commands);
  if (!table) return 'A workbook change';
  const { fields, rows } = table;
  const first = commands[0];
  const label =
    table.label.trim() || (first.type === 'defineModel' ? first.name : '');
  const f = `${fields} ${fields === 1 ? 'field' : 'fields'}`;
  return `${label}: new table with ${f}${rows ? ` and ${rowWord(rows)}` : ''}`;
}

/** The proof is stored with the command on its import card, outside public command handling. */
type StoredCommand = Command & { workbookSaleSeed?: WorkbookSaleSeed };

export type ImportCommandInput = {
  /** The import's own working copy (its hold names the import). */
  host: AppHost;
  /** The import's group on /changes: one collapsible group per import. */
  group: string;
} & (
  | {
      command: Command;
      /** Runs the command on the held copy. */
      run: () => Promise<unknown>;
      workbookSaleSeed?: never;
    }
  | {
      command: Extract<Command, { type: 'defineSalePosting' }>;
      workbookSaleSeed: WorkbookSaleSeed;
      /** Recheck the running import's claim inside the changes queue. */
      assertActive: () => Promise<void>;
    }
);

/**
 * Run one command of a workbook import on its held working copy and record it
 * on its table's card (creating the card at the table's first command). Cards
 * keep the import's order; a report is a card of its own.
 */
export function recordImportCommand(
  owner: Principal,
  input: ImportCommandInput,
): Promise<unknown> {
  return runAs(owner, () =>
    serial(async () => {
      await requireOwner(owner);
      const slot = await getDraftSlot();
      if (!slot?.hold || !slot.host || slot.host !== input.host)
        throw new EngineError(
          'only a workbook import that holds the copy can add its changes',
          'refused',
        );
      const batch = await syncBatch(owner);
      if (batch?.status !== 'held' || batch.draftId !== slot.id)
        throw new EngineError(
          'the workbook import does not own these changes',
          'refused',
        );
      const id = batch.id as string;
      let index = importIndex.get(id);
      if (!index) {
        const cards = await cardsOf(id);
        index = {
          next: cards.reduce((n, c) => Math.max(n, Number(c.position) + 1), 0),
          tables: new Map(),
        };
        importIndex.set(id, index);
      }
      const { workbookSaleSeed: _embedded, ...command } =
        input.command as StoredCommand;
      const prior = structuredClone(input.host.def);
      let result: ChangeResult;
      if (input.workbookSaleSeed) {
        if (
          slot.holdReason !== 'workbook_import' ||
          command.type !== 'defineSalePosting' ||
          !input.group.startsWith('import:')
        )
          throw new EngineError(
            'Only a held workbook import can bind historical sales.',
            'refused',
          );
        await requireLocalProfile('Workbook import');
        await input.assertActive();
        result = await input.host.initializeWorkbookSalePosting(
          principalFor(owner, input.host.def),
          command.definition,
          input.workbookSaleSeed,
          owner.id,
        );
      } else {
        result = (await input.run()) as ChangeResult;
      }
      const model =
        command.type === 'defineModel'
          ? command.name
          : command.type !== 'defineReport' && 'model' in command
            ? String(command.model)
            : '';
      const coll = await cardsColl();
      const known = model ? index.tables.get(model) : undefined;
      let card = known ? await coll.get(known) : null;
      let created = false;
      if (!card) {
        card = await coll.create({
          batchId: id,
          position: index.next++,
          cardGroup: input.group,
          source: 'import',
          commands: '[]',
          draftVersions: '[]',
          summary: '',
          status: 'active',
          revision: 1,
          createdBy: owner.id,
          createdAt: new Date().toISOString(),
        });
        created = true;
      }
      const stored: StoredCommand = input.workbookSaleSeed
        ? { ...command, workbookSaleSeed: input.workbookSaleSeed }
        : command;
      const commands = [...readArray<StoredCommand>(card.commands), stored];
      card.commands = JSON.stringify(commands);
      card.draftVersions = JSON.stringify([
        ...readArray<number>(card.draftVersions),
        result.version,
      ]);
      card.summary = model
        ? importSummary(commands)
        : commandSummary(command, prior, input.host.def);
      await card.save();
      if (created && model) index.tables.set(model, card.id as string);
      batch.generation = Number(batch.generation) + 1;
      batch.checkState = 'stale';
      await batch.save();
      // One announcement per new card (and at the end), not one per 500-row load.
      if (created || command.type === 'hideField')
        emit(batch, 'changed', index.next);
      return result;
    }),
  );
}

/** Resolves once every change to the batch queued so far is finished (a rebuild included). */
export const settled = (): Promise<void> => serial(async () => {});

/** The short import review transition uses the same queue as both Apply checks. */
export function serializeWorkbookReview<T>(
  owner: Principal,
  transition: () => Promise<T>,
): Promise<T> {
  return runAs(owner, () => serial(transition));
}

/** Call inside serializeWorkbookReview, before abandoning a reviewed copy. */
export async function workbookReviewBatch(
  owner: Principal,
  importId: string,
  draftId: string,
  group = `import:${importId}`,
): Promise<ChangeBatch | null> {
  const slot = await getDraftSlot();
  if (slot?.id !== draftId) return null;
  const batch = await syncBatch(owner);
  if (!batch || batch.draftId !== draftId) return null;
  // If the process stopped between a held cloud draft command and recording
  // its card, adoption can reconstruct an opaque card from that same draft.
  const recovering =
    group.startsWith('cloud-import:') &&
    batch.status === 'held' &&
    slot.holdReason === 'cloud_workbook_import';
  if (
    (await cardsOf(batch.id as string)).some(
      (card) =>
        (card.source !== 'import' || card.cardGroup !== group) &&
        !(recovering && card.opaque && card.createdBy === owner.id),
    )
  )
    throw new EngineError(
      'Other changes are waiting with this workbook. Review those changes before revising the import.',
      'refused',
      { reason: 'unrelated_changes' },
    );
  return batch;
}

/** Call inside serializeWorkbookReview once the new revision is durable. */
export async function discardWorkbookReview(batch: ChangeBatch): Promise<void> {
  await discardNow(batch.draftId);
  await retireBatch(batch, 'changed');
}

/**
 * Run `commands` as ONE card on the working copy. A tail append executes
 * incrementally (no rebuild). A command that does not apply is refused and no
 * card is made.
 */
export async function addChangeCard(
  input: CardInput,
  author?: string,
): Promise<WaitingResult> {
  const owner = await assertOwner();
  return serial(() => appendCard(owner, input, author));
}

/** Append under the tenant changes lock. */
async function appendCard(
  owner: Principal,
  input: Omit<CardInput, 'source'> & { source: ChangeCardSource },
  author?: string,
  importBatch?: ChangeBatch,
): Promise<WaitingResult> {
  if (!input.commands.length)
    throw new EngineError('a change needs a command', 'invalid');
  if (input.source === 'import' && !importBatch)
    throw new EngineError(
      'Only the held workbook importer can create import cards.',
      'refused',
    );
  const batch = importBatch ?? (await ensureOpenBatch(owner));
  const cards = await cardsOf(batch.id as string);
  if (cards.some(isCloudWorkbookCard))
    throw new EngineError(
      'Apply or discard the workbook import before making other changes.',
      'refused',
    );
  const hadActive = cards.some(isActive);
  const host = hadActive
    ? await workingCopy(batch, owner)
    : await (async () => {
        // First change: an empty working copy of live (or the adopted one).
        const slot = await getDraftSlot();
        if (slot && slot.id !== batch.draftId)
          throw new EngineError(
            `another draft ("${slot.name}") is open; finish or discard it first`,
            'refused',
          );
        if (slot) return workingCopy(batch, owner);
        const info = await startDraftWith(
          ({ dir, store, live: base }) =>
            engine.forkDraft(principalFor(owner, base.def), base, dir, {
              store,
            }),
          WORKING_COPY_NAME,
          owner.id,
        );
        await setBatchDraft(batch, info.id);
        const fresh = await getDraftSlot();
        if (!fresh?.host)
          throw new EngineError('the working copy did not open', 'refused');
        return fresh.host;
      })();
  const live = await getHost();
  await syncFreeze(true);
  const before = structuredClone(host.def);
  let last: ChangeResult | null = null;
  const summaries: string[] = [];
  const madeVersions: number[] = [];
  try {
    for (const command of input.commands) {
      const prior = structuredClone(host.def);
      last = (await host.execute(principalFor(owner, host.def), command, {
        author: author ?? owner.id,
      })) as ChangeResult;
      madeVersions.push(last.version);
      summaries.push(commandSummary(command, prior, host.def));
    }
  } catch (e) {
    // A card of several commands may have half applied: restore the copy.
    if (input.commands.length > 1 && hadActive)
      await rebuild(batch, owner).catch(() => {});
    else if (input.commands.length > 1)
      await rebuild(batch, owner).catch(() => {});
    else if (!hadActive) await rebuild(batch, owner).catch(() => {});
    throw e;
  }
  void before;
  const card = await (await cardsColl()).create({
    batchId: batch.id as string,
    position: await nextPosition(batch),
    cardGroup: input.group ?? '',
    source: input.source,
    commands: JSON.stringify(input.commands),
    draftVersions: JSON.stringify(madeVersions),
    summary: input.summary ?? summaries.join('; '),
    status: 'active',
    revision: 1,
    threadId: input.threadId ?? '',
    messageId: input.messageId ?? '',
    createdBy: owner.id,
    createdAt: new Date().toISOString(),
  });
  await card.save();
  if (!batch.baseVersion || Number(batch.baseVersion) < 0) {
    batch.baseVersion = live.version;
  }
  await bump(batch);
  scheduleChecks(batch, owner);
  const count = (await cardsOf(batch.id as string)).filter(isActive).length;
  emit(batch, 'changed', count);
  return {
    waiting: true as const,
    cardId: card.id as string,
    count,
    result: publicChangeResult(last as ChangeResult),
    summary: card.summary,
  };
}

const otherChangesWait = () =>
  new EngineError(
    'Other changes are waiting. Review or discard them first, then add the template.',
    'refused',
  );

/** Recognize only this operation's unmodified card in a still-current publish. */
async function welcomeTemplateApplied(owner: Principal, group: string) {
  const cards = await (await cardsColl()).list({
    where: { cardGroup: group, status: 'active', revision: 1 },
  });
  if (!cards.length) return false;
  const live = await getHost();
  const parents = new Map(
    (await live.versions()).map(({ version, parent }) => [version, parent]),
  );
  const lineage = new Set<number>();
  let version: number | null | undefined = live.version;
  while (version != null && !lineage.has(version)) {
    lineage.add(version);
    version = parents.get(version);
  }
  const batchesColl = await batches();
  for (const card of cards) {
    const batch = await batchesColl.get(card.batchId);
    if (
      batch?.tenantId !== owner.tenantId ||
      batch.status !== 'applied' ||
      batch.undoneAt
    )
      continue;
    const applied = readArray<number>(batch.appliedVersions).at(-1);
    if (applied !== undefined && lineage.has(applied)) return true;
  }
  return false;
}

/** Return the exact pending publish when the wizard has no current catalog entry. */
export async function publishedWelcomeAttempt(expected: string) {
  const owner = await assertOwner();
  return serial(async () => {
    const { onboardingTemplate: attempt } = await asSettingsOwner(owner, () =>
      assistantSettings().read(),
    );
    if (attempt !== expected) return null;
    await syncBatch(owner);
    return (await welcomeTemplateApplied(
      owner,
      WELCOME_TEMPLATE_GROUP + attempt,
    ))
      ? attempt
      : null;
  });
}

/**
 * Find or stage the owner's exact Welcome template operation under the
 * changes lock. A template is ready-made, so it needs no AI connected: only
 * importing and starting blank use the assistant.
 */
export async function prepareWelcomeTemplate(
  id: string,
  template: () =>
    | Pick<CardInput, 'commands' | 'summary'>
    | undefined
    | Promise<Pick<CardInput, 'commands' | 'summary'> | undefined>,
  { priorAttempt }: { priorAttempt?: string } = {},
) {
  const owner = await assertOwner();
  return serial(async () => {
    const open = await syncBatch(owner);
    const { onboardingTemplate: pending, completedOnboardingTemplate } =
      await asSettingsOwner(owner, () => assistantSettings().read());
    const matching = pending?.startsWith(`${id}:`) ? pending : null;
    const known =
      matching ??
      (!pending &&
      priorAttempt === completedOnboardingTemplate &&
      priorAttempt?.startsWith(`${id}:`)
        ? priorAttempt
        : null);
    if (
      known &&
      (await welcomeTemplateApplied(owner, WELCOME_TEMPLATE_GROUP + known))
    )
      return { status: 'applied' as const, attempt: known };
    const active = open
      ? (await cardsOf(open.id as string)).filter(isActive)
      : [];
    const card = matching
      ? active.find(
          (entry) =>
            entry.cardGroup === WELCOME_TEMPLATE_GROUP + matching &&
            Number(entry.revision) === 1,
        )
      : undefined;
    if (open && matching && card) {
      if (open.status === 'held' || active.length !== 1)
        throw otherChangesWait();
      // Card and batch are separate writes. If the card was saved before a
      // stop, a batch with no prior check must still get its exact check.
      if (open.checkState === 'none') await bump(open);
      return {
        status: 'change_waiting' as const,
        attempt: matching,
        cardId: card.id,
      };
    }
    // Asked only now: a retry of a card already saved never needs it.
    const input = await template();
    if (!input) throw new EngineError('unknown template', 'not_found');
    if (open?.status === 'held' || active.length) throw otherChangesWait();
    const attempt = matching ?? `${id}:${randomUUID()}`;
    if (!matching)
      await asSettingsOwner(owner, () =>
        assistantSettings().write({ onboardingTemplate: attempt }),
      );
    // A stop before the card save may have left unrecorded draft commands.
    // With no active cards the draft can be rebuilt without losing any work.
    if (open?.draftId) await rebuild(open, owner);
    try {
      const added = await appendCard(owner, {
        ...input,
        source: 'api',
        group: WELCOME_TEMPLATE_GROUP + attempt,
      });
      return {
        status: 'change_waiting' as const,
        attempt,
        cardId: added.cardId,
      };
    } catch (error) {
      // An explicit refusal before the card was saved leaves the previous
      // choice alone. Storage failures retain the attempt for reconciliation.
      if (error instanceof EngineError && !matching)
        await asSettingsOwner(owner, () =>
          assistantSettings().write({
            onboardingTemplate: pending ?? undefined,
          }),
        );
      throw error;
    }
  });
}

/** Save the owner's choice after the selected template was published, if any. */
export async function finishOnboarding(
  outcome: 'fresh' | 'skipped',
  start?: 'blank' | { attempt: string },
) {
  const owner = await assertOwner();
  return serial(() =>
    asSettingsOwner(owner, async () => {
      const settings = assistantSettings();
      if (typeof start === 'object') {
        await syncBatch(owner);
        if (
          !(await welcomeTemplateApplied(
            owner,
            WELCOME_TEMPLATE_GROUP + start.attempt,
          ))
        )
          throw new EngineError(
            'This template has not been applied.',
            'refused',
          );
        const current = await settings.read();
        if (current.onboardingTemplate !== start.attempt) {
          if (
            !current.onboardingTemplate &&
            current.completedOnboardingTemplate === start.attempt
          )
            return;
          throw new EngineError('Choose how to start again.', 'refused');
        }
      }
      await settings.write({
        onboarding: outcome,
        aiSkipped: outcome === 'skipped' ? true : undefined,
        onboardingStart: start === 'blank' ? 'blank' : undefined,
        onboardingTemplate: undefined,
        completedOnboardingTemplate:
          typeof start === 'object' ? start.attempt : undefined,
      });
    }),
  );
}

async function withCard(
  cardId: string,
  owner: Principal,
): Promise<{ batch: ChangeBatch; card: ChangeCard }> {
  const batch = await syncBatch(owner);
  if (!batch)
    throw new EngineError('there are no changes waiting', 'not_found');
  const card = (await cardsOf(batch.id as string)).find((c) => c.id === cardId);
  if (!card) throw new EngineError('that change is not waiting', 'not_found');
  if (isCloudWorkbookCard(card))
    throw new EngineError('Revise the workbook import as a whole.', 'refused');
  if (batch.status === 'held')
    throw new EngineError(
      'a workbook import owns these changes for now',
      'refused',
    );
  return { batch, card };
}

async function afterRebuild(
  batch: ChangeBatch,
  owner: Principal,
  what: string,
  cause = '',
): Promise<BatchBlocker[]> {
  await bump(batch);
  const blockers = await rebuild(batch, owner, cause);
  if ((await cardsOf(batch.id as string)).some(isActive))
    scheduleChecks(batch, owner);
  const count = (await cardsOf(batch.id as string)).filter(isActive).length;
  emit(batch, what, count);
  return blockers;
}

export function removeChangeCard(
  cardId: string,
  opts: { generation?: unknown } = {},
): Promise<ChangesState> {
  return (async () => {
    const owner = await assertOwner();
    return serial(async () => {
      const { batch, card } = await withCard(cardId, owner);
      checkGeneration(batch, opts.generation);
      if (card.opaque)
        throw new EngineError(
          'this change cannot be removed on its own',
          'refused',
        );
      if (!isActive(card)) return stateOf(owner);
      const cards = await cardsOf(batch.id as string);
      if (cards.some((c) => c.opaque && isActive(c)))
        throw new EngineError(
          'these changes were started before changes waiting existed and cannot be edited one by one; apply or discard them',
          'refused',
        );
      card.status = 'removed';
      await card.save();
      await afterRebuild(batch, owner, 'changed', card.id as string);
      return stateOf(owner);
    });
  })();
}

export function restoreChangeCard(
  cardId: string,
  opts: { generation?: unknown } = {},
): Promise<ChangesState> {
  return (async () => {
    const owner = await assertOwner();
    return serial(async () => {
      const { batch, card } = await withCard(cardId, owner);
      checkGeneration(batch, opts.generation);
      if (isActive(card)) return stateOf(owner);
      card.status = 'active';
      await card.save();
      await afterRebuild(batch, owner, 'changed');
      return stateOf(owner);
    });
  })();
}

/**
 * "Remove those too": remove every waiting change that needs the one the
 * owner removed (all flagged `depends_on_removed` for the same cause), then
 * again for any the rebuild newly flags. `cardId` is any one flagged card.
 */
export function removeDependentCards(
  cardId: string,
  opts: { generation?: unknown } = {},
): Promise<ChangesState> {
  return (async () => {
    const owner = await assertOwner();
    return serial(async () => {
      const { batch, card } = await withCard(cardId, owner);
      checkGeneration(batch, opts.generation);
      const flag = rebuildChecks(card)[0];
      if (!isActive(card) || !flag)
        throw new EngineError(
          'that change is not waiting on one you removed',
          'refused',
        );
      const cause = flag.cause ?? '';
      const matches = (c: ChangeCard) =>
        isActive(c) && rebuildChecks(c).some((k) => (k.cause ?? '') === cause);
      let cards = await cardsOf(batch.id as string);
      for (let round = 0; round <= cards.length; round++) {
        const targets = cards.filter(matches);
        if (!targets.length) break;
        for (const t of targets) {
          t.status = 'removed';
          await t.save();
        }
        await bump(batch);
        await rebuild(batch, owner, cause);
        cards = await cardsOf(batch.id as string);
      }
      if (cards.some(isActive)) scheduleChecks(batch, owner);
      emit(batch, 'changed', cards.filter(isActive).length);
      return stateOf(owner);
    });
  })();
}

/** What a quick edit may change. */
export interface QuickEdit {
  label?: unknown;
  choices?: unknown;
  /** Which field of a defineModel card (its own field when omitted). */
  field?: unknown;
  default?: unknown;
}

function cleanLabel(value: unknown): string {
  if (typeof value !== 'string')
    throw new EngineError('label must be text', 'invalid');
  const text = Array.from(value)
    .filter((ch) => ch.charCodeAt(0) >= 0x20 && ch !== '\u007f')
    .join('')
    .replace(/\s+/g, ' ')
    .trim();
  if (!text || text.length > 80)
    throw new EngineError('label must be 1 to 80 characters', 'invalid');
  return text;
}

function cleanChoices(value: unknown): string[] {
  if (!Array.isArray(value) || !value.length || value.length > 100)
    throw new EngineError(
      'choices must be a list of 1 to 100 options',
      'invalid',
    );
  const out = value.map((v) => cleanLabel(v));
  if (new Set(out).size !== out.length)
    throw new EngineError('choices must not repeat', 'invalid');
  return out;
}

/** Apply a whitelisted patch to a card's single command, in place. */
function patchCommand(command: Command, edit: QuickEdit): Command {
  if (edit.default !== undefined)
    throw new EngineError('a default cannot be set here', 'invalid');
  if (edit.label === undefined && edit.choices === undefined)
    throw new EngineError('nothing to change', 'invalid');
  const next = structuredClone(command);
  const apply = (def: {
    label?: string;
    choices?: string[];
    type?: string;
  }) => {
    if (edit.label !== undefined) def.label = cleanLabel(edit.label);
    if (edit.choices !== undefined) {
      if (def.type !== 'choice')
        throw new EngineError('only a choice field has options', 'invalid');
      def.choices = cleanChoices(edit.choices);
    }
  };
  if (next.type === 'addField') apply(next.definition);
  else if (next.type === 'changeFieldType') apply(next.to);
  else if (next.type === 'defineModel') {
    if (edit.field === undefined) {
      if (edit.choices !== undefined)
        throw new EngineError('name the field whose options change', 'invalid');
      next.label = cleanLabel(edit.label);
    } else {
      const name = String(edit.field);
      const def = Object.hasOwn(next.fields ?? {}, name)
        ? next.fields?.[name]
        : undefined;
      if (!def)
        throw new EngineError('that field is not in this change', 'not_found');
      apply(def);
    }
  } else
    throw new EngineError(
      'this kind of change cannot be edited here',
      'refused',
    );
  return next;
}

export function editChangeCard(
  cardId: string,
  edit: QuickEdit,
  opts: { generation?: unknown } = {},
): Promise<ChangesState> {
  return (async () => {
    const owner = await assertOwner();
    return serial(async () => {
      const { batch, card } = await withCard(cardId, owner);
      checkGeneration(batch, opts.generation);
      if (card.opaque || !isActive(card))
        throw new EngineError('this change cannot be edited', 'refused');
      const cards = await cardsOf(batch.id as string);
      if (cards.some((c) => c.opaque && isActive(c)))
        throw new EngineError(
          'these changes were started before changes waiting existed and cannot be edited',
          'refused',
        );
      const commands = readArray<Command>(card.commands);
      // An imported table is its definition plus its loads: only the
      // definition (its first command) is edited, the loads stay as they are.
      const importedTable =
        card.source === 'import' && commands[0]?.type === 'defineModel';
      if (commands.length !== 1 && !importedTable)
        throw new EngineError(
          'this change has several steps and cannot be edited here',
          'refused',
        );
      const before = card.commands;
      const patched = patchCommand(commands[0], edit);
      card.commands = JSON.stringify([patched, ...commands.slice(1)]);
      card.revision = Number(card.revision) + 1;
      await card.save();
      try {
        await afterRebuild(batch, owner, 'changed');
      } catch (e) {
        card.commands = before;
        card.revision = Number(card.revision) - 1;
        await card.save();
        await rebuild(batch, owner).catch(() => {});
        throw e;
      }
      return stateOf(owner);
    });
  })();
}

/** Throw the waiting changes away (kept so "Put them back" can restore them). Live thaws. */
export function discardChanges(
  opts: { generation?: unknown; workbookRevision?: unknown } = {},
): Promise<ChangesState> {
  return (async () => {
    const owner = await assertOwner();
    return serial(async () => {
      const batch = await syncBatch(owner);
      if (opts.workbookRevision !== undefined) {
        if (batch || typeof opts.workbookRevision !== 'string')
          throw REVIEW_AGAIN();
        const candidate = await orphanCloudWorkbook(owner);
        if (
          typeof candidate?.id !== 'string' ||
          candidate.revision !== opts.workbookRevision
        )
          throw REVIEW_AGAIN();
        const collection = await CloudWorkbookImportCollection.create({
          db: await getShellDb(),
        });
        const row = await collection.get(candidate.id);
        if (
          !row ||
          row.ownerId !== owner.id ||
          row.tenantId !== owner.tenantId ||
          row.revision !== opts.workbookRevision ||
          !['pending', 'failed'].includes(row.status)
        )
          throw REVIEW_AGAIN();
        await discardCloudWorkbookSource(row);
        return stateOf(owner);
      }
      if (!batch)
        throw new EngineError('there are no changes waiting', 'not_found');
      checkGeneration(batch, opts.generation);
      const slot = await getDraftSlot();
      scheduler.cancel(batch.id as string);
      if (slot && slot.id === batch.draftId) await discardNow(slot.id);
      await clearCloudWorkbook(owner, batch);
      await syncFreeze(false);
      batch.generation = Number(batch.generation) + 1;
      await retireBatch(batch);
      return stateOf(owner);
    });
  })();
}

/** "Put them back": reopen the last discarded set (when nothing else waits). */
export function restoreDiscardedChanges(
  opts: { generation?: unknown } = {},
): Promise<ChangesState> {
  return (async () => {
    const owner = await assertOwner();
    return serial(async () => {
      if (await syncBatch(owner))
        throw new EngineError(
          'other changes are waiting; apply or discard them first',
          'refused',
        );
      const gone = (
        await (
          await batches()
        ).list({
          where: { tenantId: owner.tenantId, status: 'discarded' },
          limit: 200,
        })
      ).sort((a, b) => (iso(a.createdAt) < iso(b.createdAt) ? 1 : -1))[0];
      if (!gone) throw new EngineError('nothing was discarded', 'not_found');
      checkGeneration(gone, opts.generation);
      const cards = await cardsOf(gone.id as string);
      if (cards.some((c) => c.opaque || c.source === 'import'))
        throw new EngineError('these changes cannot be put back', 'refused');
      if (!cards.some(isActive))
        throw new EngineError('nothing was discarded', 'not_found');
      gone.status = 'open';
      await gone.save();
      await syncFreeze(true);
      await afterRebuild(gone, owner, 'changed');
      return stateOf(owner);
    });
  })();
}

// ---------- the assistant's part (#5206) ----------
//
// Everything below changes cards, never applies: a revision replaces ONE card's
// commands in an open batch, a question answer adds a NEW card, a review stores
// questions. None calls `requestApply`/`applyApproved`/`undoOwnBatch`;
// `invariants.test.ts` pins that.

const MAX_COMMAND_CHARS = 50_000;
const MAX_COMMENT_CHARS = 2000;
const MAX_COMMENTS = 40;

/**
 * A command the assistant (a revision) or a review choice may put in a card:
 * a known STRUCTURAL command that is not a History command. An unknown type is
 * refused here (`isStructuralCommand` would call it structural). Returns a
 * clean JSON copy with no `approved` key; the engine validates the rest when
 * the card is replayed. Workbook experience comes through the import compiler.
 */
export function cleanCardCommand(value: unknown): Command {
  if (!value || typeof value !== 'object' || Array.isArray(value))
    throw new EngineError('a change must be an object', 'invalid');
  const type = (value as { type?: unknown }).type;
  if (
    typeof type !== 'string' ||
    !Object.hasOwn(STRUCTURAL_COMMANDS, type) ||
    STRUCTURAL_COMMANDS[type as keyof typeof STRUCTURAL_COMMANDS] !== true ||
    type === 'setAppExperience' ||
    type === 'setBusinessSettings' ||
    MAINTENANCE.has(type)
  )
    throw new EngineError('that kind of change cannot be made here', 'refused');
  const text = JSON.stringify(value);
  if (text.length > MAX_COMMAND_CHARS)
    throw new EngineError('that change is too large', 'invalid');
  const copy = JSON.parse(text) as Record<string, unknown>;
  delete copy.approved;
  return copy as unknown as Command;
}

/**
 * A review choice's command: the same checks as a revision AND additive only
 * (the `applyNowEligible` set). A choice sits behind a label the assistant
 * wrote, so it may never carry a removal, merge or load.
 */
function cleanChoiceCommand(value: unknown): Command {
  const command = cleanCardCommand(value);
  if (!isAdditiveCommand((command as { type?: unknown }).type))
    throw new EngineError(
      'a review choice can only add something new',
      'refused',
    );
  return command;
}

/** A revisable card: active, one the owner can edit, in an open (not held) batch. */
async function openCard(
  cardId: string,
  owner: Principal,
): Promise<{ batch: ChangeBatch; card: ChangeCard }> {
  const found = await withCard(cardId, owner);
  if (found.batch.status !== 'open')
    throw new EngineError('these changes cannot be edited now', 'refused');
  if (found.card.opaque || !isActive(found.card))
    throw new EngineError('this change cannot be edited', 'refused');
  if (found.card.source === 'import')
    throw new EngineError(
      'an imported table cannot be changed by comment; remove it or use Quick edit',
      'refused',
    );
  const cards = await cardsOf(found.batch.id as string);
  if (cards.some((c) => c.opaque && isActive(c)))
    throw new EngineError(
      'these changes were started before changes waiting existed and cannot be edited',
      'refused',
    );
  return found;
}

/**
 * Replace the commands of ONE card in place (comment-to-revise): the revision
 * goes up, the working copy is rebuilt and the changes are re-checked. If the
 * new command does not apply, the card is put back exactly as it was and the
 * engine's reason is returned as an error. NEVER applies.
 */
export function reviseChangeCard(
  cardId: string,
  command: unknown,
): Promise<{ cardId: string; revision: number; summary: string }> {
  return (async () => {
    const owner = await assertOwner();
    const next = cleanCardCommand(command);
    return serial(async () => {
      const { batch, card } = await openCard(cardId, owner);
      const beforeCommands = card.commands;
      const beforeRevision = Number(card.revision);
      card.commands = JSON.stringify([next]);
      card.revision = beforeRevision + 1;
      await card.save();
      const undo = async () => {
        // The rebuild re-read and saved the cards: restore the row as stored now.
        const stored = (await cardsOf(batch.id as string)).find(
          (c) => c.id === cardId,
        );
        if (stored) {
          stored.commands = beforeCommands;
          stored.revision = beforeRevision;
          await stored.save();
        }
        await afterRebuild(batch, owner, 'changed').catch(() => {});
      };
      let blockers: BatchBlocker[];
      try {
        blockers = await afterRebuild(batch, owner, 'changed');
      } catch (e) {
        await undo();
        throw e;
      }
      const mine = blockers.find((b) => b.key === cardId);
      if (mine) {
        await undo();
        throw new EngineError(
          `That change does not fit your app as it is, so nothing was changed. ${mine.message ?? ''}`.trim(),
          'refused',
        );
      }
      const fresh = (await cardsOf(batch.id as string)).find(
        (c) => c.id === cardId,
      );
      return {
        cardId,
        revision: Number(fresh?.revision ?? card.revision),
        summary: fresh?.summary ?? card.summary,
      };
    });
  })();
}

/** Store both lists; this is also where a legacy comment leaves `questions`. */
async function saveEntries(
  card: ChangeCard,
  entries: { questions?: ReviewQuestion[]; comments?: CardComment[] },
): Promise<void> {
  // Compute both before assigning either: legacy comments are read out of `questions`.
  const questions = entries.questions ?? questionsOf(card);
  const comments = entries.comments ?? commentsOf(card);
  card.questions = JSON.stringify(questions);
  card.comments = JSON.stringify(comments);
  await card.save();
}

const cleanText = (value: unknown, max: number): string =>
  typeof value === 'string'
    ? Array.from(value)
        .filter((ch) => ch === '\n' || ch.charCodeAt(0) >= 0x20)
        .join('')
        .trim()
        .slice(0, max)
    : '';

/** What a comment turn is told about the card it is scoped to. */
export interface CommentStart {
  threadId: string;
  summary: string;
  commands: Command[];
  revision: number;
}

/**
 * Record the owner's comment on one card (shown at once as "revising…") and
 * return what the assistant turn needs. The text is the owner's own, kept as
 * plain text. No generation bump: comments are not part of the digest.
 */
export function beginCardComment(
  cardId: string,
  text: unknown,
): Promise<CommentStart> {
  return (async () => {
    const owner = await assertOwner();
    const clean = cleanText(text, MAX_COMMENT_CHARS);
    if (!clean) throw new EngineError('write what to change', 'invalid');
    return serial(async () => {
      const { batch, card } = await openCard(cardId, owner);
      if (card.source === 'import' && card.cardGroup.startsWith('import:'))
        throw new EngineError(
          'Use the workbook review to request changes to this import.',
          'refused',
        );
      const entries = commentsOf(card);
      if (isRevising(entries))
        throw new EngineError(
          'the assistant is already working on this change',
          'refused',
        );
      entries.push({
        kind: 'comment',
        role: 'owner',
        text: clean,
        at: new Date().toISOString(),
        state: 'revising',
      });
      await saveEntries(card, { comments: entries.slice(-MAX_COMMENTS) });
      emit(
        batch,
        'changed',
        (await cardsOf(batch.id as string)).filter(isActive).length,
      );
      return {
        threadId: card.threadId,
        summary: card.summary,
        commands: readArray<Command>(card.commands),
        revision: Number(card.revision),
      };
    });
  })();
}

/** Close the comment: store the assistant's answer and the thread it ran in. */
export function endCardComment(
  cardId: string,
  done: { reply: string; threadId: string; revisionBefore: number },
): Promise<void> {
  return (async () => {
    const owner = await assertOwner();
    return serial(async () => {
      const batch = await syncBatch(owner);
      const card = batch
        ? (await cardsOf(batch.id as string)).find((c) => c.id === cardId)
        : undefined;
      if (!batch || !card) return;
      const entries = commentsOf(card).map((e) =>
        e.state === 'revising' ? { ...e, state: 'done' as const } : e,
      );
      const changed = Number(card.revision) !== done.revisionBefore;
      entries.push({
        kind: 'comment',
        role: 'assistant',
        text:
          cleanText(done.reply, 1000) ||
          (changed
            ? 'Done. I changed this card.'
            : 'I did not change anything.'),
        at: new Date().toISOString(),
        state: 'done',
      });
      if (done.threadId) card.threadId = done.threadId;
      await saveEntries(card, { comments: entries.slice(-MAX_COMMENTS) });
      emit(
        batch,
        'changed',
        (await cardsOf(batch.id as string)).filter(isActive).length,
      );
    });
  })();
}

// ---------- review questions ----------

export const REVIEW_LIMITS = {
  questionsPerCard: 2,
  questionsPerBatch: 6,
  choices: 4,
  textChars: 300,
  labelChars: 60,
} as const;

export interface ReviewItem {
  cardId: string;
  text: string;
  choices: { label: string; command?: unknown }[];
}

/**
 * Store the review's questions on their cards, only if `generation` is still
 * the batch's (a later change makes the result stale: discarded, false). Open
 * questions are replaced, answered ones stay (so a question is not asked
 * twice), comments stay. A choice's command is validated like any structural
 * command (allow-list, then the working copy's own `plan`); a choice that does
 * not validate is dropped. Writes only `questions`: no generation bump, no
 * digest change, and nothing here can apply.
 */
export function setReviewQuestions(
  batchId: string,
  generation: number,
  items: ReviewItem[],
): Promise<boolean> {
  return (async () => {
    const owner = await assertOwner();
    return serial(async () => {
      const batch = await (await batches()).get(batchId);
      if (
        !batch ||
        batch.tenantId !== owner.tenantId ||
        batch.status !== 'open' ||
        Number(batch.generation) !== generation
      )
        return false;
      const active = (await cardsOf(batchId)).filter(isActive);
      if (!active.length || active.some((c) => c.opaque)) return false;
      const slot = await getDraftSlot();
      const host =
        slot && slot.id === batch.draftId && !slot.hold ? slot.host : null;
      const byCard = new Map<string, ReviewQuestion[]>();
      let total = 0;
      for (const item of items) {
        if (total >= REVIEW_LIMITS.questionsPerBatch) break;
        const card = active.find((c) => c.id === item.cardId);
        const text = cleanText(item?.text, REVIEW_LIMITS.textChars);
        if (!card || !text || !Array.isArray(item.choices)) continue;
        const list = byCard.get(card.id as string) ?? [];
        if (list.length >= REVIEW_LIMITS.questionsPerCard) continue;
        const choices: ReviewChoice[] = [];
        for (const raw of item.choices.slice(0, REVIEW_LIMITS.choices)) {
          const label = cleanText(raw?.label, REVIEW_LIMITS.labelChars);
          if (!label || choices.some((c) => c.label === label)) continue;
          if (raw.command === undefined || raw.command === null) {
            choices.push({ label });
            continue;
          }
          try {
            const command = cleanChoiceCommand(raw.command);
            if (!host) continue;
            await host.plan(command);
            choices.push({
              label,
              command,
              summary: commandSummary(command, host.def, host.def),
            });
          } catch {
            // not a change this app can take: the choice is not offered
          }
        }
        if (!choices.length) continue;
        list.push({
          kind: 'question',
          id: `q_${randomUUID()}`,
          text,
          choices,
          state: 'open',
        });
        byCard.set(card.id as string, list);
        total++;
      }
      let changed = false;
      for (const card of active) {
        const before = questionsOf(card);
        const keep = before.filter((e) => e.state === 'answered');
        const next = [...keep, ...(byCard.get(card.id as string) ?? [])];
        // Open questions carry fresh ids, so any change shows in the text.
        if (JSON.stringify(next) === JSON.stringify(before)) continue;
        await saveEntries(card, { questions: next });
        changed = true;
      }
      if (changed) emit(batch, 'changed', active.length);
      return true;
    });
  })();
}

/**
 * The owner clicked a choice of a review question. `choice` is an index into
 * the stored choices: nothing the client sends is ever a command. A choice with
 * a command becomes a NEW card (source `api`, so it is never "Apply now"
 * material; the digest changes and the owner reviews it like any change); one
 * without just closes the question. Never applies. 409 on a stale `generation`.
 */
export function answerReviewQuestion(
  questionId: string,
  choice: unknown,
  opts: { generation?: unknown } = {},
): Promise<ChangesState> {
  return (async () => {
    const owner = await assertOwner();
    if (!Number.isInteger(choice) || (choice as number) < 0)
      throw new EngineError('choice must be a number from the list', 'invalid');
    const index = choice as number;
    const picked = await serial(async () => {
      const batch = await syncBatch(owner);
      if (!batch || batch.status !== 'open')
        throw new EngineError('there are no changes waiting', 'not_found');
      checkGeneration(batch, opts.generation);
      for (const card of (await cardsOf(batch.id as string)).filter(isActive)) {
        const entries = questionsOf(card);
        const q = entries.find((e) => e.id === questionId);
        if (!q) continue;
        if (q.state !== 'open')
          throw new EngineError(
            'that question was already answered',
            'refused',
          );
        const chosen = q.choices[index];
        if (!chosen)
          throw new EngineError('that choice is not on the list', 'invalid');
        // Stored rows may predate the additive-only rule: never trust them.
        if (chosen.command) cleanChoiceCommand(chosen.command);
        // Claim it before the card is made, so a double click makes one card.
        q.state = 'answered';
        q.answered = index;
        await saveEntries(card, { questions: entries });
        return { cardId: card.id as string, command: chosen.command };
      }
      throw new EngineError('that question is not waiting', 'not_found');
    });
    if (picked.command) {
      try {
        await addChangeCard({ commands: [picked.command], source: 'api' });
      } catch (e) {
        await serial(async () => {
          const batch = await syncBatch(owner);
          const card = batch
            ? (await cardsOf(batch.id as string)).find(
                (c) => c.id === picked.cardId,
              )
            : undefined;
          if (!card) return;
          const entries = questionsOf(card);
          const q = entries.find((x) => x.id === questionId);
          if (q) {
            q.state = 'open';
            delete q.answered;
            await saveEntries(card, { questions: entries });
          }
        });
        throw e;
      }
    } else
      await serial(async () => {
        const batch = await syncBatch(owner);
        if (batch)
          emit(
            batch,
            'changed',
            (await cardsOf(batch.id as string)).filter(isActive).length,
          );
      });
    return changesState();
  })();
}

// ---------- preview ----------

/** What Apply would do: the engine's rehearsal on a copy of current live data. Read only. */
export function previewChanges() {
  return (async () => {
    const owner = await assertOwner();
    return serial(async () => {
      const batch = await syncBatch(owner);
      if (!batch || !(await cardsOf(batch.id as string)).some(isActive))
        throw new EngineError('there are no changes waiting', 'not_found');
      await workingCopy(batch, owner);
      const { preview } = await previewDraft();
      return { changes: await stateOf(owner), preview };
    });
  })();
}

// ---------- apply ----------

/** What an `apply-batch` Approval pins. */
export interface ApplyAction {
  kind: 'apply-batch';
  batchId: string;
  draftId: string;
  generation: number;
  /** `batchDigest` the owner reviewed. */
  digest: string;
  /** The engine's `replayDigest`, passed to `publishDraft` as its `expect`. */
  engineDigest: string;
  /** The exact workbook revisions represented by the active cards. */
  importRevisions?: Record<string, string>;
  cloudImport?: import('./version-store.ts').CloudImportPublication;
  /** Only Welcome's automatic Apply is bound to the still-current setup choice. */
  welcomeAttempt?: string;
}

export interface ApplyRequestOptions {
  generation?: unknown;
  source?: unknown;
  welcomeAttempt?: unknown;
}

/**
 * The exact checks, run NOW on the working copy: Apply never trusts the
 * pipeline's cached result. Refuses (409, `reason: 'blocked'`, with the
 * blockers and the cards they belong to) while anything blocks; the only
 * check state kept from before is what a rebuild flagged (`depends_on_removed`).
 */
async function freshCheck(
  batch: ChangeBatch,
  owner: Principal,
  host: AppHost,
): Promise<{ check: BatchCheck; digest: string; active: ChangeCard[] }> {
  const cards = await cardsOf(batch.id as string);
  const active = cards.filter(isActive);
  const live = await getHost();
  const check = await engine.checkBatch(
    principalFor(owner, live.def),
    live,
    host,
  );
  const setup = await workbookSetupBlockers(owner, batch.draftId, active, host);
  const { byCard, general } = ownBlockers(
    [...check.blockers, ...setup],
    active,
  );
  const blockers: OwnedBlocker[] = [
    ...general,
    ...active.flatMap((c) =>
      [...rebuildChecks(c), ...(byCard.get(c.id as string) ?? [])].map((k) => ({
        ...k,
        cardId: c.id as string,
      })),
    ),
  ];
  if (blockers.length)
    throw new EngineError(
      `Can't apply yet: ${blockers[0].message}`,
      'refused',
      {
        reason: 'blocked',
        blockers,
      },
    );
  const digest = check.reviewDigest
    ? batchDigest(
        check.reviewDigest,
        active.map((c) => ({
          id: c.id as string,
          revision: Number(c.revision),
        })),
      )
    : '';
  if (!digest) throw new EngineError('there is nothing to apply', 'refused');
  return { check, digest, active };
}

const REVIEW_AGAIN = (): EngineError =>
  new EngineError(
    'the changes waiting changed since they were reviewed; review them again',
    'refused',
    { reason: 'changed' },
  );

function activeWorkbookIds(active: ChangeCard[]) {
  return new Set(
    active.flatMap((card) =>
      card.source === 'import' && card.cardGroup.startsWith('import:')
        ? [card.cardGroup.slice('import:'.length)]
        : [],
    ),
  );
}

async function workbookSetupBlockers(
  owner: Principal,
  draftId: string,
  active: ChangeCard[],
  host: AppHost,
): Promise<BatchBlocker[]> {
  const ids = activeWorkbookIds(active);
  if (!ids.size) return [];
  const imports = await AppImportCollection.create({ db: await getShellDb() });
  const values = getBusinessSettings(host.def)?.values;
  for (const id of ids) {
    const row = await imports.get(id);
    // currentImportRevisions checks ownership and draft identity again before approval.
    if (
      !row ||
      row.ownerId !== owner.id ||
      row.tenantId !== owner.tenantId ||
      row.draftId !== draftId
    )
      continue;
    const requirements = workbookSettingRequirements(readObject(row.detail));
    if (missingApplySettings(requirements, values).length)
      return [
        {
          code: 'business_setup_required',
          message:
            'Confirm business details in the workbook review before applying.',
        },
      ];
  }
  return [];
}

/** Called with the workbook's current revision and Changes lock already held. */
export async function confirmWorkbookBusinessSetup(
  owner: Principal,
  row: { id: string; draftId: string; detail: string },
  input: { expectedRevision: unknown; patch: unknown },
): Promise<void> {
  await requireOwner(owner);
  const batch = await workbookReviewBatch(owner, row.id, row.draftId);
  const slot = await getDraftSlot();
  if (
    !batch ||
    batch.status !== 'open' ||
    !slot?.host ||
    slot.id !== row.draftId
  )
    throw REVIEW_AGAIN();
  const requirements = workbookSettingRequirements(readObject(row.detail));
  const { expectedRevision, patch } = input;
  const previous = getBusinessSettings(slot.host.def);
  if (expectedRevision !== (previous?.revision ?? 0)) throw REVIEW_AGAIN();
  if (
    !requirements.length ||
    !isBusinessSettingsPatch(patch) ||
    Object.keys(patch).some(
      (key) =>
        !requirements.some(
          (req) => req.key === key && req.requiredAt === 'apply',
        ),
    ) ||
    missingApplySettings(
      requirements,
      mergeBusinessSettingValues(previous?.values, patch),
    ).length
  )
    throw new EngineError(
      'Enter the business details required by this workbook.',
      'invalid',
    );
  const pendingSettings = (await cardsOf(batch.id as string)).some(
    (card) =>
      isActive(card) &&
      readArray<Command>(card.commands).some(
        (command) => command.type === 'setBusinessSettings',
      ),
  );
  // One settings card per reviewed plan. A retry reloads the already confirmed settings.
  if (pendingSettings) throw REVIEW_AGAIN();
  if (!Object.keys(patch).length) return;
  await appendCard(
    owner,
    {
      source: 'import',
      group: `import:${row.id}`,
      commands: [{ type: 'setBusinessSettings', expectedRevision, patch }],
    },
    owner.id,
    batch,
  );
}

async function currentImportRevisions(
  owner: Principal,
  draftId: string,
  active: ChangeCard[],
): Promise<Record<string, string> | undefined> {
  const ids = activeWorkbookIds(active);
  if (!ids.size) return;
  await requireLocalProfile('Workbook import');
  const imports = await AppImportCollection.create({ db: await getShellDb() });
  const revisions: [string, string][] = [];
  for (const id of ids) {
    const row = await imports.get(id);
    if (
      !row ||
      row.ownerId !== owner.id ||
      row.tenantId !== owner.tenantId ||
      row.draftId !== draftId ||
      row.status !== 'review'
    )
      throw REVIEW_AGAIN();
    const { revision } = readObject(row.detail);
    if (typeof revision === 'string' && revision)
      revisions.push([id, revision]);
  }
  return revisions.length ? Object.fromEntries(revisions) : undefined;
}

async function currentCloudImport(
  owner: Principal,
  batch: ChangeBatch,
  active: ChangeCard[],
  source?: unknown,
): Promise<ApplyAction['cloudImport']> {
  if ((await shellProfile()) !== 'cloud') return;
  const cards = await cardsOf(batch.id as string);
  const group = cards.find(isCloudWorkbookCard)?.cardGroup;
  const row = await cloudWorkbookForBatch(owner, batch);
  if (!group && !row) return;
  const live = await getHost();
  if (
    source === 'chat' ||
    typeof row?.id !== 'string' ||
    !group ||
    group !== `cloud-import:${row.importId}` ||
    row.status !== 'review' ||
    row.ownerId !== owner.id ||
    row.draftId !== batch.draftId ||
    Number(row.expiresMs) <= Date.now() ||
    Number(row.generation) !== Number(batch.generation) ||
    Number(row.baseVersion) !== live.version ||
    Object.keys(live.def.models).length ||
    active.length !== cards.length ||
    cards.some((card) => card.source !== 'import' || card.cardGroup !== group)
  )
    throw REVIEW_AGAIN();
  return {
    appId: row.id,
    ownerId: owner.id,
    tenantId: owner.tenantId,
    importId: row.importId,
    revision: row.revision,
  };
}

/**
 * Must run inside the same changes queue as finishOnboarding. Manual Apply is
 * independent of which Welcome choice the owner made.
 */
async function assertCurrentWelcomeApply(
  owner: Principal,
  attempt: string | undefined,
  active: ChangeCard[],
): Promise<void> {
  if (attempt === undefined) return;
  const { onboardingTemplate } = await asSettingsOwner(owner, () =>
    assistantSettings().read(),
  );
  const [card] = active;
  if (
    onboardingTemplate !== attempt ||
    active.length !== 1 ||
    card.cardGroup !== WELCOME_TEMPLATE_GROUP + attempt ||
    Number(card.revision) !== 1
  )
    throw new EngineError(
      'Welcome has changed. Review the waiting changes before applying them.',
      'refused',
      { reason: 'changed' },
    );
}

/**
 * Record the `apply-batch` Approval for the digest the owner reviewed (`expect`
 * is required). A fresh exact check must still produce that digest, else 409
 * (review again). Called only by `applyOwnBatch` (approvals.ts).
 */
export function requestApply(
  expect: unknown,
  requestedBy: string,
  opts: ApplyRequestOptions = {},
): Promise<PendingApproval> {
  return (async () => {
    const owner = await assertOwner();
    if (typeof expect !== 'string' || !expect)
      throw new EngineError(
        'expect must be the digest of the changes you reviewed',
        'invalid',
      );
    const { welcomeAttempt } = opts;
    if (
      welcomeAttempt !== undefined &&
      !isWelcomeTemplateAttempt(welcomeAttempt)
    )
      throw new EngineError('invalid template attempt', 'invalid');
    return serial(async () => {
      const batch = await syncBatch(owner);
      if (!batch || !(await cardsOf(batch.id as string)).some(isActive))
        throw new EngineError('there are no changes waiting', 'not_found');
      if (batch.status === 'held')
        throw new EngineError(
          (await getDraftSlot())?.hold ??
            'a workbook import owns these changes',
          'refused',
        );
      checkGeneration(batch, opts.generation);
      const host = await workingCopy(batch, owner);
      const { check, digest, active } = await freshCheck(batch, owner, host);
      const importRevisions = await currentImportRevisions(
        owner,
        batch.draftId,
        active,
      );
      const cloudImport = await currentCloudImport(
        owner,
        batch,
        active,
        opts.source,
      );
      await assertCurrentWelcomeApply(owner, welcomeAttempt, active);
      if (digest !== expect) {
        // Keep what the fresh check found, so the next state read shows the
        // digest the owner must review and a retry with it succeeds.
        batch.digest = digest;
        batch.checkState = 'ok';
        batch.checkResult = JSON.stringify({
          blockers: [],
          overwrites: {
            recordsUpdated: check.overwrites.recordsUpdated,
            recordsMerged: check.overwrites.recordsMerged,
            archivedValues: check.overwrites.archivedValues,
            archivedTables: check.overwrites.archivedTables,
          },
        });
        await batch.save();
        emit(batch, 'changed', active.length);
        throw REVIEW_AGAIN();
      }
      // "Apply now" from chat: the server decides, from the batch and the fresh
      // exact check it just ran, never from what the client says it is.
      if (opts.source === 'chat') {
        const input: ApplyNowInput = {
          cards: active.map((c) => ({
            status: c.status,
            source: c.source,
            opaque: !!c.opaque,
            commands: readArray<Command>(c.commands),
          })),
          overwrites: check.overwrites,
        };
        if (!applyNowEligible(input))
          throw new EngineError(
            'This one needs a closer look. Review it, then Apply.',
            'refused',
            { reason: 'review_first' },
          );
      }
      const action: ApplyAction = {
        kind: 'apply-batch',
        batchId: batch.id as string,
        draftId: batch.draftId,
        generation: Number(batch.generation),
        digest,
        engineDigest: check.engineDigest as string,
        ...(importRevisions ? { importRevisions } : {}),
        ...(cloudImport ? { cloudImport } : {}),
        ...(welcomeAttempt === undefined ? {} : { welcomeAttempt }),
      };
      const n = active.length;
      return requestApproval(
        action as ApprovalAction,
        {
          summary: applySummary(n),
          risky: true,
          preview: {
            changes: active.map((c) => c.summary),
            overwrites: check.overwrites,
          } as Record<string, unknown>,
        },
        requestedBy,
      );
    });
  })();
}

/** Pin each enacted import card to the approved rehearsal before entering publish. */
async function importPublication(
  action: ApplyAction,
  owner: Principal,
  check: BatchCheck,
  active: ChangeCard[],
): Promise<ImportPublication | undefined> {
  const imports: ImportPublication['imports'] = new Map();
  for (const card of active) {
    if (card.source !== 'import' || !card.cardGroup.startsWith('import:'))
      continue;
    const id = card.cardGroup.slice('import:'.length);
    const [command] = readArray<{
      type: string;
      name?: string;
      definition?: { sale?: { model?: string } };
    }>(card.commands);
    // The owner approval covers this card, while the receipt pins workbook commands.
    if (command?.type === 'setBusinessSettings') continue;
    const cards = imports.get(id) ?? [];
    cards.push({
      id: card.id as string,
      revision: Number(card.revision),
      draftVersions: readArray<number>(card.draftVersions),
      model: command?.type === 'defineModel' ? command.name : undefined,
      report: command?.type === 'defineReport' ? command.name : undefined,
      postingModel:
        command?.type === 'defineSalePosting'
          ? command.definition?.sale?.model
          : undefined,
      experience: command?.type === 'setAppExperience' || undefined,
    });
    imports.set(id, cards);
  }
  if (!imports.size) return;
  await requireLocalProfile('Workbook import');
  if (!check.preview || !check.engineDigest) throw REVIEW_AGAIN();
  return {
    owner,
    batchId: action.batchId,
    generation: action.generation,
    digest: action.digest,
    engineDigest: check.engineDigest,
    revisions: action.importRevisions,
    versions: check.preview.versions.map(({ draftVersion, version }) => ({
      draftVersion,
      version,
    })),
    imports,
  };
}

/**
 * Apply an APPROVED apply-batch. Called only from approvals.ts, which passes
 * the engine call (it owns the `approved` flag). Refuses unless the batch is
 * exactly what the approval was pinned to: same generation, same working copy,
 * a fresh exact check that blocks nothing and yields the same digest.
 */
export function applyApproved(
  action: ApplyAction,
  publishWith: (
    live: AppHost,
    draft: AppHost,
    options: { expect: string; draftName: string },
  ) => Promise<PublishResult>,
): Promise<DraftPublishResult & { batchId: string }> {
  return (async () => {
    const owner = await assertOwner();
    return serial(async () => {
      const batch = await syncBatch(owner);
      if (
        !batch ||
        batch.id !== action.batchId ||
        batch.draftId !== action.draftId
      )
        throw new EngineError(
          'this approval was for changes that are no longer waiting',
          'refused',
        );
      if (Number(batch.generation) !== action.generation) throw REVIEW_AGAIN();
      if (batch.status === 'held') throw REVIEW_AGAIN();
      const host = await workingCopy(batch, owner);
      const { check, digest, active } = await freshCheck(batch, owner, host);
      const revisions = await currentImportRevisions(
        owner,
        batch.draftId,
        active,
      );
      const cloudImport = await currentCloudImport(owner, batch, active);
      if (
        JSON.stringify(cloudImport) !== JSON.stringify(action.cloudImport) ||
        digest !== action.digest ||
        check.engineDigest !== action.engineDigest ||
        JSON.stringify(revisions) !== JSON.stringify(action.importRevisions)
      )
        throw REVIEW_AGAIN();
      await assertCurrentWelcomeApply(owner, action.welcomeAttempt, active);
      scheduler.cancel(batch.id as string);
      const result = await publishApproved(
        {
          draftId: action.draftId,
          digest: check.engineDigest as string,
          cloudImport,
          importPublication: await importPublication(
            action,
            owner,
            check,
            active,
          ),
        },
        publishWith,
      );
      batch.status = 'applied';
      batch.appliedAt = new Date().toISOString();
      batch.appliedVersions = JSON.stringify(result.versions);
      batch.generation = Number(batch.generation) + 1;
      await batch.save();
      await syncFreeze(false);
      emit(batch, 'applied', 0);
      return { ...result, batchId: batch.id as string };
    });
  })();
}

// ---------- undo ----------

/**
 * The owner's Undo of an applied batch (`POST /api/shell/changes/undo`, owner
 * session route only). `expect` is the `undoDigest` the owner saw; the
 * engine's `undoBatch` takes the applied versions off and keeps records added
 * since. The owner's click is the approval. Never reachable from a tool.
 */
export function undoOwnBatch(
  batchId: unknown,
  expect: unknown,
): Promise<{ batchId: string; version: number; summary: string }> {
  return (async () => {
    const owner = await assertOwner();
    if (typeof batchId !== 'string' || !batchId)
      throw new EngineError('batchId is required', 'invalid');
    if (typeof expect !== 'string' || !expect)
      throw new EngineError('expect is required', 'invalid');
    return serial(async () => {
      const waiting = await syncBatch(owner);
      if (waiting && (await cardsOf(waiting.id as string)).some(isActive)) {
        const n = (await cardsOf(waiting.id as string)).filter(isActive).length;
        throw new EngineError(
          `Apply or discard your ${n} waiting change${n === 1 ? '' : 's'} first.`,
          'refused',
        );
      }
      const batch = await (await batches()).get(batchId);
      if (
        !batch ||
        batch.tenantId !== owner.tenantId ||
        batch.status !== 'applied'
      )
        throw new EngineError('that applied set was not found', 'not_found');
      if (batch.undoneAt)
        throw new EngineError('that was already undone', 'refused');
      const live = await getHost();
      if (expect !== undoDigestOf(batch, live.version))
        throw new EngineError(
          'the app changed since this was shown; reload and try again',
          'refused',
        );
      const result = await engine.undoBatch(
        principalFor(owner, live.def),
        live,
        {
          versions: readArray<number>(batch.appliedVersions),
          author: owner.id,
        },
      );
      batch.undoneAt = new Date().toISOString();
      await batch.save();
      emit(batch, 'undone', 0);
      return {
        batchId: batch.id as string,
        version: result.version,
        summary: result.summary,
      };
    });
  })();
}
