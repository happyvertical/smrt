import { randomUUID } from 'node:crypto';
import {
  type AiRunCheckpoint,
  type AiRunClaimFence,
  AiRunError,
  type AiRunEvent,
  type AiRunRow,
  appendAiRunEvent,
  cancelAiRun,
  type ExternalAgentUsageBinding,
  ExternalAgentUsageRecorder,
  type ExternalAgentUsageReport,
  finishAiRun,
  getAiRun,
  listAiRunEvents,
  listAiRuns,
  lockAiRunChainFenced,
  openAiRun,
  readAiRunCheckpoint,
  resumeAiRun,
  saveAiRunCheckpoint,
  waitAiRunApproval,
  withAiRunTransaction,
} from '@happyvertical/smrt-core';
import type { DatabaseInterface } from '@happyvertical/sql';

export const EXTERNAL_CODING_AGENT_RUN_TYPE =
  '@happyvertical/smrt-agents:external-coding-agent';
const sessionKey = 'session';
const attemptKey = 'attempt';
const outcomeName = 'external-coding-agent.outcome';
const answerName = 'external-coding-agent.answer';

type UsageScope = Pick<
  ExternalAgentUsageBinding,
  'workspaceId' | 'projectId' | 'taskId' | 'role'
>;

export interface OpenExternalCodingAgentSession {
  /** Authenticated application identity responsible for this session's inbox. */
  supervisorId: string;
  /** Application-owned subject identifier, for example a Work task ID. */
  subjectRef?: string;
  parentSessionId?: string;
  /** The session's immutable usage ownership. Defaults to tenant-level usage. */
  usageScope?: UsageScope;
}

interface SessionState {
  kind: 'session';
  activeAttemptId: string | null;
  subjectRef?: string;
  usageScope: UsageScope;
}

export interface ExternalCodingAgentAuthorization {
  action:
    | 'open-session'
    | 'open-child-session'
    | 'inspect-session'
    | 'start-attempt'
    | 'report'
    | 'read-outcomes'
    | 'answer'
    | 'read-answer'
    | 'record-usage'
    | 'close-session';
  tenantId: string;
  actorId: string;
  supervisorId: string;
  subjectRef?: string;
  sessionId: string;
  parentSessionId: string | null;
  attemptId?: string;
  runnerId?: string;
  usageScope: Readonly<UsageScope>;
}

export interface ExternalCodingAgentRunsOptions {
  db: DatabaseInterface;
  /** Supply the authenticated tenant and actor from the host, independent of request bodies. */
  tenantId: string;
  actorId: string;
  usageTracking: boolean;
  /** A local, read-only authorization check using the provided transaction executor. */
  authorize: (
    request: ExternalCodingAgentAuthorization,
    db: DatabaseInterface,
  ) => boolean | Promise<boolean>;
  /** Optional host claim for live runner operations, checked before taking run locks. */
  runnerFence?: AiRunClaimFence;
}

export interface ExternalCodingAgentAttemptTarget {
  sessionId: string;
  attemptId: string;
  revision: number;
}

export interface StartExternalCodingAgentAttempt {
  sessionId: string;
  runnerId: string;
  /** The current attempt ID, or null for the first attempt. */
  replacesAttemptId: string | null;
}

export type ExternalCodingAgentOutcomeKind =
  | 'needs-input'
  | 'completed'
  | 'failed';

export interface ReportExternalCodingAgentOutcome
  extends ExternalCodingAgentAttemptTarget {
  outcome: ExternalCodingAgentOutcomeKind;
  /** An opaque reference to host content. Required for needs-input. */
  payloadRef?: string;
}

export interface ExternalCodingAgentOutcome
  extends ExternalCodingAgentAttemptTarget {
  id: string;
  sequence: number;
  outcome: ExternalCodingAgentOutcomeKind;
  payloadRef: string | null;
}

export interface AnswerExternalCodingAgentRequest
  extends ExternalCodingAgentAttemptTarget {
  /** An opaque reference to the host's authorized answer. */
  answerRef: string;
}

export interface ExternalCodingAgentAnswer
  extends ExternalCodingAgentAttemptTarget {
  /** Stable delivery key. The runner uses it to apply the command idempotently. */
  id: string;
  requestId: string;
  answerRef: string;
}

export class ExternalCodingAgentRunError extends AiRunError {
  constructor(
    readonly reason: 'unavailable' | 'stale' | 'conflict' | 'pending',
  ) {
    super(
      `External coding agent run: ${reason}`,
      'EXTERNAL_CODING_AGENT_RUN',
      'runtime',
      { reason },
    );
  }
}

