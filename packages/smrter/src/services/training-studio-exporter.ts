/**
 * Deterministic Training Studio v1 dataset publisher & exporter (#6564).
 *
 * Invariants:
 * - Requires `smrter.evidence.export` permission (`smrter.evidence.review`
 *   NEVER grants export authority) AND live viewer access to every contributing
 *   source record.
 * - Refuses any `SmrterDatasetRevision` marked `needsCleanRebuild === true` or
 *   containing unreviewed, missing, self-decision, or tombstoned cases.
 * - Emits sorted-key compact UTF-8 JSON (`canonicalJson`) matching Training
 *   Studio v1 (`StudioStore.exportDatasetRevision` / `parseDatasetImport` and
 *   `training/dataset.py`) with zero extra properties on `DatasetCase`,
 *   `DatasetCase.review`, `DatasetManifest`, `dataset`, or the outer envelope.
 * - Supports `'full'` (1..100 cases, `<= 4000` chars, `<= 4 MiB`) and
 *   `'training-only'` (`train` + `development` only, **zero `'test'` cases**,
 *   both splits present, `2..32` cases, `<= 2000` chars/code points,
 *   `<= 256 KiB`).
 */

import {
  deduplicateScopedReferences,
  type ReferenceViewer,
  resolveScopedReferencesForViewer,
  type ScopedReference,
  type ScopedReferenceResolver,
  type ScopedReferenceResolverInput,
  type SmrtClassOptions,
  SmrtError,
} from '@happyvertical/smrt-core';
import {
  SMRTER_CURATED_CASE_SOURCE_TYPE,
  type SmrterCuratedCase,
  SmrterCuratedCaseCollection,
} from '../models/SmrterCuratedCase.js';
import {
  type ListDatasetRevisionsOptions,
  type SmrterDatasetRevision,
  SmrterDatasetRevisionCollection,
} from '../models/SmrterDatasetRevision.js';
import { SmrterWatermarkCollection } from '../models/SmrterWatermark.js';
import {
  assertSmrterPermission,
  hasExplicitSmrterSourceReadGrant,
  SMRTER_EVIDENCE_EXPORT_PERMISSION,
  type SmrterActorInput,
  SmrterSourceAccessDeniedError,
  toReferenceViewer,
} from '../permissions.js';
import {
  assertOptionalTenantScope,
  runInOptionalTenant,
} from '../utils/optional-tenant.js';
import { sha256Hex } from '../utils/sha256.js';
import {
  canonicalDigest,
  canonicalJson,
  type SmrterExportMode,
  type StudioDatasetCase,
  type StudioDatasetExport,
  type StudioDatasetManifest,
  type StudioDatasetRevisionEnvelope,
  StudioValidationError,
  validateStudioIsoInstant,
  verifyStudioDatasetExport,
} from '../utils/studio-contract.js';
import { EVIDENCE_TOMBSTONE_SCOPE } from './evidence-engine.js';

/**
 * Thrown when attempting to export a dataset revision invalidated by
 * `tombstoneSource()` (`needsCleanRebuild === true`) or containing unreviewed /
 * tombstoned cases.
 */
export class DatasetRevisionInvalidatedError extends SmrtError {
  /** Create an invalidated dataset revision error. */
  constructor(message: string, details?: Record<string, unknown>) {
    super(message, 'DATASET_REVISION_INVALIDATED', 'validation', details);
    this.name = 'DatasetRevisionInvalidatedError';
  }
}

/** Configuration options for {@link TrainingStudioExporter}. */
export interface TrainingStudioExporterOptions {
  /** Live source access resolver consulted before publishing or exporting. */
  referenceResolver?: ScopedReferenceResolverInput;
}

