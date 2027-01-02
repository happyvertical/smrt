import type { HeadlessToolTurnOptions } from '@happyvertical/smrt-chat/headless';
import type {
  ArtifactContext,
  ArtifactReference,
  ArtifactStore,
  AttemptContext,
  AttemptReport,
  Job,
  JobKind,
  JobNotice,
  JobResult,
  JobScope,
  JobStatus,
  JobTransport,
  Publisher,
  PublishResult,
  QuestionAnswerSubmission,
  Worker,
  WorkerFailureDetail,
  WorkerMetadata,
  WorkerQuestion,
} from './contracts.js';
import { workerFailureDetails } from './contracts.js';
import {
  type ExternalRunOptions,
  type HarnessRunAuthority,
  HarnessRuns,
  type HostRunOptions,
} from './external-runs.js';
import type { AnswerEvaluation, Foreman } from './foreman.js';
import { assertReviewerNotAuthor, isReadOnlyJob, isReviewJob } from './jobs.js';
import type { HarnessRegistry } from './registry.js';
import {
  artifactReference,
  artifactReferences,
  exactKeys,
  hasAllowedKeys,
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
  foreman: Foreman;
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

interface ResolvedKindBundle {
  kind: JobKind;
  workers: Map<string, Worker>;
  workerMetadata: Map<string, WorkerMetadata>;
  checker: ReturnType<HarnessRegistry['resolve']>['checker'];
  publisher: Publisher;
  artifactPublishers: Map<string, Publisher>;
}

interface ParkedAttempt {
  job: Job;
  bundle: ResolvedKindBundle;
  runs: HarnessRunAuthority;
  hostOwned: boolean;
  sessionId: string;
  attemptId: string;
  revision: number;
  question: WorkerQuestion;
  workerId: string;
  instruction: string;
  artifacts: readonly ArtifactReference[];
  feedback: readonly ArtifactReference[];
  messages: ArtifactReference[];
  inbound: number;
  outbound: number;
  deadline: number;
  stepsUsed: number;
  failedAttempts: number;
  consumed: boolean;
  committedAnswer?: {
    submission: QuestionAnswerSubmission;
    answerArtifact: ArtifactReference;
  };
  committedEvaluation?: AnswerEvaluation;
  answerNoticeSent?: boolean;
  followUpTarget?: {
    attemptId: string;
    revision: number;
  };
}

function validateAnswerAgainstQuestion(
  question: WorkerQuestion,
  answer: string,
  isOther?: boolean,
): void {
  if (question.allowOther === false) {
    if (isOther) {
      throw new Error('Other answers are not permitted for this question');
    }
    if (
      !question.options ||
      question.options.length === 0 ||
      !question.options.includes(answer)
    ) {
      throw new Error('Answer must match one of the offered options');
    }
  }
}

function sameAnswerSubmission(
  left: QuestionAnswerSubmission,
  right: QuestionAnswerSubmission,
): boolean {
  return (
    left.sessionId === right.sessionId &&
    left.attemptId === right.attemptId &&
    left.revision === right.revision &&
    left.questionId === right.questionId &&
    left.answer === right.answer &&
    Boolean(left.isOther) === Boolean(right.isOther) &&
    left.confirmedBy === right.confirmedBy &&
    left.chatReference?.kind === right.chatReference?.kind &&
    left.chatReference?.ref === right.chatReference?.ref
  );
}

function validWorkerQuestion(value: unknown): value is WorkerQuestion {
  if (
    !hasAllowedKeys(
      value,
      ['id', 'prompt'],
      ['options', 'allowOther', 'artifact', 'resumeRef'],
    )
  ) {
    return false;
  }
  if (
    !identifier(value.id) ||
    typeof value.prompt !== 'string' ||
    !value.prompt.trim() ||
    value.prompt.length > 16_384
  ) {
    return false;
  }
  if (
    value.options !== undefined &&
    (!Array.isArray(value.options) ||
      value.options.length > 32 ||
      !value.options.every(
        (opt) => typeof opt === 'string' && opt.trim().length > 0,
      ))
  ) {
    return false;
  }
  if (value.allowOther !== undefined && typeof value.allowOther !== 'boolean') {
    return false;
  }
  if (
    value.allowOther === false &&
    (!Array.isArray(value.options) || value.options.length === 0)
  ) {
    return false;
  }
  if (value.artifact !== undefined && !artifactReference(value.artifact)) {
    return false;
  }
  if (
    value.resumeRef !== undefined &&
    (typeof value.resumeRef !== 'string' || !value.resumeRef.trim())
  ) {
    return false;
  }
  return true;
}

/** Single-foreman lifecycle. Inbound callers must supply their host-authenticated scope. */
export class HarnessOrchestrator {
  private busy = false;
  private active?: ActiveJob;
  private readonly started = new Set<string>();
  private readonly parked = new Map<string, ParkedAttempt>();
  private readonly answering = new Set<string>();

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
    details: Pick<
      JobNotice,
      'kind' | 'status' | 'artifact' | 'question' | 'message'
    >,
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
    kind?: JobKind,
  ): Promise<readonly ArtifactReference[]> {
    if (!artifactReferences(value))
      throw new TypeError('Invalid artifact references');
    const refs = structuredClone(value);
    for (const artifact of refs) {
      if (kind?.artifactKinds && !kind.artifactKinds.includes(artifact.kind)) {
        throw new Error(`Disallowed artifact kind "${artifact.kind}"`);
      }
      const descriptor = this.options.registry.artifactTypes.getOptional(
        artifact.kind,
      );
      if (
        descriptor?.validate &&
        descriptor.validate(structuredClone(artifact)) !== true
      ) {
        throw new Error(`Artifact descriptor rejected "${artifact.kind}"`);
      }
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
    const nextRevision = await runs.report(
      context,
      report,
      reference,
      revision,
    );
    return {
      reference,
      revision: typeof nextRevision === 'number' ? nextRevision : revision + 1,
    };
  }

  private resolvePublisherForArtifact(
    bundle: ResolvedKindBundle,
    artifactKind: string,
  ): Publisher {
    const mapped = bundle.artifactPublishers.get(artifactKind);
    if (mapped) return mapped;
    const descriptor =
      this.options.registry.artifactTypes.getOptional(artifactKind);
    if (descriptor?.defaultPublisher) {
      return this.options.registry.publishers.get(descriptor.defaultPublisher);
    }
    return bundle.publisher;
  }

  private async publishArtifacts(
    active: ActiveJob,
    context: AttemptContext,
    bundle: ResolvedKindBundle,
    artifacts: readonly ArtifactReference[],
  ): Promise<PublishResult> {
    if (artifacts.length === 0) {
      return bundle.publisher.publish(context, []);
    }
    const groups = new Map<
      string,
      { publisher: Publisher; items: ArtifactReference[] }
    >();
    for (const artifact of artifacts) {
      const pub = this.resolvePublisherForArtifact(bundle, artifact.kind);
      const existing = groups.get(pub.id);
      if (existing) {
        existing.items.push(structuredClone(artifact));
      } else {
        groups.set(pub.id, {
          publisher: pub,
          items: [structuredClone(artifact)],
        });
      }
    }
    if (groups.size === 1) {
      const only = [...groups.values()][0];
      return only.publisher.publish(context, only.items);
    }
    const published: ArtifactReference[] = [];
    let succeededPublishers = 0;
    for (const { publisher, items } of groups.values()) {
      try {
        await this.principal(active.job, 'publish');
        this.assertActive(active);
        const res = await publisher.publish(
          { ...context, job: structuredClone(context.job) },
          items,
        );
        if (
          res.status === 'published' &&
          exactKeys(res, ['status', 'artifacts'])
        ) {
          succeededPublishers++;
          published.push(...res.artifacts);
        } else if (
          (res.status === 'failed' || res.status === 'unknown') &&
          exactKeys(res, ['status', 'evidence'])
        ) {
          if (succeededPublishers > 0 || res.status === 'unknown') {
            return {
              status: 'unknown',
              evidence: [...res.evidence, ...published],
            };
          }
          return res;
        } else {
          return { status: 'unknown', evidence: published };
        }
      } catch {
        return { status: 'unknown', evidence: published };
      }
    }
    return { status: 'published', artifacts: published };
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

  /**
   * Consume a parked question answer once, evaluate replanning vs resume, and
   * continue the session. Rejects stale, foreign, or duplicate answers.
   */
  async submitAnswer(
    rawSubmission: QuestionAnswerSubmission,
    authenticatedScope: JobScope,
  ): Promise<JobResult> {
    if (this.busy) throw new Error('Foreman already active');
    const submission = structuredClone(rawSubmission);
    if (
      !hasAllowedKeys(
        submission,
        ['sessionId', 'attemptId', 'revision', 'questionId', 'answer'],
        ['isOther', 'chatReference', 'confirmedBy'],
      ) ||
      !identifier(submission.sessionId) ||
      !identifier(submission.attemptId) ||
      !Number.isSafeInteger(submission.revision) ||
      submission.revision < 0 ||
      !identifier(submission.questionId) ||
      typeof submission.answer !== 'string' ||
      !submission.answer.trim() ||
      submission.answer.length > 16_384 ||
      (submission.isOther !== undefined &&
        typeof submission.isOther !== 'boolean') ||
      (submission.chatReference !== undefined &&
        !artifactReference(submission.chatReference)) ||
      (submission.confirmedBy !== undefined &&
        !identifier(submission.confirmedBy))
    ) {
      throw new TypeError('Invalid question answer submission');
    }
    if (this.answering.has(submission.sessionId)) {
      throw new Error('Question answer already in progress');
    }
    const parked = this.parked.get(submission.sessionId);
    const matchesCommitted =
      parked?.committedAnswer !== undefined &&
      sameAnswerSubmission(parked.committedAnswer.submission, submission);
    if (
      !parked ||
      (parked.consumed && !matchesCommitted) ||
      !sameScope(parked.job.scope, authenticatedScope) ||
      parked.attemptId !== submission.attemptId ||
      parked.question.id !== submission.questionId ||
      parked.revision !== submission.revision
    ) {
      throw new Error('Stale or already answered question');
    }
    validateAnswerAgainstQuestion(
      parked.question,
      submission.answer,
      submission.isOther,
    );

    this.answering.add(submission.sessionId);
    this.busy = true;
    try {
      const remaining = parked.deadline - Date.now();
      if (remaining <= 0) {
        throw new Error('Parked job expired before answer');
      }
      const signal = AbortSignal.timeout(remaining);
      const active: ActiveJob = {
        job: structuredClone(parked.job),
        sessionId: parked.sessionId,
        signal,
        deadline: parked.deadline,
        inbound: parked.inbound,
        outbound: parked.outbound,
        messages: [...parked.messages],
        attemptId: parked.attemptId,
      };
      this.active = active;

      const principal = await this.principal(parked.job, 'message');
      const context = this.context(active, parked.attemptId);
      if (submission.chatReference) {
        await this.validateArtifacts(context, [submission.chatReference]);
      }

      let answerArtifact: ArtifactReference;
      if (parked.committedAnswer) {
        answerArtifact = parked.committedAnswer.answerArtifact;
      } else {
        answerArtifact = await this.options.artifacts.saveReport(context, {
          worker: this.options.runs.supervisorId,
          status: 'completed',
          artifacts: submission.chatReference ? [submission.chatReference] : [],
          evidence: [],
          question: {
            ...structuredClone(parked.question),
            prompt: `${parked.question.prompt}\nAnswer: ${submission.answer}`,
          },
        });
        await this.validateArtifacts(context, [answerArtifact]);

        if (parked.consumed) {
          throw new Error('Stale or already answered question');
        }
        if (parked.runs.answer) {
          await parked.runs.answer(context, answerArtifact, parked.revision);
        }
        // Only lock consumption once the authoritative run store has confirmed.
        parked.consumed = true;
        parked.committedAnswer = {
          submission: structuredClone(submission),
          answerArtifact,
        };
      }

      const workerIds = [...parked.bundle.workers.keys()];
      let evaluation: AnswerEvaluation;
      if (parked.committedEvaluation) {
        evaluation = structuredClone(parked.committedEvaluation);
      } else if (this.options.foreman.evaluateAnswer) {
        evaluation = await this.options.foreman.evaluateAnswer({
          job: structuredClone(parked.job),
          question: structuredClone(parked.question),
          submission: structuredClone(submission),
          workers: workerIds,
          workerMetadata: parked.bundle.workerMetadata,
          jobKind: parked.bundle.kind,
          artifacts: structuredClone(parked.artifacts),
          feedback: structuredClone(parked.feedback),
          context: structuredClone(active.messages),
          principal,
          limits: parked.bundle.kind.limits,
          deadline: parked.deadline,
          signal,
        });
        parked.committedEvaluation = structuredClone(evaluation);
      } else {
        evaluation = {
          action: 'resume',
          worker: parked.workerId,
          instruction: `${parked.instruction}\n\nOwner answer to "${parked.question.prompt}": ${submission.answer}`,
        };
        parked.committedEvaluation = structuredClone(evaluation);
      }

      const nextWorkerId = evaluation.worker ?? parked.workerId;
      const nextJob: Job =
        evaluation.action === 'replan'
          ? {
              ...structuredClone(parked.job),
              instruction: evaluation.instruction,
            }
          : structuredClone(parked.job);
      active.job = nextJob;

      if (evaluation.action === 'replan') {
        if (!parked.answerNoticeSent) {
          await this.notice(active, {
            kind: 'replanned',
            message: evaluation.taskUpdate,
            ...(evaluation.followUpQuestion
              ? { question: structuredClone(evaluation.followUpQuestion) }
              : {}),
          });
          parked.outbound = active.outbound;
          parked.answerNoticeSent = true;
        }
        if (evaluation.followUpQuestion) {
          const followUpQuestion = structuredClone(evaluation.followUpQuestion);
          const followUpTarget =
            parked.followUpTarget ??
            (await parked.runs.start(
              parked.sessionId,
              this.options.runs.supervisorId,
            ));
          if (parked.hostOwned) {
            this.validateHostTarget(followUpTarget);
          }
          parked.followUpTarget = {
            attemptId: followUpTarget.attemptId,
            revision: followUpTarget.revision,
          };
          active.attemptId = followUpTarget.attemptId;
          const followUpContext = this.context(
            active,
            followUpTarget.attemptId,
          );
          const followUpReport: AttemptReport = {
            worker: this.options.runs.supervisorId,
            status: 'waiting-input',
            reason: 'needs-input',
            artifacts: [...parked.artifacts],
            evidence: [answerArtifact],
            question: structuredClone(followUpQuestion),
          };
          const recorded = await this.record(
            parked.runs,
            followUpContext,
            followUpReport,
            followUpTarget.revision,
          );
          await this.notice(active, {
            kind: 'needs-input',
            status: 'waiting-input',
            artifact: recorded.reference,
            question: structuredClone(followUpQuestion),
          });
          const nextParked: ParkedAttempt = {
            ...parked,
            job: structuredClone(nextJob),
            workerId: nextWorkerId,
            instruction: evaluation.instruction,
            attemptId: followUpTarget.attemptId,
            revision: recorded.revision,
            question: structuredClone(followUpQuestion),
            outbound: active.outbound,
            inbound: active.inbound,
            messages: [...active.messages],
            feedback: [...parked.feedback, answerArtifact],
            consumed: false,
            committedAnswer: undefined,
            committedEvaluation: undefined,
            answerNoticeSent: undefined,
            followUpTarget: undefined,
          };
          this.parked.set(parked.sessionId, nextParked);
          return {
            sessionId: parked.sessionId,
            status: 'waiting-input',
            artifacts: parked.artifacts,
            pendingQuestion: {
              attemptId: followUpTarget.attemptId,
              revision: recorded.revision,
              question: structuredClone(followUpQuestion),
            },
          };
        }
      } else if (!parked.answerNoticeSent) {
        await this.notice(active, {
          kind: 'answered',
          message: submission.answer,
          artifact: answerArtifact,
        });
        parked.outbound = active.outbound;
        parked.answerNoticeSent = true;
      }

      // Transition succeeded; retire the consumed parked entry before continuing.
      this.parked.delete(submission.sessionId);

      const nextFeedback = [
        ...parked.feedback,
        answerArtifact,
        ...(submission.chatReference ? [submission.chatReference] : []),
      ];

      return await this.executeLoop({
        active,
        bundle: parked.bundle,
        runs: parked.runs,
        hostOwned: parked.hostOwned,
        stepsUsed: parked.stepsUsed,
        failedAttempts: parked.failedAttempts,
        initialArtifacts: parked.artifacts,
        initialFeedback: nextFeedback,
        overrideDecision: {
          worker: nextWorkerId,
          instruction: evaluation.instruction,
        },
        resumeRef: parked.question.resumeRef,
      });
    } finally {
      this.answering.delete(submission.sessionId);
      this.active = undefined;
      this.busy = false;
    }
  }

  private async runJob(job: Job): Promise<JobResult> {
    if (
      !hasAllowedKeys(
        job,
        ['scope', 'kind', 'workspace', 'instruction'],
        ['author', 'metadata'],
      ) ||
      !validScope(job.scope) ||
      !identifier(job.kind) ||
      !identifier(job.workspace?.id) ||
      !identifier(job.workspace?.kind) ||
      (job.workspace?.mode !== undefined &&
        job.workspace.mode !== 'read-only' &&
        job.workspace.mode !== 'read-write') ||
      !artifactReferences(job.workspace?.inputs) ||
      typeof job.instruction !== 'string' ||
      !job.instruction.trim() ||
      job.instruction.length > 16_384
    ) {
      throw new TypeError('Invalid job');
    }
    await this.principal(job, 'admit');
    const resolved = this.options.registry.resolve(job.kind);
    const { kind, workspace, workers, checker, publisher, artifactPublishers } =
      resolved;
    if (isReadOnlyJob(job, kind) && job.workspace.mode === 'read-write') {
      throw new Error('Read-only job kind forbids read-write workspace');
    }
    if (isReadOnlyJob(job, kind) && job.workspace.mode === undefined) {
      job.workspace = { ...job.workspace, mode: 'read-only' };
    }
    if (
      isReviewJob(job, kind) &&
      (!job.author ||
        (!identifier(job.author.worker) && !identifier(job.author.profileId)))
    ) {
      throw new Error(
        'Review job requires author.worker or author.profileId for writer-cannot-review guard',
      );
    }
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

    const workerMetadata = new Map<string, WorkerMetadata>();
    for (const [id, worker] of workers) {
      if (worker.metadata) workerMetadata.set(id, worker.metadata);
    }
    const bundle: ResolvedKindBundle = {
      kind,
      workers,
      workerMetadata,
      checker,
      publisher,
      artifactPublishers,
    };
    return this.executeLoop({
      active,
      bundle,
      runs,
      hostOwned,
      stepsUsed: 0,
      failedAttempts: 0,
      initialArtifacts: [],
      initialFeedback: [],
    });
  }

  private async executeLoop(params: {
    active: ActiveJob;
    bundle: ResolvedKindBundle;
    runs: HarnessRunAuthority;
    hostOwned: boolean;
    stepsUsed: number;
    failedAttempts: number;
    initialArtifacts: readonly ArtifactReference[];
    initialFeedback: readonly ArtifactReference[];
    overrideDecision?: { worker: string; instruction: string };
    resumeRef?: string;
  }): Promise<JobResult> {
    const { active, bundle, runs, hostOwned } = params;
    const { job, sessionId, signal, deadline } = active;
    const { kind, workers, workerMetadata, checker } = bundle;
    const runOptions = this.options.runs;

    let feedback: readonly ArtifactReference[] = params.initialFeedback;
    let artifacts: readonly ArtifactReference[] = params.initialArtifacts;
    let checked = false;
    let workerTarget:
      | Awaited<ReturnType<HarnessRunAuthority['start']>>
      | undefined;
    let overrideDecision = params.overrideDecision;
    let nextResumeRef = params.resumeRef;
    let stepsUsed = params.stepsUsed;
    let failedAttempts = params.failedAttempts;
    const readOnly = isReadOnlyJob(job, kind);

    while (
      stepsUsed < kind.limits.maxSteps &&
      failedAttempts <= kind.limits.maxRetries
    ) {
      let decision: { worker: string; instruction: string };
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
        const candidateIds = [...workers.keys()].filter(
          (id) =>
            !readOnly ||
            Boolean(
              workers.get(id)?.metadata?.workspaceModes?.includes('read-only'),
            ),
        );
        if (candidateIds.length === 0) {
          throw new Error('No eligible worker for workspace mode');
        }
        if (overrideDecision) {
          decision = overrideDecision;
          overrideDecision = undefined;
        } else {
          decision = await this.options.foreman.decide({
            job: structuredClone(job),
            workers: candidateIds,
            workerMetadata,
            jobKind: kind,
            artifacts: structuredClone(artifacts),
            feedback: structuredClone(feedback),
            context: routed,
            principal,
            limits: kind.limits,
            deadline,
            signal,
          });
        }
        if (
          !exactKeys(decision, ['worker', 'instruction']) ||
          !workers.has(decision.worker) ||
          typeof decision.instruction !== 'string' ||
          !decision.instruction.trim() ||
          decision.instruction.length > 16_384
        ) {
          throw new Error('Invalid foreman decision');
        }
        if (isReviewJob(job, kind)) {
          assertReviewerNotAuthor(
            decision.worker,
            workerMetadata.get(decision.worker),
            job.author,
          );
        }
        await this.principal(job, 'dispatch');
        this.assertActive(active);
      } catch {
        break;
      }
      const worker = workers.get(decision.worker);
      if (!worker) break;
      if (readOnly && !worker.metadata?.workspaceModes?.includes('read-only')) {
        break;
      }
      stepsUsed++;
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
      let autoAnswered = false;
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
          ...(nextResumeRef ? { resumeRef: nextResumeRef } : {}),
        });
        nextResumeRef = undefined;
        this.assertActive(active);
        const detail = (result as { detail?: WorkerFailureDetail }).detail;
        if (
          result.status === 'failed' &&
          hasAllowedKeys(result, ['status', 'feedback'], ['detail', 'usage']) &&
          (detail === undefined || workerFailureDetails.includes(detail))
        ) {
          feedback = await this.validateArtifacts(context, result.feedback);
          report = {
            ...report,
            reason: 'worker-failed',
            ...(detail ? { detail } : {}),
            evidence: feedback,
          };
          failedAttempts++;
        } else if (
          result.status === 'needs-input' &&
          hasAllowedKeys(
            result,
            ['status', 'question'],
            ['artifacts', 'usage'],
          ) &&
          validWorkerQuestion(result.question)
        ) {
          await worker.stop?.();
          if (stepsUsed >= kind.limits.maxSteps) {
            // Cannot resume without exceeding maxSteps; fail bounded instead of parking.
            report = {
              worker: worker.id,
              status: 'failed',
              reason: 'limit',
              artifacts: [],
              evidence: [],
            };
            failedAttempts++;
          } else {
            const question = structuredClone(result.question);
            if (question.artifact) {
              await this.validateArtifacts(context, [question.artifact]);
            }
            const partialArtifacts = result.artifacts
              ? await this.validateArtifacts(context, result.artifacts, kind)
              : artifacts;
            const principal = await this.principal(job, 'plan');
            const resolution = this.options.foreman.evaluateQuestion
              ? await this.options.foreman.evaluateQuestion({
                  job: structuredClone(job),
                  question: structuredClone(question),
                  artifacts: structuredClone(partialArtifacts),
                  feedback: structuredClone(feedback),
                  context: structuredClone(active.messages),
                  principal,
                  limits: kind.limits,
                  deadline,
                  signal,
                })
              : { action: 'park' as const };

            if (resolution.action === 'answer') {
              validateAnswerAgainstQuestion(question, resolution.answer, false);
              const answerArtifact = await this.options.artifacts.saveReport(
                context,
                {
                  worker: runOptions.supervisorId,
                  status: 'completed',
                  artifacts: [],
                  evidence: question.artifact ? [question.artifact] : [],
                  question: {
                    ...structuredClone(question),
                    prompt: `${question.prompt}\nAuto-answer: ${resolution.answer}`,
                  },
                },
              );
              await this.validateArtifacts(context, [answerArtifact]);
              report = {
                worker: worker.id,
                status: 'completed',
                artifacts: partialArtifacts,
                evidence: [answerArtifact],
                question: structuredClone(question),
              };
              const recorded = await this.record(
                runs,
                context,
                report,
                target.revision,
              );
              await this.notice(active, {
                kind: 'answered',
                artifact: recorded.reference,
                question: structuredClone(question),
                message: resolution.answer,
              });
              artifacts = partialArtifacts;
              feedback = [...feedback, answerArtifact];
              overrideDecision = {
                worker: worker.id,
                instruction: `${decision.instruction}\n\nForeman answer to "${question.prompt}": ${resolution.answer}`,
              };
              nextResumeRef = question.resumeRef;
              autoAnswered = true;
            } else {
              report = {
                worker: worker.id,
                status: 'waiting-input',
                reason: 'needs-input',
                artifacts: partialArtifacts,
                evidence: question.artifact ? [question.artifact] : [],
                question: structuredClone(question),
              };
              const recorded = await this.record(
                runs,
                context,
                report,
                target.revision,
              );
              await this.notice(active, {
                kind: 'needs-input',
                status: 'waiting-input',
                artifact: recorded.reference,
                question: structuredClone(question),
                ...(resolution.reason ? { message: resolution.reason } : {}),
              });
              this.parked.set(sessionId, {
                job: structuredClone(job),
                bundle,
                runs,
                hostOwned,
                sessionId,
                attemptId: target.attemptId,
                revision: recorded.revision,
                question: structuredClone(question),
                workerId: worker.id,
                instruction: decision.instruction,
                artifacts: partialArtifacts,
                feedback,
                messages: [...active.messages],
                inbound: active.inbound,
                outbound: active.outbound,
                deadline,
                stepsUsed,
                failedAttempts,
                consumed: false,
              });
              return {
                sessionId,
                status: 'waiting-input',
                artifacts: partialArtifacts,
                pendingQuestion: {
                  attemptId: target.attemptId,
                  revision: recorded.revision,
                  question: structuredClone(question),
                },
              };
            }
          }
        } else if (
          result.status === 'completed' &&
          hasAllowedKeys(result, ['status', 'artifacts'], ['usage'])
        ) {
          artifacts = await this.validateArtifacts(
            context,
            result.artifacts,
            kind,
          );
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
          if (!checked) failedAttempts++;
          report = {
            worker: worker.id,
            status: checked ? 'completed' : 'failed',
            ...(checked ? {} : { reason: 'check-failed' }),
            artifacts,
            evidence: feedback,
          };
        } else {
          failedAttempts++;
        }
      } catch {
        // An untrusted result or failed adapter cannot authorize publication.
        checked = false;
        artifacts = [];
        feedback = [];
        failedAttempts++;
      }
      if (autoAnswered) continue;
      const recorded = await this.record(
        runs,
        context,
        report,
        target.revision,
      );
      await this.notice(active, {
        kind: 'attempt',
        artifact: recorded.reference,
      });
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
        await this.validateArtifacts(context, artifacts, kind);
        await this.principal(job, 'publish');
        this.assertActive(active);
        authorized = true;
      } catch {
        // An expired or revoked claim cannot cross the publishing boundary.
      }
    }
    if (authorized) {
      try {
        const publication = await this.publishArtifacts(
          active,
          this.context(active, terminal.attemptId),
          bundle,
          artifacts,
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
    const recordedTerminal = await this.record(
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
      artifact: recordedTerminal.reference,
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
