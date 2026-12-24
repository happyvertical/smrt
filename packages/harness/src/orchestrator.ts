import type { HeadlessToolTurnOptions } from '@happyvertical/smrt-chat/headless';
import type {
  ArtifactContext,
  ArtifactReference,
  ArtifactStore,
  AttemptContext,
  AttemptReport,
  Job,
  JobNotice,
  JobResult,
  JobScope,
  JobStatus,
  JobTransport,
  WorkerFailureDetail,
} from './contracts.js';
import { workerFailureDetails } from './contracts.js';
import {
  type ExternalRunOptions,
  type HarnessRunAuthority,
  HarnessRuns,
  type HostRunOptions,
} from './external-runs.js';
import type { HeadlessForeman } from './foreman.js';
import type { HarnessRegistry } from './registry.js';
import {
  artifactReference,
  artifactReferences,
  exactKeys,
  identifier,
  positiveInteger,
  sameScope,
  validScope,
} from './validation.js';

/** Live host authority proof including the exact task, claim and context. */
export interface JobAuthority {
  scope: JobScope;
  principal: HeadlessToolTurnOptions['principal'];
}

export type AuthorizationPhase =
  | 'admit'
  | 'plan'
  | 'dispatch'
  | 'check'
  | 'publish'
  | 'message';

export interface OrchestratorOptions<
  Runs extends ExternalRunOptions | HostRunOptions = ExternalRunOptions,
> {
  registry: HarnessRegistry;
  foreman: Pick<HeadlessForeman, 'decide'>;
  runs: Runs;
  artifacts: ArtifactStore;
  transport: JobTransport;
  /** Resolve live permissions and the current claim for this exact job. */
  authorize(job: Job, phase: AuthorizationPhase): Promise<JobAuthority | null>;
}

interface ActiveJob {
  job: Job;
  sessionId: string;
  deadline: number;
  signal: AbortSignal;
  inbound: number;
  outbound: number;
  messages: ArtifactReference[];
  attemptId?: string;
}

/** Single-foreman lifecycle. Inbound callers must supply their host-authenticated scope. */
export class HarnessOrchestrator {
  private busy = false;
  private active?: ActiveJob;
  private readonly started = new Set<string>();

  constructor(
    private readonly options: OrchestratorOptions<
      ExternalRunOptions | HostRunOptions
    >,
  ) {}

  private async principal(job: Job, phase: AuthorizationPhase) {
    const authority = await this.options.authorize(structuredClone(job), phase);
    if (
      !authority ||
      !sameScope(job.scope, authority.scope) ||
      authority.principal.runAsUserId !== job.scope.actorId ||
      authority.principal.tenantId !== job.scope.tenantId
    ) {
      throw new Error('Job authority denied');
    }
    return structuredClone(authority.principal);
  }

  /** Reject cross-job, stale, malformed and ungranted messages before routing. */
  async receive(message: unknown, authenticatedScope: JobScope): Promise<void> {
    const active = this.active;
    if (
      !active ||
      !exactKeys(message, [
        'scope',
        'sessionId',
        'sequence',
        'attemptId',
        'kind',
        'artifact',
      ]) ||
      !sameScope(active.job.scope, authenticatedScope) ||
      !sameScope(active.job.scope, message.scope) ||
      message.sessionId !== active.sessionId ||
      message.attemptId !== active.attemptId ||
      message.kind !== 'context' ||
      typeof message.sequence !== 'number' ||
      !positiveInteger(message.sequence) ||
      message.sequence !== active.inbound + 1 ||
      !artifactReference(message.artifact) ||
      active.messages.length >= 64
    ) {
      throw new Error('Invalid or stale job message');
    }
    const sequence = message.sequence;
    const reference = structuredClone(message.artifact);
    const attemptId = active.attemptId;
    if (!attemptId) throw new Error('No active attempt');
    await this.principal(active.job, 'message');
    await this.validateArtifacts(this.context(active, attemptId), [reference]);
    if (
      this.active !== active ||
      active.signal.aborted ||
      active.attemptId !== attemptId ||
      sequence !== active.inbound + 1
    ) {
      throw new Error('Stale job message');
    }
    active.inbound = sequence;
    active.messages.push(reference);
  }