interface Session {
  run: AiRunRow;
  checkpoint: AiRunCheckpoint;
  state: SessionState;
}

function identifier(value: unknown): asserts value is string {
  if (
    typeof value !== 'string' ||
    !value.trim() ||
    value.length > 256 ||
    [...value].some((character) => character.charCodeAt(0) < 32) ||
    /\p{Surrogate}/u.test(value)
  ) {
    throw new TypeError('Expected a bounded, nonempty identifier');
  }
}

function revision(value: unknown): asserts value is number {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 0) {
    throw new TypeError('Expected a nonnegative integer revision');
  }
}

function outcomeId(attemptId: string, reportedRevision: number): string {
  return `external-coding-agent:outcome:${attemptId}:${reportedRevision}`;
}

function answerId(attemptId: string, resumedRevision: number): string {
  return `external-coding-agent:answer:${attemptId}:${resumedRevision}`;
}

function outcomeKind(value: unknown): value is ExternalCodingAgentOutcomeKind {
  return value === 'needs-input' || value === 'completed' || value === 'failed';
}

function toOutcome(event: AiRunEvent): ExternalCodingAgentOutcome {
  if (
    !event.childRunId ||
    event.stepIndex === null ||
    !outcomeKind(event.status)
  ) {
    throw new Error('Invalid stored external coding agent outcome');
  }
  return {
    id: event.id,
    sequence: event.seq,
    sessionId: event.runId,
    attemptId: event.childRunId,
    revision: event.stepIndex,
    outcome: event.status,
    payloadRef: event.payloadRef,
  };
}

/** Durable server-side lifecycle for agents that execute in an external harness. */
export class ExternalCodingAgentRuns {
  private readonly db: DatabaseInterface;
  private readonly tenantId: string;
  private readonly actorId: string;
  private readonly usageTracking: boolean;
  private readonly authorize: ExternalCodingAgentRunsOptions['authorize'];
  private readonly runnerFence: AiRunClaimFence | undefined;

  constructor(options: ExternalCodingAgentRunsOptions) {
    identifier(options.tenantId);
    identifier(options.actorId);
    this.db = options.db;
    this.tenantId = options.tenantId;
    this.actorId = options.actorId;
    this.usageTracking = options.usageTracking;
    this.authorize = options.authorize;
    this.runnerFence = options.runnerFence;
  }

  async openSession(input: OpenExternalCodingAgentSession) {
    const { supervisorId, subjectRef, parentSessionId, usageScope } = input;
    identifier(supervisorId);
    if (subjectRef !== undefined) identifier(subjectRef);
    if (parentSessionId !== undefined) identifier(parentSessionId);
    const usage: UsageScope = usageScope
      ? {
          workspaceId: usageScope.workspaceId,
          role: usageScope.role,
          ...(usageScope.projectId === undefined
            ? {}
            : { projectId: usageScope.projectId }),
          ...(usageScope.taskId === undefined
            ? {}
            : { taskId: usageScope.taskId }),
        }
      : { workspaceId: this.tenantId, role: 'runner' };
    for (const value of Object.values(usage)) identifier(value);
    if (usage.taskId !== undefined && usage.projectId === undefined) {
      throw new TypeError('Task usage requires a project');
    }
    const sessionId = randomUUID();
    return withAiRunTransaction(this.db, async (tx) => {
      if (parentSessionId !== undefined) {
        const parent = await this.loadSession(tx.db, parentSessionId);
        const chain = await lockAiRunChainFenced(
          tx,
          parentSessionId,
          undefined,
          this.tenantId,
        );
        await this.checkAccess(tx.db, 'open-child-session', parent);
        this.requireRunningChain(chain);
      }
      await this.requireAccess(tx.db, {
        action: 'open-session',
        sessionId,
        parentSessionId: parentSessionId ?? null,
        supervisorId,
        subjectRef,
        usageScope: { ...usage },
      });
      await openAiRun(this.store(tx.db), {
        id: sessionId,
        type: EXTERNAL_CODING_AGENT_RUN_TYPE,
        definitionKey: sessionKey,
        parentRunId: parentSessionId,
        ownerId: supervisorId,
        durable: true,
        checkpoint: {
          state: {
            kind: 'session',
            activeAttemptId: null,
            subjectRef,
            usageScope: usage,
          } satisfies SessionState,
        },
      });
      return { sessionId, parentSessionId: parentSessionId ?? null };
    });
  }

