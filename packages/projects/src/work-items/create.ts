import {
  isUniqueViolationError,
  usesPostgresDialect,
} from '@happyvertical/smrt-core';
import type { DatabaseInterface } from '@happyvertical/sql';
import { ProjectCollection } from '../collections/Projects.js';
import { WorkItemCollection } from '../collections/WorkItems.js';
import { WORK_ITEM_KEY } from '../models/WorkItem.js';
import { WorkItemEventCollection } from '../models/WorkItemEvent.js';
import {
  applyWorkItemRequest,
  boundedString,
  inWorkItemTenant,
  uuid,
  WorkItemAccessDenied,
  type WorkItemCaller,
} from './requests.js';

export interface CreateWorkItemInput {
  readonly requestKey: string;
  readonly title: string;
  readonly body?: string;
  readonly projectId?: string | null;
  readonly priority?: number;
  /** Canonical UTC ISO timestamp, or null for no deadline. */
  readonly neededBy?: string | null;
  /**
   * An existing key to carry over, such as `WORK-12`. Requires the host's
   * `authorizeExplicitKey`. Omit it to take the next number of the project's
   * key prefix, if the project has one.
   */
  readonly key?: string;
}

/** The explicit or allocated key is already used by another item in the tenant. */
export class WorkItemKeyConflict extends Error {
  constructor() {
    super('The work item key is already in use.');
    this.name = 'WorkItemKeyConflict';
  }
}

export interface WorkItemCreateOptions {
  readonly db: DatabaseInterface;
  /** Grant the caller permission with the proposed project or to replay the existing row. */
  authorize(input: {
    caller: WorkItemCaller;
    projectId: string | null;
    workItemId: string | null;
    db: DatabaseInterface;
  }): boolean | Promise<boolean>;
  /** Trust a caller to supply an existing key. Without it, explicit keys are refused. */
  authorizeExplicitKey?(input: {
    caller: WorkItemCaller;
    key: string;
    db: DatabaseInterface;
  }): boolean | Promise<boolean>;
}

/**
 * Issue the next key from the tenant's workspace sequence, for an item that
 * belongs to no project. Same guarantees as a project sequence; no configured
 * prefix means no key.
 */
async function allocateWorkspaceKey(
  tx: DatabaseInterface,
  tenantId: string,
): Promise<{ key: string; keyNumber: number } | null> {
  const lock = usesPostgresDialect(tx) ? ' FOR UPDATE' : '';
  const { rows } = await tx.query(
    `SELECT prefix, sequence FROM work_item_key_settings WHERE tenant_id = ?${lock}`,
    tenantId,
  );
  const prefix = rows[0]?.prefix;
  if (typeof prefix !== 'string' || !prefix) return null;
  const { rows: issued } = await tx.query(
    'SELECT MAX(key_number) AS highest FROM work_items WHERE tenant_id = ? AND key LIKE ?',
    tenantId,
    `${prefix}-%`,
  );
  let next =
    Math.max(Number(rows[0]?.sequence ?? 0), Number(issued[0]?.highest ?? 0)) +
    1;
  for (;;) {
    const { rows: taken } = await tx.query(
      'SELECT id FROM work_items WHERE tenant_id = ? AND key = ?',
      tenantId,
      `${prefix}-${next}`,
    );
    if (taken.length === 0) break;
    next++;
  }
  if (!Number.isSafeInteger(next)) throw new WorkItemKeyConflict();
  await tx.query(
    'UPDATE work_item_key_settings SET sequence = ? WHERE tenant_id = ?',
    next,
    tenantId,
  );
  return { key: `${prefix}-${next}`, keyNumber: next };
}

/**
 * Issue the next key of a project inside the creating transaction. The project
 * row is locked on PostgreSQL; embedded writers are already serialized. The
 * larger of the stored counter and the highest issued number wins, so a stale
 * counter write cannot reissue a number.
 */
async function allocateWorkItemKey(
  tx: DatabaseInterface,
  tenantId: string,
  projectId: string,
): Promise<{ key: string; keyNumber: number } | null> {
  // Creates of one project take turns, but a write that only refers to the
  // project must not wait: a lane move holds the workflow a caller places into.
  const lock = usesPostgresDialect(tx) ? ' FOR NO KEY UPDATE' : '';
  const { rows } = await tx.query(
    `SELECT work_item_key_prefix, work_item_key_sequence FROM projects WHERE id = ? AND tenant_id = ?${lock}`,
    projectId,
    tenantId,
  );
  const prefix = rows[0]?.work_item_key_prefix;
  if (typeof prefix !== 'string' || !prefix) return null;
  const { rows: issued } = await tx.query(
    'SELECT MAX(key_number) AS highest FROM work_items WHERE tenant_id = ? AND project_id = ?',
    tenantId,
    projectId,
  );
  let next =
    Math.max(
      Number(rows[0]?.work_item_key_sequence ?? 0),
      Number(issued[0]?.highest ?? 0),
    ) + 1;
  // A carried-over key of another project can already hold this number.
  for (;;) {
    const { rows: taken } = await tx.query(
      'SELECT id FROM work_items WHERE tenant_id = ? AND key = ?',
      tenantId,
      `${prefix}-${next}`,
    );
    if (taken.length === 0) break;
    next++;
  }
  if (!Number.isSafeInteger(next)) throw new WorkItemKeyConflict();
  await tx.query(
    'UPDATE projects SET work_item_key_sequence = ? WHERE id = ? AND tenant_id = ?',
    next,
    projectId,
    tenantId,
  );
  return { key: `${prefix}-${next}`, keyNumber: next };
}

