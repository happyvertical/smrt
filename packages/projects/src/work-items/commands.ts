import {
  isDatabaseTransactionActive,
  isEmbeddedDatabase,
  usesPostgresDialect,
  withEmbeddedWriteTransaction,
} from '@happyvertical/smrt-core';
import {
  type DatabaseInterface,
  isTransactionHandle,
} from '@happyvertical/sql';
import {
  assertWorkItemClaimAllowsMove,
  readLiveWorkItemClaim,
  type WorkItemAssignmentTarget,
  WorkItemClaimsService,
} from '../claims/service.js';
import { CommentCollection } from '../collections/Comments.js';
import { WorkItemCollection } from '../collections/WorkItems.js';
import type { WorkItem } from '../models/WorkItem.js';
import { WorkItemEventCollection } from '../models/WorkItemEvent.js';
import {
  assertWorkItemWorkflowCurrent,
  lockWorkItemWorkflow,
} from '../workflows/locking.js';
import { validWorkItemDueDate, validWorkItemPriority } from './create.js';
import {
  applyWorkItemRequest,
  boundedString,
  inWorkItemTenant,
  uuid,
  WorkItemAccessDenied,
  type WorkItemCaller,
} from './requests.js';

export type WorkItemCommandOperation =
  | 'update'
  | 'comment'
  | 'assign'
  | 'close'
  | 'reopen';

export interface WorkItemCommandOptions {
  readonly db: DatabaseInterface;
  /**
   * Grant the caller this verb on the item. Called on the command's
   * transaction after the canonical item lock, and again on a replay.
   */
  authorize(input: {
    caller: WorkItemCaller;
    operation: WorkItemCommandOperation;
    workItem: WorkItem;
    db: DatabaseInterface;
  }): boolean | Promise<boolean>;
}

/** The item changed, is missing, or is not in a state the verb accepts. */
export class WorkItemCommandError extends Error {
  constructor(
    readonly code: 'conflict' | 'unavailable',
    message: string,
  ) {
    super(message);
    this.name = 'WorkItemCommandError';
  }
}

interface CommandTarget {
  readonly workItemId: string;
  /** The version the caller last read. The command fails if it moved on. */
  readonly expectedVersion: number;
  /** Caller-owned key that makes a retry return the first result. */
  readonly requestKey?: string;
}

export interface UpdateWorkItemInput extends CommandTarget {
  readonly title?: string;
  readonly body?: string;
  readonly priority?: number;
  /** Canonical UTC ISO timestamp, or null to clear the deadline. */
  readonly neededBy?: string | null;
  readonly addLabels?: readonly string[];
  readonly removeLabels?: readonly string[];
}

export interface CommentOnWorkItemInput
  extends Omit<CommandTarget, 'expectedVersion'> {
  /** Optional for a comment, which does not depend on the item's content. */
  readonly expectedVersion?: number;
  readonly body: string;
}

export interface AssignWorkItemInput extends CommandTarget {
  readonly target: WorkItemAssignmentTarget;
}

export interface ChangeWorkItemStateInput extends CommandTarget {
  /** The current claim fence, required while a claim is live. */
  readonly claimGeneration?: number;
  readonly claimVersion?: number;
  /** Why, recorded on the event. */
  readonly reason?: string;
}

export interface WorkItemCommandResult {
  workItemId: string;
  /** The item version this command wrote. */
  version: number;
  state: 'open' | 'closed';
}

const MAX_LABELS = 100;

function validBody(value: unknown, required: boolean): value is string {
  return (
    typeof value === 'string' &&
    value.length <= 32768 &&
    !value.includes('\0') &&
    (!required || !!value.trim())
  );
}

function validLabels(value: unknown): value is readonly string[] {
  return (
    value === undefined ||
    (Array.isArray(value) &&
      value.length <= MAX_LABELS &&
      value.every((label) => boundedString(label, 256)))
  );
}

function validVersion(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
}

function assertTarget(input: { workItemId?: unknown }): string {
  if (!uuid(input?.workItemId))
    throw new TypeError('Invalid work item command target.');
  return input.workItemId;
}

function iso(value: Date | string | null | undefined): string | null {
  if (!value) return null;
  return (value instanceof Date ? value : new Date(value)).toISOString();
}

/**
 * Versioned verbs on a native work item: update, comment, assign, close and
 * reopen. Each command checks the expected version, advances it once, writes
 * one event, and can be made idempotent with a request key. Constructed on a
 * transaction handle, it reuses that transaction.
 */