  /** Recover the active attempt identity after a host restart or an interrupted start. */
  async getSession(sessionId: string) {
    identifier(sessionId);
    return withAiRunTransaction(this.db, async ({ db }) => {
      const session = await this.loadSession(db, sessionId);
      await this.checkAccess(db, 'inspect-session', session);
      return {
        sessionId,
        parentSessionId: session.run.parentRunId,
        activeAttemptId: session.state.activeAttemptId,
        status: session.run.status,
      };
    });
  }

  async startAttempt(
    input: StartExternalCodingAgentAttempt,
  ): Promise<ExternalCodingAgentAttemptTarget> {
    const { sessionId, runnerId, replacesAttemptId } = input;
    identifier(sessionId);
    identifier(runnerId);
    if (replacesAttemptId !== null) identifier(replacesAttemptId);
    const attemptId = randomUUID();
    return withAiRunTransaction(this.db, async (tx) => {
      await this.loadSession(tx.db, sessionId);
      const chain = await lockAiRunChainFenced(
        tx,
        sessionId,
        undefined,
        this.tenantId,
      );
      const session = await this.loadSession(tx.db, sessionId);
      await this.checkAccess(tx.db, 'start-attempt', session, {
        attemptId,
        runnerId,
      });
      this.requireRunningChain(chain);
      if (session.state.activeAttemptId !== replacesAttemptId) {
        throw new ExternalCodingAgentRunError('stale');
      }
      if (replacesAttemptId !== null) {
        await cancelAiRun(tx.db, replacesAttemptId);
      }
      await openAiRun(this.store(tx.db), {
        id: attemptId,
        type: EXTERNAL_CODING_AGENT_RUN_TYPE,
        definitionKey: attemptKey,
        parentRunId: sessionId,
        ownerId: runnerId,
        durable: true,
        checkpoint: { state: { replacesAttemptId } },
      });
      await saveAiRunCheckpoint(tx.db, sessionId, {
        expectedRevision: session.checkpoint.revision,
        state: { ...session.state, activeAttemptId: attemptId },
      });
      return { sessionId, attemptId, revision: 0 };
    });
  }

  /** Accept one outcome for a runner revision, or return the receipt for an exact replay. */
  async report(
    input: ReportExternalCodingAgentOutcome,
  ): Promise<ExternalCodingAgentOutcome> {
    const {
      sessionId,
      attemptId,
      revision: reportedRevision,
      outcome,
      payloadRef,
    } = input;
    if (!outcomeKind(outcome))
      throw new TypeError('Unknown external coding agent outcome');
    if (outcome === 'needs-input' || payloadRef !== undefined)
      identifier(payloadRef);
    return this.withAttempt(
      { sessionId, attemptId, revision: reportedRevision },
      'report',
      async (db, session, chain) => {
        const id = outcomeId(attemptId, reportedRevision);
        const [prior] = await this.events(db, sessionId, outcomeName, { id });
        if (prior) {
          if (
            prior.status !== outcome ||
            prior.payloadRef !== (payloadRef ?? null)
          ) {
            throw new ExternalCodingAgentRunError('conflict');
          }
          return toOutcome(prior);
        }
        this.requireRunningChain(chain);
        const current = await this.activeCheckpoint(
          db,
          session,
          attemptId,
          reportedRevision,
        );
        const next = await saveAiRunCheckpoint(db, attemptId, {
          expectedRevision: reportedRevision,
          state: current.state,
        });
        if (outcome === 'needs-input') await waitAiRunApproval(db, attemptId);
        else
          await finishAiRun(db, attemptId, {
            status: outcome === 'completed' ? 'done' : 'failed',
          });
        const { seq } = await appendAiRunEvent(db, sessionId, {
          id,
          type: 'observation',
          name: outcomeName,
          status: outcome,
          stepIndex: next,
          childRunId: attemptId,
          payloadRef,
        });
        return {
          id,
          sequence: seq,
          sessionId,
          attemptId,
          revision: next,
          outcome,
          payloadRef: payloadRef ?? null,
        };
      },
    );
  }

  /** The supervisor advances its durable cursor only after processing these receipts. */
  async readOutcomes(
    sessionId: string,
    options: { after?: number; limit?: number } = {},
  ): Promise<ExternalCodingAgentOutcome[]> {
    identifier(sessionId);
    const { after, limit } = options;
    // Embedded root handles can share a connection with an open write.
    // Take the same transaction queue so the inbox never surfaces that write early.
    return withAiRunTransaction(this.db, async ({ db }) => {
      const session = await this.loadSession(db, sessionId);
      await this.checkSupervisor(db, 'read-outcomes', session);
      return (
        await this.events(db, sessionId, outcomeName, { after, limit })
      ).map(toOutcome);
    });
  }

