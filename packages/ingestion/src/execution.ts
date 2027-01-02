import { AsyncLocalStorage } from 'node:async_hooks';
import { createHash, randomUUID } from 'node:crypto';
import { executeAsPrincipal } from '@happyvertical/smrt-agents';
import {
  detectEngine,
  isEmbeddedDatabase,
  ObjectRegistry,
  withEmbeddedWriteTransaction,
} from '@happyvertical/smrt-core';
import type { JobExecutionContext } from '@happyvertical/smrt-jobs';
import { resolvePlaybook } from '@happyvertical/smrt-playbooks';
import type { DatabaseInterface } from '@happyvertical/sql';
import Ajv from 'ajv';
import { describeArgumentRefusal } from './argument-issues.js';
import type {
  IntakeItemDTO,
  ItemDisposition,
  OwnProposalsInput,
  OwnProposalsPage,
} from './dto.js';
import type {
  ActionResult,
  ExecutionAccessInput,
  ExecutionCeiling,
  HandlerContext,
  IntakeExecutionOptions,
  IntakeHandler,
  IntakeValues,
  OperationHandler,
  PlanReview,
  PreviewPlanInput,
  PreviewProposalInput,
  ProposalReview,
  ResolveItemInput,
  ResultReference,
  ReviewInput,
  StartActionInput,
} from './execution-contracts.js';
import {
  type DiscoveryGate,
  discoveryTransaction,
  listReadGate,
  type ResolveSnapshot,
  ResolveSnapshotStaleError,
  type TransactionRunner,
} from './execution-internal.js';
import { storedFailureCapture } from './failure-capture.js';
import {
  type FeedbackActionContext,
  feedbackActionTransaction,
  feedbackDiscoveryContext,
} from './feedback-internal.js';
import { intersect, resolveIntakePolicy } from './policy.js';
import type { FailedAttemptCapture } from './proposal-dto.js';
import { HandlerArgumentsInvalidError } from './proposal-errors.js';
import { redactedCeiling, UNFINISHED_ACTION_STATES } from './redaction.js';
import type { ReviewAction, ReviewPage } from './review-dto.js';
import type { IngestionOptions } from './server.js';

export type * from './execution-contracts.js';
export type { IntakePolicy, IntakePolicyLayer } from './policy.js';
export { resolveIntakePolicy } from './policy.js';

/** Uniform no-disclosure denial (missing, foreign, revoked or inactive).
 * Integrity, validation and database errors are never this type. */