  private assertActive(active: ActiveJob) {
    active.signal.throwIfAborted();
    if (Date.now() >= active.deadline) throw new Error('Job timed out');
  }

  private context(active: ActiveJob, attemptId: string): AttemptContext {
    return {
      job: structuredClone(active.job),
      sessionId: active.sessionId,
      attemptId,
      signal: active.signal,
      deadline: active.deadline,
    };
  }

  private async notice(
    active: ActiveJob,
    details: Pick<JobNotice, 'kind' | 'status' | 'artifact'>,
  ) {
    await this.options.transport.send({
      scope: structuredClone(active.job.scope),
      sessionId: active.sessionId,
      sequence: ++active.outbound,
      ...(active.attemptId ? { attemptId: active.attemptId } : {}),
      ...details,
    });
  }

  private async validateArtifacts(
    context: ArtifactContext,
    value: unknown,
  ): Promise<readonly ArtifactReference[]> {
    if (!artifactReferences(value))
      throw new TypeError('Invalid artifact references');
    const refs = structuredClone(value);
    for (const artifact of refs) {
      if (
        (await this.options.artifacts.authorize(
          { ...context, job: structuredClone(context.job) },
          structuredClone(artifact),
        )) !== true
      ) {
        throw new Error('Artifact authority denied');
      }
    }
    return refs;
  }

  private async record(
    runs: HarnessRunAuthority,
    context: AttemptContext,
    report: AttemptReport,
    revision: number,
  ) {
    const reference = await this.options.artifacts.saveReport(context, report);
    if (!artifactReference(reference))
      throw new Error('Invalid report reference');
    await this.validateArtifacts(context, [reference]);
    await runs.report(context, report, reference, revision);
    return reference;
  }

  /**
   * Run one admitted claim. Each retry is an authoritative attempt, and no
   * catch around persistence or publication re-dispatches an uncertain write.
   */
  async run(request: Job): Promise<JobResult> {
    if (this.busy) throw new Error('Foreman already active');
    this.busy = true;
    try {
      return await this.runJob(structuredClone(request));
    } finally {
      this.active = undefined;
      this.busy = false;
    }
  }