  /** Commit one answer command and resume the exact waiting revision in the same transaction. */
  async answer(
    input: AnswerExternalCodingAgentRequest,
  ): Promise<ExternalCodingAgentAnswer> {
    const {
      sessionId,
      attemptId,
      revision: requestedRevision,
      answerRef,
    } = input;
    identifier(answerRef);
    return this.withAttempt(
      { sessionId, attemptId, revision: requestedRevision },
      'answer',
      async (db, session, chain) => {
        this.requireRunningChain(chain.slice(0, -1));
        if (
          chain.at(-1)?.status !== 'waiting-approval' ||
          requestedRevision === 0
        ) {
          throw new ExternalCodingAgentRunError('stale');
        }
        const current = await this.activeCheckpoint(
          db,
          session,
          attemptId,
          requestedRevision,
        );
        const requestId = outcomeId(attemptId, requestedRevision - 1);
        const [request] = await this.events(db, sessionId, outcomeName, {
          id: requestId,
        });
        if (request?.status !== 'needs-input')
          throw new ExternalCodingAgentRunError('stale');
        await resumeAiRun(db, attemptId);
        const resumed = await saveAiRunCheckpoint(db, attemptId, {
          expectedRevision: requestedRevision,
          state: current.state,
        });
        const id = answerId(attemptId, resumed);
        await appendAiRunEvent(db, attemptId, {
          id,
          type: 'action',
          name: answerName,
          parentEventId: requestId,
          payloadRef: answerRef,
        });
        return {
          id,
          requestId,
          answerRef,
          sessionId,
          attemptId,
          revision: resumed,
        };
      },
    );
  }

  /** Reload a committed command after a disconnect. An obsolete revision is refused. */
  async readAnswer(
    input: ExternalCodingAgentAttemptTarget,
  ): Promise<ExternalCodingAgentAnswer | null> {
    const { sessionId, attemptId, revision: resumed } = input;
    return this.withAttempt(
      { sessionId, attemptId, revision: resumed },
      'read-answer',
      async (db, session, chain) => {
        this.requireRunningChain(chain);
        await this.activeCheckpoint(db, session, attemptId, resumed);
        const [event] = await this.events(db, attemptId, answerName, {
          id: answerId(attemptId, resumed),
        });
        if (!event?.parentEventId || !event.payloadRef) return null;
        return {
          id: event.id,
          requestId: event.parentEventId,
          answerRef: event.payloadRef,
          sessionId,
          attemptId,
          revision: resumed,
        };
      },
    );
  }

  /** Charge exclusive provider measurements to the attempt, including late usage. */
  async recordUsage(
    target: Pick<ExternalCodingAgentAttemptTarget, 'sessionId' | 'attemptId'>,
    report: Omit<ExternalAgentUsageReport, 'binding'>,
  ) {
    const { sessionId, attemptId } = target;
    return this.withAttempt(
      { sessionId, attemptId, revision: 0 },
      'record-usage',
      async (db, session) => {
        const binding: ExternalAgentUsageBinding = {
          ...session.state.usageScope,
          tenantId: this.tenantId,
          sessionId: attemptId,
          parentSessionId: sessionId,
        };
        return new ExternalAgentUsageRecorder(
          db,
          binding,
          {
            reporterId: this.actorId,
            reporterType: 'agent',
          },
          attemptId,
        ).record({ ...report, binding });
      },
    );
  }

  /** Close an idle session after the supervisor has durably processed its inbox. */
  async closeSession(
    sessionId: string,
    deliveredThrough: number,
  ): Promise<void> {
    identifier(sessionId);
    revision(deliveredThrough);
    await withAiRunTransaction(this.db, async (tx) => {
      await this.loadSession(tx.db, sessionId);
      await lockAiRunChainFenced(tx, sessionId, undefined, this.tenantId);
      const session = await this.loadSession(tx.db, sessionId);
      await this.checkSupervisor(tx.db, 'close-session', session);
      if (session.run.status === 'done') return;
      if (session.run.status !== 'running')
        throw new ExternalCodingAgentRunError('stale');
      const pending = await this.events(tx.db, sessionId, outcomeName, {
        after: deliveredThrough,
        limit: 1,
      });
      if (pending.length > 0) throw new ExternalCodingAgentRunError('pending');
      for (const status of [
        'running',
        'waiting-approval',
        'stopped',
      ] as const) {
        const children = await listAiRuns(tx.db, {
          tenantId: this.tenantId,
          parentRunId: sessionId,
          status,
          limit: 1,
        });
        if (children.length > 0)
          throw new ExternalCodingAgentRunError('pending');
      }
      await finishAiRun(tx.db, sessionId, { status: 'done' });
    });
  }

