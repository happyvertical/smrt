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

/** A workspace opened by a trusted host and made available by reference. */
export interface Workspace {
  id: string;
  kind: string;
  inputs: readonly ArtifactReference[];
}

/** A coding workspace is one implementation of the generic workspace contract. */
export interface CodingWorkspace extends Workspace {
  kind: 'worktree';
  repository: string;
  baseSha: string;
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

/** Job request, with the claim and selected workspace fixed at admission. */
export interface Job {
  scope: JobScope;
  kind: string;
  workspace: Workspace;
  instruction: string;
}

/** Plugins are registered by trusted host configuration. */
export interface JobKind {
  id: string;
  workspaceKind: string;
  workers: readonly string[];
  checker: string;
  publisher: string;
  limits: JobLimits;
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
}

/** A worker does work and returns artifacts for an independent checker. */
export interface Worker {
  id: string;
  run(input: WorkerInput): Promise<WorkerResult>;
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
  | { status: 'completed'; artifacts: readonly ArtifactReference[] }
  | {
      status: 'failed';
      feedback: readonly ArtifactReference[];
      detail?: WorkerFailureDetail;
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

export type JobStatus = 'published' | 'failed' | 'reconciliation-required';

/** Durable report kept in the host's reference store and linked from the owning run. */
export interface AttemptReport {
  worker: string;
  status: 'completed' | 'failed' | 'reconciliation-required';
  reason?:
    | 'worker-failed'
    | 'check-failed'
    | 'adapter-failed'
    | 'denied-or-expired'
    | 'limit'
    | 'publish-failed'
    | 'publish-unknown';
  /** Narrows `worker-failed` when the worker named a cause. */
  detail?: WorkerFailureDetail;
  artifacts: readonly ArtifactReference[];
  evidence: readonly ArtifactReference[];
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

/** A terminal result references the authoritative session and its outcomes. */
export interface JobResult {
  sessionId: string;
  status: JobStatus;
  artifacts: readonly ArtifactReference[];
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
  kind: 'started' | 'attempt' | 'finished';
  attemptId?: string;
  status?: JobStatus;
  artifact?: ArtifactReference;
}

/** Bidirectional host transport uses receive() for inbound and send() for outbound. */
export interface JobTransport {
  send(notice: JobNotice): Promise<void>;
}
