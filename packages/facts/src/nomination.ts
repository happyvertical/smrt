/**
 * Revision-guarded fact supersession and post-commit nomination hooks (#6562).
 *
 * Confirmed corrections create a `previousFactId` successor
 * (`evolutionType: 'correction'`), mark the predecessor `'superseded'`,
 * preserve `tenantId` and `accessScope`, and emit a `context.superseded`
 * provenance receipt with {@link ScopedReference}s. Optional post-commit
 * {@link FactNominationSink}s are error-isolated so nomination failures never
 * roll back a confirmed correction, and `smrt-facts` keeps zero dependency on
 * `@happyvertical/smrter`.
 */

import {
  deduplicateScopedReferences,
  type ScopedReference,
  SmrtError,
} from '@happyvertical/smrt-core';
import { withTenant } from '@happyvertical/smrt-tenancy';
import type { Fact } from './fact';
import type { FactCollection } from './facts';
import type { FactMetadata, FactType } from './types';

export const FACT_SCOPED_SOURCE_TYPE = '@happyvertical/smrt-facts:Fact';
export const CONTEXT_SUPERSEDED_EVENT_TYPE = 'context.superseded' as const;

/** Thrown when a supersession hits a stale revision, already-superseded predecessor, or conflicting idempotency key. */
export class FactSupersessionConflictError extends SmrtError {
  constructor(message: string, details?: Record<string, unknown>) {
    super(message, 'FACT_SUPERSESSION_CONFLICT', 'validation', details);
    this.name = 'FactSupersessionConflictError';
  }
}

export interface FactSupersessionInput {
  /** Predecessor fact being corrected. */
  previousFactId: string;
  /** Refined statement of the corrected successor fact. */
  textRefined: string;
  /** Optional raw source text for the successor fact. */
  textRaw?: string;
  /** Fact classification; defaults to the predecessor's type. */
  type?: FactType;
  /** Fact domain; defaults to the predecessor's domain. */
  domain?: string;
  /** Confidence in `[0, 1]`; defaults to the predecessor's confidence. */
  confidence?: number;
  /** Extra metadata merged onto the successor fact. */
  metadata?: FactMetadata | string;
  /** Must match predecessor `tenantId` when provided. */
  tenantId?: string | null;
  /** Must match predecessor `accessScope` when provided. */
  accessScope?: string | null;
  /** Guard against concurrent edits: numeric fact revision or predecessor ISO `updatedAt`. */
  expectedRevision?: number | string;
  /** Optional compare-and-swap timestamp guard for `SmrtObject#save`. */
  expectedUpdatedAt?: Date | string;
  /** Optional caller replay token for idempotent retries. */
  idempotencyKey?: string;
  /** Provenance pointers (`ProjectQuestion`, `AiRun`, `WorkItem`, etc.) backing the correction. */
  sources?: readonly ScopedReference[];
  /** Optional actor identifier recording who confirmed the correction. */
  actorId?: string;
  /** Optional project context associated with the correction. */
  projectId?: string;
  /** Optional `_smrt_ai_runs.id` associated with the correction. */
  runId?: string;
  /** Optional `_smrt_ai_usage.id` / transcript call id associated with the correction. */
  callId?: string;
  /** Optional human or system rationale for the supersession. */
  reason?: string;
}

export interface FactSupersessionEvent {
  type: typeof CONTEXT_SUPERSEDED_EVENT_TYPE;
  tenantId: string | null;
  accessScope: string | null;
  predecessorFactId: string;
  successorFactId: string;
  predecessorRevision: number;
  successorRevision: number;
  evolutionType: 'correction';
  predecessorText: string;
  successorText: string;
  references: ScopedReference[];
  actorId?: string;
  projectId?: string;
  runId?: string;
  callId?: string;
  reason?: string;
  occurredAt: string;
}

export interface FactSupersessionReceipt {
  predecessor: Fact;
  successor: Fact;
  replay: boolean;
  references: ScopedReference[];
  event: FactSupersessionEvent;
  /** Non-fatal sink error messages captured post-commit, if any sink threw. */
  nominationErrors: string[];
}

export type FactNominationSink = (
  event: FactSupersessionEvent,
) => void | Promise<void>;

const nominationSinks = new Set<FactNominationSink>();

