import { randomUUID } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import {
  AI_RUN_HEARTBEAT_EVENT_NAME,
  type AiRunCheckpoint,
  type AiRunClaimFence,
  AiRunError,
  type AiRunEvent,
  type AiRunEventRedactor,
  type AiRunRow,
  type AiRunStatus,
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
  recordAiRunHeartbeat,
  redactAiTranscriptMessages,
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
const activityName = 'external-coding-agent.activity';
const feedNames = [activityName, outcomeName] as const;

/** Cap of one activity payload, in bytes of stored JSON. */
export const EXTERNAL_CODING_AGENT_ACTIVITY_MAX_BYTES = 4096;
const DEFAULT_STALE_AFTER_MS = 5 * 60_000;
const DEFAULT_DISCONNECTED_AFTER_MS = 60_000;
const DEFAULT_POLL_INTERVAL_MS = 1000;
const MIN_POLL_INTERVAL_MS = 50;
const MAX_POLL_INTERVAL_MS = 60_000;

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
    | 'close-session'
    | 'append-activity'
    | 'heartbeat'
    | 'read-activity';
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
  /**
   * Host redaction of activity payloads at append time, ahead of the registered
   * transcript redactor and the built-in rules. It runs inside the append
   * transaction, so it must be local and safe to repeat.
   */
  redactActivity?: AiRunEventRedactor;
  /** A connected attempt with no progress for this long reads as stale. Default 5 minutes. */
  staleAfterMs?: number;
  /** A running attempt not heard from for this long reads as disconnected. Default 1 minute. */
  disconnectedAfterMs?: number;
  /** Clock for activity, heartbeats and liveness. */
  now?: () => Date;
}

export type ExternalCodingAgentActivityType =
  | 'action'
  | 'observation'
  | 'check';

export interface AppendExternalCodingAgentActivity {
  sessionId: string;
  attemptId: string;
  /** Runner-chosen id, unique within the attempt; repeating it appends nothing. */
  eventId: string;
  type: ExternalCodingAgentActivityType;
  /** Required for a check, refused otherwise. */
  status?: 'passed' | 'failed';
  /** Small structured details. Redacted, then capped. Never send transcripts. */
  payload?: unknown;
  /** An opaque reference to host content, such as an evidence link id. */
  payloadRef?: string;
}

/** One entry of a session's feed: runner activity or an attempt outcome. */
export interface ExternalCodingAgentActivity {
  id: string;
  /** The session's cursor position. Entries ascend; numbers need not be adjacent. */
  sequence: number;
  sessionId: string;
  attemptId: string;
  type: ExternalCodingAgentActivityType | 'outcome';
  /** A check's result, or the outcome kind. */
  status: string | null;
  payload: unknown;
  payloadRef: string | null;
  truncated: boolean;
  at: Date;
}

export type ExternalCodingAgentLivenessState =
  | 'running'
  | 'stale'
  | 'disconnected'
  | 'waiting'
  | 'ended';

export interface ExternalCodingAgentLiveness {
  attemptId: string;
  status: AiRunStatus;
  state: ExternalCodingAgentLivenessState;
  /** The runner's last heartbeat. A heartbeat is not progress. */
  lastHeartbeatAt: Date | null;
  /** The attempt's last activity or outcome. */
  lastProgressAt: Date | null;
}

export interface ExternalCodingAgentActivityPage {
  sessionId: string;
  sessionStatus: AiRunStatus;
  entries: ExternalCodingAgentActivity[];
  /** Pass as `after` to continue, including after a reconnect. */
  cursor: number;
  hasMore: boolean;
  /** The active attempt, or null before the first one. */
  attempt: ExternalCodingAgentLiveness | null;
}

export interface ReadExternalCodingAgentActivity {
  /** The last processed cursor; 0 from the start. */
  after?: number;
  /** Page size, 1 to 1000. Default 100. */
  limit?: number;
}

