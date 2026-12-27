/**
 * Viewer-scoped provenance references and checkpoint composition (#6562).
 *
 * Pure and browser-safe: zero Node built-ins, SQL adapters, or provider SDKs.
 * Exported identically from both `index.ts` and `browser.ts`.
 */

/** A revision-stamped pointer to an authoritative source record. */
export interface ScopedReference {
  sourceType: string;
  sourceId: string;
  revision: string | number;
  label?: string;
}

/** The authenticated viewer whose live permissions gate every reference read. */
export interface ReferenceViewer {
  tenantId: string | null;
  principalId: string;
  projectId?: string;
  roomId?: string;
  permissions?: readonly string[];
}

/** Closed-vocabulary reason a reference could not be surfaced to a viewer. */
export type ScopedReferenceDenialReason =
  | 'unauthorized'
  | 'not-found'
  | 'tenant-mismatch'
  | 'unresolvable';

/** The live authorization and freshness verdict for one {@link ScopedReference}. */
export interface ScopedReferenceResolution<T = unknown> {
  reference: ScopedReference;
  permitted: boolean;
  stale?: boolean;
  currentRevision?: string | number;
  summary?: string;
  value?: T;
  reason?: ScopedReferenceDenialReason;
}

/** Resolves one {@link ScopedReference} under the requesting viewer's live access. */
export type ScopedReferenceResolver<T = unknown> = (
  viewer: ReferenceViewer,
  reference: ScopedReference,
) =>
  | ScopedReferenceResolution<T>
  | null
  | undefined
  | Promise<ScopedReferenceResolution<T> | null | undefined>;

/** Either a single resolver function or a dispatch table keyed by `sourceType`. */
export type ScopedReferenceResolverInput<T = unknown> =
  | ScopedReferenceResolver<T>
  | Readonly<Record<string, ScopedReferenceResolver<T> | undefined>>
  | ReadonlyMap<string, ScopedReferenceResolver<T>>;

/**
 * Durable checkpoint envelope (`version: 1`) carrying `ScopedReference[]`
 * pointers inside existing `AiRunCheckpoint.state` without duplicating raw
 * cross-principal payloads or introducing a second checkpoint table.
 */
export interface ScopedCheckpointState<T = unknown> {
  version: 1;
  references: ScopedReference[];
  state: T;
}

export const SCOPED_CHECKPOINT_STATE_VERSION = 1 as const;

function isNonBlankString(value: unknown): value is string {
  return typeof value === 'string' && value.trim().length > 0;
}

function isValidRevision(value: unknown): value is string | number {
  if (typeof value === 'string') return value.trim().length > 0;
  return typeof value === 'number' && Number.isFinite(value);
}

/** Structural guard for a valid {@link ScopedReference}. */
export function isScopedReference(value: unknown): value is ScopedReference {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    return false;
  }
  const candidate = value as Record<string, unknown>;
  if (
    !isNonBlankString(candidate.sourceType) ||
    !isNonBlankString(candidate.sourceId) ||
    !isValidRevision(candidate.revision)
  ) {
    return false;
  }
  if (
    candidate.label !== undefined &&
    (typeof candidate.label !== 'string' || candidate.label.length > 1024)
  ) {
    return false;
  }
  return true;
}

/** Copy and normalize a {@link ScopedReference}, rejecting malformed coordinates. */
export function normalizeScopedReference(
  reference: ScopedReference,
): ScopedReference {
  if (!isScopedReference(reference)) {
    throw new TypeError(
      'Invalid ScopedReference: sourceType, sourceId, and revision are required.',
    );
  }
  const normalized: ScopedReference = {
    sourceType: reference.sourceType.trim(),
    sourceId: reference.sourceId.trim(),
    revision:
      typeof reference.revision === 'string'
        ? reference.revision.trim()
        : reference.revision,
  };
  if (reference.label !== undefined && reference.label.trim().length > 0) {
    normalized.label = reference.label.trim();
  }
  return normalized;
}

/** Stable deduplication key `(sourceType, sourceId)` for reference collections. */
export function scopedReferenceIdentityKey(
  reference: Pick<ScopedReference, 'sourceType' | 'sourceId'>,
): string {
  return JSON.stringify([
    reference.sourceType.trim(),
    reference.sourceId.trim(),
  ]);
}

/**
 * Deduplicate references by `(sourceType, sourceId)`, keeping the latest entry
 * so newer revisions replace older pointers to the same record while preserving
 * deterministic insertion order.
 */
export function deduplicateScopedReferences(
  references: readonly ScopedReference[],
): ScopedReference[] {
  const map = new Map<string, ScopedReference>();
  for (const raw of references) {
    const ref = normalizeScopedReference(raw);
    const key = scopedReferenceIdentityKey(ref);
    if (map.has(key)) {
      map.delete(key);
    }
    map.set(key, ref);
  }
  return [...map.values()];
}

/** Build a `version: 1` {@link ScopedCheckpointState} ready for `AiRunCheckpoint.state`. */
export function createScopedCheckpointState<T>(
  state: T,
  references: readonly ScopedReference[] = [],
): ScopedCheckpointState<T> {
  return {
    version: SCOPED_CHECKPOINT_STATE_VERSION,
    references: deduplicateScopedReferences(references),
    state,
  };
}