/** Input to {@link TrainingStudioExporter.publishDatasetRevision}. */
export interface PublishDatasetRevisionInput {
  principal: SmrterActorInput;
  viewer?: ReferenceViewer;
  tenantId: string | null;
  projectId: string;
  trackKey?: string;
  title: string;
  exportMode?: SmrterExportMode;
  /**
   * Optional explicit reviewed case IDs to include. When omitted, selects
   * reviewed cases for `(tenantId, projectId, trackKey)` — automatically
   * excluding `'test'` cases in `'training-only'` mode.
   */
  caseIds?: readonly string[];
  /** Optional explicit revision identifier (defaults to a generated UUID). */
  revisionId?: string;
  /** Optional canonical ISO UTC timestamp (defaults to `new Date().toISOString()`). */
  publishedAt?: string;
  referenceResolver?: ScopedReferenceResolverInput;
}

/** Input to {@link TrainingStudioExporter.exportDatasetRevision}. */
export interface ExportDatasetRevisionInput {
  principal: SmrterActorInput;
  viewer?: ReferenceViewer;
  tenantId: string | null;
  revisionId: string;
  /**
   * Optional export mode override (`'full'` or `'training-only'`). When
   * `'training-only'` is requested on a `'full'` revision that contains `'test'`
   * cases, `exportDatasetRevision` refuses unless filtered via a dedicated
   * `'training-only'` revision (preventing silent digest drift from the stored
   * revision digest).
   */
  exportMode?: SmrterExportMode;
  referenceResolver?: ScopedReferenceResolverInput;
}

/** Result returned by {@link TrainingStudioExporter.publishDatasetRevision} and {@link TrainingStudioExporter.exportDatasetRevision}. */
export interface ExportedStudioDatasetResult {
  revision: SmrterDatasetRevision;
  bundle: StudioDatasetExport;
  /** Sorted-key compact UTF-8 JSON matching `canonicalJson(bundle)`. */
  json: string;
}

interface ExporterCollections {
  cases: SmrterCuratedCaseCollection;
  revisions: SmrterDatasetRevisionCollection;
  watermarks: SmrterWatermarkCollection;
}

function inOptionalTenant<T>(
  tenantId: string | null,
  work: () => Promise<T>,
): Promise<T> {
  return runInOptionalTenant(tenantId, 'TrainingStudioExporter', work);
}

function normalizeTimestampString(raw: unknown): string {
  if (raw instanceof Date) {
    return Number.isNaN(raw.getTime()) ? '' : raw.toISOString();
  }
  return typeof raw === 'string' ? raw.trim() : String(raw ?? '').trim();
}

function tombstoneSourceKey(sourceType: string, sourceId: string): string {
  return sha256Hex(JSON.stringify([sourceType.trim(), sourceId.trim()]));
}

/**
 * Map a reviewed {@link SmrterCuratedCase} to an exact Studio v1
 * {@link StudioDatasetCase} with **zero** extra keys.
 */
function toStudioDatasetCase(curated: SmrterCuratedCase): StudioDatasetCase {
  if (curated.status === 'tombstoned') {
    throw new DatasetRevisionInvalidatedError(
      `Curated case "${String(curated.id)}" was tombstoned and cannot be exported.`,
      { caseId: curated.id },
    );
  }
  if (curated.status !== 'reviewed') {
    throw new StudioValidationError(
      `Curated case "${String(curated.id)}" has status "${curated.status}" (expected "reviewed").`,
    );
  }
  if (curated.selfDecision) {
    throw new StudioValidationError(
      `Curated case "${String(curated.id)}" is marked selfDecision and cannot be exported.`,
    );
  }
  const caseId = String(curated.id ?? '').trim();
  if (!caseId) {
    throw new StudioValidationError('Curated case lacks a persisted ID.');
  }

  return {
    id: caseId,
    sourceGroup: curated.sourceGroup.trim().toLowerCase(),
    split: curated.split,
    prompt: curated.prompt,
    expected: curated.chosenOutput,
    fixtureId: curated.fixtureId || 'smrter-curated',
    fixtureVersion: curated.fixtureVersion || '1',
    review: {
      source: curated.sourceLabel,
      sourceDigest: curated.sourceDigest,
      license: curated.license,
      reviewer: curated.reviewer,
      reviewedAt: normalizeTimestampString(curated.reviewedAt),
      redactions: curated.getRedactions(),
    },
  };
}