export class WorkItemCommandService {
  constructor(private readonly options: WorkItemCommandOptions) {}

  /** Change title, body, priority, deadline or labels. */
  async update(
    caller: WorkItemCaller,
    input: UpdateWorkItemInput,
  ): Promise<WorkItemCommandResult> {
    const workItemId = assertTarget(input);
    const {
      expectedVersion,
      requestKey,
      title,
      body,
      priority,
      neededBy,
      addLabels,
      removeLabels,
    } = input;
    if (
      !validVersion(expectedVersion) ||
      (title !== undefined && !boundedString(title, 1024)) ||
      (body !== undefined && !validBody(body, false)) ||
      (priority !== undefined && !validWorkItemPriority(priority)) ||
      (neededBy !== undefined &&
        neededBy !== null &&
        !validWorkItemDueDate(neededBy)) ||
      !validLabels(addLabels) ||
      !validLabels(removeLabels) ||
      addLabels?.some((label) => removeLabels?.includes(label))
    )
      throw new TypeError('Invalid work item update.');
    if (
      title === undefined &&
      body === undefined &&
      priority === undefined &&
      neededBy === undefined &&
      !addLabels?.length &&
      !removeLabels?.length
    )
      throw new TypeError('A work item update needs at least one change.');
    const content = {
      workItemId,
      expectedVersion,
      title: title ?? null,
      body: body ?? null,
      priority: priority ?? null,
      neededBy: neededBy === undefined ? '' : neededBy,
      addLabels: addLabels ?? [],
      removeLabels: removeLabels ?? [],
    };
    return this.run(
      caller,
      'update',
      requestKey,
      content,
      async (tx) => {
        const item = await this.lock(
          tx,
          caller,
          'update',
          workItemId,
          expectedVersion,
        );
        const changes: Record<string, unknown> = {};
        if (title !== undefined && title !== item.title) {
          changes.title = { from: item.title, to: title };
          item.title = title;
        }
        if (body !== undefined && body !== item.body) {
          // Bodies can be long; the event names the change without copying it.
          changes.body = true;
          item.body = body;
        }
        if (priority !== undefined && priority !== item.priority) {
          changes.priority = { from: item.priority, to: priority };
          item.priority = priority;
        }
        if (neededBy !== undefined && neededBy !== iso(item.neededBy)) {
          changes.neededBy = { from: iso(item.neededBy), to: neededBy };
          item.neededBy = neededBy === null ? null : new Date(neededBy);
        }
        const labels = [...item.labels];
        const removed = labels.filter((label) => removeLabels?.includes(label));
        const kept = labels.filter((label) => !removeLabels?.includes(label));
        const added = [...new Set(addLabels ?? [])].filter(
          (label) => !kept.includes(label),
        );
        if (kept.length + added.length > MAX_LABELS)
          throw new TypeError('A work item can carry at most 100 labels.');
        if (removed.length || added.length) {
          changes.labels = { added, removed };
          item.labels = [...kept, ...added];
        }
        await item.save();
        await this.append(tx, caller, item, 'updated', { changes });
        return this.result(item);
      },
      (tx, result) => this.replay(tx, caller, 'update', result),
    );
  }

  /** Add a comment written by the caller. */
  async comment(
    caller: WorkItemCaller,
    input: CommentOnWorkItemInput,
  ): Promise<WorkItemCommandResult & { commentId: string }> {
    const workItemId = assertTarget(input);
    const { expectedVersion, requestKey, body } = input;
    if (
      (expectedVersion !== undefined && !validVersion(expectedVersion)) ||
      !validBody(body, true)
    )
      throw new TypeError('Invalid work item comment.');
    return this.run(
      caller,
      'comment',
      requestKey,
      { workItemId, expectedVersion: expectedVersion ?? null, body },
      async (tx) => {
        const item = await this.lock(
          tx,
          caller,
          'comment',
          workItemId,
          expectedVersion,
        );
        const now = new Date();
        const comments = await CommentCollection.create({ db: tx });
        const comment = await comments.create({
          tenantId: caller.tenantId,
          workItemId,
          body,
          author: caller.callerId,
          createdAt: now,
          updatedAt: now,
        });
        if (!comment.id) throw new Error('The new comment was not saved.');
        item.commentsCount++;
        await item.save();
        await this.append(tx, caller, item, 'commented', {
          commentId: comment.id,
        });
        return { ...this.result(item), commentId: comment.id };
      },
      (tx, result) => this.replay(tx, caller, 'comment', result),
    );
  }