export class IntakeAccessDeniedError extends Error {
  constructor() {
    super('Intake unavailable');
    this.name = 'IntakeAccessDeniedError';
  }
}
class RetentionExpired extends Error {
  constructor(
    readonly itemId: string,
    readonly deadline: number,
  ) {
    super('Intake retention expired');
  }
}
type Row = Record<string, unknown>;
const OWN_SCAN_BATCH = 50;
/** Hidden (unreadable) own rows one call may skip before failing closed. */
const OWN_SCAN_CEILING = 1000;
/** Cursors are row identifiers; reject anything that is not a UUID before SQL. */
const UUID_CURSOR =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
function object(value: unknown): IntakeValues {
  const parsed: unknown = typeof value === 'string' ? JSON.parse(value) : value;
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed))
    throw new Error('Invalid intake binding');
  return parsed as IntakeValues;
}
function canonical(value: unknown): string {
  if (value === null || typeof value === 'boolean' || typeof value === 'string')
    return JSON.stringify(value);
  if (typeof value === 'number' && Number.isFinite(value))
    return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`;
  if (value && typeof value === 'object')
    return `{${Object.keys(value)
      .sort()
      .map((key) => `${JSON.stringify(key)}:${canonical((value as Row)[key])}`)
      .join(',')}}`;
  throw new Error('Invalid intake binding');
}
export function intakeBindingDigest(value: unknown): string {
  return createHash('sha256').update(canonical(value)).digest('hex');
}
function id(value: unknown): asserts value is string {
  if (typeof value !== 'string' || !value || value.length > 512)
    throw new Error('Invalid intake identifier');
}
function strings(value: unknown): string[] {
  if (
    !Array.isArray(value) ||
    value.some((entry) => typeof entry !== 'string' || !entry)
  )
    throw new Error('Invalid captured authority');
  return value;
}
function time(value: unknown): number {
  return new Date(value as string).getTime();
}
interface Binding {
  handlerId: string;
  handlerVersion: string;
  operation: OperationHandler['operation'];
  capability: OperationHandler['capability'];
  args: IntakeValues;
  display: IntakeValues;
  targetPreconditions: Array<{ model: string; id: string; revision: string }>;
  dependencies: Record<string, ResultReference>;
  evidence: Array<{ id: string; hash: string }>;
  policyVersions: string[];
  plan?: {
    key: string;
    revision: number;
    digest: string;
    display: IntakeValues;
  };
}
/** One global order for per-item retention writes, so they cannot deadlock (#4651). */
function byItem([a]: [string, number], [b]: [string, number]): number {
  return a < b ? -1 : a > b ? 1 : 0;
}
interface Bound {
  item: Row;
  action: Row;
  proposal: Row;
  binding: Binding;
  handler: OperationHandler;
}
/** Server-only authoritative review/apply. Construct only from authenticated host options. */
export class IntakeExecutionService {
  private readonly retentionIntents = new AsyncLocalStorage<
    Map<string, number>
  >();
  private readonly db: DatabaseInterface;
  private readonly config: IntakeExecutionOptions;
  private readonly scope;
  private readonly ajv = new Ajv({
    strict: true,
    allErrors: false,
    validateFormats: false,
  });
  constructor(
    private readonly options: IngestionOptions,
    config: IntakeExecutionOptions,
  ) {
    this.db = options.db;
    this.config = config;
    this.scope = Object.freeze({ ...options.scope });
    const engine = detectEngine(
      this.db.url ?? '',
      (this.db as DatabaseInterface & { type?: string }).type,
    );
    if (!['sqlite', 'postgres'].includes(engine) || !this.db.transaction)
      throw new Error('Ingestion execution requires SQLite or PostgreSQL');
    if (
      new Set(
        config.handlers.map((handler) => `${handler.id}@${handler.version}`),
      ).size !== config.handlers.length
    )
      throw new Error('Duplicate intake handler');
  }
  private now(): Date {
    return this.options.now?.() ?? new Date();
  }
  private async tx<T>(work: (db: DatabaseInterface) => Promise<T>): Promise<T> {
    return this.withRetention(() =>
      withEmbeddedWriteTransaction(this.db, isEmbeddedDatabase(this.db), work),
    );
  }
  private async withRetention<T>(work: () => Promise<T>): Promise<T> {
    // Authorized privacy ceilings survive business rollback, including savepoints.
    // Keep intents local to this async transaction; concurrent calls cannot share them.
    const intents = new Map<string, number>();
    try {
      return await this.retentionIntents.run(intents, work);
    } catch (error) {
      // Early expired apply has already authorized/locked the item, but has
      // not entered policy access. Its redaction must survive rollback too.
      if (error instanceof RetentionExpired)
        intents.set(
          error.itemId,
          Math.min(intents.get(error.itemId) ?? Infinity, error.deadline),
        );
      if (intents.size)
        await withEmbeddedWriteTransaction(
          this.db,
          isEmbeddedDatabase(this.db),
          async (db) => {
            for (const [itemId, deadline] of [...intents].sort(byItem)) {
              await this.restoreRetention(db, itemId, deadline);
            }
          },
        );
      throw error;
    }
  }
  private async restoreRetention(
    db: DatabaseInterface,
    itemId: string,
    deadline: number,
  ): Promise<Row> {
    // This intent was already authorized. Do not acquire another content-read
    // grant after rollback: a revoked actor must not undo a privacy maximum.
    const expiry = new Date(deadline).toISOString();
    // Write only a row that is actually wider than the intent: a restore that
    // changes nothing takes no row lock, so a read that visited feedback
    // source items does not lock each of them at its end (#4651).
    const narrowed = await db.query(
      'UPDATE intake_items SET expires_at=? WHERE id=? AND tenant_id=? AND confidential_scope_id=? AND expires_at>? RETURNING id,expires_at,visibility',
      expiry,
      itemId,
      this.scope.tenantId,
      this.scope.confidentialScopeId,
      expiry,
    );
    const item =
      narrowed.rows[0] ??
      (
        await db.query(
          'SELECT id,expires_at,visibility FROM intake_items WHERE id=? AND tenant_id=? AND confidential_scope_id=?',
          itemId,
          this.scope.tenantId,
          this.scope.confidentialScopeId,
        )
      ).rows[0];
    if (!item) throw new IntakeAccessDeniedError();
    if (!this.retained(item)) await this.redactExecution(db, item);
    return item;
  }
  private async redactExecution(
    db: DatabaseInterface,
    item: Row,
  ): Promise<void> {
    for (const table of [
      'intake_actions',
      'intake_proposals',
      'intake_review_decisions',
      'intake_executions',
      'intake_plans',
      'intake_feedback',
      'intake_dispositions',
    ])
      await db.query(
        `UPDATE ${table} SET data='{}' WHERE item_id=? AND tenant_id=? AND confidential_scope_id=?`,
        item.id,
        this.scope.tenantId,
        this.scope.confidentialScopeId,
      );
  }
  private async narrowRetention(
    db: DatabaseInterface,
    item: Row,
    deadline: number,
    /**
     * False on a shared feedback read (#4651): the row is read without the
     * item lock, and only a write that actually narrows touches it, guarded
     * so it can never widen a deadline a concurrent writer narrowed further.
     */
    exclusive = true,
  ): Promise<void> {
    const current = await this.item(db, String(item.id), exclusive, true);
    const effective = Math.min(time(current.expires_at), deadline);
    if (!Number.isFinite(effective))
      throw new Error('Invalid retention deadline');
    let stored = current;
    if (effective < time(current.expires_at)) {
      const expiry = new Date(effective).toISOString();
      await db.query(
        `UPDATE intake_items SET expires_at=? WHERE id=? AND tenant_id=? AND confidential_scope_id=?${exclusive ? '' : ' AND expires_at>?'}`,
        expiry,
        item.id,
        this.scope.tenantId,
        this.scope.confidentialScopeId,
        ...(exclusive ? [] : [expiry]),
      );
      if (!exclusive)
        stored = await this.item(db, String(item.id), false, true);
    }
    item.expires_at = new Date(
      Math.min(effective, time(stored.expires_at)),
    ).toISOString();
    item.visibility = stored.visibility;
    if (!this.retained(item)) await this.redactExecution(db, item);
  }

  private async rows(
    db: DatabaseInterface,
    table: string,
    where = '',
    params: unknown[] = [],
  ): Promise<Row[]> {
    return (
      await db.query(
        `SELECT * FROM ${table} WHERE tenant_id=? AND confidential_scope_id=?${where ? ` AND ${where}` : ''}`,
        this.scope.tenantId,
        this.scope.confidentialScopeId,
        ...params,
      )
    ).rows as Row[];
  }
  private async insert(
    db: DatabaseInterface,
    table: string,
    values: Row,
  ): Promise<Row> {
    const row = {
      id: randomUUID(),
      slug: randomUUID(),
      context: '',
      created_at: this.now().toISOString(),
      updated_at: this.now().toISOString(),
      tenant_id: this.scope.tenantId,
      confidential_scope_id: this.scope.confidentialScopeId,
      ...values,
    };
    return (
      await db.query(
        `INSERT INTO ${table} (${Object.keys(row).join(',')}) VALUES (${Object.keys(
          row,
        )
          .map(() => '?')
          .join(',')}) RETURNING *`,
        ...Object.values(row),
      )
    ).rows[0] as Row;
  }
  private async item(
    db: DatabaseInterface,
    itemId: string,
    lock = false,
    expired = false,
  ): Promise<Row> {
    if (lock)
      await db.query(
        'UPDATE intake_items SET analysis_revision=analysis_revision WHERE id=? AND tenant_id=? AND confidential_scope_id=?',
        itemId,
        this.scope.tenantId,
        this.scope.confidentialScopeId,
      );
    const [item] = await this.rows(db, 'intake_items', 'id=?', [itemId]);
    if (
      !item ||
      !(await this.options.authorize({
        scope: this.scope,
        operation: 'read',
        capturedCeiling: object(object(item.data).capturedCeiling),
        db,
      }))
    )
      throw new IntakeAccessDeniedError();
    if (
      !expired &&
      (item.visibility !== 'active' ||
        time(item.expires_at) <= this.now().getTime() ||
        item.cancelled)
    )
      throw new IntakeAccessDeniedError();
    return item;
  }
  private ceiling(item: Row): ExecutionCeiling {
    const value = object(object(object(item.data).capturedCeiling).execution);
    id(value.principalId);
    return {
      principalId: value.principalId,
      permissions: strings(value.permissions),
      handlers: strings(value.handlers),
      operations: strings(value.operations),
    };
  }
  private handler(handlerId: string, version: string): IntakeHandler {
    const found = this.config.handlers.find(
      (h) => h.id === handlerId && h.version === version,
    );
    if (!found || !handlerId.includes(':') || !version)
      throw new Error('Handler unavailable');
    return found;
  }
  private operation(handler: IntakeHandler): OperationHandler {
    if (!('execution' in handler) || !('model' in handler.operation))
      throw new Error('Single operation required');
    const registered = ObjectRegistry.getClassByQualifiedName(
      handler.operation.model,
    );
    if (
      !registered ||
      !registered.collection ||
      (!['create', 'get', 'list', 'update', 'delete'].includes(
        handler.operation.action,
      ) &&
        !registered.methods.has(handler.operation.action)) ||
      !handler.operation.version ||
      !['read', 'write', 'destructive'].includes(
        handler.capability.effect ?? '',
      ) ||
      typeof handler.capability.idempotent !== 'boolean' ||
      typeof handler.capability.openWorld !== 'boolean'
    )
      throw new Error('Undeclared capability');
    return handler;
  }
  /**
   * `arguments` marks arguments being previewed (operation preview, which
   * also carries corrections, reviewer-started actions and plan preview):
   * only their schema refusal is the correctable
   * `HandlerArgumentsInvalidError`, with value-free field `issues`. Apply-time and
   * external-send revalidation and result-schema checks keep the plain error.
   */
  private validate(
    schema: IntakeValues,
    value: IntakeValues,
    limit: number,
    arguments_ = false,
  ): void {
    if (
      Buffer.byteLength(canonical(value)) > limit ||
      schema.type !== 'object' ||
      schema.additionalProperties !== false
    )
      throw new Error('Invalid handler payload');
    if (!this.ajv.compile(schema)(value))
      throw arguments_
        ? new HandlerArgumentsInvalidError(
            'Invalid handler payload',
            describeArgumentRefusal(schema, value),
          )
        : new Error('Invalid handler payload');
  }
  /**
   * The read-only half of `access`: current host authority, policy and
   * ceiling allowlists and the retention deadline they imply. It writes
   * nothing, so a listing may call it per (item, handler) without opening a
   * transaction per row.
   */
  private async authority(
    db: DatabaseInterface,
    item: Row,
    handler: IntakeHandler,
    operation: ExecutionAccessInput['operation'],
    onHostError?: (error: unknown) => void,
  ) {
    const ceiling = this.ceiling(item);
    let current: Awaited<ReturnType<IntakeExecutionOptions['authorize']>>;
    try {
      current = await this.config.authorize({
        db,
        scope: this.scope,
        itemId: String(item.id),
        capturedCeiling: ceiling,
        operation,
        handlerId: handler.id,
      });
    } catch (error) {
      // Callers that turn refusals into "not readable" must still tell a
      // failing host apart from a refusing one.
      onHostError?.(error);
      throw error;
    }
    if (
      !current.allowed ||
      current.mutationBoundary !== 'serialized' ||
      current.principalId !== ceiling.principalId
    )
      throw new IntakeAccessDeniedError();
    const policy = resolveIntakePolicy(current.policy);
    const operationKey =
      'model' in handler.operation
        ? `${handler.operation.model}:${handler.operation.action}@${handler.operation.version}`
        : handler.operation.playbookKey;
    if (
      !policy.enabled ||
      !policy.handlers.includes(handler.id) ||
      !ceiling.handlers.includes(handler.id) ||
      !policy.operations.includes(operationKey) ||
      !ceiling.operations.includes(operationKey) ||
      !policy.access.includes(this.scope.confidentialScopeId)
    )
      throw new IntakeAccessDeniedError();
    if (
      operation === 'review' &&
      (!current.reviewer || !policy.reviewers.includes(this.scope.actorId))
    )
      throw new IntakeAccessDeniedError();
    // Submitter decisions need the server-recorded receipt actor, a live host
    // grant and the application policy opt-in; source metadata supplies none.
    // The effect runs as the captured principal, so a self-decision is only a
    // decision by that principal: a bot or service principal needs a reviewer.
    if (
      operation === 'review_own' &&
      (current.submitter !== true ||
        !policy.submitterReview ||
        item.submitter_id !== this.scope.actorId ||
        ceiling.principalId !== this.scope.actorId)
    )
      throw new IntakeAccessDeniedError();
    const deadline = Math.min(
      time(item.expires_at),
      time(item.created_at) + policy.retentionMs,
    );
    return { current, ceiling, policy, deadline };
  }
  private async access(
    db: DatabaseInterface,
    item: Row,
    handler: IntakeHandler,
    operation: ExecutionAccessInput['operation'],
    /** False on a shared feedback read: see `narrowRetention` (#4651). */
    exclusive = true,
  ) {
    const { current, ceiling, policy, deadline } = await this.authority(
      db,
      item,
      handler,
      operation,
    );
    const enforce = async (executor: DatabaseInterface) => {
      const intents = this.retentionIntents.getStore();
      const itemId = String(item.id);
      intents?.set(itemId, Math.min(intents.get(itemId) ?? Infinity, deadline));
      await this.narrowRetention(executor, item, deadline, exclusive);
    };
    if (db === this.db) await this.tx(enforce);
    else await enforce(db);
    if (
      !this.retained(item) &&
      operation !== 'read' &&
      operation !== 'reconcile'
    )
      throw new RetentionExpired(String(item.id), deadline);
    const context: HandlerContext = {
      db,
      scope: this.scope,
      itemId: String(item.id),
      analysisRevision: Number(item.analysis_revision),
      policy,
      assertTarget: async (model, targetId, revision) => {
        await this.config.assertTarget({
          db,
          scope: this.scope,
          itemId: String(item.id),
          analysisRevision: Number(item.analysis_revision),
          model,
          id: targetId,
          ...(revision === undefined ? {} : { revision }),
        });
      },
    };
    return {
      current,
      ceiling,
      policy,
      context,
      permissions: intersect(strings(current.permissions), ceiling.permissions),
    };
  }
  private async principal<T>(
    db: DatabaseInterface,
    item: Row,
    handler: OperationHandler,
    operation: 'execute' | 'reconcile' | 'preview',
    work: (context: HandlerContext) => Promise<T>,
    exclusive = true,
  ): Promise<T> {
    const access = await this.access(db, item, handler, operation, exclusive);
    const registered = ObjectRegistry.getClassByQualifiedName(
      handler.operation.model,
    )!;
    const tool = `${registered.collection}.${handler.operation.action}`;
    return executeAsPrincipal(
      {
        db,
        principal: {
          runAsUserId: access.ceiling.principalId,
          tenantId: this.scope.tenantId,
          allowedTools: [tool],
        },
        permissions: access.permissions,
        postgresRls: false,
        onBehalfOfUserId: this.scope.actorId,
        action:
          operation === 'preview' ? 'ingestion.discovery' : 'ingestion.execute',
        auditMetadata: { itemId: item.id, handler: handler.id },
        audit: async () => {},
      },
      async (run) => {
        run.assertToolAllowed(tool);
        await run.assertOperation(
          registered.collection!,
          handler.operation.action,
          { db },
        );
        return work({ ...access.context, principal: run });
      },
    );
  }
  /** Current discovery authority. Trusted callbacks use context.db for bounded reads. */
  async withDiscoveryContext<T>(
    itemId: string,
    handlerId: string,
    handlerVersion: string,
    work: (context: HandlerContext) => Promise<T>,
  ): Promise<T> {
    return this.tx((db) =>
      this.discoveryContext(db, itemId, handlerId, handlerVersion, work),
    );
  }
  /** Keep retention restoration outside the supplied foundation transaction. */
  [discoveryTransaction]<T>(
    run: TransactionRunner<T>,
    itemId: string,
    work: (db: DatabaseInterface, authorize: DiscoveryGate) => Promise<T>,
    requireReview = false,
  ): Promise<T> {
    return this.withRetention(() =>
      run(async (db) => {
        const authorize: DiscoveryGate = (
          handlerId,
          handlerVersion,
          callback,
        ) =>
          this.discoveryContext(
            db,
            itemId,
            handlerId,
            handlerVersion,
            (context) =>
              callback(context, (model, id) =>
                this.config.assertTarget({
                  db,
                  scope: this.scope,
                  itemId,
                  analysisRevision: context.analysisRevision,
                  model,
                  id,
                }),
              ),
            requireReview,
          );
        const result = await work(db, authorize);
        // A foundation retry must retain the narrowest authorized privacy ceiling.
        for (const [retainedItemId, deadline] of [
          ...(this.retentionIntents.getStore() ?? []),
        ].sort(byItem)) {
          const item = await this.restoreRetention(
            db,
            retainedItemId,
            deadline,
          );
          if (!this.retained(item))
            throw new RetentionExpired(retainedItemId, deadline);
        }
        return result;
      }),
    );
  }
  private async discoveryContext<T>(
    db: DatabaseInterface,
    itemId: string,
    handlerId: string,
    handlerVersion: string,
    work: (context: HandlerContext) => Promise<T>,
    requireReview = false,
    revalidate?: (context: HandlerContext) => Promise<void>,
    /**
     * False on a shared feedback read (#4651): the item is read without its
     * exclusive lock, so reads that visit many feedback source items cannot
     * deadlock one another; the gate is still evaluated before and after.
     */
    exclusive = true,
  ): Promise<T> {
    const review = async () => {
      const item = await this.item(db, itemId, exclusive);
      await this.access(
        db,
        item,
        this.handler(handlerId, handlerVersion),
        'review',
        exclusive,
      );
    };
    const authorize = async <R>(
      callback: (context: HandlerContext) => Promise<R>,
    ) => {
      const item = await this.item(db, itemId, exclusive);
      const handler = this.handler(handlerId, handlerVersion);
      if ('execution' in handler)
        return this.principal(
          db,
          item,
          this.operation(handler),
          'preview',
          callback,
          exclusive,
        );
      const { context } = await this.access(
        db,
        item,
        handler,
        'preview',
        exclusive,
      );
      const resolved = await resolvePlaybook(handler.operation.playbookKey, {
        db,
        tenantId: this.scope.tenantId,
        plane: 'server',
        classifier: ({ model, action }) => {
          const found = this.config.handlers.find(
            (entry) =>
              'execution' in entry &&
              entry.operation.model === model &&
              entry.operation.action === action,
          );
          return found && 'execution' in found ? found.capability : undefined;
        },
      });
      if (
        !resolved.ok ||
        intakeBindingDigest(resolved.plan) !==
          handler.operation.definitionHash ||
        resolved.plan.steps.some(
          (step) =>
            step.step.kind !== 'operation' || !step.classificationDeclared,
        )
      )
        throw new Error('Playbook unavailable');
      for (const entry of resolved.plan.steps) {
        const operation = entry.step;
        if (operation.kind !== 'operation')
          throw new Error('Playbook unavailable');
        const found = this.config.handlers.find(
          (candidate) =>
            'execution' in candidate &&
            candidate.operation.model === operation.model &&
            candidate.operation.action === operation.action,
        );
        if (!found) throw new Error('Handler unavailable');
        await this.principal(
          db,
          item,
          this.operation(found),
          'preview',
          async () => {},
          exclusive,
        );
      }
      return callback(context);
    };
    if (requireReview) await review();
    const result = await authorize(work);
    // A long database callback may cross retention or a current-grant boundary.
    await authorize(revalidate ?? (async () => {}));
    if (requireReview) await review();
    return result;
  }

  private async bound(
    db: DatabaseInterface,
    actionId: string,
    lock = false,
    expired = false,
    proposalId?: string,
  ): Promise<Bound> {
    const [found] = await this.rows(db, 'intake_actions', 'id=?', [actionId]);
    if (!found) throw new IntakeAccessDeniedError();
    const item = await this.item(db, String(found.item_id), lock, expired);
    const [action] = await this.rows(db, 'intake_actions', 'id=?', [actionId]);
    const [proposal] = await this.rows(
      db,
      'intake_proposals',
      proposalId ? 'action_id=? AND id=?' : 'action_id=? AND revision=?',
      [actionId, proposalId ?? action.proposal_revision],
    );
    if (!proposal) throw new Error('Proposal unavailable');
    const binding = object(object(proposal.data).binding) as unknown as Binding;
    const handler = this.operation(
      this.handler(binding.handlerId, binding.handlerVersion),
    );
    if (
      canonical(handler.operation) !== canonical(binding.operation) ||
      canonical(handler.capability) !== canonical(binding.capability)
    )
      throw new Error('Handler version drift');
    return { item, action, proposal, binding, handler };
  }
  /**
   * Read authority for one handler binding of a listed item, read-only. It
   * applies the handler checks `listReviews` applies before projecting an
   * action: the bound handler must resolve to a single operation whose
   * operation and capability still match the saved binding (no version
   * drift), and the execution read gate (host authority, policy and ceiling
   * handler/operation allowlists, `policy.access`, principal) must pass, but
   * without the retention write; an item past the deadline `access` would
   * narrow to is not listable, and neither is a cancelled item, which
   * `listReviews` refuses once it binds an action. Per-action target,
   * evidence and plan gates are not evaluated here; `load` still enforces
   * them. A refusal or any other failed check answers false and the list
   * discloses nothing about why; a host `authorize` that throws propagates,
   * as it does from `load`, so the page is rejected. Package-internal:
   * reachable only through a symbol the service holds,
   * so callers cannot hand it an unscoped row.
   */
  async [listReadGate](
    item: Row,
    binding: {
      handlerId: string;
      handlerVersion: string;
      operation: unknown;
      capability: unknown;
    },
  ): Promise<boolean> {
    let hostFailure: { error: unknown } | undefined;
    try {
      if (item.cancelled) return false;
      const handler = this.operation(
        this.handler(binding.handlerId, binding.handlerVersion),
      );
      if (
        canonical(handler.operation) !== canonical(binding.operation) ||
        canonical(handler.capability) !== canonical(binding.capability)
      )
        return false;
      const { deadline } = await this.authority(
        this.db,
        item,
        handler,
        'read',
        (error) => {
          hostFailure = { error };
        },
      );
      return deadline > this.now().getTime();
    } catch {
      if (hostFailure) throw hostFailure.error;
      return false;
    }
  }
  private review(bound: Bound): ProposalReview {
    return {
      actionId: String(bound.action.id),
      proposalId: String(bound.proposal.id),
      revision: Number(bound.proposal.revision),
      reviewVersion: Number(bound.action.review_version),
      bindingHash: String(bound.proposal.binding_hash),
      display: bound.binding.plan
        ? { step: bound.binding.display, plan: bound.binding.plan.display }
        : bound.binding.display,
      state: String(bound.action.state),
    };
  }
  /** Same-executor current review/evidence/target gate for the owning feedback ledger. */
  /** Join an existing owning transaction; its outer boundary restores retention after rollback. */
  [feedbackDiscoveryContext]<T>(
    db: DatabaseInterface | undefined,
    itemId: string,
    handlerId: string,
    handlerVersion: string,
    work: (context: HandlerContext) => Promise<T>,
    revalidate?: (context: HandlerContext) => Promise<void>,
    /** False for a feedback read: no exclusive item lock (#4651). */
    exclusive = true,
  ): Promise<T> {
    const run = (executor: DatabaseInterface) =>
      this.discoveryContext(
        executor,
        itemId,
        handlerId,
        handlerVersion,
        work,
        false,
        revalidate,
        exclusive,
      );
    return db ? run(db) : this.tx(run);
  }
  [feedbackActionTransaction]<T>(
    actionId: string,
    reviewer: boolean,
    work: (value: FeedbackActionContext) => Promise<T>,
    executor?: DatabaseInterface,
    requiredProviders?: string[],
    proposalId?: string,
    /**
     * Compare target revisions (default). A lineage re-check of a reviewer
     * routing choice passes false: its meaning is the handler choice, so later
     * writes to the target only need the target to remain accessible.
     */
    targetRevisions = true,
    /**
     * False when the work only reads an example (#4651). A read must not take
     * the exclusive lock on the source item: retrieval visits many source
     * items, in an order that differs per read, and held them to the end of
     * the reading transaction, so parallel reads deadlocked on PostgreSQL.
     * Unlocked, the binding is loaded before and after the work and both
     * loads must agree, including the source item's analysis revision.
     */
    exclusive = true,
  ): Promise<T> {
    const operation = async (db: DatabaseInterface) => {
      const load = async () => {
        const bound = await this.bound(
          db,
          actionId,
          exclusive,
          false,
          proposalId,
        );
        const { context, permissions } = await this.access(
          db,
          bound.item,
          bound.handler,
          reviewer ? 'review' : 'read',
          exclusive,
        );
        if (
          requiredProviders?.some(
            (provider) => !context.policy.providers.includes(provider),
          )
        )
          throw new Error('Feedback source provider unavailable');
        await this.verifyEvidence(db, bound);
        for (const target of bound.binding.targetPreconditions)
          await context.assertTarget(
            target.model,
            target.id,
            bound.action.state === 'succeeded' || !targetRevisions
              ? undefined
              : target.revision,
          );
        if (bound.binding.plan) {
          const plans = await this.rows(
            db,
            'intake_plans',
            'item_id=? AND plan_key=?',
            [bound.item.id, bound.binding.plan.key],
          );
          const plan = plans.sort(
            (a, b) => Number(b.revision) - Number(a.revision),
          )[0];
          if (!plan || plan.digest !== bound.binding.plan.digest)
            throw new Error('Plan superseded');
          const data = object(plan.data);
          await this.discoveryContext(
            db,
            String(bound.item.id),
            String(data.handlerId),
            String(data.handlerVersion),
            async (parent) => {
              for (const target of object(data.preview)
                .targetPreconditions as Binding['targetPreconditions'])
                await parent.assertTarget(
                  target.model,
                  target.id,
                  bound.action.state === 'succeeded'
                    ? undefined
                    : target.revision,
                );
            },
            reviewer,
            undefined,
            exclusive,
          );
        }
        const [analysis] = await this.rows(db, 'intake_analyses', 'id=?', [
          bound.proposal.analysis_id,
        ]);
        const [attempt] = await this.rows(
          db,
          'intake_analysis_attempts',
          'id=?',
          [bound.proposal.analysis_attempt_id],
        );
        if (!analysis || !attempt || analysis.current_attempt_id !== attempt.id)
          throw new Error('Stale feedback source');
        const data = object(attempt.data);
        const result = {
          status: data.status,
          provider: data.provider,
          model: data.model,
          version: data.version,
          output: data.output,
          usage: data.usage,
          ...(Object.hasOwn(data, 'error') ? { error: data.error } : {}),
          ...(Object.hasOwn(data, 'confidence')
            ? { confidence: data.confidence }
            : {}),
        };
        if (intakeBindingDigest(result) !== attempt.output_digest)
          throw new Error('Analysis output integrity');
        const input = object(analysis.data);
        if (
          intakeBindingDigest({
            inputs: input.inputs,
            configuration: input.configuration,
          }) !== analysis.input_digest
        )
          throw new Error('Analysis input integrity');
        if (!this.retained(bound.item)) throw new Error('Feedback unavailable');
        const resolved = !!(await this.disposition(db, String(bound.item.id)));
        const state = String(bound.action.state);
        const settled =
          !resolved &&
          (['executing', 'succeeded'].includes(state) ||
            (state === 'authorized' &&
              (await this.approvalLive(db, bound.action))));
        const origin = object(bound.action.data).origin;
        return {
          db,
          context,
          permissions,
          origin: typeof origin === 'string' ? origin : '',
          settled,
          review: this.review(bound),
          itemId: String(bound.item.id),
          attemptId: String(attempt.id),
          args: structuredClone(bound.binding.args),
          analysis: input,
          result,
          handlerId: bound.handler.id,
          handlerVersion: bound.handler.version,
        };
      };
      const before = await load();
      const result = await work(before);
      const after = await load();
      if (
        intakeBindingDigest(before.review) !==
          intakeBindingDigest(after.review) ||
        (!exclusive &&
          before.context.analysisRevision !== after.context.analysisRevision)
      )
        throw new Error('Feedback binding changed');
      if (
        after.permissions.some(
          (permission) => !before.permissions.includes(permission),
        )
      )
        throw new Error('Feedback cannot widen permissions');
      const prior = before.context.policy,
        next = after.context.policy;
      for (const key of [
        'handlers',
        'operations',
        'reviewers',
        'providers',
        'access',
        'automaticHandlers',
      ] as const)
        if (next[key].some((value) => !prior[key].includes(value)))
          throw new Error('Feedback cannot widen policy');
      for (const key of [
        'maxAttempts',
        'maxSteps',
        'maxBytes',
        'approvalMs',
        'leaseMs',
        'retentionMs',
      ] as const)
        if (next[key] > prior[key])
          throw new Error('Feedback cannot widen policy');
      if (
        (prior.requireReview && !next.requireReview) ||
        next.minimumCertainty < prior.minimumCertainty ||
        (!prior.consequentialAutomation && next.consequentialAutomation) ||
        (!prior.submitterReview && next.submitterReview)
      )
        throw new Error('Feedback cannot widen policy');
      return result;
    };
    return executor ? operation(executor) : this.tx(operation);
  }
  private async feedbackLineage(
    db: DatabaseInterface,
    bound: Bound,
  ): Promise<void> {
    const [attempt] = await this.rows(db, 'intake_analysis_attempts', 'id=?', [
      bound.proposal.analysis_attempt_id,
    ]);
    if (!attempt) throw new Error('Analysis unavailable');
    const output = object(object(attempt.data).output);
    if (!output.proposals) return;
    const generation = object(output.proposals);
    const feedback = object(generation.provenance).feedback;
    if (!feedback) return;
    const references = object(object(feedback).selection).examples;
    if (!Array.isArray(references))
      throw new Error('Feedback lineage unavailable');
    // An empty selection carries no learned source authority. Optional capture
    // denial or a changed memory budget must not block an ordinary action.
    if (references.length === 0) return;
    if (!this.options.feedback)
      throw new Error('Feedback configuration unavailable');
    // Do not call public action readers from this gate. The internal loader
    // stays ungated; one feedback owner bounds recursive example lineage.
    const { IntakeFeedbackService } = await import('./feedback.js');
    await new IntakeFeedbackService(this.options, this).assertActionLineage(
      String(bound.action.id),
      db,
      String(bound.proposal.id),
    );
  }
  async getAction(actionId: string): Promise<ProposalReview> {
    return this.tx(async (db) => {
      const [action] = await this.rows(db, 'intake_actions', 'id=?', [
        actionId,
      ]);
      if (!action) throw new IntakeAccessDeniedError();
      const item = await this.item(db, String(action.item_id), true, true);
      const expiredReview = async (): Promise<ProposalReview> => {
        await this.redactExecution(db, item);
        const [proposal] = await this.rows(
          db,
          'intake_proposals',
          'action_id=? AND revision=?',
          [actionId, action.proposal_revision],
        );
        if (!proposal) throw new Error('Proposal unavailable');
        return {
          actionId,
          proposalId: String(proposal.id),
          revision: Number(proposal.revision),
          reviewVersion: Number(action.review_version),
          bindingHash: String(proposal.binding_hash),
          display: {},
          state: 'expired',
        };
      };
      if (!this.retained(item)) return expiredReview();
      const bound = await this.bound(db, actionId);
      await this.access(db, bound.item, bound.handler, 'read');
      if (!this.retained(bound.item)) return expiredReview();
      try {
        await this.feedbackLineage(db, bound);
      } catch (error) {
        if (bound.action.state !== 'succeeded') throw error;
        await this.successful(db, bound.action, bound.item);
        return { ...this.review(bound), display: {} };
      }
      return this.review(bound);
    });
  }
  /** Bounded reload discovery. The cursor is an opaque action ID, never authority. */
  async listReviews(
    itemId: string,
    input: { cursor?: string; limit?: number } = {},
  ): Promise<ReviewPage> {
    const limit = input.limit ?? 20;
    if (
      !Number.isSafeInteger(limit) ||
      limit < 1 ||
      limit > 50 ||
      (input.cursor !== undefined && !UUID_CURSOR.test(input.cursor))
    )
      throw new Error('Invalid review page');
    return this.tx(async (db) => {
      const item = await this.item(db, itemId, true, true);
      const rows = (
        await db.query(
          `SELECT * FROM intake_actions WHERE tenant_id=? AND confidential_scope_id=? AND item_id=?${input.cursor ? ' AND id>?' : ''} ORDER BY id LIMIT ?`,
          this.scope.tenantId,
          this.scope.confidentialScopeId,
          itemId,
          ...(input.cursor ? [input.cursor] : []),
          limit + 1,
        )
      ).rows;
      const actions: ReviewAction[] = [];
      let generationStale = false;
      for (const action of rows.slice(0, limit)) {
        const [proposal] = await this.rows(
          db,
          'intake_proposals',
          'action_id=? AND revision=?',
          [action.id, action.proposal_revision],
        );
        if (!proposal) {
          actions.push({
            review: {
              actionId: String(action.id),
              proposalId: '',
              revision: Number(action.proposal_revision),
              reviewVersion: Number(action.review_version),
              bindingHash: '',
              display: {},
              state: this.retained(item) ? 'proposed' : 'expired',
            },
          });
          continue;
        }
        const tombstone = (state: string): ReviewAction => ({
          review: {
            actionId: String(action.id),
            proposalId: String(proposal.id),
            revision: Number(proposal.revision),
            reviewVersion: Number(action.review_version),
            bindingHash: String(proposal.binding_hash),
            display: {},
            state,
          },
        });
        if (!this.retained(item)) {
          actions.push(tombstone('expired'));
          continue;
        }
        const bound = await this.bound(db, String(action.id));
        await this.access(db, bound.item, bound.handler, 'read');
        item.expires_at = bound.item.expires_at;
        if (!this.retained(bound.item)) {
          actions.push(tombstone('expired'));
          continue;
        }
        let stale = false;
        let recoveryAttemptId: string | undefined;
        const authorizeTargets = async (
          targets: Array<{ model: string; id: string; revision: string }>,
        ) => {
          for (const target of targets) {
            // Read authority is current. Historical execution preconditions are
            // freshness fences, not a reason to hide an authorized result/page.
            const current = await this.config.assertTarget({
              db,
              scope: this.scope,
              itemId,
              analysisRevision: Number(bound.item.analysis_revision),
              model: target.model,
              id: target.id,
            });
            if (current.revision !== target.revision) {
              generationStale = true;
              if (bound.action.state !== 'succeeded') stale = true;
            }
          }
        };
        await authorizeTargets(bound.binding.targetPreconditions);
        if (!this.retained(bound.item)) {
          actions.push(tombstone('expired'));
          continue;
        }
        if (bound.action.state !== 'succeeded') {
          const [analysis] = await this.rows(db, 'intake_analyses', 'id=?', [
            proposal.analysis_id,
          ]);
          if (
            !analysis ||
            Number(analysis.revision) !== Number(item.analysis_revision)
          )
            stale = true;
          else {
            await this.verifyEvidence(db, bound);
            const [attempt] = await this.rows(
              db,
              'intake_analysis_attempts',
              'id=? AND analysis_id=?',
              [proposal.analysis_attempt_id, analysis.id],
            );
            if (
              attempt &&
              ['completed', 'partial'].includes(String(attempt.state)) &&
              String(analysis.current_attempt_id) === String(attempt.id)
            )
              recoveryAttemptId = String(attempt.id);
          }
        }
        const origin = object(action.data).origin;
        const entry: ReviewAction = {
          review: this.review(bound),
          args: structuredClone(bound.binding.args),
          handlerId: bound.handler.id,
          handlerVersion: bound.handler.version,
          attemptId: String(proposal.analysis_attempt_id),
          ...(typeof origin === 'string' && origin ? { origin } : {}),
          dependencies: structuredClone(bound.binding.dependencies),
        };
        if (action.state === 'succeeded')
          entry.result = await this.successful(db, action, item);
        if (bound.binding.plan) {
          const [plan] = await this.rows(
            db,
            'intake_plans',
            bound.action.state === 'succeeded'
              ? 'item_id=? AND plan_key=? AND revision=?'
              : 'item_id=? AND plan_key=? ORDER BY revision DESC LIMIT 1',
            bound.action.state === 'succeeded'
              ? [itemId, bound.binding.plan.key, bound.binding.plan.revision]
              : [itemId, bound.binding.plan.key],
          );
          if (!plan) throw new Error('Plan unavailable');
          if (
            bound.action.state !== 'succeeded' &&
            Number(plan.revision) !== bound.binding.plan.revision
          )
            stale = true;
          const planData = object(plan.data);
          const parent = this.handler(
            String(planData.handlerId),
            String(planData.handlerVersion),
          );
          const parentPreview = object(planData.preview);
          await this.discoveryContext(
            db,
            itemId,
            parent.id,
            parent.version,
            async () => {
              await authorizeTargets(
                parentPreview.targetPreconditions as Array<{
                  model: string;
                  id: string;
                  revision: string;
                }>,
              );
            },
          );
          const steps = planData.steps as Array<{ actionId: string }>;
          entry.plan = {
            id: String(plan.id),
            key: String(plan.plan_key),
            revision: Number(plan.revision),
            stepIndex: steps.findIndex((step) => step.actionId === action.id),
            args: object(planData.args),
            handlerId: parent.id,
            handlerVersion: parent.version,
            attemptId: String(proposal.analysis_attempt_id),
          };
        }
        await this.access(db, bound.item, bound.handler, 'read');
        actions.push(
          !this.retained(bound.item)
            ? tombstone('expired')
            : stale
              ? {
                  ...tombstone('stale'),
                  ...(recoveryAttemptId
                    ? {
                        attemptId: recoveryAttemptId,
                        handlerId: bound.handler.id,
                        handlerVersion: bound.handler.version,
                      }
                    : {}),
                  ...(entry.plan
                    ? {
                        stalePlan: {
                          id: entry.plan.id,
                          key: entry.plan.key,
                          revision: entry.plan.revision,
                          handlerId: entry.plan.handlerId,
                          handlerVersion: entry.plan.handlerVersion,
                        },
                      }
                    : {}),
                }
              : entry,
        );
      }
      // Later callbacks can cross the shared deadline; publish no earlier payload then.
      const current = await this.item(db, itemId, false, true);
      if (!this.retained(current)) {
        await this.redactExecution(db, current);
        for (let index = 0; index < actions.length; index++)
          actions[index] = {
            review: { ...actions[index].review, display: {}, state: 'expired' },
          };
      }
      // Refresh learned eligibility after all page callbacks and before disclosure.
      // A durable result survives invalidated learning; copied proposal payload does not.
      for (let index = 0; index < actions.length; index++) {
        const entry = actions[index];
        if (
          !entry.review.proposalId ||
          entry.review.state === 'expired' ||
          entry.review.state === 'stale'
        )
          continue;
        const bound = await this.bound(db, entry.review.actionId);
        try {
          await this.feedbackLineage(db, bound);
        } catch (error) {
          if (bound.action.state !== 'succeeded') throw error;
          actions[index] = {
            review: { ...entry.review, display: {} },
            result: await this.successful(db, bound.action, bound.item),
          };
        }
      }
      return {
        actions,
        ...(generationStale ? { generationStale: true } : {}),
        ...(rows.length > limit
          ? { nextCursor: String(rows[limit - 1].id) }
          : {}),
      };
    });
  }
  /**
   * `reviewed` marks arguments a reviewer is previewing, correcting or
   * starting a chosen handler with: only then is an argument-schema or
   * `validate` refusal the typed `HandlerArgumentsInvalidError`. Every other
   * refusal here stays a plain denial; apply-time verification and plan step
   * expansion keep the plain error.
   */
  private async buildBinding(
    db: DatabaseInterface,
    item: Row,
    input: PreviewProposalInput,
    reviewed = false,
  ): Promise<Binding> {
    const handler = this.operation(
      this.handler(input.handlerId, input.handlerVersion),
    );
    const { policy, context } = await this.access(db, item, handler, 'preview');
    const dependencies = input.dependencies ?? {};
    const concrete = { ...input.args };
    for (const [field, ref] of Object.entries(dependencies)) {
      if (
        Object.hasOwn(input.args, field) ||
        !field ||
        ref.actionId === input.actionId
      )
        throw new Error('Invalid dependency');
      const [predecessor] = await this.rows(
        db,
        'intake_actions',
        'id=? AND item_id=?',
        [ref.actionId, input.itemId],
      );
      const [proposal] = await this.rows(
        db,
        'intake_proposals',
        'action_id=? AND revision=? AND item_id=?',
        [ref.actionId, ref.proposalRevision, input.itemId],
      );
      if (
        !predecessor ||
        !proposal ||
        Number(predecessor.proposal_revision) !== ref.proposalRevision ||
        ['rejected', 'deferred'].includes(String(predecessor.state))
      )
        throw new Error('Invalid dependency');
      const binding = object(
        object(proposal.data).binding,
      ) as unknown as Binding;
      const prior = this.operation(
        this.handler(binding.handlerId, binding.handlerVersion),
      );
      if (prior.resultModels[ref.resultField] !== ref.expectedModel)
        throw new Error('Invalid dependency');
      const pending = [ref.actionId];
      const visited = new Set<string>();
      while (pending.length) {
        const dependencyId = pending.pop()!;
        if (dependencyId === input.actionId || visited.size > policy.maxSteps)
          throw new Error('Dependency cycle');
        if (visited.has(dependencyId)) continue;
        visited.add(dependencyId);
        const [dependencyAction] = await this.rows(
          db,
          'intake_actions',
          'id=? AND item_id=?',
          [dependencyId, input.itemId],
        );
        const [dependencyProposal] = dependencyAction
          ? await this.rows(
              db,
              'intake_proposals',
              'action_id=? AND revision=?',
              [dependencyId, dependencyAction.proposal_revision],
            )
          : [];
        if (!dependencyProposal) throw new Error('Dependency unavailable');
        for (const predecessor of Object.values(
          object(object(object(dependencyProposal.data).binding).dependencies),
        ))
          pending.push(String(object(predecessor).actionId));
      }
      // A symbolic ID validates against the handler schema, but is never executed.
      concrete[field] = `00000000-0000-4000-8000-000000000000`;
    }
    this.validate(handler.argsSchema, concrete, policy.maxBytes, reviewed);
    if (!(await handler.validate(input.args, context)).ok)
      throw reviewed
        ? new HandlerArgumentsInvalidError('Invalid handler arguments')
        : new Error('Invalid handler arguments');
    const preview = await handler.preview(input.args, context);
    if (canonical(preview.normalizedArgs) !== canonical(input.args))
      throw new Error(
        'Preview arguments must be normalized before publication',
      );
    for (const target of preview.targetPreconditions)
      await context.assertTarget(target.model, target.id, target.revision);
    const [attempt] = await this.rows(
      db,
      'intake_analysis_attempts',
      'id=? AND item_id=?',
      [input.attemptId, input.itemId],
    );
    if (
      !attempt ||
      !['completed', 'partial'].includes(String(attempt.state)) ||
      !attempt.output_digest
    )
      throw new Error('Invalid proposal evidence');
    const [analysis] = await this.rows(
      db,
      'intake_analyses',
      'id=? AND item_id=?',
      [attempt.analysis_id, input.itemId],
    );
    if (
      !analysis ||
      Number(analysis.revision) !== Number(item.analysis_revision)
    )
      throw new Error('Stale analysis');
    const inputs = object(analysis.data).inputs;
    if (!Array.isArray(inputs)) throw new Error('Invalid evidence');
    const evidence = [];
    for (const entry of inputs) {
      const frozen = object(entry);
      const [row] = await this.rows(
        db,
        'intake_evidence',
        "id=? AND item_id=? AND state='durable'",
        [frozen.id, input.itemId],
      );
      if (!row || row.content_hash !== frozen.hash)
        throw new Error('Evidence unavailable');
      evidence.push({ id: String(row.id), hash: String(row.content_hash) });
    }
    const display = {
      preview: preview.display,
      dependencies: await Promise.all(
        Object.entries(dependencies).map(async ([field, ref]) => {
          const [proposal] = await this.rows(
            db,
            'intake_proposals',
            'action_id=? AND revision=?',
            [ref.actionId, ref.proposalRevision],
          );
          return {
            field,
            ...ref,
            predecessorPreview: object(object(proposal.data).binding).display,
          };
        }),
      ),
    };
    const binding = {
      handlerId: handler.id,
      handlerVersion: handler.version,
      operation: handler.operation,
      capability: handler.capability,
      args: input.args,
      display,
      targetPreconditions: preview.targetPreconditions,
      dependencies,
      evidence,
      policyVersions: policy.versions,
    };
    if (Buffer.byteLength(canonical(binding)) > policy.maxBytes)
      throw new Error('Proposal budget exceeded');
    return binding;
  }
  private async publish(
    db: DatabaseInterface,
    item: Row,
    input: PreviewProposalInput,
    binding: Binding,
  ): Promise<ProposalReview> {
    if (!this.retained(item))
      throw new RetentionExpired(String(item.id), time(item.expires_at));
    id(input.requestId);
    const [action] = await this.rows(
      db,
      'intake_actions',
      'id=? AND item_id=?',
      [input.actionId, input.itemId],
    );
    if (!action) throw new IntakeAccessDeniedError();
    const prior = await this.rows(db, 'intake_proposals', 'action_id=?', [
      input.actionId,
    ]);
    const requestHash = intakeBindingDigest(input);
    const replay = prior.find(
      (row) => object(row.data).requestId === input.requestId,
    );
    if (replay) {
      if (object(replay.data).requestHash !== requestHash)
        throw new Error('Proposal request conflict');
      await this.feedbackLineage(
        db,
        await this.bound(db, input.actionId, false, false, String(replay.id)),
      );
      return {
        actionId: input.actionId,
        proposalId: String(replay.id),
        revision: Number(replay.revision),
        reviewVersion: Number(object(replay.data).reviewVersion),
        bindingHash: String(replay.binding_hash),
        display: object(object(replay.data).binding).display as IntakeValues,
        state: String(action.state),
      };
    }
    if (
      Number(action.proposal_revision) !== input.expectedRevision ||
      ['succeeded', 'executing', 'outcome_unknown'].includes(
        String(action.state),
      )
    )
      throw new Error('Proposal conflict');
    // A resolved item is terminal: no new revision (correction, edit, re-preview).
    if (await this.disposition(db, String(item.id)))
      throw new Error('Item resolved');
    const [attempt] = await this.rows(
      db,
      'intake_analysis_attempts',
      'id=? AND item_id=?',
      [input.attemptId, input.itemId],
    );
    const [analysis] = await this.rows(db, 'intake_analyses', 'id=?', [
      attempt.analysis_id,
    ]);
    const bindingHash = intakeBindingDigest({
      binding,
      attemptId: attempt.id,
      attemptDigest: attempt.output_digest,
      inputDigest: analysis.input_digest,
    });
    const revision = input.expectedRevision + 1;
    const reviewVersion = Number(action.review_version) + 1;
    const proposal = await this.insert(db, 'intake_proposals', {
      item_id: item.id,
      action_id: action.id,
      analysis_id: analysis.id,
      analysis_attempt_id: attempt.id,
      revision,
      binding_hash: bindingHash,
      data: canonical({
        binding,
        attemptDigest: attempt.output_digest,
        requestId: input.requestId,
        requestHash,
        reviewVersion,
      }),
    });
    await db.query(
      "UPDATE intake_actions SET proposal_revision=?,review_version=?,state='waiting_review' WHERE id=? AND tenant_id=? AND confidential_scope_id=?",
      revision,
      reviewVersion,
      action.id,
      this.scope.tenantId,
      this.scope.confidentialScopeId,
    );
    await this.feedbackLineage(
      db,
      await this.bound(db, input.actionId, false, false, String(proposal.id)),
    );
    return {
      actionId: String(action.id),
      proposalId: String(proposal.id),
      revision,
      reviewVersion,
      bindingHash,
      display: binding.display,
      state: 'waiting_review',
    };
  }
  async previewProposal(input: PreviewProposalInput): Promise<ProposalReview> {
    // Snapshot client arguments before awaiting authority/preview callbacks.
    const frozen = JSON.parse(canonical(input)) as PreviewProposalInput;
    return this.tx(async (db) => {
      const item = await this.item(db, frozen.itemId, true);
      await this.assertReviewerRevision(db, item, frozen);
      const binding = await this.buildBinding(db, item, frozen, true);
      return this.publish(db, item, frozen, binding);
    });
  }
  /**
   * A reviewer-selected action records a human routing choice: re-previewing it
   * needs the reviewer grant (not just `preview`) and keeps its handler fixed,
   * so only the arguments can be corrected.
   */
  private async assertReviewerRevision(
    db: DatabaseInterface,
    item: Row,
    input: PreviewProposalInput,
  ): Promise<void> {
    const [action] = await this.rows(
      db,
      'intake_actions',
      'id=? AND item_id=?',
      [input.actionId, item.id],
    );
    if (!action || object(action.data).origin !== 'reviewer-selected') return;
    const [current] = await this.rows(
      db,
      'intake_proposals',
      'action_id=? AND revision=?',
      [action.id, action.proposal_revision],
    );
    const binding = current
      ? (object(object(current.data).binding) as unknown as Binding)
      : undefined;
    if (
      !binding ||
      binding.handlerId !== input.handlerId ||
      binding.handlerVersion !== input.handlerVersion
    )
      throw new Error('Reviewer-selected handler is fixed');
    await this.access(
      db,
      item,
      this.operation(this.handler(input.handlerId, input.handlerVersion)),
      'review',
    );
  }
  /** Capture owner facts in the same transaction; these are never correctness labels. */
  private async feedbackEvent(
    db: DatabaseInterface,
    bound: Bound,
    eventId: string,
    kind: 'action_decision' | 'downstream_outcome',
  ): Promise<void> {
    if (!this.options.feedback || !this.retained(bound.item)) return;
    if (
      !(await this.options.feedback.authorize({
        db,
        scope: this.scope,
        itemId: String(bound.item.id),
        operation: 'capture',
      }))
    )
      return;
    const table =
      kind === 'action_decision'
        ? 'intake_review_decisions'
        : 'intake_executions';
    const [event] = await this.rows(db, table, 'id=? AND action_id=?', [
      eventId,
      bound.action.id,
    ]);
    if (!event) throw new Error('Feedback event unavailable');
    const eventData = object(event.data),
      signal = kind === 'action_decision' ? event.decision : event.state;
    const key = `event:${kind}:${eventId}:${String(signal)}`;
    const [replay] = await this.rows(
      db,
      'intake_feedback',
      'item_id=? AND request_key=?',
      [bound.item.id, key],
    );
    if (replay) return;
    const [attempt] = await this.rows(db, 'intake_analysis_attempts', 'id=?', [
      bound.proposal.analysis_attempt_id,
    ]);
    const provenance = object(attempt.data),
      generation = object(object(provenance.output).proposals ?? {});
    const body = {
      version: 1,
      eventId,
      actionId: bound.action.id,
      proposalId: bound.proposal.id,
      revision: Number(bound.proposal.revision),
      bindingHash: bound.proposal.binding_hash,
      attemptId: attempt.id,
      attemptDigest: attempt.output_digest,
      evidence: bound.binding.evidence,
      handlerId: bound.handler.id,
      handlerVersion: bound.handler.version,
      signal,
      reviewer: kind === 'action_decision' ? eventData.reviewer : null,
      decisionMode:
        kind === 'action_decision' ? (eventData.mode ?? 'review') : null,
      selfDecision:
        kind === 'action_decision' && eventData.selfDecision === true,
      observedBy: this.scope.actorId,
      principalId: eventData.principalId ?? null,
      reason: kind === 'action_decision' ? (eventData.reason ?? '') : '',
      resultDigest: event.result_digest ?? null,
      model: {
        provider: provenance.provider,
        model: provenance.model,
        version: provenance.version,
      },
      generationProvenance: generation.provenance ?? null,
    };
    const data = { ...body, digest: intakeBindingDigest(body) };
    // Optional memory projection cannot veto the authoritative event. Storage
    // failures still propagate; explicit record/observe retain their own limits.
    if (Buffer.byteLength(canonical(data)) > this.options.feedback.maxBytes)
      return;
    await this.insert(db, 'intake_feedback', {
      item_id: bound.item.id,
      request_key: key,
      supersedes_id: null,
      kind,
      data: canonical(data),
    });
  }
  async submitDecision(
    input: ReviewInput,
    mode: 'review' | 'review_own' = 'review',
  ): Promise<ProposalReview> {
    const frozen = JSON.parse(canonical(input)) as ReviewInput;
    id(frozen.requestId);
    if (
      !['approve', 'reject', 'defer', 'correct'].includes(frozen.decision) ||
      (frozen.reason?.length ?? 0) > 2048
    )
      throw new Error('Invalid decision');
    // A submitter confirms or declines the exact previewed effect; corrections
    // publish new arguments and stay with the reviewer surface.
    if (mode === 'review_own' && frozen.decision === 'correct')
      throw new Error('Invalid decision');
    return this.tx(async (db) => {
      const bound = await this.bound(db, frozen.actionId, true);
      const { policy } = await this.access(db, bound.item, bound.handler, mode);
      await this.feedbackLineage(db, bound);
      const decisions = await this.rows(
        db,
        'intake_review_decisions',
        'action_id=?',
        [frozen.actionId],
      );
      const requestHash = intakeBindingDigest(frozen);
      const replay = decisions.find(
        (row) => object(row.data).requestId === frozen.requestId,
      );
      if (replay) {
        const data = object(replay.data);
        if (
          data.requestHash !== requestHash ||
          data.reviewer !== this.scope.actorId
        )
          throw new Error('Decision request conflict');
        return this.review(bound);
      }
      if (
        bound.action.state !== 'waiting_review' ||
        Number(bound.proposal.revision) !== frozen.expectedRevision ||
        Number(bound.action.review_version) !== frozen.expectedReviewVersion ||
        bound.proposal.binding_hash !== frozen.bindingHash
      )
        throw new Error('Stale review');
      await this.verifyEvidence(db, bound);
      // A resolved item is terminal: only reject remains; approval, correction or
      // deferral would reopen a decision the disposition closed.
      if (
        frozen.decision !== 'reject' &&
        (await this.disposition(db, String(bound.item.id)))
      )
        throw new Error('Item resolved');
      const expiresAt = new Date(
        Math.min(
          time(bound.item.expires_at),
          this.now().getTime() + policy.approvalMs,
        ),
      ).toISOString();
      const decisionEvent = await this.insert(db, 'intake_review_decisions', {
        item_id: bound.item.id,
        action_id: bound.action.id,
        proposal_id: bound.proposal.id,
        review_version: frozen.expectedReviewVersion,
        binding_hash: frozen.bindingHash,
        decision: frozen.decision,
        data: canonical({
          reviewer: this.scope.actorId,
          requestId: frozen.requestId,
          requestHash,
          reason: frozen.reason ?? '',
          expiresAt,
          policyVersions: policy.versions,
          decidedAt: this.now().toISOString(),
          kind: 'human',
          // A submitter deciding their own proposal is never a reviewer judgment.
          mode,
          selfDecision: bound.item.submitter_id === this.scope.actorId,
        }),
      });
      await this.feedbackEvent(
        db,
        bound,
        String(decisionEvent.id),
        'action_decision',
      );
      if (frozen.decision === 'correct') {
        if (bound.binding.plan)
          throw new Error('Plan correction requires re-expansion');
        if (!frozen.correctedArgs)
          throw new Error('Correction arguments required');
        const corrected: PreviewProposalInput = {
          itemId: String(bound.item.id),
          actionId: frozen.actionId,
          attemptId: String(bound.proposal.analysis_attempt_id),
          expectedRevision: frozen.expectedRevision,
          requestId: `correction:${frozen.requestId}`,
          handlerId: bound.handler.id,
          handlerVersion: bound.handler.version,
          args: frozen.correctedArgs,
          dependencies: bound.binding.dependencies,
        };
        const binding = await this.buildBinding(
          db,
          bound.item,
          corrected,
          true,
        );
        await this.feedbackLineage(db, bound);
        return this.publish(db, bound.item, corrected, binding);
      }
      await this.feedbackLineage(db, bound);
      const state = {
        approve: 'authorized',
        reject: 'rejected',
        defer: 'deferred',
      }[frozen.decision];
      await db.query(
        'UPDATE intake_actions SET state=? WHERE id=? AND tenant_id=? AND confidential_scope_id=?',
        state,
        frozen.actionId,
        this.scope.tenantId,
        this.scope.confidentialScopeId,
      );
      // Only the reviewer decision path supplies routing evidence. Submitter
      // self-approval authorizes normally without judging a reviewer choice.
      const provenance = object(bound.action.data);
      if (
        frozen.decision === 'approve' &&
        mode === 'review' &&
        provenance.origin === 'reviewer-selected'
      ) {
        const [attempt] = await this.rows(
          db,
          'intake_analysis_attempts',
          'id=? AND item_id=?',
          [bound.proposal.analysis_attempt_id, bound.item.id],
        );
        if (attempt)
          await this.routingFeedback(db, bound.item, attempt, {
            requestId: frozen.requestId,
            reason:
              typeof provenance.reason === 'string' ? provenance.reason : '',
            ...(typeof provenance.reviewer === 'string'
              ? { startedBy: provenance.reviewer }
              : {}),
            handler: {
              handlerId: bound.handler.id,
              handlerVersion: bound.handler.version,
              args: structuredClone(bound.binding.args),
              review: this.review(bound),
            },
          });
      }
      return { ...this.review(bound), state };
    });
  }
  private async verifyEvidence(
    db: DatabaseInterface,
    bound: Bound,
  ): Promise<void> {
    const [analysis] = await this.rows(
      db,
      'intake_analyses',
      'id=? AND item_id=?',
      [bound.proposal.analysis_id, bound.item.id],
    );
    const [attempt] = await this.rows(
      db,
      'intake_analysis_attempts',
      'id=? AND analysis_id=?',
      [bound.proposal.analysis_attempt_id, bound.proposal.analysis_id],
    );
    if (
      !analysis ||
      !attempt ||
      Number(analysis.revision) !== Number(bound.item.analysis_revision) ||
      !['completed', 'partial'].includes(String(attempt.state)) ||
      attempt.output_digest !== object(bound.proposal.data).attemptDigest
    )
      throw new Error('Stale evidence');
    if (
      intakeBindingDigest({
        binding: bound.binding,
        attemptId: attempt.id,
        attemptDigest: attempt.output_digest,
        inputDigest: analysis.input_digest,
      }) !== bound.proposal.binding_hash
    )
      throw new Error('Proposal integrity');
    for (const frozen of bound.binding.evidence) {
      const [evidence] = await this.rows(
        db,
        'intake_evidence',
        "id=? AND item_id=? AND state='durable'",
        [frozen.id, bound.item.id],
      );
      if (!evidence || evidence.content_hash !== frozen.hash)
        throw new Error('Evidence unavailable');
    }
  }
  private async approved(db: DatabaseInterface, bound: Bound): Promise<number> {
    await this.feedbackLineage(db, bound);
    await this.verifyEvidence(db, bound);
    // A resolved item is terminal: no prior approval (or failed retry) may apply.
    if (await this.disposition(db, String(bound.item.id)))
      throw new Error('Item resolved');
    if (bound.binding.plan) {
      const plans = await this.rows(
        db,
        'intake_plans',
        'item_id=? AND plan_key=?',
        [bound.item.id, bound.binding.plan.key],
      );
      const latest = plans.sort(
        (a, b) => Number(b.revision) - Number(a.revision),
      )[0];
      if (
        !latest ||
        latest.digest !== bound.binding.plan.digest ||
        Number(latest.revision) !== bound.binding.plan.revision
      )
        throw new Error('Plan superseded');
      const definition = object(latest.data);
      const steps = definition.steps as Array<{
        actionId: string;
        proposalRevision: number;
      }>;
      const position = steps.findIndex(
        (step) => step.actionId === bound.action.id,
      );
      if (
        position < 0 ||
        steps[position].proposalRevision !== Number(bound.proposal.revision)
      )
        throw new Error('Plan superseded');
      for (const step of steps.slice(0, position)) {
        const [predecessor] = await this.rows(
          db,
          'intake_actions',
          'id=? AND item_id=?',
          [step.actionId, bound.item.id],
        );
        if (
          !predecessor ||
          Number(predecessor.proposal_revision) !== step.proposalRevision ||
          (predecessor.state !== 'succeeded' &&
            !(
              object(definition.definition).onStepFailure === 'continue' &&
              predecessor.state === 'failed'
            ))
        )
          throw new Error('Plan predecessor incomplete or failed');
      }
      const parent = this.handler(
        String(definition.handlerId),
        String(definition.handlerVersion),
      );
      if (!('playbookKey' in parent.operation))
        throw new Error('Plan unavailable');
      const parentAccess = await this.access(db, bound.item, parent, 'execute');
      const planArgs = object(definition.args);
      if (!(await parent.validate(planArgs, parentAccess.context)).ok)
        throw new Error('Plan validation changed');
      const planPreview = await parent.preview(planArgs, parentAccess.context);
      if (canonical(planPreview) !== canonical(definition.preview))
        throw new Error('Plan preview changed');
      for (const target of planPreview.targetPreconditions)
        await parentAccess.context.assertTarget(
          target.model,
          target.id,
          target.revision,
        );
      const resolved = await resolvePlaybook(parent.operation.playbookKey, {
        db,
        tenantId: this.scope.tenantId,
        plane: 'server',
        classifier: ({ model, action }) => {
          const match = this.config.handlers.find(
            (entry) =>
              'execution' in entry &&
              entry.operation.model === model &&
              entry.operation.action === action,
          );
          return match && 'execution' in match ? match.capability : undefined;
        },
      });
      if (
        !resolved.ok ||
        intakeBindingDigest(resolved.plan) !==
          parent.operation.definitionHash ||
        canonical(resolved.plan) !== canonical(definition.definition)
      )
        throw new Error('Playbook changed');
    }
    const regenerated = await this.buildBinding(db, bound.item, {
      itemId: String(bound.item.id),
      actionId: String(bound.action.id),
      attemptId: String(bound.proposal.analysis_attempt_id),
      expectedRevision: Number(bound.proposal.revision) - 1,
      requestId: 'verify',
      handlerId: bound.handler.id,
      handlerVersion: bound.handler.version,
      args: bound.binding.args,
      dependencies: bound.binding.dependencies,
    });
    if (
      canonical({
        ...regenerated,
        ...(bound.binding.plan ? { plan: bound.binding.plan } : {}),
      }) !== canonical(bound.binding)
    )
      throw new Error('Preview changed; review required');
    const { policy } = await this.access(
      db,
      bound.item,
      bound.handler,
      'execute',
    );
    if (canonical(policy.versions) !== canonical(bound.binding.policyVersions))
      throw new Error('Policy changed; review required');
    const [decision] = await this.rows(
      db,
      'intake_review_decisions',
      'action_id=? AND review_version=? AND proposal_id=?',
      [bound.action.id, bound.action.review_version, bound.proposal.id],
    );
    if (
      !decision ||
      decision.decision !== 'approve' ||
      decision.binding_hash !== bound.proposal.binding_hash ||
      time(object(decision.data).expiresAt) <= this.now().getTime()
    )
      throw new Error('Approval required');
    const decisionData = object(decision.data);
    // Recheck at apply: a self-decision authorizes only its own principal.
    if (
      decisionData.mode === 'review_own' &&
      (decisionData.reviewer !== bound.item.submitter_id ||
        bound.item.submitter_id !== this.ceiling(bound.item).principalId)
    )
      throw new Error('Approval required');
    if (decisionData.kind === 'machine') {
      const access = await this.access(
        db,
        bound.item,
        bound.handler,
        'execute',
      );
      const consequential =
        bound.handler.execution.kind === 'external' ||
        bound.handler.capability.effect === 'destructive' ||
        bound.handler.capability.openWorld;
      if (
        !access.policy.automaticHandlers.includes(bound.handler.id) ||
        (consequential && !access.policy.consequentialAutomation) ||
        !this.config.evaluateAutomatic
      )
        throw new Error('Automatic eligibility revoked');
      await this.feedbackLineage(db, bound);
      const evaluated = await this.config.evaluateAutomatic({
        bindingHash: String(bound.proposal.binding_hash),
        handlerId: bound.handler.id,
        context: access.context,
      });
      if (
        !evaluated.eligible ||
        evaluated.evaluationVersion !== decisionData.evaluator ||
        !Number.isFinite(evaluated.certainty) ||
        evaluated.certainty < access.policy.minimumCertainty ||
        evaluated.certainty > 1 ||
        access.current.policy
          .filter((layer, index) => index < 3 || layer.automation !== undefined)
          .some(
            (layer) =>
              layer.automation?.evaluationVersion !==
              evaluated.evaluationVersion,
          )
      )
        throw new Error('Automatic eligibility revoked');
    }
    if (time(object(decision.data).expiresAt) <= this.now().getTime())
      throw new Error('Approval required');
    await this.verifyEvidence(db, bound);
    await this.feedbackLineage(db, bound);
    return Math.min(time(decisionData.expiresAt), time(bound.item.expires_at));
  }
  private async arguments(
    db: DatabaseInterface,
    bound: Bound,
    context: HandlerContext,
  ): Promise<IntakeValues> {
    const args = { ...bound.binding.args };
    for (const target of bound.binding.targetPreconditions)
      await context.assertTarget(target.model, target.id, target.revision);
    for (const [field, reference] of Object.entries(
      bound.binding.dependencies,
    )) {
      const [action] = await this.rows(
        db,
        'intake_actions',
        'id=? AND item_id=?',
        [reference.actionId, bound.item.id],
      );
      const [proposal] = await this.rows(
        db,
        'intake_proposals',
        'action_id=? AND revision=?',
        [reference.actionId, reference.proposalRevision],
      );
      if (
        !action ||
        !proposal ||
        action.state !== 'succeeded' ||
        Number(action.proposal_revision) !== reference.proposalRevision
      )
        throw new Error('Dependency unavailable');
      const [execution] = await this.rows(
        db,
        'intake_executions',
        "action_id=? AND state='succeeded'",
        [action.id],
      );
      if (
        !execution ||
        execution.binding_hash !== proposal.binding_hash ||
        execution.result_digest !== action.result_digest
      )
        throw new Error('Dependency integrity');
      const result = object(object(execution.data).result);
      if (intakeBindingDigest(result) !== execution.result_digest)
        throw new Error('Dependency integrity');
      const handlerBinding = object(object(proposal.data).binding);
      const handler = this.operation(
        this.handler(
          String(handlerBinding.handlerId),
          String(handlerBinding.handlerVersion),
        ),
      );
      if (
        handler.resultModels[reference.resultField] !== reference.expectedModel
      )
        throw new Error('Dependency model changed');
      const targetId = result[reference.resultField];
      id(targetId);
      const targets = object(object(execution.data).resultTargets);
      const pinned = object(targets[reference.resultField]);
      if (
        pinned.id !== targetId ||
        pinned.model !== reference.expectedModel ||
        typeof pinned.revision !== 'string'
      )
        throw new Error('Dependency target integrity');
      await context.assertTarget(
        reference.expectedModel,
        targetId,
        pinned.revision,
      );
      args[field] = targetId;
    }
    // Apply and external-send revalidation stay exactly as before: a plain
    // error. Only preview refusals are the typed, correctable rejection.
    this.validate(bound.handler.argsSchema, args, context.policy.maxBytes);
    if (!(await bound.handler.validate(args, context)).ok)
      throw new Error('Invalid handler arguments');
    return args;
  }
  private retained(item: Row): boolean {
    return (
      item.visibility === 'active' &&
      time(item.expires_at) > this.now().getTime()
    );
  }
  private async successful(
    db: DatabaseInterface,
    action: Row,
    item: Row,
  ): Promise<ActionResult> {
    if (!this.retained(item)) {
      await this.redactExecution(db, item);
      return {
        state: 'succeeded',
        actionId: String(action.id),
        resultDigest: String(action.result_digest),
        tombstone: true,
      };
    }
    const [execution] = await this.rows(
      db,
      'intake_executions',
      "action_id=? AND state='succeeded'",
      [action.id],
    );
    if (!execution || execution.result_digest !== action.result_digest)
      throw new Error('Execution integrity');
    const result = object(object(execution.data).result);
    if (intakeBindingDigest(result) !== action.result_digest)
      throw new Error('Execution integrity');
    const bound = await this.bound(db, String(action.id), false, true);
    await this.access(db, item, bound.handler, 'read');
    if (!this.retained(item))
      return {
        state: 'succeeded',
        actionId: String(action.id),
        resultDigest: String(action.result_digest),
        tombstone: true,
      };
    for (const [field, model] of Object.entries(bound.handler.resultModels)) {
      id(result[field]);
      await this.config.assertTarget({
        db,
        scope: this.scope,
        itemId: String(item.id),
        analysisRevision: Number(item.analysis_revision),
        model,
        id: result[field] as string,
      });
    }
    // Target authorization may await across the deadline while we own the lock.
    if (!this.retained(item)) {
      await this.redactExecution(db, item);
      return {
        state: 'succeeded',
        actionId: String(action.id),
        resultDigest: String(action.result_digest),
        tombstone: true,
      };
    }
    return {
      state: 'succeeded',
      actionId: String(action.id),
      result,
      resultDigest: String(action.result_digest),
    };
  }
  private async finish(
    db: DatabaseInterface,
    bound: Bound,
    execution: Row,
    result: IntakeValues,
  ): Promise<ActionResult> {
    await this.access(db, bound.item, bound.handler, 'read');
    const resultDigest = intakeBindingDigest(result);
    const resultTargets: IntakeValues = {};
    for (const [field, model] of Object.entries(
      this.retained(bound.item) ? bound.handler.resultModels : {},
    )) {
      id(result[field]);
      const target = await this.config.assertTarget({
        db,
        scope: this.scope,
        itemId: String(bound.item.id),
        analysisRevision: Number(bound.item.analysis_revision),
        model,
        id: result[field] as string,
      });
      id(target.revision);
      resultTargets[field] = {
        id: result[field],
        model,
        revision: target.revision,
      };
    }
    const tombstone = !this.retained(bound.item);
    if (tombstone) await this.redactExecution(db, bound.item);
    const data = tombstone
      ? {}
      : {
          ...object(execution.data),
          result,
          resultTargets,
          completedAt: this.now().toISOString(),
        };
    const updated = await db.query(
      "UPDATE intake_actions SET state='succeeded',result_digest=? WHERE id=? AND tenant_id=? AND confidential_scope_id=? AND fence=? AND state IN ('executing','outcome_unknown') RETURNING id",
      resultDigest,
      bound.action.id,
      this.scope.tenantId,
      this.scope.confidentialScopeId,
      execution.fence,
    );
    if (!updated.rows.length) throw new Error('Execution fence lost');
    await db.query(
      "UPDATE intake_executions SET state='succeeded',result_digest=?,data=? WHERE id=? AND tenant_id=? AND confidential_scope_id=?",
      resultDigest,
      canonical(data),
      execution.id,
      this.scope.tenantId,
      this.scope.confidentialScopeId,
    );
    await this.releaseRedactedPrincipal(db, String(bound.item.id));
    await this.feedbackEvent(
      db,
      bound,
      String(execution.id),
      'downstream_outcome',
    );
    return {
      state: 'succeeded',
      actionId: String(bound.action.id),
      ...(tombstone ? { tombstone: true } : { result }),
      resultDigest,
    };
  }
  async applyAction(actionId: string): Promise<ActionResult> {
    id(actionId);
    let reserved:
      | { bound: Bound; execution: Row; args: IntakeValues }
      | undefined;
    const result: ActionResult = await this.tx(async (db) => {
      const [action] = await this.rows(db, 'intake_actions', 'id=?', [
        actionId,
      ]);
      if (!action) throw new IntakeAccessDeniedError();
      const item = await this.item(db, String(action.item_id), true, true);
      const [current] = await this.rows(db, 'intake_actions', 'id=?', [
        actionId,
      ]);
      if (current.state === 'succeeded')
        return this.successful(db, current, item);
      if (!this.retained(item)) {
        await this.redactExecution(db, item);
        if (current.state === 'outcome_unknown')
          return { state: 'outcome_unknown', actionId, tombstone: true };
        throw new RetentionExpired(String(item.id), time(item.expires_at));
      }
      const bound = await this.bound(db, actionId);
      if (bound.action.state === 'outcome_unknown') {
        await this.access(db, bound.item, bound.handler, 'read');
        return {
          state: 'outcome_unknown',
          actionId,
          ...(!this.retained(bound.item) ? { tombstone: true } : {}),
        };
      }
      if (bound.action.state === 'executing') {
        await this.access(db, bound.item, bound.handler, 'read');
        const [execution] = await this.rows(
          db,
          'intake_executions',
          'action_id=? AND attempt_number=?',
          [actionId, bound.action.execution_attempt],
        );
        if (time(object(execution.data).leaseUntil) > this.now().getTime())
          return { state: 'executing', actionId };
        // External reservation may have crossed the network: reconciliation only.
        await db.query(
          "UPDATE intake_actions SET state='outcome_unknown' WHERE id=? AND tenant_id=? AND confidential_scope_id=?",
          actionId,
          this.scope.tenantId,
          this.scope.confidentialScopeId,
        );
        await db.query(
          "UPDATE intake_executions SET state='outcome_unknown' WHERE id=? AND tenant_id=? AND confidential_scope_id=?",
          execution.id,
          this.scope.tenantId,
          this.scope.confidentialScopeId,
        );
        await this.feedbackEvent(
          db,
          bound,
          String(execution.id),
          'downstream_outcome',
        );
        return { state: 'outcome_unknown', actionId };
      }
      if (!['authorized', 'failed'].includes(String(bound.action.state)))
        throw new Error('Approval required');
      await this.approved(db, bound);
      return this.principal(
        db,
        bound.item,
        bound.handler,
        'execute',
        async (context) => {
          if (
            Number(bound.action.execution_attempt) >= context.policy.maxAttempts
          )
            throw new Error('Execution budget exceeded');
          const args = await this.arguments(db, bound, context);
          await this.feedbackLineage(db, bound);
          const attemptNumber = Number(bound.action.execution_attempt) + 1;
          const fence = Number(bound.action.fence) + 1;
          const execution = await this.insert(db, 'intake_executions', {
            item_id: bound.item.id,
            action_id: actionId,
            attempt_number: attemptNumber,
            fence,
            state: 'claimed',
            binding_hash: bound.proposal.binding_hash,
            result_digest: '',
            idempotency_key: actionId,
            data: canonical({
              leaseUntil: new Date(
                this.now().getTime() + context.policy.leaseMs,
              ).toISOString(),
              principalId: context.principal!.context.userId,
              requestedBy: this.scope.actorId,
              permissions: context.principal!.permissions,
              policyVersions: context.policy.versions,
              proposalRevision: bound.proposal.revision,
              argsDigest: intakeBindingDigest(args),
            }),
          });
          await db.query(
            "UPDATE intake_actions SET state='executing',execution_attempt=?,fence=? WHERE id=? AND tenant_id=? AND confidential_scope_id=?",
            attemptNumber,
            fence,
            actionId,
            this.scope.tenantId,
            this.scope.confidentialScopeId,
          );
          const domainExecution = bound.handler.execution;
          if (domainExecution.kind === 'external') {
            reserved = { bound, execution, args };
            return { state: 'executing', actionId };
          }
          try {
            return await withEmbeddedWriteTransaction(
              db,
              isEmbeddedDatabase(db),
              async (effectDb) =>
                this.principal(
                  effectDb,
                  bound.item,
                  bound.handler,
                  'execute',
                  async (effectContext) => {
                    const effect = await domainExecution.apply(
                      args,
                      effectContext,
                    );
                    this.validate(
                      bound.handler.resultSchema,
                      effect,
                      effectContext.policy.maxBytes,
                    );
                    for (const [field, model] of Object.entries(
                      bound.handler.resultModels,
                    )) {
                      id(effect[field]);
                      await effectContext.assertTarget(
                        model,
                        effect[field] as string,
                      );
                    }
                    return this.finish(effectDb, bound, execution, effect);
                  },
                ),
            );
          } catch {
            // Keep the item lock and reserved budget while undoing all domain
            // writes. A competing worker cannot enter a rollback/accounting gap.
            const deadline = this.retentionIntents
              .getStore()
              ?.get(String(bound.item.id));
            if (deadline !== undefined)
              Object.assign(
                bound.item,
                await this.restoreRetention(
                  db,
                  String(bound.item.id),
                  deadline,
                ),
              );
            if (!this.retained(bound.item))
              await this.redactExecution(db, bound.item);
            await db.query(
              "UPDATE intake_executions SET state='failed',data=? WHERE id=? AND tenant_id=? AND confidential_scope_id=?",
              canonical(
                this.retained(bound.item)
                  ? {
                      ...object(execution.data),
                      error: 'domain_failure',
                      rolledBack: true,
                    }
                  : {},
              ),
              execution.id,
              this.scope.tenantId,
              this.scope.confidentialScopeId,
            );
            await this.feedbackEvent(
              db,
              bound,
              String(execution.id),
              'downstream_outcome',
            );
            await db.query(
              "UPDATE intake_actions SET state='failed' WHERE id=? AND tenant_id=? AND confidential_scope_id=?",
              actionId,
              this.scope.tenantId,
              this.scope.confidentialScopeId,
            );
            return {
              state: 'failed',
              actionId,
              ...(!this.retained(bound.item) ? { tombstone: true } : {}),
            };
          }
        },
      );
    });
    if (!reserved) return result;
    const { bound, execution } = reserved;
    try {
      // Reservation commits before network I/O. Reauthorize and validate the
      // authoritative binding after all asynchronous principal/target callbacks,
      // under the owning lock, then submit without another host callback gap.
      const item = await this.item(this.db, String(bound.item.id));
      const effect = await this.principal(
        this.db,
        item,
        bound.handler,
        'execute',
        async () => {
          const send = await this.tx(async (db) => {
            const fresh = await this.bound(db, actionId, true);
            if (
              fresh.action.state !== 'executing' ||
              Number(fresh.action.fence) !== Number(execution.fence) ||
              fresh.proposal.binding_hash !== execution.binding_hash
            )
              throw new Error('Execution fence lost');
            return this.principal(
              db,
              fresh.item,
              fresh.handler,
              'execute',
              async (context) => {
                const currentArgs = await this.arguments(db, fresh, context);
                if (
                  intakeBindingDigest(currentArgs) !==
                  object(execution.data).argsDigest
                )
                  throw new Error('Execution arguments changed');
                const deadline = await this.approved(db, fresh);
                return { bound: fresh, args: currentArgs, context, deadline };
              },
            );
          });
          if (send.bound.handler.execution.kind !== 'external')
            throw new Error('Handler changed');
          // Commit latency cannot extend the approved execution window.
          if (send.deadline <= this.now().getTime())
            throw new Error('Approval required');
          // Do not expose the completed transaction executor to an external adapter.
          const effect = await send.bound.handler.execution.submit(
            send.args,
            {
              ...send.context,
              db: this.db,
              assertTarget: async (model, targetId, revision) => {
                await this.config.assertTarget({
                  db: this.db,
                  scope: this.scope,
                  itemId: String(send.bound.item.id),
                  analysisRevision: Number(send.bound.item.analysis_revision),
                  model,
                  id: targetId,
                  ...(revision === undefined ? {} : { revision }),
                });
              },
            },
            String(execution.idempotency_key),
          );
          this.validate(
            send.bound.handler.resultSchema,
            effect,
            send.context.policy.maxBytes,
          );
          return effect;
        },
      );
      await this.options.checkpoint?.('external-submitted');
      return await this.tx(async (db) => {
        const item = await this.item(db, String(bound.item.id), true, true);
        return this.finish(db, { ...bound, item }, execution, effect);
      });
    } catch {
      return this.tx(async (db) => {
        const item = await this.item(db, String(bound.item.id), true, true);
        await this.access(db, item, bound.handler, 'read');
        if (!this.retained(item)) await this.redactExecution(db, item);
        await db.query(
          "UPDATE intake_actions SET state='outcome_unknown' WHERE id=? AND tenant_id=? AND confidential_scope_id=? AND fence=? AND state='executing'",
          actionId,
          this.scope.tenantId,
          this.scope.confidentialScopeId,
          execution.fence,
        );
        await db.query(
          "UPDATE intake_executions SET state='outcome_unknown' WHERE id=? AND tenant_id=? AND confidential_scope_id=? AND state='claimed'",
          execution.id,
          this.scope.tenantId,
          this.scope.confidentialScopeId,
        );
        await this.feedbackEvent(
          db,
          { ...bound, item },
          String(execution.id),
          'downstream_outcome',
        );
        return {
          state: 'outcome_unknown',
          actionId,
          ...(!this.retained(item) ? { tombstone: true } : {}),
        };
      });
    }
  }
  async reconcileAction(actionId: string): Promise<ActionResult> {
    const reserved = await this.tx(async (db) => {
      const bound = await this.bound(db, actionId, true, true);
      if (bound.action.state === 'succeeded')
        return { result: await this.successful(db, bound.action, bound.item) };
      if (
        !['outcome_unknown', 'executing'].includes(
          String(bound.action.state),
        ) ||
        bound.handler.execution.kind !== 'external'
      )
        throw new Error('Reconciliation unavailable');
      const [execution] = await this.rows(
        db,
        'intake_executions',
        'action_id=? AND attempt_number=?',
        [actionId, bound.action.execution_attempt],
      );
      if (
        bound.action.state === 'executing' &&
        time(object(execution.data).leaseUntil) > this.now().getTime()
      )
        return { result: { state: 'executing', actionId } as ActionResult };
      await this.access(db, bound.item, bound.handler, 'reconcile');
      return { bound, execution };
    });
    if (reserved.result) return reserved.result;
    const { bound, execution } = reserved;
    const observed = await this.principal(
      this.db,
      bound.item,
      bound.handler,
      'reconcile',
      async (context) => {
        if (bound.handler.execution.kind !== 'external')
          throw new Error('Reconciliation unavailable');
        const outcome = await bound.handler.execution.reconcile(
          context,
          String(execution.idempotency_key),
        );
        if (!['succeeded', 'not_applied', 'unknown'].includes(outcome.kind))
          throw new Error('Invalid reconciliation');
        if (outcome.kind === 'succeeded')
          this.validate(
            bound.handler.resultSchema,
            outcome.result,
            context.policy.maxBytes,
          );
        return outcome;
      },
    );
    return this.tx(async (db) => {
      const item = await this.item(db, String(bound.item.id), true, true);
      const [current] = await this.rows(db, 'intake_actions', 'id=?', [
        actionId,
      ]);
      if (current.state === 'succeeded')
        return this.successful(db, current, item);
      if (Number(current.fence) !== Number(execution.fence))
        throw new Error('Reconciliation fence lost');
      await this.access(db, item, bound.handler, 'reconcile');
      if (observed.kind === 'succeeded')
        return this.finish(db, { ...bound, item }, execution, observed.result);
      const state =
        observed.kind === 'not_applied' ? 'failed' : 'outcome_unknown';
      await db.query(
        'UPDATE intake_actions SET state=? WHERE id=? AND tenant_id=? AND confidential_scope_id=?',
        state,
        actionId,
        this.scope.tenantId,
        this.scope.confidentialScopeId,
      );
      await db.query(
        'UPDATE intake_executions SET state=?,data=? WHERE id=? AND tenant_id=? AND confidential_scope_id=?',
        state,
        canonical(
          !this.retained(item)
            ? {}
            : { ...object(execution.data), reconciliation: observed.kind },
        ),
        execution.id,
        this.scope.tenantId,
        this.scope.confidentialScopeId,
      );
      await this.releaseRedactedPrincipal(db, String(item.id));
      await this.feedbackEvent(
        db,
        { ...bound, item },
        String(execution.id),
        'downstream_outcome',
      );
      return {
        state,
        actionId,
        ...(!this.retained(item) ? { tombstone: true } : {}),
      };
    });
  }
  /** Machine authorization is separate provenance, never a fabricated human decision. */
  async authorizeAutomatic(actionId: string): Promise<ProposalReview> {
    return this.tx(async (db) => {
      const bound = await this.bound(db, actionId, true);
      const { current, policy, context } = await this.access(
        db,
        bound.item,
        bound.handler,
        'execute',
      );
      const consequential =
        bound.handler.execution.kind === 'external' ||
        bound.handler.capability.effect === 'destructive' ||
        bound.handler.capability.openWorld;
      if (
        bound.action.state !== 'waiting_review' ||
        !policy.automaticHandlers.includes(bound.handler.id) ||
        (consequential && !policy.consequentialAutomation) ||
        !this.config.evaluateAutomatic ||
        // Human routing choices are never machine authority, and a resolved item is terminal.
        object(bound.action.data).origin === 'reviewer-selected' ||
        (await this.disposition(db, String(bound.item.id)))
      )
        throw new Error('Automatic execution unavailable');
      await this.feedbackLineage(db, bound);
      const evaluated = await this.config.evaluateAutomatic({
        bindingHash: String(bound.proposal.binding_hash),
        handlerId: bound.handler.id,
        context,
      });
      if (
        !evaluated.eligible ||
        !Number.isFinite(evaluated.certainty) ||
        evaluated.certainty < policy.minimumCertainty ||
        evaluated.certainty > 1 ||
        current.policy
          .filter((layer, index) => index < 3 || layer.automation !== undefined)
          .some(
            (layer) =>
              layer.automation?.evaluationVersion !==
              evaluated.evaluationVersion,
          )
      )
        throw new Error('Automatic execution unavailable');
      await this.feedbackLineage(db, bound);
      await this.verifyEvidence(db, bound);
      if (!this.retained(bound.item))
        throw new RetentionExpired(
          String(bound.item.id),
          time(bound.item.expires_at),
        );
      await this.insert(db, 'intake_review_decisions', {
        item_id: bound.item.id,
        action_id: actionId,
        proposal_id: bound.proposal.id,
        review_version: bound.action.review_version,
        binding_hash: bound.proposal.binding_hash,
        decision: 'approve',
        data: canonical({
          kind: 'machine',
          evaluator: evaluated.evaluationVersion,
          certainty: evaluated.certainty,
          policyVersions: policy.versions,
          expiresAt: new Date(
            Math.min(
              time(bound.item.expires_at),
              this.now().getTime() + policy.approvalMs,
            ),
          ).toISOString(),
        }),
      });
      await db.query(
        "UPDATE intake_actions SET state='authorized' WHERE id=? AND tenant_id=? AND confidential_scope_id=?",
        actionId,
        this.scope.tenantId,
        this.scope.confidentialScopeId,
      );
      return { ...this.review(bound), state: 'authorized' };
    });
  }
  /**
   * Whether an `authorized` action still holds an unexpired approval for its
   * current review version. An expired one can be neither applied nor rejected,
   * so it must not keep the item open; `approved()` refuses resolved items.
   */
  private async approvalLive(
    db: DatabaseInterface,
    action: Row,
  ): Promise<boolean> {
    const decisions = await this.rows(
      db,
      'intake_review_decisions',
      "action_id=? AND review_version=? AND decision='approve'",
      [action.id, action.review_version],
    );
    return decisions.some(
      (row) => time(object(row.data).expiresAt) > this.now().getTime(),
    );
  }
  /** Current terminal reviewer disposition, if any. */
  private async disposition(
    db: DatabaseInterface,
    itemId: string,
  ): Promise<Row | undefined> {
    const [row] = await this.rows(
      db,
      'intake_dispositions',
      'item_id=? ORDER BY id LIMIT 1',
      [itemId],
    );
    return row;
  }
  private dispositionDTO(row: Row): ItemDisposition {
    const data = object(row.data);
    return {
      kind: 'resolved_no_action',
      reviewer: typeof data.reviewer === 'string' ? data.reviewer : '',
      reason: typeof data.reason === 'string' ? data.reason : '',
      decidedAt: typeof data.decidedAt === 'string' ? data.decidedAt : '',
    };
  }
  /** The current revision's completed/partial attempt; failed revisions need reprocessing. */
  private async currentAttempt(db: DatabaseInterface, item: Row): Promise<Row> {
    const [analysis] = await this.rows(
      db,
      'intake_analyses',
      'item_id=? AND revision=?',
      [item.id, item.analysis_revision],
    );
    if (!analysis?.current_attempt_id) throw new Error('Analysis unavailable');
    const [attempt] = await this.rows(
      db,
      'intake_analysis_attempts',
      'id=? AND item_id=?',
      [analysis.current_attempt_id, item.id],
    );
    if (
      !attempt ||
      !['completed', 'partial'].includes(String(attempt.state)) ||
      !attempt.output_digest
    )
      throw new Error('Analysis unavailable');
    return attempt;
  }
  /** Reviewer authority under a handler this item's captured ceiling offers; no new grant. */
  private async reviewerAccess(db: DatabaseInterface, item: Row) {
    const handlers = [...this.config.handlers].sort((a, b) =>
      `${a.id}@${a.version}`.localeCompare(`${b.id}@${b.version}`),
    );
    for (const handler of handlers) {
      try {
        return await this.access(db, item, handler, 'review');
      } catch (error) {
        if (error instanceof RetentionExpired) throw error;
      }
    }
    throw new Error('Intake unavailable');
  }
  /** Extracted text for routing examples: the attempt's own results or its pinned extraction. */
  private async extractedQuery(
    db: DatabaseInterface,
    item: Row,
    attempt: Row,
  ): Promise<string> {
    let source = attempt;
    const output = object(object(attempt.data).output);
    if (output.proposals) {
      const pin = object(object(output.proposals).source);
      const [row] = await this.rows(
        db,
        'intake_analysis_attempts',
        'id=? AND item_id=?',
        [pin.attemptId, item.id],
      );
      if (!row || row.output_digest !== pin.outputDigest)
        throw new Error('Feedback source unavailable');
      source = row;
    }
    const results = object(object(source.data).output).results;
    if (!Array.isArray(results)) return '';
    return results
      .flatMap((entry) => {
        const segments = object(entry).segments;
        return Array.isArray(segments)
          ? segments.map((segment) => String(object(segment).text ?? ''))
          : [];
      })
      .join('\n')
      .slice(0, 4096);
  }
  /** Optional explicit routing projection; the reviewer's action or disposition stays authoritative. */
  private async routingFeedback(
    db: DatabaseInterface,
    item: Row,
    attempt: Row,
    choice: {
      requestId: string;
      reason: string;
      /** Actor who started the action; the current actor is the approver. */
      startedBy?: string;
      handler?: {
        handlerId: string;
        handlerVersion: string;
        args: IntakeValues;
        review: ProposalReview;
      };
    },
  ): Promise<void> {
    if (!this.options.feedback || !this.retained(item)) return;
    if (
      !(await this.options.feedback.authorize({
        db,
        scope: this.scope,
        itemId: String(item.id),
        operation: 'capture',
      }))
    )
      return;
    const key = `routing:${choice.requestId}`;
    const [replay] = await this.rows(
      db,
      'intake_feedback',
      'item_id=? AND request_key=?',
      [item.id, key],
    );
    if (replay) return;
    // The projection's own source checks never veto the authoritative decision
    // or disposition: an unavailable pin or malformed evidence skips capture.
    // Storage failures below still propagate and roll back.
    let data: Row;
    try {
      const [analysis] = await this.rows(db, 'intake_analyses', 'id=?', [
        attempt.analysis_id,
      ]);
      const inputs = object(analysis.data).inputs;
      if (!Array.isArray(inputs)) throw new Error('Invalid evidence');
      const body = {
        version: 1,
        choice: choice.handler ? 'handler' : 'none',
        handlerId: choice.handler?.handlerId ?? null,
        handlerVersion: choice.handler?.handlerVersion ?? null,
        args: choice.handler?.args ?? null,
        actionId: choice.handler?.review.actionId ?? null,
        proposalId: choice.handler?.review.proposalId ?? null,
        revision: choice.handler?.review.revision ?? null,
        bindingHash: choice.handler?.review.bindingHash ?? null,
        attemptId: String(attempt.id),
        attemptDigest: String(attempt.output_digest),
        analysisRevision: Number(analysis.revision),
        evidence: inputs,
        query: await this.extractedQuery(db, item, attempt),
        reviewer: this.scope.actorId,
        startedBy: choice.startedBy ?? null,
        approvedBy: choice.handler ? this.scope.actorId : null,
        reason: choice.reason,
        requestId: choice.requestId,
        decidedAt: this.now().toISOString(),
      };
      data = { ...body, digest: intakeBindingDigest(body) };
    } catch {
      return;
    }
    if (Buffer.byteLength(canonical(data)) > this.options.feedback.maxBytes)
      return;
    await this.insert(db, 'intake_feedback', {
      item_id: item.id,
      request_key: key,
      supersedes_id: null,
      kind: 'reviewer_routing',
      data: canonical(data),
    });
  }
  /** Human-chosen handler for any item. Same preview/approval path; never automation-eligible. */
  async startAction(input: StartActionInput): Promise<ProposalReview> {
    const frozen = JSON.parse(
      canonical(JSON.parse(JSON.stringify(input))),
    ) as StartActionInput;
    id(frozen.requestId);
    if (
      (frozen.reason !== undefined &&
        (typeof frozen.reason !== 'string' || frozen.reason.length > 2048)) ||
      !frozen.args ||
      typeof frozen.args !== 'object' ||
      Array.isArray(frozen.args)
    )
      throw new Error('Invalid reviewer action');
    return this.tx(async (db) => {
      const item = await this.item(db, frozen.itemId, true);
      const handler = this.handler(frozen.handlerId, frozen.handlerVersion);
      if (!('execution' in handler)) throw new Error('Handler unavailable');
      // Reviewer authority is checked before any handler callback runs.
      await this.access(db, item, handler, 'review');
      const evidence = await this.rows(
        db,
        'intake_evidence',
        "item_id=? AND state='durable'",
        [item.id],
      );
      if (
        !handler.discovery?.mediaTypes.some((type) =>
          evidence.some((entry) => entry.media_type === type),
        )
      )
        throw new Error('Handler unavailable');
      if (await this.disposition(db, String(item.id)))
        throw new Error('Item resolved');
      const attempt = await this.currentAttempt(db, item);
      const actionKey = `reviewer:${frozen.requestId}`;
      const provenance = canonical({
        origin: 'reviewer-selected',
        intentionKey: actionKey,
        reviewer: this.scope.actorId,
        reason: frozen.reason ?? '',
      });
      let [action] = await this.rows(
        db,
        'intake_actions',
        'item_id=? AND action_key=?',
        [item.id, actionKey],
      );
      if (action && canonical(object(action.data)) !== provenance)
        throw new Error('Action identity conflict');
      action ??= await this.insert(db, 'intake_actions', {
        item_id: item.id,
        action_key: actionKey,
        state: 'proposed',
        proposal_revision: 0,
        review_version: 0,
        execution_attempt: 0,
        fence: 0,
        result_digest: '',
        data: provenance,
      });
      // A replayed request re-previews against its original revision so the
      // publication ledger can compare the identical request hash.
      const replayed = (
        await this.rows(db, 'intake_proposals', 'action_id=?', [action.id])
      ).find((row) => object(row.data).requestId === frozen.requestId);
      const preview: PreviewProposalInput = {
        itemId: String(item.id),
        actionId: String(action.id),
        attemptId: String(attempt.id),
        expectedRevision: replayed
          ? Number(replayed.revision) - 1
          : Number(action.proposal_revision),
        requestId: frozen.requestId,
        handlerId: handler.id,
        handlerVersion: handler.version,
        args: frozen.args,
      };
      // The reviewer typed these arguments: a schema or `validate` refusal is
      // correctable inline. The transaction rolls back the new action row.
      const binding = await this.buildBinding(db, item, preview, true);
      // The routing choice becomes feedback only once the reviewer approves it.
      return this.publish(db, item, preview, binding);
    });
  }
  /** The full disposition (reviewer, reason) under the current reviewer authority. */
  async getItemDisposition(
    itemId: string,
  ): Promise<ItemDisposition | undefined> {
    return this.tx(async (db) => {
      const item = await this.item(db, itemId);
      await this.reviewerAccess(db, item);
      const row = await this.disposition(db, String(item.id));
      return row ? this.dispositionDTO(row) : undefined;
    });
  }
  /**
   * A failed attempt's opt-in diagnostic capture (#4285) under the current
   * reviewer authority for this item, inside the caller's tenant and
   * confidential scope; every denial fails closed before the row is read.
   */
  async getFailedAttemptCapture(
    itemId: string,
    attemptId?: string,
  ): Promise<FailedAttemptCapture | null> {
    return this.tx(async (db) => {
      const item = await this.item(db, itemId);
      await this.reviewerAccess(db, item);
      let id = attemptId;
      if (id === undefined) {
        const [analysis] = await this.rows(
          db,
          'intake_analyses',
          'item_id=? AND revision=?',
          [item.id, item.analysis_revision],
        );
        if (!analysis?.current_attempt_id)
          throw new Error('Analysis unavailable');
        id = String(analysis.current_attempt_id);
      }
      const [attempt] = await this.rows(
        db,
        'intake_analysis_attempts',
        'id=? AND item_id=?',
        [id, item.id],
      );
      if (!attempt) throw new Error('Analysis unavailable');
      const capture = storedFailureCapture(object(attempt.data).failureCapture);
      if (!capture || !attempt.safe_error) return null;
      return {
        itemId: String(item.id),
        attemptId: String(attempt.id),
        source: capture.source,
        status: capture.status,
        ...(capture.status === 'captured' ? { text: capture.text } : {}),
        truncated: capture.truncated,
        redacted: capture.redacted,
        maxBytes: capture.maxBytes,
        capturedAt: capture.capturedAt,
      };
    });
  }
  /** Close an item as handled without an action. Terminal; replay returns the same disposition. */
  async resolveItem(
    input: ResolveItemInput,
    expected?: ResolveSnapshot,
  ): Promise<ItemDisposition> {
    const frozen = JSON.parse(
      canonical(JSON.parse(JSON.stringify(input))),
    ) as ResolveItemInput;
    id(frozen.requestId);
    if (
      frozen.disposition !== 'resolve_no_action' ||
      (frozen.reason !== undefined &&
        (typeof frozen.reason !== 'string' || frozen.reason.length > 2048))
    )
      throw new Error('Invalid disposition');
    return this.tx(async (db) => {
      const item = await this.item(db, frozen.itemId, true);
      const { policy } = await this.reviewerAccess(db, item);
      const requestHash = intakeBindingDigest(frozen);
      const key = `disposition:${frozen.requestId}`;
      const existing = await this.disposition(db, String(item.id));
      // Compare under the same item lock that fences extraction and closure.
      if (
        expected &&
        (existing ||
          Number(item.analysis_revision) !== expected.analysisRevision ||
          item.processing_state !== expected.processingState)
      )
        throw new ResolveSnapshotStaleError();
      if (existing) {
        const data = object(existing.data);
        if (
          existing.request_key === key &&
          data.requestHash === requestHash &&
          data.reviewer === this.scope.actorId
        )
          return this.dispositionDTO(existing);
        throw new Error('Item resolved');
      }
      const pending: Row[] = [];
      for (const action of await this.rows(
        db,
        'intake_actions',
        "item_id=? AND state IN ('authorized','executing','outcome_unknown','succeeded')",
        [item.id],
      ))
        if (
          action.state !== 'authorized' ||
          (await this.approvalLive(db, action))
        )
          pending.push(action);
      if (pending.length)
        throw new Error('Item has pending or applied actions');
      if (!this.retained(item))
        throw new RetentionExpired(String(item.id), time(item.expires_at));
      let attempt: Row | undefined;
      try {
        attempt = await this.currentAttempt(db, item);
      } catch {
        attempt = undefined;
      }
      // A closed item is never sent to a provider again: supersede queued or
      // running analysis under the item lock, as a new revision would.
      for (const table of ['intake_analysis_attempts', 'intake_analyses'])
        await db.query(
          `UPDATE ${table} SET state='superseded' WHERE tenant_id=? AND confidential_scope_id=? AND item_id=? AND state IN ('queued','running')`,
          this.scope.tenantId,
          this.scope.confidentialScopeId,
          item.id,
        );
      await db.query(
        "UPDATE intake_dispatches SET state='completed' WHERE tenant_id=? AND confidential_scope_id=? AND item_id=? AND state<>'completed'",
        this.scope.tenantId,
        this.scope.confidentialScopeId,
        item.id,
      );
      const row = await this.insert(db, 'intake_dispositions', {
        item_id: item.id,
        request_key: key,
        disposition: 'resolved_no_action',
        data: canonical({
          reviewer: this.scope.actorId,
          reason: frozen.reason ?? '',
          requestId: frozen.requestId,
          requestHash,
          decidedAt: this.now().toISOString(),
          attemptId: attempt ? String(attempt.id) : null,
          attemptDigest: attempt ? String(attempt.output_digest) : null,
          policyVersions: policy.versions,
        }),
      });
      if (attempt)
        await this.routingFeedback(db, item, attempt, {
          requestId: frozen.requestId,
          reason: frozen.reason ?? '',
        });
      return this.dispositionDTO(row);
    });
  }
  async previewPlan(input: PreviewPlanInput): Promise<PlanReview> {
    const frozen = JSON.parse(canonical(input)) as PreviewPlanInput;
    id(frozen.planKey);
    id(frozen.requestId);
    return this.tx(async (db) => {
      const item = await this.item(db, frozen.itemId, true);
      const handler = this.handler(frozen.handlerId, frozen.handlerVersion);
      if (!('expand' in handler) || !('playbookKey' in handler.operation))
        throw new Error('Playbook handler required');
      const { policy, context } = await this.access(
        db,
        item,
        handler,
        'preview',
      );
      this.validate(handler.argsSchema, frozen.args, policy.maxBytes, true);
      if (!(await handler.validate(frozen.args, context)).ok)
        throw new HandlerArgumentsInvalidError('Invalid plan arguments');
      const preview = await handler.preview(frozen.args, context);
      if (
        canonical(preview.normalizedArgs) !== canonical(frozen.args) ||
        Buffer.byteLength(canonical(preview)) > policy.maxBytes
      )
        throw new Error('Invalid plan preview');
      for (const target of preview.targetPreconditions)
        await context.assertTarget(target.model, target.id, target.revision);
      const resolved = await resolvePlaybook(handler.operation.playbookKey, {
        db,
        tenantId: this.scope.tenantId,
        plane: 'server',
        classifier: ({ model, action }) => {
          const match = this.config.handlers.find(
            (entry) =>
              'execution' in entry &&
              entry.operation.model === model &&
              entry.operation.action === action,
          );
          return match && 'execution' in match ? match.capability : undefined;
        },
      });
      if (
        !resolved.ok ||
        intakeBindingDigest(resolved.plan) !==
          handler.operation.definitionHash ||
        resolved.plan.steps.some(
          (step) =>
            step.step.kind !== 'operation' || !step.classificationDeclared,
        )
      )
        throw new Error('Playbook unavailable');
      const existing = await this.rows(
        db,
        'intake_plans',
        'item_id=? AND plan_key=?',
        [item.id, frozen.planKey],
      );
      const replay = existing.find(
        (plan) => object(plan.data).requestId === frozen.requestId,
      );
      if (replay) {
        if (object(replay.data).requestHash !== intakeBindingDigest(frozen))
          throw new Error('Plan request conflict');
        const steps = object(replay.data).steps as Array<{ actionId: string }>;
        return {
          id: String(replay.id),
          key: frozen.planKey,
          revision: Number(replay.revision),
          digest: String(replay.digest),
          steps: await Promise.all(
            steps.map(async (step) => {
              const bound = await this.bound(db, step.actionId);
              await this.feedbackLineage(db, bound);
              return this.review(bound);
            }),
          ),
        };
      }
      if (
        Math.max(0, ...existing.map((plan) => Number(plan.revision))) !==
        frozen.expectedRevision
      )
        throw new Error('Plan conflict');
      const expanded = await handler.expand(frozen.args, resolved.plan);
      if (
        !expanded.length ||
        expanded.length !== resolved.plan.steps.length ||
        expanded.length > policy.maxSteps
      )
        throw new Error('Invalid expansion');
      const revision = frozen.expectedRevision + 1;
      const reviews: ProposalReview[] = [];
      const created = new Set<string>();
      for (const [index, step] of expanded.entries()) {
        const operation = resolved.plan.steps[index].step;
        const adapter = this.operation(
          this.handler(step.handlerId, step.handlerVersion),
        );
        if (
          step.stepIndex !== index ||
          operation.kind !== 'operation' ||
          adapter.operation.model !== operation.model ||
          adapter.operation.action !== operation.action
        )
          throw new Error('Invalid expansion operation');
        const actionKey = `plan:${frozen.planKey}:${index}`;
        let [action] = await this.rows(
          db,
          'intake_actions',
          'item_id=? AND action_key=?',
          [item.id, actionKey],
        );
        if (!action)
          action = await this.insert(db, 'intake_actions', {
            item_id: item.id,
            action_key: actionKey,
            state: 'proposed',
            proposal_revision: 0,
            review_version: 0,
            execution_attempt: 0,
            fence: 0,
            result_digest: '',
            data: canonical({ planKey: frozen.planKey, stepIndex: index }),
          });
        const dependencies: Record<string, ResultReference> = {};
        for (const [field, dependency] of Object.entries(step.resultBindings)) {
          if (
            !Number.isSafeInteger(dependency.stepIndex) ||
            dependency.stepIndex < 0 ||
            dependency.stepIndex >= index
          )
            throw new Error('Invalid expansion dependency');
          const earlier = reviews[dependency.stepIndex];
          dependencies[field] = {
            actionId: earlier.actionId,
            proposalRevision: earlier.revision,
            resultField: dependency.resultField,
            expectedModel: dependency.expectedModel,
          };
        }
        if (action.state === 'succeeded') {
          const pinned = await this.bound(db, String(action.id));
          if (
            pinned.handler.id !== step.handlerId ||
            pinned.handler.version !== step.handlerVersion ||
            canonical(pinned.binding.args) !== canonical(step.args) ||
            canonical(pinned.binding.dependencies) !== canonical(dependencies)
          )
            throw new Error('Completed plan step is immutable');
          reviews.push(this.review(pinned));
          continue;
        }
        const proposalInput: PreviewProposalInput = {
          itemId: frozen.itemId,
          attemptId: frozen.attemptId,
          actionId: String(action.id),
          expectedRevision: Number(action.proposal_revision),
          requestId: `plan:${frozen.requestId}:${index}`,
          handlerId: step.handlerId,
          handlerVersion: step.handlerVersion,
          args: step.args,
          dependencies,
        };
        const binding = await this.buildBinding(db, item, proposalInput);
        const review = await this.publish(db, item, proposalInput, binding);
        created.add(review.proposalId);
        reviews.push(review);
      }
      // All intermediate rows are uncommitted: seal every new binding before publication.
      const bindings = await Promise.all(
        reviews.map(async (review) => {
          const [proposal] = await this.rows(db, 'intake_proposals', 'id=?', [
            review.proposalId,
          ]);
          return {
            actionId: review.actionId,
            proposalRevision: review.revision,
            binding: object(proposal.data).binding,
          };
        }),
      );
      const digest = intakeBindingDigest({
        definition: resolved.plan,
        preview,
        handlerId: handler.id,
        handlerVersion: handler.version,
        args: frozen.args,
        revision,
        bindings,
      });
      for (const review of reviews) {
        if (!created.has(review.proposalId)) continue;
        const [proposal] = await this.rows(db, 'intake_proposals', 'id=?', [
          review.proposalId,
        ]);
        const data = object(proposal.data);
        const binding = {
          ...object(data.binding),
          plan: {
            key: frozen.planKey,
            revision,
            digest,
            display: preview.display,
          },
        };
        const [attempt] = await this.rows(
          db,
          'intake_analysis_attempts',
          'id=?',
          [proposal.analysis_attempt_id],
        );
        const [analysis] = await this.rows(db, 'intake_analyses', 'id=?', [
          proposal.analysis_id,
        ]);
        const bindingHash = intakeBindingDigest({
          binding,
          attemptId: attempt.id,
          attemptDigest: attempt.output_digest,
          inputDigest: analysis.input_digest,
        });
        await db.query(
          'UPDATE intake_proposals SET binding_hash=?,data=? WHERE id=? AND tenant_id=? AND confidential_scope_id=?',
          bindingHash,
          canonical({ ...data, binding }),
          proposal.id,
          this.scope.tenantId,
          this.scope.confidentialScopeId,
        );
        review.bindingHash = bindingHash;
        review.display = {
          step: object(object(data.binding).display),
          plan: preview.display,
        };
      }
      const plan = await this.insert(db, 'intake_plans', {
        item_id: item.id,
        plan_key: frozen.planKey,
        revision,
        digest,
        data: canonical({
          requestId: frozen.requestId,
          requestHash: intakeBindingDigest(frozen),
          handlerId: handler.id,
          handlerVersion: handler.version,
          definition: resolved.plan,
          preview,
          args: frozen.args,
          steps: reviews.map((review) => ({
            actionId: review.actionId,
            proposalRevision: review.revision,
          })),
        }),
      });
      for (const review of reviews)
        await this.feedbackLineage(
          db,
          await this.bound(
            db,
            review.actionId,
            false,
            false,
            review.proposalId,
          ),
        );
      return {
        id: String(plan.id),
        key: frozen.planKey,
        revision,
        digest,
        steps: reviews,
      };
    });
  }
  async applyPlan(planId: string): Promise<ActionResult[]> {
    const [plan] = await this.rows(this.db, 'intake_plans', 'id=?', [planId]);
    if (!plan) throw new Error('Plan unavailable');
    const item = await this.item(this.db, String(plan.item_id));
    const data = object(plan.data);
    const handler = this.handler(
      String(data.handlerId),
      String(data.handlerVersion),
    );
    await this.access(this.db, item, handler, 'execute');
    const steps = data.steps as Array<{
      actionId: string;
      proposalRevision: number;
    }>;
    const results: ActionResult[] = [];
    for (const step of steps) {
      const bound = await this.bound(this.db, step.actionId);
      if (
        Number(bound.proposal.revision) !== step.proposalRevision ||
        (bound.action.state !== 'succeeded' &&
          bound.binding.plan?.digest !== plan.digest)
      )
        throw new Error('Plan superseded');
      let result: ActionResult;
      try {
        result = await this.applyAction(step.actionId);
      } catch {
        result = { state: 'failed', actionId: step.actionId };
      }
      results.push(result);
      if (
        result.state !== 'succeeded' &&
        object(data.definition).onStepFailure === 'abort'
      )
        break;
    }
    return results;
  }
  /** The recorded submitter decides their own proposal under `review_own`
   * authority. Apply remains the ordinary once-only path under live grants. */
  async submitOwnDecision(input: ReviewInput): Promise<ProposalReview> {
    return this.submitDecision(input, 'review_own');
  }
  /** Bounded listing of this actor's own active submissions with their saved
   * reviews. The submitter column is the authenticated receipt actor recorded by
   * the server; every page reloads current item/handler/target authority. */
  async listOwnProposals(
    input: OwnProposalsInput = {},
  ): Promise<OwnProposalsPage> {
    const limit = input.limit ?? 20;
    if (
      !Number.isSafeInteger(limit) ||
      limit < 1 ||
      limit > 50 ||
      (input.cursor !== undefined && !UUID_CURSOR.test(input.cursor))
    )
      throw new Error('Invalid review page');
    // Unreadable rows are skipped before anything about them is projected, and
    // the cursor only names an emitted item when a further readable item was
    // actually found, so neither page shape nor cursor reveals them. Skipping
    // OWN_SCAN_CEILING hidden rows in one call fails closed with an error; a
    // short page or a cursor never stands in for an unfinished scan.
    const readable: Row[] = [];
    let more = false;
    let after = input.cursor;
    let hidden = 0;
    scan: for (;;) {
      const batch = (
        await this.db.query(
          `SELECT * FROM intake_items WHERE tenant_id=? AND confidential_scope_id=? AND submitter_id=? AND visibility='active' AND expires_at>?${after ? ' AND id>?' : ''} ORDER BY id LIMIT ?`,
          this.scope.tenantId,
          this.scope.confidentialScopeId,
          this.scope.actorId,
          this.now().toISOString(),
          ...(after ? [after] : []),
          OWN_SCAN_BATCH,
        )
      ).rows as Row[];
      for (const row of batch) {
        if (await this.readableOwn(row)) {
          if (readable.length === limit) {
            more = true;
            break scan;
          }
          readable.push(row);
        } else if (++hidden >= OWN_SCAN_CEILING)
          throw new Error('Own proposal scan limit');
      }
      if (batch.length < OWN_SCAN_BATCH) break;
      after = String(batch[batch.length - 1].id);
    }
    // Host target checks are callbacks: on this surface any throw from one
    // means "unavailable" and its text never reaches the submitter. Our own
    // integrity, validation and database errors still propagate.
    const reviews = new IntakeExecutionService(this.options, {
      ...this.config,
      assertTarget: async (target) => {
        try {
          const item = await this.item(target.db, target.itemId);
          return await this.config.assertTarget({
            ...target,
            analysisRevision: Number(item.analysis_revision),
          });
        } catch {
          throw new IntakeAccessDeniedError();
        }
      },
    });
    const items: OwnProposalsPage['items'] = [];
    for (const row of readable) {
      const item: IntakeItemDTO = {
        id: String(row.id),
        receiptState: String(row.receipt_state),
        processingState: String(row.processing_state),
        analysisRevision: Number(row.analysis_revision),
        cancelled: !!row.cancelled,
        traceId: String(row.trace_id),
      };
      // A readable item whose reviews are denied (handler or target access)
      // must not hide the others; the entry says only that it is unavailable.
      // Integrity, validation and database errors still propagate.
      try {
        items.push({
          item,
          reviews: await reviews.listReviews(item.id, { limit: 50 }),
        });
      } catch (error) {
        if (!(error instanceof IntakeAccessDeniedError)) throw error;
        items.push({ item, reviews: null, unavailable: true });
      }
    }
    return {
      items,
      ...(more && items.length
        ? { nextCursor: items[items.length - 1].item.id }
        : {}),
    };
  }
  /** Once a privacy-redacted item has no external action left to reconcile,
   * drop the principal that redaction had to retain for it. Caller holds the
   * item lock. */
  private async releaseRedactedPrincipal(
    db: DatabaseInterface,
    itemId: string,
  ): Promise<void> {
    const [item] = await this.rows(db, 'intake_items', 'id=?', [itemId]);
    if (!item || item.visibility === 'active') return;
    const unfinished = await this.rows(
      db,
      'intake_actions',
      `item_id=? AND state IN (${UNFINISHED_ACTION_STATES.map(() => '?').join(',')})`,
      [itemId, ...UNFINISHED_ACTION_STATES],
    );
    if (unfinished.length) return;
    const data = object(item.data);
    const ceiling = object(data.capturedCeiling ?? {});
    const released = redactedCeiling(ceiling, false);
    if (canonical(released) === canonical(ceiling)) return;
    await db.query(
      'UPDATE intake_items SET data=? WHERE tenant_id=? AND confidential_scope_id=? AND id=?',
      canonical({ ...data, capturedCeiling: released }),
      this.scope.tenantId,
      this.scope.confidentialScopeId,
      itemId,
    );
  }
  /** Only an explicit denial hides a row; a failing grant store propagates
   * instead of silently shrinking the list. */
  private async readableOwn(row: Row): Promise<boolean> {
    const capturedCeiling = object(object(row.data).capturedCeiling ?? {});
    try {
      return (
        (await this.options.authorize({
          scope: this.scope,
          operation: 'read',
          capturedCeiling,
          db: this.db,
        })) === true
      );
    } catch (error) {
      if (error instanceof IntakeAccessDeniedError) return false;
      throw error;
    }
  }
}

/** A jobs answer only wakes execution; the ledger's authoritative decision still gates apply. */
export async function continueIntakeReview(
  service: {
    getAction(id: string): Promise<ProposalReview>;
    applyAction(id: string): Promise<ActionResult>;
  },
  actionId: string,
  task: NonNullable<JobExecutionContext['task']>,
): Promise<ActionResult> {
  await task.assertAuthorized();
  const review = await service.getAction(actionId);
  if (review.state === 'waiting_review') {
    await task.requestContinuation(
      {
        recordId: actionId,
        revision: `${review.revision}:${review.bindingHash}`,
        inputKey: 'review',
      },
      {
        actionId,
        proposalRevision: review.revision,
        bindingHash: review.bindingHash,
        instruction: 'Use the authenticated application review service.',
      },
    );
    await task.assertAuthorized();
    const current = await service.getAction(actionId);
    if (current.state === 'waiting_review')
      return { state: 'waiting_review', actionId };
    if (
      current.revision !== review.revision ||
      current.bindingHash !== review.bindingHash
    )
      throw new Error('Review continuation superseded');
  }
  await task.assertAuthorized();
  return service.applyAction(actionId);
}