/**
 * Training Studio v1 dataset revision publisher and exporter (#6564).
 */
export class TrainingStudioExporter {
  private constructor(
    private readonly collections: ExporterCollections,
    private readonly options: TrainingStudioExporterOptions,
  ) {}

  /** Create a {@link TrainingStudioExporter} bound to `classOptions.db`. */
  static async create(
    classOptions: SmrtClassOptions,
    options: TrainingStudioExporterOptions = {},
  ): Promise<TrainingStudioExporter> {
    const cases = await SmrterCuratedCaseCollection.create(classOptions);
    const shared = { ...classOptions, db: cases.db };
    return new TrainingStudioExporter(
      {
        cases,
        revisions: await SmrterDatasetRevisionCollection.create(shared),
        watermarks: await SmrterWatermarkCollection.create(shared),
      },
      options,
    );
  }

  /**
   * Publish a new immutable `SmrterDatasetRevision` and return its verified
   * Training Studio v1 export bundle and canonical UTF-8 JSON string.
   */
  async publishDatasetRevision(
    input: PublishDatasetRevisionInput,
  ): Promise<ExportedStudioDatasetResult> {
    const tenantId = input.tenantId === null ? null : input.tenantId.trim();
    assertOptionalTenantScope(
      tenantId,
      'TrainingStudioExporter.publishDatasetRevision',
    );
    const principal = assertSmrterPermission(
      input.principal,
      SMRTER_EVIDENCE_EXPORT_PERMISSION,
      tenantId,
    );
    const projectId = input.projectId.trim();
    if (!projectId) {
      throw new StudioValidationError(
        'publishDatasetRevision requires a non-empty projectId',
      );
    }

    const mode: SmrterExportMode = input.exportMode ?? 'full';
    const trackKey = input.trackKey?.trim();
    const publishedAt = validateStudioIsoInstant(
      input.publishedAt ?? new Date().toISOString(),
      'Dataset revision createdAt',
    );
    const revisionId = (input.revisionId ?? crypto.randomUUID()).trim();

    let selectedCases: SmrterCuratedCase[];
    if (input.caseIds !== undefined) {
      if (input.caseIds.length === 0) {
        throw new StudioValidationError(
          mode === 'training-only'
            ? 'Qualification takes 2 to 32 reviewed cases'
            : 'Dataset must contain 1 to 100 reviewed cases when published',
        );
      }
      selectedCases = [];
      for (const rawId of input.caseIds) {
        const id = rawId.trim();
        const found = await this.collections.cases.findByIdInTenant(
          tenantId,
          id,
        );
        if (!found || found.projectId !== projectId) {
          throw new StudioValidationError(
            `Curated case "${id}" not found in project "${projectId}"`,
          );
        }
        selectedCases.push(found);
      }
    } else {
      const reviewed = await this.collections.cases.listForProject(
        tenantId,
        projectId,
        {
          ...(trackKey !== undefined ? { trackKey } : {}),
          status: 'reviewed',
          limit: 500,
        },
      );
      selectedCases =
        mode === 'training-only'
          ? reviewed.filter(
              (c) => c.split === 'train' || c.split === 'development',
            )
          : reviewed;
      selectedCases.sort((a, b) => String(a.id).localeCompare(String(b.id)));
    }

    if (
      mode === 'training-only' &&
      selectedCases.some((c) => c.split === 'test')
    ) {
      throw new StudioValidationError(
        'Qualification takes train and development cases only',
      );
    }

    const viewer =
      input.viewer ?? toReferenceViewer(input.principal, tenantId, projectId);
    await this.assertLiveAccessForCases(
      viewer,
      tenantId,
      projectId,
      selectedCases,
      input.referenceResolver ?? this.options.referenceResolver,
    );

    const studioCases = selectedCases.map(toStudioDatasetCase);
    const rawManifest: StudioDatasetManifest = {
      title: input.title,
      cases: studioCases,
    };
    const innerDigest = canonicalDigest(rawManifest);
    const rawDataset: StudioDatasetRevisionEnvelope = {
      id: revisionId,
      digest: innerDigest,
      createdAt: publishedAt,
      manifest: rawManifest,
    };
    const outerDigest = canonicalDigest({
      version: 1 as const,
      dataset: rawDataset,
    });
    const candidateBundle: StudioDatasetExport = {
      version: 1,
      dataset: rawDataset,
      digest: outerDigest,
    };

    // Normalize + verify via Studio v1 contract (recomputing canonical digests if text trimmed).
    const normalizedManifestCases = studioCases.map((c) => ({
      ...c,
      prompt: c.prompt.replace(/\r\n?/g, '\n').trim(),
      expected: c.expected.replace(/\r\n?/g, '\n').trim(),
      review: {
        ...c.review,
        source: c.review.source.replace(/\r\n?/g, '\n').trim(),
        license: c.review.license.replace(/\r\n?/g, '\n').trim(),
        reviewer: c.review.reviewer.replace(/\r\n?/g, '\n').trim(),
      },
    }));
    const canonicalManifest: StudioDatasetManifest = {
      title: input.title.replace(/\r\n?/g, '\n').trim(),
      cases: normalizedManifestCases,
    };
    const verifiedInnerDigest = canonicalDigest(canonicalManifest);
    const canonicalDataset: StudioDatasetRevisionEnvelope = {
      id: revisionId,
      digest: verifiedInnerDigest,
      createdAt: publishedAt,
      manifest: canonicalManifest,
    };
    const verifiedOuterDigest = canonicalDigest({
      version: 1 as const,
      dataset: canonicalDataset,
    });
    const bundle = verifyStudioDatasetExport(
      canonicalJson(candidateBundle) ===
        canonicalJson({
          version: 1,
          dataset: canonicalDataset,
          digest: verifiedOuterDigest,
        })
        ? candidateBundle
        : {
            version: 1,
            dataset: canonicalDataset,
            digest: verifiedOuterDigest,
          },
      { mode },
    );
    const json = canonicalJson(bundle);

    const trainCount = bundle.dataset.manifest.cases.filter(
      (c) => c.split === 'train',
    ).length;
    const developmentCount = bundle.dataset.manifest.cases.filter(
      (c) => c.split === 'development',
    ).length;
    const testCount = bundle.dataset.manifest.cases.filter(
      (c) => c.split === 'test',
    ).length;
    const createdBy =
      principal.id?.trim() || viewer.principalId.trim() || 'exporter';

    const revision = await inOptionalTenant(tenantId, async () => {
      const created = await this.collections.revisions.create({
        id: revisionId,
        tenantId,
        projectId,
        trackKey: trackKey ?? '',
        title: bundle.dataset.manifest.title,
        exportMode: mode,
        digest: bundle.dataset.digest,
        outerDigest: bundle.digest,
        caseIdsJson: JSON.stringify(
          bundle.dataset.manifest.cases.map((c) => c.id),
        ),
        caseCount: bundle.dataset.manifest.cases.length,
        trainCount,
        developmentCount,
        testCount,
        needsCleanRebuild: false,
        invalidatedReason: '',
        createdBy,
        publishedAt,
      });
      await created.save();
      return created;
    });

    return { revision, bundle, json };
  }

