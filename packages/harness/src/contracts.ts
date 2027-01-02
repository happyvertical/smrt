/** Immutable, host-authenticated job and claim binding. */
export interface JobScope {
  actorId: string;
  tenantId: string;
  projectId: string;
  taskId: string;
  claimId: string;
  contextId: string;
  jobId: string;
}

/** Opaque locator for host-owned content. Artifact bodies never cross the contract. */
export interface ArtifactReference {
  kind: string;
  ref: string;
}

export type WorkspaceMode = 'read-only' | 'read-write';

/** A workspace opened by a trusted host and made available by reference. */
export interface Workspace {
  id: string;
  kind: string;
  mode?: WorkspaceMode;
  inputs: readonly ArtifactReference[];
}

/** A coding workspace is one implementation of the generic workspace contract. */
export interface CodingWorkspace extends Workspace {
  kind: 'worktree';
  repository: string;
  baseSha: string;
}

/** Attribution of the author whose change is being reviewed (for writer-cannot-review). */
export interface JobAuthor {
  worker?: string;
  profileId?: string;
  harness?: string;
  model?: string;
}

/** Host-configured deterministic limits. A step is one worker attempt. */
export interface JobLimits {
  maxSteps: number;
  maxRetries: number;
  timeoutMs: number;
  foremanToolSteps: number;
}

/** Workspace-specific validation belongs to its registered host plugin. */
export interface WorkspaceKind {
  id: string;
  validate(workspace: Workspace, scope: JobScope): boolean | Promise<boolean>;
}

/** Registered artifact descriptor for typed non-code and code outputs. */
export interface ArtifactDescriptor {
  id: string;
  description?: string;
  defaultPublisher?: string;
  validate?(artifact: ArtifactReference): boolean;
}

/** Job request, with the claim and selected workspace fixed at admission. */
export interface Job {
  scope: JobScope;
  kind: string;
  workspace: Workspace;
  instruction: string;
  author?: JobAuthor;
  metadata?: Record<string, unknown>;
}

/** Plugins are registered by trusted host configuration. */
export interface JobKind {
  id: string;
  category?: 'coding' | 'review' | 'investigation' | (string & {});
  workspaceKind: string;
  workspaceMode?: WorkspaceMode;
  workers: readonly string[];
  checker: string;
  publisher: string;
  /** Optional per-artifact-type publisher overrides (artifact kind -> publisher id). */
  artifactPublishers?: Readonly<Record<string, string>>;
  /** Optional allow-list of artifact kinds this job kind may emit. */
  artifactKinds?: readonly string[];
  limits: JobLimits;
}

/** Optional metadata exposed by a registered worker for routing and review guards. */
export interface WorkerMetadata {
  profileId?: string;
  harness?: string;
  model?: string;
  workspaceModes?: readonly WorkspaceMode[];
}

/** Scoped attempt and cancellation handle; also used by checkers and publishers. */
export interface AttemptContext {
  job: Job;
  sessionId: string;
  attemptId: string;
  signal: AbortSignal;
  deadline: number;
}

/** Worker instructions and references only. Credentials are resolved by the host. */
export interface WorkerInput extends AttemptContext {
  instruction: string;
  artifacts: readonly ArtifactReference[];
  feedback: readonly ArtifactReference[];
  resumeRef?: string;
}

/** Structured question emitted by a worker when interactive owner input is required. */
export interface WorkerQuestion {
  id: string;
  prompt: string;
  options?: readonly string[];
  allowOther?: boolean;
  artifact?: ArtifactReference;
  resumeRef?: string;
}

/** Exclusive usage metrics for one foreman or worker run; unknown stays null/undefined. */
export interface UsageMetrics {
  inputTokens?: number | null;
  outputTokens?: number | null;
  totalTokens?: number | null;
  cacheReadTokens?: number | null;
  cacheWriteTokens?: number | null;
  reasoningTokens?: number | null;
  costUsd?: number | null;
  costKnown: boolean;
  model?: string;
  provider?: string;
  scope: 'exclusive';
  parentRunId?: string;
  runId?: string;
}

/** A worker does work and returns artifacts, a question, or failure feedback. */
export interface Worker {
  id: string;
  metadata?: WorkerMetadata;
  run(input: WorkerInput): Promise<WorkerResult>;
  stop?(): Promise<void>;
}

/** Why a worker session ended. Fixed codes only; never provider or model text. */
export const workerFailureDetails = [
  'agent-disconnected',
  'cancel-timeout',
  'event-delivery-failed',
  'prompt-failed',
] as const;
export type WorkerFailureDetail = (typeof workerFailureDetails)[number];

