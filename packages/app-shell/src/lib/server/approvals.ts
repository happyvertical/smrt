// The approval gate. A risky builder command, app tool call or REST DELETE
// does not run: it becomes an `Approval` row for the owner. Only
// `decideApproval` ever passes the engine's `approved: true`; it is called by
// `Approval.decide` and by `applyOwnBatch` (the owner's own Apply click on the
// changes waiting, nothing else). Nothing taken from a request body can set it.

import { AsyncLocalStorage } from 'node:async_hooks';
import { createHash } from 'node:crypto';
import { OwnerApprovalError } from '@happyvertical/smrt-app-runtime';
import {
  ApprovalRequiredError,
  type Command,
  EngineError,
  isUnknownOutcome,
  type Plan,
} from '../../engine/index.ts';
import { type Approval, ApprovalCollection } from '../objects/Approval.ts';
import { isWelcomeTemplateAttempt } from './agent-cli/settings.ts';
import { shellApprovalAuthority } from './approval-store.ts';
import type { RestoreChoice } from './backup.ts';
import {
  type ApplyAction,
  type ApplyRequestOptions,
  applyApproved,
  isMaintenanceCommand,
  requestApply,
} from './changes.ts';
import { publish } from './events.ts';
import { getHost, getShellDb } from './host.ts';
import { assertOwner, authorCaller, type Principal } from './owner.ts';
import { ownerRestFailure, ownerResult, ownerText } from './owner-text.ts';
import { publicChangeResult } from './results.ts';

/** What an approval runs once the owner says yes. */
export type ApprovalAction =
  | {
      kind: 'command';
      command: Command;
      reviewedPreview?: Record<string, unknown>;
    }
  | { kind: 'tool'; name: string; args: Record<string, unknown> }
  | { kind: 'rest'; method: string; url: string; body?: string }
  | { kind: 'record-delete'; model: string; id: string }
  /** A package's operation that cannot be undone (`package-operations.ts`). */
  | {
      kind: 'package-operation';
      recipe: string;
      operation: string;
      input: Record<string, unknown>;
    }
  /** Restore a backup a tool asked for; never with a recovery code (backup.ts). */
  | { kind: 'restore-backup'; choice: RestoreChoice }
  /** Apply the changes waiting; pinned to the digest the owner reviewed (changes.ts). */
  | ApplyAction
  /** Legacy rows only (no longer produced): publish the open draft. Readable, never run. */
  | {
      kind: 'publish-draft';
      draftId: string;
      draftName: string;
      digest: string;
    }
  /** Legacy rows only (no longer produced): discard the open draft. Readable, never run. */
  | { kind: 'discard-draft'; draftId: string; draftName: string };

/** The answer a refused-until-approved call gives instead of applying. */
export interface PendingApproval {
  status: 'pending_approval';
  approvalId: string;
  summary: string;
  preview: unknown;
}

// Out-of-band record of the approvals a call issued. `requestApproval` is the
// only writer, so a caller (the assistant's turn loop) can tell "this call
// became an Approval" from a tool result whose text merely looks like one.
const issuedScope = new AsyncLocalStorage<PendingApproval[]>();

/** Run `fn`, collecting every approval `requestApproval` issues inside it. */
export async function collectIssuedApprovals<T>(
  fn: () => Promise<T>,
): Promise<{ value: T; issued: PendingApproval[] }> {
  const issued: PendingApproval[] = [];
  const value = await issuedScope.run(issued, fn);
  return { value, issued };
}

/**
 * What the shell shows: a stored status, or `unknown` for an approval left
 * `executing` because the engine could not say whether its change landed
 * (#5486). Only the shell's view; nothing stores it.
 */
export type ApprovalViewStatus = Approval['status'] | 'unknown';

export interface ApprovalView {
  id: string;
  status: ApprovalViewStatus;
  summary: string;
  preview: unknown;
  action: ApprovalAction | null;
  requestedBy: string;
  decidedBy: string;
  decidedAt: string;
  result: unknown;
  createdAt: string;
}

export interface ApprovalOutcome {
  id: string;
  status: ApprovalViewStatus;
  result?: unknown;
  error?: string;
}