  /**
   * Re-validate and export an existing `SmrterDatasetRevision`, enforcing
   * `smrter.evidence.export` permission, live viewer source access,
   * `needsCleanRebuild === false`, and byte-for-byte digest parity with the
   * revision's pinned `digest` and `outerDigest`.
   */
  async exportDatasetRevision(
    input: ExportDatasetRevisionInput,
  ): Promise<ExportedStudioDatasetResult> {
    const tenantId = input.tenantId === null ? null : input.tenantId.trim();
    assertOptionalTenantScope(
      tenantId,
      'TrainingStudioExporter.exportDatasetRevision',
    );
    assertSmrterPermission(
      input.principal,
      SMRTER_EVIDENCE_EXPORT_PERMISSION,
      tenantId,
    );

    const revision = await this.collections.revisions.findByIdInTenant(
      tenantId,
      input.revisionId,
    );
    if (!revision) {
      throw new StudioValidationError(
        `Published dataset revision "${input.revisionId}" not found`,
      );
    }
    if (revision.needsCleanRebuild) {
      throw new DatasetRevisionInvalidatedError(
        `Dataset revision "${String(revision.id)}" is marked needsCleanRebuild (${revision.invalidatedReason || 'source tombstoned'}) and cannot be exported.`,
        {
          revisionId: revision.id,
          invalidatedReason: revision.invalidatedReason,
        },
      );
    }

    const mode = input.exportMode ?? revision.exportMode;
    const caseIds = revision.getCaseIds();
    const loadedCases: SmrterCuratedCase[] = [];

    for (const id of caseIds) {
      const found = await this.collections.cases.findByIdInTenant(tenantId, id);
      if (!found) {
        throw new DatasetRevisionInvalidatedError(
          `Dataset revision "${String(revision.id)}" references missing curated case "${id}".`,
          { revisionId: revision.id, missingCaseId: id },
        );
      }
      if (found.status === 'tombstoned') {
        throw new DatasetRevisionInvalidatedError(
          `Dataset revision "${String(revision.id)}" contains tombstoned case "${id}" and requires a clean rebuild.`,
          { revisionId: revision.id, tombstonedCaseId: id },
        );
      }
      if (found.status !== 'reviewed') {
        throw new DatasetRevisionInvalidatedError(
          `Dataset revision "${String(revision.id)}" contains unreviewed case "${id}" (status "${found.status}").`,
          { revisionId: revision.id, caseId: id, status: found.status },
        );
      }
      loadedCases.push(found);
    }

    if (
      mode === 'training-only' &&
      loadedCases.some((c) => c.split === 'test')
    ) {
      throw new StudioValidationError(
        'Qualification takes train and development cases only',
      );
    }

    const viewer =
      input.viewer ??
      toReferenceViewer(input.principal, tenantId, revision.projectId);
    await this.assertLiveAccessForCases(
      viewer,
      tenantId,
      revision.projectId,
      loadedCases,
      input.referenceResolver ?? this.options.referenceResolver,
    );

    const studioCases = loadedCases.map((c) => {
      const mapped = toStudioDatasetCase(c);
      return {
        ...mapped,
        prompt: mapped.prompt.replace(/\r\n?/g, '\n').trim(),
        expected: mapped.expected.replace(/\r\n?/g, '\n').trim(),
        review: {
          ...mapped.review,
          source: mapped.review.source.replace(/\r\n?/g, '\n').trim(),
          license: mapped.review.license.replace(/\r\n?/g, '\n').trim(),
          reviewer: mapped.review.reviewer.replace(/\r\n?/g, '\n').trim(),
        },
      };
    });

    const manifest: StudioDatasetManifest = {
      title: revision.title,
      cases: studioCases,
    };
    const computedInnerDigest = canonicalDigest(manifest);
    if (revision.digest && computedInnerDigest !== revision.digest) {
      throw new DatasetRevisionInvalidatedError(
        `Dataset revision "${String(revision.id)}" failed its pinned inner digest check.`,
        {
          revisionId: revision.id,
          expectedDigest: revision.digest,
          actualDigest: computedInnerDigest,
        },
      );
    }

    const dataset: StudioDatasetRevisionEnvelope = {
      id: String(revision.id),
      digest: computedInnerDigest,
      createdAt: normalizeTimestampString(revision.publishedAt),
      manifest,
    };
    const computedOuterDigest = canonicalDigest({
      version: 1 as const,
      dataset,
    });
    if (revision.outerDigest && computedOuterDigest !== revision.outerDigest) {
      throw new DatasetRevisionInvalidatedError(
        `Dataset revision "${String(revision.id)}" failed its pinned outer digest check.`,
        {
          revisionId: revision.id,
          expectedOuterDigest: revision.outerDigest,
          actualOuterDigest: computedOuterDigest,
        },
      );
    }

    const bundle = verifyStudioDatasetExport(
      {
        version: 1,
        dataset,
        digest: computedOuterDigest,
      },
      { mode },
    );
    return {
      revision,
      bundle,
      json: canonicalJson(bundle),
    };
  }