export type WorkerResult =
  | {
      status: 'completed';
      artifacts: readonly ArtifactReference[];
      usage?: UsageMetrics;
    }
  | {
      status: 'needs-input';
      question: WorkerQuestion;
      artifacts?: readonly ArtifactReference[];
      usage?: UsageMetrics;
    }
  | {
      status: 'failed';
      feedback: readonly ArtifactReference[];
      detail?: WorkerFailureDetail;
      usage?: UsageMetrics;
    };

/** Independent checks provide references to validation evidence. */
export interface Checker {
  id: string;
  check(
    input: AttemptContext,
    artifacts: readonly ArtifactReference[],
  ): Promise<CheckResult>;
}

export interface CheckResult {
  passed: boolean;
  evidence: readonly ArtifactReference[];
}

/** Publication runs at the privileged host boundary, outside workers and models. */
export interface Publisher {
  id: string;
  publish(
    input: AttemptContext,
    artifacts: readonly ArtifactReference[],
  ): Promise<PublishResult>;
}

export type PublishResult =
  | { status: 'published'; artifacts: readonly ArtifactReference[] }
  | { status: 'failed'; evidence: readonly ArtifactReference[] }
  | { status: 'unknown'; evidence: readonly ArtifactReference[] };

export type JobStatus =
  | 'published'
  | 'failed'
  | 'reconciliation-required'
  | 'waiting-input';

/** Durable report kept in the host's reference store and linked from the owning run. */
export interface AttemptReport {
  worker: string;
  status: 'completed' | 'failed' | 'reconciliation-required' | 'waiting-input';
  reason?:
    | 'worker-failed'
    | 'check-failed'
    | 'adapter-failed'
    | 'denied-or-expired'
    | 'limit'
    | 'publish-failed'
    | 'publish-unknown'
    | 'needs-input';
  /** Narrows `worker-failed` when the worker named a cause. */
  detail?: WorkerFailureDetail;
  artifacts: readonly ArtifactReference[];
  evidence: readonly ArtifactReference[];
  question?: WorkerQuestion;
}

/** Reference checks also run before the first worker attempt is allocated. */
export type ArtifactContext = Omit<AttemptContext, 'attemptId'> & {
  attemptId?: string;
};

/** The host owns content storage and verifies provenance before accepting references. */
export interface ArtifactStore {
  saveReport(
    context: AttemptContext,
    report: AttemptReport,
  ): Promise<ArtifactReference>;
  authorize(
    context: ArtifactContext,
    artifact: ArtifactReference,
  ): Promise<boolean>;
}

/** A terminal or parked result references the authoritative session and its outcomes. */
export interface JobResult {
  sessionId: string;
  status: JobStatus;
  artifacts: readonly ArtifactReference[];
  pendingQuestion?: {
    attemptId: string;
    revision: number;
    question: WorkerQuestion;
  };
}

/** Exactly-once owner answer submission for a parked attempt. */
export interface QuestionAnswerSubmission {
  sessionId: string;
  attemptId: string;
  revision: number;
  questionId: string;
  answer: string;
  isOther?: boolean;
  chatReference?: ArtifactReference;
  confirmedBy?: string;
}

/** Inbound context notice, authenticated by the transport host. */
export interface JobMessage {
  scope: JobScope;
  sessionId: string;
  sequence: number;
  attemptId: string;
  kind: 'context';
  artifact: ArtifactReference;
}

/** Outbound lifecycle/attempt notice. Payloads are references. */
export interface JobNotice {
  scope: JobScope;
  sessionId: string;
  sequence: number;
  kind:
    | 'started'
    | 'attempt'
    | 'needs-input'
    | 'answered'
    | 'replanned'
    | 'finished';
  attemptId?: string;
  status?: JobStatus;
  artifact?: ArtifactReference;
  question?: WorkerQuestion;
  message?: string;
}

/** Bidirectional host transport uses receive() for inbound and send() for outbound. */
export interface JobTransport {
  send(notice: JobNotice): Promise<void>;
}

/** Typed structured payload for `code_change` artifacts stored in host ArtifactStore. */
export interface CodeChangeArtifactPayload {
  kind: 'code_change';
  repository?: string;
  baseSha?: string;
  headSha?: string;
  summary: string;
  filesChanged?: readonly string[];
}

export type FindingSeverity = 'critical' | 'high' | 'medium' | 'low' | 'info';

/** One structured finding emitted by a read-only review or investigation worker. */
export interface ReviewFinding {
  severity: FindingSeverity;
  title: string;
  summary: string;
  path?: string;
  line?: number;
  suggestion?: string;
}

/** Typed structured payload for `findings` / `report` artifacts stored in host ArtifactStore. */
export interface FindingsArtifactPayload {
  kind: 'findings' | 'report';
  summary: string;
  findings: readonly ReviewFinding[];
  verdict?: 'approve' | 'comment' | 'request_changes' | 'inconclusive';
  readOnlyVerified?: boolean;
}
