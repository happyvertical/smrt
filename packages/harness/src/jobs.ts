import type {
  ArtifactReference,
  Checker,
  FindingSeverity,
  FindingsArtifactPayload,
  Job,
  JobAuthor,
  JobKind,
  JobLimits,
  Publisher,
  PublishResult,
  ReviewFinding,
  WorkerMetadata,
} from './contracts.js';
import { identifier } from './validation.js';

const DEFAULT_CODING_LIMITS: JobLimits = {
  maxSteps: 4,
  maxRetries: 2,
  timeoutMs: 900_000,
  foremanToolSteps: 4,
};

const DEFAULT_READONLY_LIMITS: JobLimits = {
  maxSteps: 2,
  maxRetries: 1,
  timeoutMs: 300_000,
  foremanToolSteps: 3,
};

const FINDING_SEVERITIES: ReadonlySet<FindingSeverity> = new Set([
  'critical',
  'high',
  'medium',
  'low',
  'info',
]);

export interface JobKindDefinitionInput {
  id?: string;
  workspaceKind?: string;
  workers: readonly string[];
  checker: string;
  publisher: string;
  artifactPublishers?: Readonly<Record<string, string>>;
  artifactKinds?: readonly string[];
  limits?: Partial<JobLimits>;
}

/** Build a `coding` job kind with writable workspace mode. */
export function createCodingJobKind(input: JobKindDefinitionInput): JobKind {
  return {
    id: input.id ?? 'coding',
    category: 'coding',
    workspaceKind: input.workspaceKind ?? 'worktree',
    workspaceMode: 'read-write',
    workers: [...input.workers],
    checker: input.checker,
    publisher: input.publisher,
    ...(input.artifactPublishers
      ? { artifactPublishers: { ...input.artifactPublishers } }
      : {}),
    artifactKinds: input.artifactKinds
      ? [...input.artifactKinds]
      : ['code_change', 'logs'],
    limits: { ...DEFAULT_CODING_LIMITS, ...input.limits },
  };
}

/** Build a one-off `review` job kind enforcing read-only workspace access and report/findings output. */
export function createReviewJobKind(input: JobKindDefinitionInput): JobKind {
  return {
    id: input.id ?? 'review',
    category: 'review',
    workspaceKind: input.workspaceKind ?? 'worktree',
    workspaceMode: 'read-only',
    workers: [...input.workers],
    checker: input.checker,
    publisher: input.publisher,
    ...(input.artifactPublishers
      ? { artifactPublishers: { ...input.artifactPublishers } }
      : {}),
    artifactKinds: input.artifactKinds
      ? [...input.artifactKinds]
      : ['findings', 'report', 'logs'],
    limits: { ...DEFAULT_READONLY_LIMITS, ...input.limits },
  };
}

/** Build a one-off `investigation` job kind enforcing read-only workspace access and report output. */
export function createInvestigationJobKind(
  input: JobKindDefinitionInput,
): JobKind {
  return {
    id: input.id ?? 'investigation',
    category: 'investigation',
    workspaceKind: input.workspaceKind ?? 'worktree',
    workspaceMode: 'read-only',
    workers: [...input.workers],
    checker: input.checker,
    publisher: input.publisher,
    ...(input.artifactPublishers
      ? { artifactPublishers: { ...input.artifactPublishers } }
      : {}),
    artifactKinds: input.artifactKinds
      ? [...input.artifactKinds]
      : ['report', 'findings', 'logs'],
    limits: { ...DEFAULT_READONLY_LIMITS, ...input.limits },
  };
}

/** Whether the job is a review job subject to the writer-cannot-review guard. */
export function isReviewJob(
  job: Job,
  kind?: Pick<JobKind, 'id' | 'category'>,
): boolean {
  return kind?.category === 'review' || job.kind === 'review';
}

/** Whether the job requires read-only workspace access on its workers. */
export function isReadOnlyJob(
  job: Job,
  kind?: Pick<JobKind, 'id' | 'category' | 'workspaceMode'>,
): boolean {
  return (
    kind?.workspaceMode === 'read-only' ||
    kind?.category === 'review' ||
    kind?.category === 'investigation' ||
    job.workspace.mode === 'read-only' ||
    job.kind === 'review' ||
    job.kind === 'investigation'
  );
}

function isAuthorWorker(
  workerId: string,
  metadata: WorkerMetadata | undefined,
  author: JobAuthor | undefined,
): boolean {
  if (!author) return false;
  if (author.worker && workerId === author.worker) return true;
  if (
    author.profileId &&
    metadata?.profileId &&
    metadata.profileId === author.profileId
  ) {
    return true;
  }
  return false;
}

/** Enforce the writer-cannot-review invariant for review jobs. */
export function assertReviewerNotAuthor(
  workerId: string,
  metadata: WorkerMetadata | undefined,
  author: JobAuthor | undefined,
): void {
  if (!author || (!author.worker && !author.profileId)) {
    throw new Error(
      'Writer-cannot-review guard: review jobs require author.worker or author.profileId',
    );
  }
  if (isAuthorWorker(workerId, metadata, author)) {
    throw new Error(
      `Writer-cannot-review guard: worker "${workerId}" authored the change under review`,
    );
  }
}