function canonical(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`;
  if (value && typeof value === 'object') {
    const o = value as Record<string, unknown>;
    return `{${Object.keys(o)
      .filter((k) => o[k] !== undefined)
      .sort()
      .map((k) => `${JSON.stringify(k)}:${canonical(o[k])}`)
      .join(',')}}`;
  }
  return JSON.stringify(value) ?? 'null';
}

export function actionKey(action: ApprovalAction): string {
  return createHash('sha256').update(canonical(action)).digest('hex');
}

/** Read a legacy JSON column without breaking saved history on malformed text. */
export function parseJson(text: string): unknown {
  if (!text) return null;
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

/** The ORM may hydrate a timestamp-looking text column as a Date. */
function iso(value: unknown): string {
  return value instanceof Date ? value.toISOString() : String(value ?? '');
}

/**
 * Approvals this process is applying right now. An `executing` row that is NOT
 * in it was interrupted (an unknown outcome, or a restart): it reads `unknown`
 * (#5486). One running here reads `approved`, as before, so the assistant's
 * hold and the chat engine never see a normal apply as unknown. (Another
 * replica's running apply reads `unknown` for its short window.)
 */
const applying = new Set<string>();

/** `accepted` reads approved; an `executing` row reads approved while this process applies it, else unknown. */
function viewStatus(row: Pick<Approval, 'id' | 'status'>): ApprovalViewStatus {
  if (row.status === 'accepted') return 'approved';
  if (row.status === 'executing')
    return applying.has(row.id as string) ? 'approved' : 'unknown';
  return row.status;
}

async function view(row: Approval): Promise<ApprovalView> {
  const preview = parseJson(row.preview) as Record<string, unknown> | null;
  const action = parseJson(row.command) as ApprovalAction | null;
  // Pending cards from older releases may predate scoped reference labels.
  // Fill only the model names whose counts this card actually displays.
  if (
    action?.kind === 'command' &&
    action.command.type === 'mergeRecords' &&
    preview?.references &&
    typeof preview.references === 'object'
  ) {
    const labels = {
      ...(preview.referenceLabels as Record<string, string> | undefined),
    };
    const missing = Object.keys(preview.references).filter(
      (name) => !labels[name],
    );
    if (missing.length) {
      const models = (await getHost()).def.models;
      for (const name of missing)
        if (Object.hasOwn(models, name))
          labels[name] = models[name].label ?? name;
      preview.referenceLabels = labels;
    }
  }
  return {
    id: row.id as string,
    status: viewStatus(row),
    summary: row.summary,
    preview,
    action: parseJson(row.command) as ApprovalAction | null,
    requestedBy: row.requestedBy,
    decidedBy: row.decidedBy,
    decidedAt: iso(row.decidedAt),
    result:
      parseJson(row.command) &&
      (parseJson(row.command) as ApprovalAction).kind === 'command'
        ? publicChangeResult(parseJson(row.result))
        : parseJson(row.result),
    createdAt: iso(row.createdAt),
  };
}

async function approvals() {
  return ApprovalCollection.create({ db: await getShellDb() });
}

/**
 * Record a pending approval for `action`. An identical pending action reuses
 * its row, so retrying a refused call never piles up cards.
 */
export async function requestApproval(
  action: ApprovalAction,
  plan: Plan,
  requestedBy: string,
): Promise<PendingApproval> {
  const key = actionKey(action);
  const coll = await approvals();
  const existing = (
    await coll.list({ where: { actionKey: key, status: 'pending' }, limit: 1 })
  )[0];
  const row =
    existing ??
    (await (async () => {
      const { authority, tenantId } = await shellApprovalAuthority();
      const saved = await authority.request({
        tenantId,
        requestedBy,
        tool: 'shell.action',
        callId: key,
        // Definitions may nest more deeply than a tool argument envelope.
        // Keep their already-validated JSON as inert data, as the legacy table does.
        args: { action: JSON.stringify(action) },
        summary: plan.summary,
        context: {
          preview: JSON.stringify({
            ...(plan.preview ?? {}),
            ...(plan.affectedMethods
              ? { affectedMethods: plan.affectedMethods }
              : {}),
          }),
        },
      });
      const created = (await coll.get(saved.id))!;
      publish({
        type: 'approval',
        id: saved.id,
        status: 'pending',
        summary: plan.summary,
      });
      return created;
    })());
  const v = await view(row);
  const pending: PendingApproval = {
    status: 'pending_approval',
    approvalId: v.id,
    summary: v.summary,
    preview: v.preview,
  };
  issuedScope.getStore()?.push(pending);
  return pending;
}

/** One approval as stored, or null. */
export async function getApprovalView(
  id: string,
): Promise<ApprovalView | null> {
  const row = await (await approvals()).get(id);
  return row ? view(row) : null;
}

/** Approvals looked up per query by {@link approvalStatuses}. */
const STATUS_LOOKUP_CHUNK = 200;

/**
 * The view status of each of `ids` that exists, in one query per
 * {@link STATUS_LOOKUP_CHUNK} ids (an accepted or executing approval reads
 * `approved`, as in {@link getApprovalView}).
 */
export async function approvalStatuses(
  ids: readonly string[],
): Promise<Map<string, ApprovalViewStatus>> {
  const out = new Map<string, ApprovalViewStatus>();
  if (!ids.length) return out;
  const coll = await approvals();
  for (let at = 0; at < ids.length; at += STATUS_LOOKUP_CHUNK) {
    const chunk = ids.slice(at, at + STATUS_LOOKUP_CHUNK);
    const rows = await coll.list({
      where: { id: chunk },
      limit: chunk.length,
    });
    for (const row of rows) {
      out.set(row.id as string, viewStatus(row));
    }
  }
  return out;
}

export async function listApprovalViews(
  filter: { status?: Approval['status'] } = {},
): Promise<ApprovalView[]> {
  const coll = await approvals();
  const rows = await coll.list({
    ...(filter.status ? { where: { status: filter.status } } : {}),
    limit: 500,
  });
  return (await Promise.all(rows.map(view))).sort((a, b) =>
    a.createdAt < b.createdAt ? 1 : -1,
  );
}

export async function pendingApprovalCount(): Promise<number> {
  return (await listApprovalViews({ status: 'pending' })).length;
}

function isAction(v: unknown): v is ApprovalAction {
  const a = v as ApprovalAction | null;
  if (!a || typeof a !== 'object') return false;
  if (a.kind === 'command')
    return !!a.command && typeof a.command.type === 'string';
  if (a.kind === 'tool')
    return typeof a.name === 'string' && typeof a.args === 'object';
  if (a.kind === 'rest')
    return typeof a.method === 'string' && typeof a.url === 'string';
  if (a.kind === 'record-delete')
    return typeof a.model === 'string' && typeof a.id === 'string';
  if (a.kind === 'package-operation')
    return (
      typeof a.recipe === 'string' &&
      typeof a.operation === 'string' &&
      !!a.input &&
      typeof a.input === 'object' &&
      !Array.isArray(a.input)
    );
  if (a.kind === 'restore-backup')
    return !!a.choice && typeof a.choice === 'object' && !('code' in a.choice);
  if (a.kind === 'apply-batch')
    return (
      typeof a.batchId === 'string' &&
      typeof a.draftId === 'string' &&
      typeof a.digest === 'string' &&
      typeof a.engineDigest === 'string' &&
      Number.isInteger(a.generation) &&
      (a.welcomeAttempt === undefined ||
        isWelcomeTemplateAttempt(a.welcomeAttempt))
    );
  if (a.kind === 'publish-draft')
    return (
      typeof a.draftId === 'string' &&
      typeof a.digest === 'string' &&
      typeof a.draftName === 'string'
    );
  if (a.kind === 'discard-draft')
    return typeof a.draftId === 'string' && typeof a.draftName === 'string';
  return false;
}

/** The failure text when the host RETURNED an error instead of throwing. */
export function returnedFailure(
  kind: string,
  result: unknown,
): string | undefined {
  const r = result as
    | {
        isError?: boolean;
        content?: unknown;
        status?: number;
        body?: string;
      }
    | null
    | undefined;
  if (kind === 'tool' && r?.isError) {
    const first = Array.isArray(r.content)
      ? (r.content[0] as { text?: string } | undefined)
      : undefined;
    return (
      (first?.text ? ownerText(first.text, 'approval') : '').slice(0, 500) ||
      'the tool reported an error'
    );
  }
  if (kind === 'rest' && typeof r?.status === 'number') {
    if (r.status < 200 || r.status > 299) {
      return `the request failed with status ${r.status}`;
    }
  }
  return undefined;
}

/** Make the approved restore ready; it happens at the next start of the app. */
async function restoreApproved(
  action: ApprovalAction,
  decider: Principal,
): Promise<{ prepared: unknown }> {
  if (action.kind !== 'restore-backup') throw new Error('not a restore');
  // Loaded here: backup.ts reaches this module again through the host.
  const { backups, parseRestoreChoice } = await import('./backup.ts');
  const choice = parseRestoreChoice({ ...action.choice });
  const service = await backups();
  const { restore } = await service.prepareRestore(decider.tenantId, choice);
  return { prepared: restore.prepared };
}

/**
 * Decide an approval. CALL ONLY FROM `Approval.decide` or `applyOwnBatch`
 * (both check the owner first): this is the single place the engine's
 * `approved: true` is set.
 */
export async function decideApproval(
  id: string,
  approve: boolean,
  decider: Principal,
): Promise<ApprovalOutcome> {
  const decidedBy = decider.id;
  const coll = await approvals();
  const row = await coll.get(id);
  if (!row) throw new Error('approval not found');
  if (row.status !== 'pending')
    throw new Error(`approval is already ${row.status}`);
  const { authority, tenantId } = await shellApprovalAuthority();
  try {
    if (!approve) {
      await authority.decide({ id: decidedBy, tenantId }, id, false);
      publish({
        type: 'approval',
        id,
        status: 'denied',
        summary: row.summary,
      });
      return { id, status: 'denied' };
    }
    const action = parseJson(row.command);
    if (!isAction(action)) throw new Error('the stored action is invalid');
    await authority.decide({ id: decidedBy, tenantId }, id, true);
    await authority.consume(tenantId, id);
    applying.add(id);
    let result: unknown;
    let error: string | undefined;
    try {
      // Approvals only ever run against the LIVE host: the draft host
      // approves its own risky changes (autoApprove), so none is ever asked.
      // A restore does not open the person's app, which may be what is broken.
      const host =
        action.kind === 'restore-backup' ? undefined : await getHost();
      if (!host || action.kind === 'restore-backup')
        result = await restoreApproved(action, decider);
      else if (action.kind === 'apply-batch')
        result = await applyApproved(action, (live, draft, o) =>
          live.publishDraft(authorCaller(decider, live), draft, {
            author: row.requestedBy || decidedBy,
            approved: true,
            expect: o.expect,
            draftName: o.draftName,
          }),
        );
      else if (
        action.kind === 'publish-draft' ||
        action.kind === 'discard-draft'
      )
        // Replaced by changes waiting (#5178): old rows stay readable only.
        throw new EngineError(
          'this kind of approval was replaced by changes waiting; deny it and use Apply or Discard',
          'refused',
        );
      else if (
        action.kind === 'command' &&
        !isMaintenanceCommand(action.command)
      )
        // A structural command only reaches live through Apply (#5178): an
        // approval stored before that cannot bypass it.
        throw new EngineError(
          'structural changes are applied from the changes waiting; deny this approval and ask again',
          'refused',
        );
      else if (action.kind === 'command')
        result = publicChangeResult(
          await host.execute(authorCaller(decider, host), action.command, {
            author: row.requestedBy || decidedBy,
            approved: true,
            request: id,
            reviewedPreview:
              action.reviewedPreview ??
              (parseJson(row.preview) as Record<string, unknown>),
          }),
        );
      else if (action.kind === 'tool')
        result = await host.callAppTool(
          authorCaller(decider, host),
          action.name,
          action.args,
          { approved: true },
        );
      else if (action.kind === 'record-delete')
        result = await host.remove(
          authorCaller(decider, host),
          action.model,
          action.id,
        );
      else if (action.kind === 'package-operation')
        result = await host.packageOperation(
          authorCaller(decider, host),
          action.recipe,
          action.operation,
          action.input,
          { approved: true },
        );
      else
        result = await host.rest(
          authorCaller(decider, host),
          { method: action.method, url: action.url, body: action.body },
          { approved: true },
        );
      // The host reports some failures by returning them (a tool's isError,
      // a non-2xx REST response) instead of throwing: they did not apply.
      // Every content item and structuredContent of an error result is
      // owner-safe before it is stored as `pending` or shown (#5464).
      result = ownerRestFailure(ownerResult(result, 'approval'), 'approval');
      if (error === undefined) error = returnedFailure(action.kind, result);
    } catch (e) {
      applying.delete(id);
      if (isUnknownOutcome(e)) {
        // The engine could not tell whether the change landed (#5486). The row
        // stays `executing` (it refuses another apply); the app's next open
        // settles it from the change's journal.
        const unknownError = ownerText(
          e instanceof Error ? e.message : String(e),
          'approval',
        );
        publish({
          type: 'approval',
          id,
          status: 'unknown',
          summary: row.summary,
        });
        return { id, status: 'unknown', error: unknownError };
      }
      if (e instanceof ApprovalRequiredError && action.kind === 'command') {
        const pending = await requestApproval(
          { ...action, reviewedPreview: e.plan.preview },
          {
            ...e.plan,
            preview: {
              ...(parseJson(row.preview) as Record<string, unknown>),
              ...e.plan.preview,
            },
          },
          row.requestedBy || decidedBy,
        );
        result = pending;
        error =
          'The affected record counts increased. Review the new approval before applying this change.';
      } else
        error = ownerText(
          e instanceof Error ? e.message : String(e),
          'approval',
        );
    }
    row.status = error === undefined ? 'approved' : 'failed';
    try {
      await authority.complete(
        tenantId,
        id,
        error === undefined,
        error === undefined
          ? result
          : { error, ...(result ? { pending: result } : {}) },
      );
    } finally {
      // Only once the row is settled: a poll in between still reads approved.
      applying.delete(id);
    }
    publish({
      type: 'approval',
      id,
      status: row.status,
      summary: row.summary,
    });
    return error === undefined
      ? { id, status: 'approved', result }
      : { id, status: 'failed', error };
  } catch (error) {
    if (error instanceof OwnerApprovalError && error.code === 'conflict')
      throw new Error('approval is already decided');
    throw error;
  }
}

/**
 * A reopened app settled the change an approval left `executing` (#5486):
 * complete that approval with the decided outcome. Only an approval still
 * `executing` is touched: anything else was already settled (a copy of an
 * old journal names it too), and settling twice is a no-op. Returns whether
 * it settled.
 */
export async function settleRecoveredChange(change: {
  request: string;
  outcome: 'applied' | 'not-applied';
  /** One step of a longer undo: some of it may have taken effect either way. */
  partial?: boolean;
}): Promise<boolean> {
  const row = await (await approvals()).get(change.request);
  if (!row || row.status !== 'executing') return false;
  const { authority, tenantId } = await shellApprovalAuthority();
  const ok = change.outcome === 'applied' && !change.partial;
  await authority.complete(
    tenantId,
    change.request,
    ok,
    ok
      ? { recovered: 'applied' }
      : {
          error: change.partial
            ? 'Part of this undo took effect before the app stopped. Check the history before asking again.'
            : 'The change did not take effect; nothing was changed.',
        },
  );
  publish({
    type: 'approval',
    id: change.request,
    status: ok ? 'approved' : 'failed',
    summary: row.summary,
  });
  return true;
}

/**
 * The owner's own Apply click on the changes waiting, in one step. CALL ONLY
 * FROM `POST /api/shell/changes/apply` (the owner's same-origin session
 * route; `invariants.test.ts` keeps it there). Tools, the assistant and
 * `/mcp` have no apply at all.
 *
 * `expect` is required: the digest the owner reviewed (`GET /changes`). The
 * `apply-batch` Approval is recorded pinned to it (a fresh exact check must
 * still produce that digest, else 409 review again) and the same owner
 * decides it at once, so the audit row and the engine's apply-time digest
 * check are the ordinary ones. A failed apply is a 409 too.
 */
export async function applyOwnBatch(
  expect: unknown,
  opts: ApplyRequestOptions = {},
): Promise<ApprovalOutcome> {
  const owner = await assertOwner();
  if (typeof expect !== 'string' || !expect)
    throw new EngineError(
      'expect must be the digest of the changes you reviewed',
      'invalid',
    );
  const pending = await requestApply(expect, owner.id, opts);
  let outcome: ApprovalOutcome;
  try {
    outcome = await decideApproval(pending.approvalId, true, owner);
  } catch (e) {
    if (e instanceof Error && /^approval is already/.test(e.message))
      throw new EngineError(
        'this apply was already decided; review the changes again',
        'refused',
      );
    throw e;
  }
  if (outcome.status !== 'approved')
    throw new EngineError(
      outcome.error ??
        'the changes waiting changed since they were reviewed; review them again',
      'refused',
    );
  return outcome;
}
