import { createHash } from 'node:crypto';
import {
  ExternalCodingAgentRuns,
  type ExternalCodingAgentRunsOptions,
} from '@happyvertical/smrt-agents/server';
import type {
  ArtifactReference,
  AttemptContext,
  AttemptReport,
  Job,
} from './contracts.js';

export type ExternalRunOptions = Pick<ExternalCodingAgentRunsOptions, 'db'> & {
  mode?: never;
  /** Durable AI runs require usage tracking. */
  usageTracking: true;
  supervisorId: string;
  authorize: (
    job: Job,
    ...args: Parameters<ExternalCodingAgentRunsOptions['authorize']>
  ) => ReturnType<ExternalCodingAgentRunsOptions['authorize']>;
};

/** Host-owned lifecycle for a single admitted job. Rejected or uncertain writes must throw. */
export interface HarnessRunAuthority {
  open(): Promise<string>;
  start(
    sessionId: string,
    runnerId: string,
  ): Promise<{ attemptId: string; revision: number }>;
  report(
    context: AttemptContext,
    report: AttemptReport,
    reference: ArtifactReference,
    revision: number,
  ): Promise<number | undefined>;
  /** Consume an owner answer once for a parked `needs-input` attempt. */
  answer?(
    context: AttemptContext,
    reference: ArtifactReference,
    revision: number,
  ): Promise<number>;
  close(sessionId: string): Promise<void>;
}

/** A host with an existing canonical session and single attempt. */
export interface HostRunOptions {
  mode: 'host';
  supervisorId: string;
  /** Bind the exact admitted job to its existing authoritative run. */
  create(job: Job): HarnessRunAuthority;
}

/** Internal adapter over the authoritative smrt-agents run store. */
export class HarnessRuns implements HarnessRunAuthority {
  private readonly session: ExternalCodingAgentRuns;
  private sessionId?: string;
  private previous: string | null = null;
  private cursor = 0;
  private readonly subject: string;

  constructor(
    private readonly options: ExternalRunOptions,
    private readonly job: Job,
  ) {
    this.subject = createHash('sha256')
      .update(
        JSON.stringify([
          job.scope.actorId,
          job.scope.tenantId,
          job.scope.projectId,
          job.scope.taskId,
          job.scope.claimId,
          job.scope.contextId,
          job.scope.jobId,
          job.kind,
          job.workspace,
        ]),
      )
      .digest('hex');
    this.session = this.client(options.supervisorId);
  }

  private client(actorId: string): ExternalCodingAgentRuns {
    const { scope } = this.job;
    const options = this.options;
    return new ExternalCodingAgentRuns({
      db: options.db,
      actorId,
      tenantId: scope.tenantId,
      usageTracking: options.usageTracking,
      authorize: (request, db) => {
        if (
          request.tenantId !== scope.tenantId ||
          request.actorId !== actorId ||
          request.supervisorId !== options.supervisorId ||
          request.subjectRef !== this.subject ||
          request.usageScope.workspaceId !== this.job.workspace.id ||
          request.usageScope.projectId !== scope.projectId ||
          request.usageScope.taskId !== scope.taskId ||
          (this.sessionId !== undefined && request.sessionId !== this.sessionId)
        ) {
          return false;
        }
        return options.authorize(structuredClone(this.job), request, db);
      },
    });
  }

  async open() {
    const { sessionId } = await this.session.openSession({
      supervisorId: this.options.supervisorId,
      subjectRef: this.subject,
      usageScope: {
        workspaceId: this.job.workspace.id,
        projectId: this.job.scope.projectId,
        taskId: this.job.scope.taskId,
        role: 'runner',
      },
    });
    this.sessionId = sessionId;
    return sessionId;
  }

  async start(sessionId: string, runnerId: string) {
    if (sessionId !== this.sessionId) throw new Error('Foreign run');
    const target = await this.session.startAttempt({
      sessionId,
      runnerId,
      replacesAttemptId: this.previous,
    });
    this.previous = target.attemptId;
    return target;
  }

  async report(
    context: AttemptContext,
    report: AttemptReport,
    reference: ArtifactReference,
    revision: number,
  ): Promise<number> {
    if (
      context.sessionId !== this.sessionId ||
      context.attemptId !== this.previous
    ) {
      throw new Error('Foreign or stale attempt');
    }
    const runner = this.client(report.worker);
    const outcome =
      report.status === 'completed'
        ? 'completed'
        : report.status === 'waiting-input'
          ? 'needs-input'
          : 'failed';
    const receipt = await runner.report({
      sessionId: context.sessionId,
      attemptId: context.attemptId,
      revision,
      outcome,
      payloadRef: reference.ref,
    });
    this.cursor = receipt.sequence;
    return receipt.revision;
  }

  async answer(
    context: AttemptContext,
    reference: ArtifactReference,
    revision: number,
  ): Promise<number> {
    if (
      context.sessionId !== this.sessionId ||
      context.attemptId !== this.previous
    ) {
      throw new Error('Foreign or stale attempt');
    }
    const receipt = await this.session.answer({
      sessionId: context.sessionId,
      attemptId: context.attemptId,
      revision,
      answerRef: reference.ref,
    });
    return receipt.revision;
  }

  async close(sessionId: string) {
    if (sessionId !== this.sessionId) throw new Error('Foreign run');
    await this.session.closeSession(sessionId, this.cursor);
  }
}