/** Runtime type guard for {@link ScopedCheckpointState} stored in `AiRunCheckpoint.state`. */
export function isScopedCheckpointState<T = unknown>(
  value: unknown,
): value is ScopedCheckpointState<T> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    return false;
  }
  const candidate = value as Record<string, unknown>;
  return (
    candidate.version === SCOPED_CHECKPOINT_STATE_VERSION &&
    Array.isArray(candidate.references) &&
    candidate.references.every(isScopedReference) &&
    Object.hasOwn(candidate, 'state')
  );
}

function isValidViewer(viewer: unknown): viewer is ReferenceViewer {
  if (!viewer || typeof viewer !== 'object' || Array.isArray(viewer)) {
    return false;
  }
  const candidate = viewer as Record<string, unknown>;
  if (!isNonBlankString(candidate.principalId)) return false;
  if (candidate.tenantId !== null && !isNonBlankString(candidate.tenantId)) {
    return false;
  }
  return true;
}

function selectResolver<T>(
  input: ScopedReferenceResolverInput<T>,
  sourceType: string,
): ScopedReferenceResolver<T> | undefined {
  if (typeof input === 'function') {
    return input;
  }
  if (input instanceof Map) {
    return input.get(sourceType) ?? input.get('*');
  }
  const record = input as Readonly<
    Record<string, ScopedReferenceResolver<T> | undefined>
  >;
  return Object.hasOwn(record, sourceType)
    ? record[sourceType]
    : Object.hasOwn(record, '*')
      ? record['*']
      : undefined;
}

function sanitizeDeniedResolution<T>(
  reference: ScopedReference,
  reason: ScopedReferenceDenialReason,
): ScopedReferenceResolution<T> {
  // Never surface `summary`, `value`, or `currentRevision` on a denied
  // resolution so revoked or cross-tenant sources disclose nothing.
  return {
    reference: {
      sourceType: reference.sourceType,
      sourceId: reference.sourceId,
      revision: reference.revision,
    },
    permitted: false,
    reason,
  };
}

/**
 * Resolve every {@link ScopedReference} against the viewer's live permissions.
 *
 * Fails closed:
 * - An invalid viewer, missing resolver, thrown error, or `null` verdict yields
 *   `permitted: false` with `summary`/`value` stripped.
 * - `stale` is computed automatically whenever `currentRevision` differs from
 *   the recorded `reference.revision`.
 */
export async function resolveScopedReferencesForViewer<T = unknown>(
  viewer: ReferenceViewer,
  references: readonly ScopedReference[],
  resolver: ScopedReferenceResolverInput<T>,
): Promise<ScopedReferenceResolution<T>[]> {
  const validViewer = isValidViewer(viewer);
  const frozenViewer: ReferenceViewer | null = validViewer
    ? Object.freeze({
        tenantId: viewer.tenantId === null ? null : viewer.tenantId.trim(),
        principalId: viewer.principalId.trim(),
        ...(viewer.projectId !== undefined && { projectId: viewer.projectId }),
        ...(viewer.roomId !== undefined && { roomId: viewer.roomId }),
        ...(viewer.permissions !== undefined && {
          permissions: Object.freeze([...viewer.permissions]),
        }),
      })
    : null;

  const results: ScopedReferenceResolution<T>[] = [];
  for (const rawReference of references) {
    if (!isScopedReference(rawReference)) {
      const untrusted = rawReference as
        | Partial<Record<keyof ScopedReference, unknown>>
        | null
        | undefined;
      results.push({
        reference: {
          sourceType:
            typeof untrusted?.sourceType === 'string'
              ? untrusted.sourceType
              : 'unknown',
          sourceId:
            typeof untrusted?.sourceId === 'string'
              ? untrusted.sourceId
              : 'unknown',
          revision:
            typeof untrusted?.revision === 'number' ||
            typeof untrusted?.revision === 'string'
              ? untrusted.revision
              : 0,
        },
        permitted: false,
        reason: 'unresolvable',
      });
      continue;
    }

    const reference = normalizeScopedReference(rawReference);
    if (!frozenViewer) {
      results.push(sanitizeDeniedResolution(reference, 'unauthorized'));
      continue;
    }

    const fn = selectResolver(resolver, reference.sourceType);
    if (!fn) {
      results.push(sanitizeDeniedResolution(reference, 'unresolvable'));
      continue;
    }

    let resolved: ScopedReferenceResolution<T> | null | undefined;
    try {
      resolved = await fn(frozenViewer, reference);
    } catch {
      results.push(sanitizeDeniedResolution(reference, 'unauthorized'));
      continue;
    }

    if (!resolved || resolved.permitted !== true) {
      results.push(
        sanitizeDeniedResolution(reference, resolved?.reason ?? 'unauthorized'),
      );
      continue;
    }

    const currentRevision = resolved.currentRevision;
    const stale =
      resolved.stale ??
      (currentRevision !== undefined
        ? String(currentRevision) !== String(reference.revision)
        : false);

    results.push({
      reference,
      permitted: true,
      stale,
      ...(currentRevision !== undefined && { currentRevision }),
      ...(resolved.summary !== undefined && { summary: resolved.summary }),
      ...(resolved.value !== undefined && { value: resolved.value }),
    });
  }

  return results;
}