  private async runJob(job: Job): Promise<JobResult> {
    if (
      !exactKeys(job, ['scope', 'kind', 'workspace', 'instruction']) ||
      !validScope(job.scope) ||
      !identifier(job.kind) ||
      !identifier(job.workspace?.id) ||
      !identifier(job.workspace?.kind) ||
      !artifactReferences(job.workspace?.inputs) ||
      typeof job.instruction !== 'string' ||
      !job.instruction.trim() ||
      job.instruction.length > 16_384
    ) {
      throw new TypeError('Invalid job');
    }
    await this.principal(job, 'admit');
    const { kind, workspace, workers, checker, publisher } =
      this.options.registry.resolve(job.kind);
    if (
      job.workspace.kind !== kind.workspaceKind ||
      (await workspace.validate(
        structuredClone(job.workspace),
        structuredClone(job.scope),
      )) !== true
    )
      throw new Error('Wrong workspace kind');
    const runOptions = this.options.runs;
    if (runOptions.mode !== undefined && runOptions.mode !== 'host') {
      throw new TypeError('Unknown run authority mode');
    }
    const hostOwned = runOptions.mode === 'host';
    if (
      hostOwned &&
      (kind.limits.maxRetries !== 0 ||
        !identifier(runOptions.supervisorId) ||
        workers.has(runOptions.supervisorId))
    ) {
      throw new TypeError(
        'Host run authority requires one worker attempt and a distinct supervisor',
      );
    }
    const key = JSON.stringify([
      job.scope.tenantId,
      job.scope.projectId,
      job.scope.taskId,
      job.scope.jobId,
    ]);
    if (this.started.has(key)) throw new Error('Claimed job already started');
    this.started.add(key);
    const runs = hostOwned
      ? runOptions.create(structuredClone(job))
      : new HarnessRuns(runOptions, job);
    const signal = AbortSignal.timeout(kind.limits.timeoutMs);
    const deadline = Date.now() + kind.limits.timeoutMs;
    const sessionId = await runs.open();
    if (hostOwned && !identifier(sessionId)) {
      throw new Error('Invalid host run session');
    }
    const active: ActiveJob = {
      job,
      sessionId,
      signal,
      deadline,
      inbound: 0,
      outbound: 0,
      messages: [],
    };
    this.active = active;
    await this.notice(active, { kind: 'started' });
    let feedback: readonly ArtifactReference[] = [];
    let artifacts: readonly ArtifactReference[] = [];
    let checked = false;
    let workerTarget:
      | Awaited<ReturnType<HarnessRunAuthority['start']>>
      | undefined;
    const attempts = Math.min(kind.limits.maxSteps, kind.limits.maxRetries + 1);
    for (let step = 0; step < attempts; step++) {
      let decision: Awaited<ReturnType<HeadlessForeman['decide']>>;
      try {
        this.assertActive(active);
        const principal = await this.principal(job, 'plan');
        const planningContext: ArtifactContext = {
          job: structuredClone(job),
          sessionId,
          signal,
          deadline,
          ...(active.attemptId ? { attemptId: active.attemptId } : {}),
        };
        await this.validateArtifacts(planningContext, job.workspace.inputs);
        await this.validateArtifacts(planningContext, artifacts);
        await this.validateArtifacts(planningContext, feedback);
        const routed = await this.validateArtifacts(
          planningContext,
          active.messages,
        );
        this.assertActive(active);
        decision = await this.options.foreman.decide({
          job: structuredClone(job),
          workers: [...workers.keys()],
          artifacts: structuredClone(artifacts),
          feedback: structuredClone(feedback),
          context: routed,
          principal,
          limits: kind.limits,
          deadline,
          signal,
        });
        if (
          !exactKeys(decision, ['worker', 'instruction']) ||
          !workers.has(decision.worker) ||
          typeof decision.instruction !== 'string' ||
          !decision.instruction.trim() ||
          decision.instruction.length > 16_384
        ) {
          throw new Error('Invalid foreman decision');
        }
        await this.principal(job, 'dispatch');
        this.assertActive(active);
      } catch {
        break;
      }
      const worker = workers.get(decision.worker);
      if (!worker) break;
      const target = await runs.start(sessionId, worker.id);
      if (hostOwned) {
        this.validateHostTarget(target);
        workerTarget = {
          attemptId: target.attemptId,
          revision: target.revision,
        };
      }
      active.attemptId = target.attemptId;
      const context = this.context(active, target.attemptId);
      let report: AttemptReport = {
        worker: worker.id,
        status: 'failed',
        reason: 'adapter-failed',
        artifacts: [],
        evidence: [],
      };
      try {
        await this.validateArtifacts(context, job.workspace.inputs);
        await this.validateArtifacts(context, artifacts);
        await this.validateArtifacts(context, feedback);
        await this.principal(job, 'dispatch');
        this.assertActive(active);
        const result = await worker.run({
          ...this.context(active, target.attemptId),
          instruction: decision.instruction,
          feedback: structuredClone(feedback),
          artifacts: structuredClone(artifacts),
        });
        this.assertActive(active);
        const detail = (result as { detail?: WorkerFailureDetail }).detail;
        if (
          result.status === 'failed' &&
          exactKeys(
            result,
            detail === undefined
              ? ['status', 'feedback']
              : ['status', 'feedback', 'detail'],
          ) &&
          (detail === undefined || workerFailureDetails.includes(detail))
        ) {
          feedback = await this.validateArtifacts(context, result.feedback);
          report = {
            ...report,
            reason: 'worker-failed',
            ...(detail ? { detail } : {}),
            evidence: feedback,
          };
        } else if (
          result.status === 'completed' &&
          exactKeys(result, ['status', 'artifacts'])
        ) {
          artifacts = await this.validateArtifacts(context, result.artifacts);
          await this.principal(job, 'check');
          this.assertActive(active);
          const check = await checker.check(
            this.context(active, target.attemptId),
            structuredClone(artifacts),
          );
          this.assertActive(active);
          if (
            !exactKeys(check, ['passed', 'evidence']) ||
            typeof check.passed !== 'boolean'
          ) {
            throw new TypeError('Malformed check');
          }
          feedback = await this.validateArtifacts(context, check.evidence);
          checked = check.passed;
          report = {
            worker: worker.id,
            status: checked ? 'completed' : 'failed',
            ...(checked ? {} : { reason: 'check-failed' }),
            artifacts,
            evidence: feedback,
          };
        }
      } catch {
        // An untrusted result or failed adapter cannot authorize publication.
        checked = false;
        artifacts = [];
        feedback = [];
      }
      const reference = await this.record(
        runs,
        context,
        report,
        target.revision,
      );
      await this.notice(active, { kind: 'attempt', artifact: reference });
      if (checked) break;
    }

    // Local runs allocate a terminal attempt; host runs advance their existing
    // canonical attempt. Uncertain publication requires host reconciliation.
    const terminalId = runOptions.supervisorId;
    const terminal = await runs.start(sessionId, terminalId);
    if (hostOwned) {
      this.validateHostTarget(terminal);
      if (
        workerTarget &&
        (terminal.attemptId !== workerTarget.attemptId ||
          terminal.revision <= workerTarget.revision)
      ) {
        throw new Error('Host terminal must advance the canonical attempt');
      }
    }
    active.attemptId = terminal.attemptId;
    const context = this.context(active, terminal.attemptId);
    let status: JobStatus = 'failed';
    let output: readonly ArtifactReference[] = [];
    let evidence: readonly ArtifactReference[] = feedback;
    let authorized = false;
    if (checked) {
      try {
        await this.principal(job, 'publish');
        this.assertActive(active);
        await this.validateArtifacts(context, artifacts);
        await this.principal(job, 'publish');
        this.assertActive(active);
        authorized = true;
      } catch {
        // An expired or revoked claim cannot cross the publishing boundary.
      }
    }
    if (authorized) {
      try {
        const publication = await publisher.publish(
          this.context(active, terminal.attemptId),
          structuredClone(artifacts),
        );
        if (
          publication.status === 'published' &&
          exactKeys(publication, ['status', 'artifacts'])
        ) {
          output = await this.validateArtifacts(context, publication.artifacts);
          status = 'published';
        } else if (
          (publication.status === 'failed' ||
            publication.status === 'unknown') &&
          exactKeys(publication, ['status', 'evidence'])
        ) {
          evidence = await this.validateArtifacts(
            context,
            publication.evidence,
          );
          status =
            publication.status === 'unknown'
              ? 'reconciliation-required'
              : 'failed';
        } else {
          status = 'reconciliation-required';
        }
      } catch {
        status = 'reconciliation-required';
      }
    }
    const reference = await this.record(
      runs,
      context,
      {
        worker: terminalId,
        status: status === 'published' ? 'completed' : status,
        ...(status === 'published'
          ? {}
          : {
              reason: authorized
                ? status === 'reconciliation-required'
                  ? 'publish-unknown'
                  : 'publish-failed'
                : checked
                  ? 'denied-or-expired'
                  : 'limit',
            }),
        artifacts: output,
        evidence,
      },
      terminal.revision,
    );
    await runs.close(sessionId);
    // The authoritative outcome is already durable; a lost notification
    // cannot be a reason to run the publisher again.
    await this.notice(active, {
      kind: 'finished',
      status,
      artifact: reference,
    });
    return { sessionId, status, artifacts: output };
  }

  private validateHostTarget(
    target: Awaited<ReturnType<HarnessRunAuthority['start']>>,
  ) {
    if (
      !identifier(target?.attemptId) ||
      !Number.isSafeInteger(target.revision) ||
      target.revision < 0
    ) {
      throw new Error('Invalid host run attempt');
    }
  }
}