  private async withAttempt<T>(
    target: ExternalCodingAgentAttemptTarget,
    action: 'report' | 'answer' | 'read-answer' | 'record-usage',
    run: (
      db: DatabaseInterface,
      session: Session,
      chain: AiRunRow[],
    ) => Promise<T>,
  ): Promise<T> {
    const { sessionId, attemptId } = target;
    identifier(sessionId);
    identifier(attemptId);
    revision(target.revision);
    return withAiRunTransaction(this.db, async (tx) => {
      const supervisor = action === 'answer';
      const attempt = await getAiRun(tx.db, attemptId, {
        ...this.scope(),
        ...(supervisor ? {} : { ownerId: this.actorId }),
      });
      if (
        attempt?.definitionKey !== attemptKey ||
        attempt.parentRunId !== sessionId ||
        !attempt.ownerId
      ) {
        throw new ExternalCodingAgentRunError('unavailable');
      }
      const fence =
        action === 'report' || action === 'read-answer'
          ? this.runnerFence
          : undefined;
      const chain = await lockAiRunChainFenced(
        tx,
        attemptId,
        fence,
        this.tenantId,
      );
      const session = await this.loadSession(tx.db, sessionId);
      const details = { attemptId, runnerId: attempt.ownerId };
      if (supervisor)
        await this.checkSupervisor(tx.db, action, session, details);
      else await this.checkAccess(tx.db, action, session, details);
      return run(tx.db, session, chain);
    });
  }

  private async activeCheckpoint(
    db: DatabaseInterface,
    session: Session,
    attemptId: string,
    expected: number,
  ): Promise<AiRunCheckpoint> {
    if (session.state.activeAttemptId !== attemptId) {
      throw new ExternalCodingAgentRunError('stale');
    }
    const checkpoint = await readAiRunCheckpoint(db, attemptId, this.scope());
    if (checkpoint?.revision !== expected)
      throw new ExternalCodingAgentRunError('stale');
    return checkpoint;
  }

  private async loadSession(
    db: DatabaseInterface,
    id: string,
  ): Promise<Session> {
    const run = await getAiRun(db, id, this.scope());
    if (run?.definitionKey !== sessionKey || !run.ownerId) {
      throw new ExternalCodingAgentRunError('unavailable');
    }
    const checkpoint = await readAiRunCheckpoint(db, id, this.scope());
    const state = checkpoint?.state as SessionState | null | undefined;
    if (!checkpoint || state?.kind !== 'session')
      throw new ExternalCodingAgentRunError('unavailable');
    return { run, checkpoint, state };
  }

  private async checkSupervisor(
    db: DatabaseInterface,
    action: 'read-outcomes' | 'answer' | 'close-session',
    session: Session,
    details?: { attemptId: string; runnerId: string },
  ) {
    if (session.run.ownerId !== this.actorId)
      throw new ExternalCodingAgentRunError('unavailable');
    await this.checkAccess(db, action, session, details);
  }

  private async checkAccess(
    db: DatabaseInterface,
    action: ExternalCodingAgentAuthorization['action'],
    session: Session,
    details?: { attemptId: string; runnerId: string },
  ) {
    const { run, state } = session;
    await this.requireAccess(db, {
      action,
      sessionId: run.id,
      parentSessionId: run.parentRunId,
      supervisorId: run.ownerId as string,
      subjectRef: state.subjectRef,
      usageScope: { ...state.usageScope },
      ...details,
    });
  }

  private async requireAccess(
    db: DatabaseInterface,
    context: Omit<ExternalCodingAgentAuthorization, 'tenantId' | 'actorId'>,
  ) {
    if (
      (await this.authorize(
        { ...context, tenantId: this.tenantId, actorId: this.actorId },
        db,
      )) !== true
    ) {
      throw new ExternalCodingAgentRunError('unavailable');
    }
  }

  private requireRunningChain(chain: AiRunRow[]) {
    if (
      chain[0]?.parentRunId != null ||
      chain.some((run) => run.status !== 'running')
    ) {
      throw new ExternalCodingAgentRunError('stale');
    }
  }

  private scope() {
    return { tenantId: this.tenantId, type: EXTERNAL_CODING_AGENT_RUN_TYPE };
  }

  private store(db: DatabaseInterface) {
    return { db, tenantId: this.tenantId, usageTracking: this.usageTracking };
  }

  private events(
    db: DatabaseInterface,
    runId: string,
    name: string,
    filters: { id?: string; after?: number; limit?: number },
  ) {
    return listAiRunEvents(db, runId, this.scope(), { ...filters, name });
  }
}