  /**
   * Set or clear the person or group assignment through
   * `WorkItemClaimsService.assign` on this transaction, which writes its
   * `assignment_changed` event. The caller ID must be the acting user's UUID,
   * and a live claim must be released or revoked first. Version conflicts,
   * refusals and invalid targets surface as that service's
   * `WorkItemClaimError`.
   */
  async assign(
    caller: WorkItemCaller,
    input: AssignWorkItemInput,
  ): Promise<
    WorkItemCommandResult & { profileId: string | null; groupId: string | null }
  > {
    const workItemId = assertTarget(input);
    const { expectedVersion, requestKey, target } = input;
    if (!validVersion(expectedVersion))
      throw new TypeError('Invalid work item assignment.');
    return this.run(
      caller,
      'assign',
      requestKey,
      { workItemId, expectedVersion, target: target ?? null },
      async (tx) => {
        const items = await WorkItemCollection.create({ db: tx });
        const current = await items.get(
          { tenantId: caller.tenantId, id: workItemId },
          { cache: false },
        );
        if (current?.repositoryId)
          throw new WorkItemCommandError(
            'unavailable',
            'A repository-backed work item changes through its provider.',
          );
        const claims = new WorkItemClaimsService({
          db: tx,
          authorize: ({ workItem, db }) =>
            this.options.authorize({
              caller,
              operation: 'assign',
              workItem,
              db,
            }),
        });
        const assignment = await claims.assign(
          { tenantId: caller.tenantId, userId: caller.callerId },
          { workItemId, expectedVersion, target },
        );
        const item = await items.get(
          { tenantId: caller.tenantId, id: workItemId },
          { cache: false },
        );
        if (!item) throw new Error('The assigned work item disappeared.');
        return {
          ...this.result(item),
          profileId: assignment.profileId ?? null,
          groupId: assignment.groupId ?? null,
        };
      },
      (tx, result) => this.replay(tx, caller, 'assign', result),
    );
  }

  /**
   * Close the item. A live claim must be presented by its holder with the
   * current fence; the claim stays live until released or revoked. Close does
   * not move the workflow lane; compose a terminal move on the same
   * transaction when the host wants both.
   */
  close(
    caller: WorkItemCaller,
    input: ChangeWorkItemStateInput,
  ): Promise<WorkItemCommandResult> {
    return this.changeState(caller, input, 'close');
  }

  /** Reopen a closed item, under the same claim rule as close. */
  reopen(
    caller: WorkItemCaller,
    input: ChangeWorkItemStateInput,
  ): Promise<WorkItemCommandResult> {
    return this.changeState(caller, input, 'reopen');
  }

  private async changeState(
    caller: WorkItemCaller,
    input: ChangeWorkItemStateInput,
    operation: 'close' | 'reopen',
  ): Promise<WorkItemCommandResult> {
    const workItemId = assertTarget(input);
    const { expectedVersion, requestKey, claimGeneration, claimVersion } =
      input;
    const reason = input.reason;
    if (
      !validVersion(expectedVersion) ||
      (claimGeneration !== undefined && !validVersion(claimGeneration)) ||
      (claimVersion !== undefined && !validVersion(claimVersion)) ||
      (claimGeneration === undefined) !== (claimVersion === undefined) ||
      (reason !== undefined && !validBody(reason, true)) ||
      (reason !== undefined && reason.length > 1024)
    )
      throw new TypeError(`Invalid work item ${operation}.`);
    const from = operation === 'close' ? 'open' : 'closed';
    const to = operation === 'close' ? 'closed' : 'open';
    return this.run(
      caller,
      operation,
      requestKey,
      {
        workItemId,
        expectedVersion,
        claimGeneration: claimGeneration ?? null,
        claimVersion: claimVersion ?? null,
        reason: reason ?? null,
      },
      async (tx) => {
        // Same lock order as claims and workflow moves: workflow, item, claim.
        const placement = await lockWorkItemWorkflow(
          tx,
          caller.tenantId,
          workItemId,
        );
        const item = await this.lock(
          tx,
          caller,
          operation,
          workItemId,
          expectedVersion,
        );
        await assertWorkItemWorkflowCurrent(
          tx,
          caller.tenantId,
          workItemId,
          placement,
        );
        if (item.state !== from)
          throw new WorkItemCommandError(
            'conflict',
            `Work item is already ${to}.`,
          );
        const fenced = claimGeneration !== undefined;
        // An ended or expired claim needs no fence, so a holder may release
        // first and then close. A live claim needs its holder and fence.
        if (
          fenced ||
          (tx.engine !== 'duckdb' &&
            (await readLiveWorkItemClaim(tx, caller.tenantId, workItemId)))
        )
          await assertWorkItemClaimAllowsMove(tx, {
            tenantId: caller.tenantId,
            workItemId,
            actorId: caller.callerId,
            claimGeneration,
            claimVersion,
          });
        item.state = to;
        await item.save();
        await this.append(
          tx,
          caller,
          item,
          to === 'closed' ? 'closed' : 'reopened',
          {
            from,
            to,
            ...(reason !== undefined && { reason }),
            ...(fenced && {
              claim: { generation: claimGeneration, version: claimVersion },
            }),
          },
        );
        return this.result(item);
      },
      (tx, result) => this.replay(tx, caller, operation, result),
    );
  }