/**
 * Register a post-commit sink notified whenever a fact is superseded with
 * provenance. Returns an unsubscribe disposer.
 */
export function registerFactNominationSink(
  sink: FactNominationSink,
): () => void {
  if (typeof sink !== 'function') {
    throw new TypeError('registerFactNominationSink requires a function.');
  }
  nominationSinks.add(sink);
  return () => {
    nominationSinks.delete(sink);
  };
}

/** Remove all registered post-commit nomination sinks (primarily for test isolation). */
export function clearFactNominationSinks(): void {
  nominationSinks.clear();
}

/** Invoke registered sinks sequentially, isolating errors so callers never roll back. */
export async function notifyFactNominationSinks(
  event: FactSupersessionEvent,
): Promise<string[]> {
  const errors: string[] = [];
  for (const sink of [...nominationSinks]) {
    try {
      await sink(event);
    } catch (error) {
      errors.push(error instanceof Error ? error.message : String(error));
    }
  }
  return errors;
}

/** Read a fact's monotonic integer revision from metadata (defaults to `1`). */
export function getFactRevision(fact: Pick<Fact, 'getMetadata'>): number {
  const meta = fact.getMetadata() as Record<string, unknown>;
  const raw = meta.revision;
  if (typeof raw === 'number' && Number.isSafeInteger(raw) && raw >= 1) {
    return raw;
  }
  return 1;
}

/** Build a revision-stamped {@link ScopedReference} for a {@link Fact}. */
export function toFactScopedReference(
  fact: Pick<Fact, 'id' | 'textRefined' | 'getMetadata'>,
  label?: string,
): ScopedReference {
  const sourceId = typeof fact.id === 'string' ? fact.id.trim() : '';
  if (!sourceId) {
    throw new TypeError(
      'Cannot build ScopedReference for an unpersisted Fact.',
    );
  }
  return {
    sourceType: FACT_SCOPED_SOURCE_TYPE,
    sourceId,
    revision: getFactRevision(fact),
    ...(label !== undefined
      ? { label }
      : fact.textRefined
        ? { label: fact.textRefined.slice(0, 160) }
        : {}),
  };
}

function parseMetadataObject(
  input: FactMetadata | string | undefined,
): Record<string, unknown> {
  if (!input) return {};
  if (typeof input === 'object' && !Array.isArray(input)) {
    return { ...(input as Record<string, unknown>) };
  }
  if (typeof input === 'string') {
    try {
      const parsed = JSON.parse(input);
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        return parsed as Record<string, unknown>;
      }
    } catch {
      return {};
    }
  }
  return {};
}

function matchesExpectedRevision(
  predecessor: Fact,
  predecessorRevision: number,
  expectedRevision: number | string,
): boolean {
  if (typeof expectedRevision === 'number') {
    return expectedRevision === predecessorRevision;
  }
  const trimmed = expectedRevision.trim();
  if (!trimmed) return false;
  if (/^\d+$/.test(trimmed)) {
    return Number(trimmed) === predecessorRevision;
  }
  const persistedUpdated =
    (predecessor as unknown as { updated_at?: Date | string | null })
      .updated_at ?? predecessor.updatedAt;
  if (!persistedUpdated) return false;
  const iso =
    persistedUpdated instanceof Date
      ? persistedUpdated.toISOString()
      : new Date(String(persistedUpdated)).toISOString();
  return iso === trimmed || String(persistedUpdated) === trimmed;
}

function buildEvent(params: {
  predecessor: Fact;
  successor: Fact;
  predecessorRevision: number;
  successorRevision: number;
  extraSources: readonly ScopedReference[];
  input: FactSupersessionInput;
  occurredAt: string;
}): { event: FactSupersessionEvent; references: ScopedReference[] } {
  const references = deduplicateScopedReferences([
    toFactScopedReference(params.predecessor),
    toFactScopedReference(params.successor),
    ...params.extraSources,
  ]);
  const event: FactSupersessionEvent = {
    type: CONTEXT_SUPERSEDED_EVENT_TYPE,
    tenantId: params.predecessor.tenantId ?? null,
    accessScope: params.predecessor.accessScope ?? null,
    predecessorFactId: String(params.predecessor.id),
    successorFactId: String(params.successor.id),
    predecessorRevision: params.predecessorRevision,
    successorRevision: params.successorRevision,
    evolutionType: 'correction',
    predecessorText: params.predecessor.textRefined,
    successorText: params.successor.textRefined,
    references,
    ...(params.input.actorId && { actorId: params.input.actorId }),
    ...(params.input.projectId && { projectId: params.input.projectId }),
    ...(params.input.runId && { runId: params.input.runId }),
    ...(params.input.callId && { callId: params.input.callId }),
    ...(params.input.reason && { reason: params.input.reason }),
    occurredAt: params.occurredAt,
  };
  return { event, references };
}