export interface StreamExternalCodingAgentActivity
  extends ReadExternalCodingAgentActivity {
  /** Delay between reads once caught up, 50 to 60000 ms. Default 1000. */
  pollIntervalMs?: number;
  /** Ends the stream, for example when the subscriber disconnects. */
  signal?: AbortSignal;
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

function activityId(attemptId: string, eventId: string): string {
  return `external-coding-agent:activity:${attemptId}:${eventId}`;
}

/** A reference is stored as given, so one the built-in rules would mask is refused. */
function reference(value: unknown): asserts value is string {
  identifier(value);
  const [redacted] = redactAiTranscriptMessages([
    { role: 'event', content: value },
  ]);
  if (redacted?.content !== value) {
    throw new TypeError('A reference must not contain a secret');
  }
}

function duration(value: number, name: string): number {
  if (!Number.isSafeInteger(value) || value <= 0) {
    throw new TypeError(`${name} must be a positive integer`);
  }
  return value;
}

function toActivity(event: AiRunEvent): ExternalCodingAgentActivity {
  if (!event.childRunId) {
    throw new Error('Invalid stored external coding agent activity');
  }
  return {
    id: event.id,
    sequence: event.seq,
    sessionId: event.runId,
    attemptId: event.childRunId,
    type:
      event.name === outcomeName
        ? 'outcome'
        : (event.type as ExternalCodingAgentActivityType),
    status: event.status,
    payload: event.payload,
    payloadRef: event.payloadRef,
    truncated: event.truncated,
    at: event.createdAt,
  };
}

function latest(...times: (Date | null)[]): Date {
  return new Date(Math.max(...times.map((time) => time?.getTime() ?? 0)));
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
  private readonly redactActivity: AiRunEventRedactor | undefined;
  private readonly staleAfterMs: number;
  private readonly disconnectedAfterMs: number;
  private readonly now: () => Date;

  constructor(options: ExternalCodingAgentRunsOptions) {
    identifier(options.tenantId);
    identifier(options.actorId);
    this.db = options.db;
    this.tenantId = options.tenantId;
    this.actorId = options.actorId;
    this.usageTracking = options.usageTracking;
    this.authorize = options.authorize;
    this.runnerFence = options.runnerFence;
    this.redactActivity = options.redactActivity;
    this.staleAfterMs = duration(
      options.staleAfterMs ?? DEFAULT_STALE_AFTER_MS,
      'staleAfterMs',
    );
    this.disconnectedAfterMs = duration(
      options.disconnectedAfterMs ?? DEFAULT_DISCONNECTED_AFTER_MS,
      'disconnectedAfterMs',
    );
    this.now = options.now ?? (() => new Date());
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

  /**
   * The active attempt's runner appends one entry to the session feed. The
   * payload is redacted and capped before it is stored. Repeating an `eventId`
   * returns the first entry (its payload is kept); a different type, status or
   * reference under that id is a conflict.
   */
  async appendActivity(
    input: AppendExternalCodingAgentActivity,
  ): Promise<ExternalCodingAgentActivity> {
    const { sessionId, attemptId, eventId, type, status, payload, payloadRef } =
      input;
    reference(eventId);
    if (payloadRef !== undefined) reference(payloadRef);
    if (type !== 'action' && type !== 'observation' && type !== 'check') {
      throw new TypeError('Unknown external coding agent activity type');
    }
    if (
      type === 'check'
        ? status !== 'passed' && status !== 'failed'
        : status !== undefined
    ) {
      throw new TypeError('Only a check has a status: passed or failed');
    }
    return this.withAttempt(
      { sessionId, attemptId, revision: 0 },
      'append-activity',
      async (db, session, chain) => {
        const id = activityId(attemptId, eventId);
        const read = async () =>
          (await this.events(db, sessionId, activityName, { id }))[0];
        const prior = await read();
        if (prior) {
          if (
            prior.type !== type ||
            prior.status !== (status ?? null) ||
            prior.payloadRef !== (payloadRef ?? null)
          ) {
            throw new ExternalCodingAgentRunError('conflict');
          }
          return toActivity(prior);
        }
        this.requireRunningChain(chain);
        this.requireActive(session, attemptId);
        await appendAiRunEvent(
          db,
          sessionId,
          {
            id,
            type,
            name: activityName,
            status,
            childRunId: attemptId,
            payload,
            payloadRef,
          },
          {
            maxPayloadBytes: EXTERNAL_CODING_AGENT_ACTIVITY_MAX_BYTES,
            redact: this.redactActivity,
            now: this.now,
          },
        );
        return toActivity((await read()) as AiRunEvent);
      },
    );
  }

  /**
   * The active attempt's runner says it is still connected, while working or
   * waiting for an answer. It changes no revision and adds no feed entry.
   */
  async heartbeat(
    target: Pick<ExternalCodingAgentAttemptTarget, 'sessionId' | 'attemptId'>,
  ): Promise<{ at: Date }> {
    const { sessionId, attemptId } = target;
    return this.withAttempt(
      { sessionId, attemptId, revision: 0 },
      'heartbeat',
      async (db, session, chain) => {
        this.requireRunningChain(chain.slice(0, -1));
        const status = chain.at(-1)?.status;
        if (status !== 'running' && status !== 'waiting-approval') {
          throw new ExternalCodingAgentRunError('stale');
        }
        this.requireActive(session, attemptId);
        return {
          at: await recordAiRunHeartbeat(db, attemptId, this.scope(), {
            now: this.now,
          }),
        };
      },
    );
  }

  /**
   * Read the session feed after a cursor, with the active attempt's liveness.
   * Child sessions have their own feeds and their own authorization. A cursor
   * beyond the feed is `stale`; a pruned feed is `unavailable`, never empty.
   */
  async readActivity(
    sessionId: string,
    options: ReadExternalCodingAgentActivity = {},
  ): Promise<ExternalCodingAgentActivityPage> {
    identifier(sessionId);
    const { after = 0, limit = 100 } = options;
    revision(after);
    if (!Number.isSafeInteger(limit) || limit < 1 || limit > 1000) {
      throw new TypeError('Expected a page size from 1 to 1000');
    }
    // As for the outcome inbox, never surface a write that is still open.
    return withAiRunTransaction(this.db, async ({ db }) => {
      const session = await this.loadSession(db, sessionId);
      await this.checkAccess(db, 'read-activity', session);
      if (session.run.trajectoryPruned) {
        throw new ExternalCodingAgentRunError('unavailable');
      }
      const query = { names: feedNames };
      const events = await listAiRunEvents(db, sessionId, this.scope(), {
        ...query,
        after,
        limit,
      });
      const [head] = await listAiRunEvents(db, sessionId, this.scope(), {
        ...query,
        order: 'desc',
        limit: 1,
      });
      if (after > (head?.seq ?? 0)) {
        throw new ExternalCodingAgentRunError('stale');
      }
      const cursor = events.at(-1)?.seq ?? after;
      return {
        sessionId,
        sessionStatus: session.run.status,
        entries: events.map(toActivity),
        cursor,
        hasMore: (head?.seq ?? 0) > cursor,
        attempt: await this.liveness(db, session, head),
      };
    });
  }

  /**
   * Follow a session: yields the current page, then one whenever entries, the
   * session status or the attempt's liveness change. Every read is authorized
   * again, so revoked access ends the stream with `unavailable`. Ends once a
   * finished session is drained, or when `signal` aborts. Resume a broken
   * stream with the last yielded `cursor`.
   */
  async *streamActivity(
    sessionId: string,
    options: StreamExternalCodingAgentActivity = {},
  ): AsyncGenerator<ExternalCodingAgentActivityPage, void, void> {
    const {
      signal,
      limit,
      pollIntervalMs = DEFAULT_POLL_INTERVAL_MS,
    } = options;
    if (
      !Number.isSafeInteger(pollIntervalMs) ||
      pollIntervalMs < MIN_POLL_INTERVAL_MS ||
      pollIntervalMs > MAX_POLL_INTERVAL_MS
    ) {
      throw new TypeError('Expected a poll interval from 50 to 60000 ms');
    }
    let after = options.after;
    let seen: string | undefined;
    while (!signal?.aborted) {
      const page = await this.readActivity(sessionId, { after, limit });
      if (signal?.aborted) return;
      after = page.cursor;
      const state = JSON.stringify([page.sessionStatus, page.attempt]);
      if (page.entries.length > 0 || state !== seen) {
        seen = state;
        yield page;
      }
      if (page.hasMore) continue;
      if (['done', 'failed', 'cancelled'].includes(page.sessionStatus)) return;
      try {
        await delay(pollIntervalMs, undefined, { signal });
      } catch (error) {
        if (signal?.aborted) return;
        throw error;
      }
    }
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
    action:
      | 'report'
      | 'answer'
      | 'read-answer'
      | 'record-usage'
      | 'append-activity'
      | 'heartbeat',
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
        action === 'answer' || action === 'record-usage'
          ? undefined
          : this.runnerFence;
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
    this.requireActive(session, attemptId);
    const checkpoint = await readAiRunCheckpoint(db, attemptId, this.scope());
    if (checkpoint?.revision !== expected)
      throw new ExternalCodingAgentRunError('stale');
    return checkpoint;
  }

  private requireActive(session: Session, attemptId: string) {
    if (session.state.activeAttemptId !== attemptId) {
      throw new ExternalCodingAgentRunError('stale');
    }
  }

  /** `head` is the newest feed entry; only the active attempt can have added it since it started. */
  private async liveness(
    db: DatabaseInterface,
    session: Session,
    head: AiRunEvent | undefined,
  ): Promise<ExternalCodingAgentLiveness | null> {
    const attemptId = session.state.activeAttemptId;
    if (attemptId === null) return null;
    const attempt = await getAiRun(db, attemptId, this.scope());
    if (!attempt) throw new ExternalCodingAgentRunError('unavailable');
    const newest = async (name: string) =>
      (await this.events(db, attemptId, name, { order: 'desc', limit: 1 }))[0]
        ?.createdAt ?? null;
    const lastHeartbeatAt = await newest(AI_RUN_HEARTBEAT_EVENT_NAME);
    const lastProgressAt =
      head?.childRunId === attemptId ? head.createdAt : null;
    // An answer restarts both clocks: the wait before it was not the runner's.
    const since = latest(
      attempt.startedAt,
      await newest(answerName),
      lastProgressAt,
    );
    const now = this.now().getTime();
    let state: ExternalCodingAgentLivenessState;
    if (session.run.status !== 'running') state = 'ended';
    else if (attempt.status === 'waiting-approval') state = 'waiting';
    else if (attempt.status !== 'running') state = 'ended';
    else if (
      now - latest(since, lastHeartbeatAt).getTime() >
      this.disconnectedAfterMs
    )
      state = 'disconnected';
    else if (now - since.getTime() > this.staleAfterMs) state = 'stale';
    else state = 'running';
    return {
      attemptId,
      status: attempt.status,
      state,
      lastHeartbeatAt,
      lastProgressAt,
    };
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
    filters: {
      id?: string;
      after?: number;
      limit?: number;
      order?: 'asc' | 'desc';
    },
  ) {
    return listAiRunEvents(db, runId, this.scope(), { ...filters, name });
  }
}