  /** Lock and advance the item, then ask the host. */
  private async lock(
    tx: DatabaseInterface,
    caller: WorkItemCaller,
    operation: WorkItemCommandOperation,
    workItemId: string,
    expectedVersion: number | undefined,
  ): Promise<WorkItem> {
    // Without an expected version the caller accepts any current version, so
    // a concurrent writer must not turn the version check into a conflict.
    // Lock the row first so the read below sees the latest committed version.
    // Embedded engines already serialize writers.
    if (expectedVersion === undefined && usesPostgresDialect(tx))
      await tx.query(
        'SELECT id FROM work_items WHERE id = ? AND tenant_id = ? FOR UPDATE',
        workItemId,
        caller.tenantId,
      );
    const items = await WorkItemCollection.create({ db: tx });
    const item = await items.getForMutation({
      tenantId: caller.tenantId,
      id: workItemId,
      expectedVersion,
    });
    if (!item)
      throw new WorkItemCommandError(
        'conflict',
        'Work item is unavailable or has changed.',
      );
    if (
      (await this.options.authorize({
        caller,
        operation,
        workItem: item,
        db: tx,
      })) !== true
    )
      throw new WorkItemAccessDenied();
    if (item.repositoryId)
      throw new WorkItemCommandError(
        'unavailable',
        'A repository-backed work item changes through its provider.',
      );
    return item;
  }

  private async replay<T extends WorkItemCommandResult>(
    tx: DatabaseInterface,
    caller: WorkItemCaller,
    operation: WorkItemCommandOperation,
    result: T,
  ): Promise<T> {
    const items = await WorkItemCollection.create({ db: tx });
    const item = await items.get(
      { tenantId: caller.tenantId, id: result.workItemId },
      { cache: false },
    );
    if (
      !item ||
      (await this.options.authorize({
        caller,
        operation,
        workItem: item,
        db: tx,
      })) !== true
    )
      throw new WorkItemAccessDenied();
    return result;
  }

  private run<T>(
    caller: WorkItemCaller,
    operation: WorkItemCommandOperation,
    requestKey: string | undefined,
    content: unknown,
    work: (tx: DatabaseInterface) => Promise<T>,
    replay: (tx: DatabaseInterface, result: T) => Promise<T>,
  ): Promise<T> {
    const { db } = this.options;
    if (requestKey !== undefined)
      return applyWorkItemRequest(
        db,
        caller,
        operation,
        requestKey,
        content,
        work,
        replay,
      );
    return inWorkItemTenant(caller, () =>
      isDatabaseTransactionActive(db) || isTransactionHandle(db)
        ? work(db)
        : withEmbeddedWriteTransaction(db, isEmbeddedDatabase(db), work),
    );
  }

  private async append(
    tx: DatabaseInterface,
    caller: WorkItemCaller,
    item: WorkItem,
    type: 'updated' | 'commented' | 'closed' | 'reopened',
    data: Record<string, unknown>,
  ): Promise<void> {
    const events = await WorkItemEventCollection.create({ db: tx });
    await events.create({
      tenantId: caller.tenantId,
      workItemId: item.id as string,
      version: item.version,
      type,
      actorId: caller.callerId,
      data: JSON.stringify(data),
    });
  }

  private result(item: WorkItem): WorkItemCommandResult {
    return {
      workItemId: item.id as string,
      version: item.version,
      state: item.state,
    };
  }
}