async function runInFactTenant<T>(
  tenantId: string | null,
  work: () => Promise<T>,
): Promise<T> {
  if (tenantId && tenantId.trim().length > 0) {
    return withTenant({ tenantId }, work);
  }
  return work();
}

/**
 * Supersede an existing {@link Fact} with revision/idempotency guards, creating
 * a `previousFactId` correction successor, marking the predecessor
 * `'superseded'`, preserving `tenantId` and `accessScope`, and notifying
 * optional post-commit nomination sinks.
 */
export async function supersedeFactWithProvenance(
  collection: FactCollection,
  input: FactSupersessionInput,
): Promise<FactSupersessionReceipt> {
  const previousFactId =
    typeof input?.previousFactId === 'string'
      ? input.previousFactId.trim()
      : '';
  if (!previousFactId) {
    throw new TypeError('supersedeFactWithProvenance requires previousFactId.');
  }
  const textRefined =
    typeof input?.textRefined === 'string' ? input.textRefined.trim() : '';
  if (!textRefined) {
    throw new TypeError(
      'supersedeFactWithProvenance requires non-empty textRefined.',
    );
  }
  const idempotencyKey =
    typeof input.idempotencyKey === 'string' && input.idempotencyKey.trim()
      ? input.idempotencyKey.trim()
      : undefined;
  const extraSources = deduplicateScopedReferences(input.sources ?? []);

  const predecessor = await collection.get({ id: previousFactId });
  if (!predecessor) {
    throw new Error(`Predecessor fact not found: ${previousFactId}`);
  }

  const predecessorTenantId = predecessor.tenantId ?? null;
  if (
    input.tenantId !== undefined &&
    (input.tenantId ?? null) !== predecessorTenantId
  ) {
    throw new Error(
      'Fact supersession cannot cross tenant boundaries; tenantId must match predecessor.',
    );
  }

  if (
    input.accessScope !== undefined &&
    (input.accessScope ?? null) !== (predecessor.accessScope ?? null)
  ) {
    throw new Error('Fact supersession must preserve predecessor accessScope.');
  }

  const predecessorRevision = getFactRevision(predecessor);

  // Idempotent replay check before enforcing 'superseded' rejection.
  if (idempotencyKey) {
    const existingSuccessors = await runInFactTenant(predecessorTenantId, () =>
      collection.list({ where: { previousFactId } }),
    );
    const matched = existingSuccessors.find((candidate) => {
      const meta = candidate.getMetadata() as Record<string, unknown>;
      return meta.supersessionIdempotencyKey === idempotencyKey;
    });
    if (matched) {
      if (matched.textRefined.trim() !== textRefined) {
        throw new FactSupersessionConflictError(
          'Idempotency key was already used for a different fact correction.',
          {
            previousFactId,
            idempotencyKey,
          },
        );
      }
      const successorRevision = getFactRevision(matched);
      const occurredAt =
        ((matched.getMetadata() as Record<string, unknown>).supersededAt as
          | string
          | undefined) ?? matched.createdAt.toISOString();
      const { event, references } = buildEvent({
        predecessor,
        successor: matched,
        predecessorRevision,
        successorRevision,
        extraSources,
        input,
        occurredAt,
      });
      return {
        predecessor,
        successor: matched,
        replay: true,
        references,
        event,
        nominationErrors: [],
      };
    }
  }

  if (
    input.expectedRevision !== undefined &&
    !matchesExpectedRevision(
      predecessor,
      predecessorRevision,
      input.expectedRevision,
    )
  ) {
    throw new FactSupersessionConflictError(
      `Fact ${previousFactId} revision mismatch: expected ${String(input.expectedRevision)}, found ${String(predecessorRevision)}.`,
      {
        previousFactId,
        expectedRevision: input.expectedRevision,
        actualRevision: predecessorRevision,
      },
    );
  }

  if (predecessor.status === 'superseded') {
    throw new FactSupersessionConflictError(
      `Fact ${previousFactId} is already superseded.`,
      { previousFactId },
    );
  }

  const successorRevision = predecessorRevision + 1;
  const occurredAt = new Date().toISOString();
  const callerMeta = parseMetadataObject(input.metadata);
  const { FactCollection: FactCollectionCtor } = await import('./facts');

  let committedSuccessor: Fact | null = null;
  const expectedUpdatedAt =
    input.expectedUpdatedAt ??
    (predecessor as unknown as { updated_at?: Date | string | null })
      .updated_at ??
    undefined;

  await predecessor.withTransaction(async (boundPredecessor) => {
    const txFacts = await FactCollectionCtor.create({
      ...collection.options,
      db: boundPredecessor.db,
    });

    const latestPredecessor = await runInFactTenant(predecessorTenantId, () =>
      txFacts.get({ id: previousFactId }),
    );
    if (!latestPredecessor) {
      throw new Error(`Predecessor fact not found: ${previousFactId}`);
    }
    if (latestPredecessor.status === 'superseded') {
      throw new FactSupersessionConflictError(
        `Fact ${previousFactId} is already superseded.`,
        { previousFactId },
      );
    }

    const successorMeta: Record<string, unknown> = {
      ...callerMeta,
      revision: successorRevision,
      supersedesFactId: previousFactId,
      contextEvent: CONTEXT_SUPERSEDED_EVENT_TYPE,
      supersededAt: occurredAt,
      ...(idempotencyKey && { supersessionIdempotencyKey: idempotencyKey }),
      ...(input.actorId && { supersededByActorId: input.actorId }),
      ...(input.projectId && { projectId: input.projectId }),
      ...(input.runId && { runId: input.runId }),
      ...(input.callId && { callId: input.callId }),
      ...(input.reason && { reason: input.reason }),
      ...(extraSources.length > 0 && { provenanceReferences: extraSources }),
    };

    const created = await runInFactTenant(predecessorTenantId, () =>
      txFacts.create({
        textRefined,
        textRaw: input.textRaw ?? boundPredecessor.textRaw,
        type: input.type ?? boundPredecessor.getType(),
        domain: input.domain ?? boundPredecessor.domain,
        confidence: input.confidence ?? boundPredecessor.confidence,
        tenantId: predecessorTenantId,
        accessScope: boundPredecessor.accessScope,
        previousFactId,
        evolutionType: 'correction',
        status: 'active',
        metadata: JSON.stringify(successorMeta),
        _skipAutoEmbeddings: true,
      }),
    );

    boundPredecessor.status = 'superseded';
    boundPredecessor.updateMetadata({
      revision: predecessorRevision,
      supersededByFactId: String(created.id),
      supersededAt: occurredAt,
      contextEvent: CONTEXT_SUPERSEDED_EVENT_TYPE,
    } as Partial<FactMetadata>);

    try {
      await runInFactTenant(predecessorTenantId, () =>
        boundPredecessor.save(
          expectedUpdatedAt ? { expectedUpdatedAt } : undefined,
        ),
      );
    } catch (error) {
      const code = (error as { code?: string })?.code;
      if (
        code === 'DB_CONCURRENT_MODIFICATION' ||
        code === 'REVISION_CONFLICT'
      ) {
        throw new FactSupersessionConflictError(
          `Fact ${previousFactId} was modified concurrently during supersession.`,
          { previousFactId },
        );
      }
      throw error;
    }

    committedSuccessor = created;
  });

  if (!committedSuccessor) {
    throw new Error(
      'Fact supersession transaction completed without successor.',
    );
  }
  const successor: Fact = committedSuccessor;

  // Non-fatal post-commit embedding generation (matches FactCollection#branch).
  try {
    await successor.generateEmbeddings();
  } catch {
    // Embedding provider may be unconfigured in offline / unit environments.
  }

  const { event, references } = buildEvent({
    predecessor,
    successor,
    predecessorRevision,
    successorRevision,
    extraSources,
    input,
    occurredAt,
  });

  const nominationErrors = await notifyFactNominationSinks(event);

  return {
    predecessor,
    successor,
    replay: false,
    references,
    event,
    nominationErrors,
  };
}