  /** Find a single published dataset revision by ID within `tenantId`. */
  async getRevision(
    tenantId: string | null,
    revisionId: string,
  ): Promise<SmrterDatasetRevision | null> {
    assertOptionalTenantScope(tenantId, 'TrainingStudioExporter.getRevision');
    return this.collections.revisions.findByIdInTenant(tenantId, revisionId);
  }

  /** List published dataset revisions for `(tenantId, projectId)`. */
  async listRevisions(
    tenantId: string | null,
    projectId: string,
    options: ListDatasetRevisionsOptions = {},
  ): Promise<SmrterDatasetRevision[]> {
    return this.collections.revisions.listForProject(
      tenantId,
      projectId,
      options,
    );
  }

  private async isSourceTombstoned(
    tenantId: string | null,
    sourceType: string,
    sourceId: string,
  ): Promise<boolean> {
    const watermark = await this.collections.watermarks.findCursor(
      tenantId,
      EVIDENCE_TOMBSTONE_SCOPE,
      tombstoneSourceKey(sourceType, sourceId),
    );
    if (watermark && watermark.processedCount > 0) {
      return true;
    }
    const matching = await this.collections.cases.listBySource(
      tenantId,
      sourceType,
      sourceId,
    );
    return matching.some((row) => row.status === 'tombstoned');
  }