/**
 * Filter out the author worker/profile and rank remaining candidates so a
 * distinct harness and model are preferred for independent review.
 */
export function selectIndependentReviewer(input: {
  candidates: readonly string[];
  author?: JobAuthor;
  metadata?: ReadonlyMap<string, WorkerMetadata>;
}): { eligible: string[]; preferred: string[] } {
  const { candidates, author, metadata } = input;
  if (!author || (!author.worker && !author.profileId)) {
    return { eligible: [], preferred: [] };
  }
  const eligible = candidates.filter(
    (workerId) => !isAuthorWorker(workerId, metadata?.get(workerId), author),
  );
  if (!author?.harness && !author?.model) {
    return { eligible, preferred: [...eligible] };
  }
  const score = (workerId: string): number => {
    const meta = metadata?.get(workerId);
    if (!meta) return 0;
    let rank = 0;
    if (author.harness && meta.harness && meta.harness !== author.harness) {
      rank += 2;
    }
    if (author.model && meta.model && meta.model !== author.model) {
      rank += 1;
    }
    return rank;
  };
  const preferred = [...eligible].sort((a, b) => score(b) - score(a));
  return { eligible, preferred };
}

/** Validate a structured review finding object. */
export function isValidReviewFinding(value: unknown): value is ReviewFinding {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const candidate = value as Record<string, unknown>;
  if (
    typeof candidate.severity !== 'string' ||
    !FINDING_SEVERITIES.has(candidate.severity as FindingSeverity) ||
    typeof candidate.title !== 'string' ||
    !candidate.title.trim() ||
    typeof candidate.summary !== 'string' ||
    !candidate.summary.trim()
  ) {
    return false;
  }
  if (
    candidate.path !== undefined &&
    (typeof candidate.path !== 'string' || !candidate.path.trim())
  ) {
    return false;
  }
  if (
    candidate.line !== undefined &&
    (typeof candidate.line !== 'number' ||
      !Number.isSafeInteger(candidate.line) ||
      candidate.line < 1)
  ) {
    return false;
  }
  return true;
}

/** Validate a structured `findings` or `report` artifact payload. */
export function isValidFindingsArtifact(
  value: unknown,
): value is FindingsArtifactPayload {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const candidate = value as Record<string, unknown>;
  return (
    (candidate.kind === 'findings' || candidate.kind === 'report') &&
    typeof candidate.summary === 'string' &&
    candidate.summary.trim().length > 0 &&
    Array.isArray(candidate.findings) &&
    candidate.findings.every(isValidReviewFinding)
  );
}

/** Checker helper for review/investigation jobs requiring a report or findings artifact (and no code_change mutations). */
export function createReportChecker(
  options: {
    id?: string;
    acceptedKinds?: readonly string[];
    verifyCleanWorkspace?: () => Promise<boolean> | boolean;
    loadPayload?: (ref: ArtifactReference) => Promise<unknown> | unknown;
    evidenceRef?: (attemptId: string) => ArtifactReference;
  } = {},
): Checker {
  const accepted = new Set(options.acceptedKinds ?? ['findings', 'report']);
  return {
    id: options.id ?? 'report-checker',
    async check(input, artifacts) {
      const reportRefs = artifacts.filter((a) => accepted.has(a.kind));
      const hasCodeMutation = artifacts.some((a) => a.kind === 'code_change');
      let valid = reportRefs.length > 0 && !hasCodeMutation;
      if (valid && options.verifyCleanWorkspace) {
        valid = (await options.verifyCleanWorkspace()) === true;
      }
      if (valid && options.loadPayload) {
        for (const ref of reportRefs) {
          if (!isValidFindingsArtifact(await options.loadPayload(ref))) {
            valid = false;
            break;
          }
        }
      }
      const evidence = options.evidenceRef
        ? [options.evidenceRef(input.attemptId)]
        : [{ kind: 'check', ref: `check:${input.attemptId}` }];
      return { passed: valid, evidence };
    },
  };
}

/** Publisher helper for review/investigation findings posted by the foreman boundary (workers need no forge creds). */
export function createFindingsPublisher(options: {
  id?: string;
  targetKinds?: readonly string[];
  publishFindings: (
    input: Parameters<Publisher['publish']>[0],
    artifacts: readonly ArtifactReference[],
  ) => Promise<readonly ArtifactReference[]>;
}): Publisher {
  const id = options.id ?? 'findings-publisher';
  if (!identifier(id)) throw new TypeError('Invalid publisher id');
  const kinds = options.targetKinds ? new Set(options.targetKinds) : null;
  return {
    id,
    async publish(input, artifacts): Promise<PublishResult> {
      const relevant = kinds
        ? artifacts.filter((artifact) => kinds.has(artifact.kind))
        : artifacts;
      if (relevant.length === 0) {
        return {
          status: 'failed',
          evidence: [
            { kind: 'publish-error', ref: `empty:${input.attemptId}` },
          ],
        };
      }
      const published = await options.publishFindings(input, relevant);
      return { status: 'published', artifacts: [...published] };
    },
  };
}