export function validWorkItemDueDate(value: unknown): value is string {
  if (typeof value !== 'string' || value.length !== 24) return false;
  const date = new Date(value);
  return Number.isFinite(date.getTime()) && date.toISOString() === value;
}

export function validWorkItemPriority(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
}

/** Idempotent creation of a native item. Workflow placement is a separate command. */
export class WorkItemCreateService {
  constructor(private readonly options: WorkItemCreateOptions) {}

  async create(
    caller: WorkItemCaller,
    input: CreateWorkItemInput,
  ): Promise<{ workItemId: string; key?: string | null }> {
    const {
      requestKey,
      title,
      body = '',
      projectId = null,
      priority = 0,
      neededBy = null,
      key,
    } = input;
    if (
      (key !== undefined &&
        (typeof key !== 'string' || !WORK_ITEM_KEY.test(key))) ||
      !boundedString(title, 1024) ||
      typeof body !== 'string' ||
      body.length > 32768 ||
      body.includes('\0') ||
      (projectId !== null && !uuid(projectId)) ||
      !validWorkItemPriority(priority) ||
      (neededBy !== null && !validWorkItemDueDate(neededBy))
    )
      throw new TypeError('Invalid work item content.');
    const db = this.options.db;
    const permit = async (
      tx: DatabaseInterface,
      workItemId: string | null,
      projectId: string | null,
    ) => {
      if (
        (await this.options.authorize({
          caller,
          projectId,
          workItemId,
          db: tx,
        })) !== true
      )
        throw new WorkItemAccessDenied();
      if (projectId) {
        const projects = await ProjectCollection.create({ db: tx });
        if (!(await projects.get({ tenantId: caller.tenantId, id: projectId })))
          throw new WorkItemAccessDenied();
      }
    };
    return inWorkItemTenant(caller, () =>
      applyWorkItemRequest(
        db,
        caller,
        'create',
        requestKey,
        {
          title,
          body,
          projectId,
          priority,
          neededBy,
          ...(key !== undefined && { key }),
        },
        async (tx) => {
          await permit(tx, null, projectId);
          let keyed: { key: string; keyNumber: number | null } | null = null;
          if (key !== undefined) {
            if (
              (await this.options.authorizeExplicitKey?.({
                caller,
                key,
                db: tx,
              })) !== true
            )
              throw new WorkItemAccessDenied();
            const { rows: taken } = await tx.query(
              'SELECT id FROM work_items WHERE tenant_id = ? AND key = ?',
              caller.tenantId,
              key,
            );
            if (taken.length > 0) throw new WorkItemKeyConflict();
            const { rows: owner } = projectId
              ? await tx.query(
                  'SELECT work_item_key_prefix FROM projects WHERE id = ? AND tenant_id = ?',
                  projectId,
                  caller.tenantId,
                )
              : await tx.query(
                  'SELECT prefix AS work_item_key_prefix FROM work_item_key_settings WHERE tenant_id = ?',
                  caller.tenantId,
                );
            const match = WORK_ITEM_KEY.exec(key);
            keyed = {
              key,
              keyNumber:
                match && owner[0]?.work_item_key_prefix === match[1]
                  ? Number(match[2])
                  : null,
            };
          } else if (projectId) {
            keyed = await allocateWorkItemKey(tx, caller.tenantId, projectId);
          } else {
            keyed = await allocateWorkspaceKey(tx, caller.tenantId);
          }
          const items = await WorkItemCollection.create({ db: tx });
          const item = await items
            .create({
              tenantId: caller.tenantId,
              title,
              body,
              ...(projectId && { projectId }),
              priority,
              neededBy: neededBy ? new Date(neededBy) : null,
              ...(keyed && { key: keyed.key, keyNumber: keyed.keyNumber }),
            })
            .catch((error: unknown) => {
              // A concurrent create can take an explicit key between the check and the insert.
              throw keyed && isUniqueViolationError(error)
                ? new WorkItemKeyConflict()
                : error;
            });
          if (!item.id) throw new Error('The new work item was not saved.');
          const events = await WorkItemEventCollection.create({ db: tx });
          await events.create({
            tenantId: caller.tenantId,
            workItemId: item.id,
            version: item.version,
            type: 'created',
            actorId: caller.callerId,
            ...(keyed && { data: JSON.stringify({ key: keyed.key }) }),
          });
          return { workItemId: item.id, key: keyed?.key ?? null };
        },
        async (tx, result) => {
          const items = await WorkItemCollection.create({ db: tx });
          const item = await items.get(
            { tenantId: caller.tenantId, id: result.workItemId },
            { cache: false },
          );
          if (!item) throw new WorkItemAccessDenied();
          await permit(tx, result.workItemId, item.projectId ?? null);
          return { ...result, key: item.key ?? null };
        },
      ),
    );
  }
}