  private async assertLiveAccessForCases(
    viewer: ReferenceViewer,
    tenantId: string | null,
    projectId: string,
    cases: readonly SmrterCuratedCase[],
    resolverInput?: ScopedReferenceResolverInput,
  ): Promise<void> {
    if (viewer.tenantId !== tenantId) {
      throw new SmrterSourceAccessDeniedError(
        `Viewer tenant "${String(viewer.tenantId)}" does not match export tenant "${String(tenantId)}".`,
      );
    }

    const refs: ScopedReference[] = [];
    for (const item of cases) {
      if (item.sourceType && item.sourceId) {
        refs.push({
          sourceType: item.sourceType,
          sourceId: item.sourceId,
          revision: 1,
        });
      }
      for (const ref of item.getLineageRefs()) {
        if (ref.sourceType !== SMRTER_CURATED_CASE_SOURCE_TYPE) {
          refs.push(ref);
        }
      }
    }
    const deduped = deduplicateScopedReferences(refs);
    if (deduped.length === 0) return;

    for (const ref of deduped) {
      if (
        await this.isSourceTombstoned(tenantId, ref.sourceType, ref.sourceId)
      ) {
        throw new SmrterSourceAccessDeniedError(
          `Contributing source ${ref.sourceType}:${ref.sourceId} was tombstoned.`,
          {
            sourceType: ref.sourceType,
            sourceId: ref.sourceId,
          },
        );
      }
    }

    const defaultResolver: ScopedReferenceResolver = async (v, ref) => {
      if (v.tenantId !== tenantId) {
        return {
          reference: ref,
          permitted: false,
          reason: 'tenant-mismatch',
        };
      }
      if (hasExplicitSmrterSourceReadGrant(v, projectId, ref)) {
        return {
          reference: ref,
          permitted: true,
          currentRevision: ref.revision,
        };
      }
      return {
        reference: ref,
        permitted: false,
        reason: 'unauthorized',
      };
    };

    const resolutions = await resolveScopedReferencesForViewer(
      viewer,
      deduped,
      resolverInput ?? defaultResolver,
    );
    const denied = resolutions.find((r) => !r.permitted);
    if (denied) {
      throw new SmrterSourceAccessDeniedError(
        `Live export access denied for contributing source ${denied.reference.sourceType}:${denied.reference.sourceId}.`,
        {
          sourceType: denied.reference.sourceType,
          sourceId: denied.reference.sourceId,
        },
      );
    }
  }
}
