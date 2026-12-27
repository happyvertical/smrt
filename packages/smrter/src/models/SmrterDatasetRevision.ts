import {
  field,
  SmrtCollection,
  SmrtObject,
  type SmrtObjectOptions,
  smrt,
  ValidationError,
} from '@happyvertical/smrt-core';
import { TenantScoped, tenantId } from '@happyvertical/smrt-tenancy';
import {
  assertOptionalTenantScope,
  runInOptionalTenant,
} from '../utils/optional-tenant.js';
import {
  SMRTER_EXPORT_MODES,
  type SmrterExportMode,
} from '../utils/studio-contract.js';

/** Canonical `ScopedReference.sourceType` for {@link SmrterDatasetRevision}. */
export const SMRTER_DATASET_REVISION_SOURCE_TYPE =
  '@happyvertical/smrter:SmrterDatasetRevision';

/** Construction options for {@link SmrterDatasetRevision}. */
export interface SmrterDatasetRevisionOptions extends SmrtObjectOptions {
  tenantId?: string | null;
  projectId?: string;
  trackKey?: string;
  title?: string;
  exportMode?: SmrterExportMode | string;
  digest?: string;
  outerDigest?: string;
  caseIds?: readonly string[];
  caseIdsJson?: string;
  caseCount?: number;
  trainCount?: number;
  developmentCount?: number;
  testCount?: number;
  needsCleanRebuild?: boolean;
  invalidatedReason?: string;
  createdBy?: string;
  publishedAt?: string;
}

function normalizeTimestampText(raw: unknown): string {
  if (raw === undefined || raw === null || raw === '') return '';
  if (raw instanceof Date) {
    return Number.isNaN(raw.getTime()) ? '' : raw.toISOString();
  }
  return String(raw).trim();
}

function parseCaseIds(raw: unknown): string[] {
  const list = Array.isArray(raw)
    ? raw
    : typeof raw === 'string' && raw.trim()
      ? (() => {
          try {
            const parsed = JSON.parse(raw);
            return Array.isArray(parsed) ? parsed : [];
          } catch {
            return [];
          }
        })()
      : [];
  const out: string[] = [];
  const seen = new Set<string>();
  for (const entry of list) {
    if (typeof entry !== 'string') continue;
    const trimmed = entry.trim();
    if (!trimmed || seen.has(trimmed)) continue;
    seen.add(trimmed);
    out.push(trimmed);
  }
  return out;
}

/**
 * Published Training Studio v1 dataset revision metadata and dirty-invalidation
 * ledger (#6564).
 *
 * Records the pinned `caseIdsJson`, split counts, inner `digest`
 * (`sha256(canonicalJson(manifest))`), and `outerDigest`
 * (`sha256(canonicalJson({ version: 1, dataset }))`). When a contributing source
 * is erased via `EvidenceEngine.tombstoneSource()`, `needsCleanRebuild` flips to
 * `true` so `TrainingStudioExporter` and downstream `LearningTrack`s refuse
 * stale exports until rebuilt cleanly from remaining reviewed cases.
 */
@TenantScoped({ mode: 'optional', autoPopulate: false })
@smrt({
  tableName: 'smrter_dataset_revisions',
  api: false,
  mcp: false,
  cli: false,
  indexes: [
    {
      name: 'smrter_dataset_revisions_project_track_idx',
      columns: ['tenantId', 'projectId', 'trackKey'],
    },
    {
      name: 'smrter_dataset_revisions_digest_idx',
      columns: ['tenantId', 'projectId', 'digest'],
    },
  ],
})
export class SmrterDatasetRevision extends SmrtObject {
  @tenantId({ nullable: true, required: false, autoPopulate: false })
  tenantId: string | null = null;

  @field({ required: true, requiredFor: 'identity' })
  projectId: string = '';

  @field()
  trackKey: string = '';

  @field({ required: true, requiredFor: 'identity' })
  title: string = '';

  @field()
  exportMode: SmrterExportMode = 'full';

  @field()
  digest: string = '';

  @field()
  outerDigest: string = '';

  @field({ default: '[]' })
  caseIdsJson: string = '[]';

  @field({ type: 'integer' })
  caseCount: number = 0;

  @field({ type: 'integer' })
  trainCount: number = 0;

  @field({ type: 'integer' })
  developmentCount: number = 0;

  @field({ type: 'integer' })
  testCount: number = 0;

  @field()
  needsCleanRebuild: boolean = false;

  @field()
  invalidatedReason: string = '';

  @field()
  createdBy: string = '';

  @field()
  publishedAt: string = '';

  constructor(options: SmrterDatasetRevisionOptions = {}) {
    super(options);
    if (options.tenantId !== undefined) this.tenantId = options.tenantId;
    if (options.projectId !== undefined) this.projectId = options.projectId;
    if (options.trackKey !== undefined) this.trackKey = options.trackKey;
    if (options.title !== undefined) this.title = options.title;
    if (options.exportMode !== undefined) {
      this.exportMode = options.exportMode as SmrterExportMode;
    }
    if (options.digest !== undefined) this.digest = options.digest;
    if (options.outerDigest !== undefined) {
      this.outerDigest = options.outerDigest;
    }
    if (options.caseIds !== undefined) {
      this.setCaseIds(options.caseIds);
    } else if (options.caseIdsJson !== undefined) {
      this.caseIdsJson = JSON.stringify(parseCaseIds(options.caseIdsJson));
    }
    if (options.caseCount !== undefined) this.caseCount = options.caseCount;
    if (options.trainCount !== undefined) this.trainCount = options.trainCount;
    if (options.developmentCount !== undefined) {
      this.developmentCount = options.developmentCount;
    }
    if (options.testCount !== undefined) this.testCount = options.testCount;
    if (options.needsCleanRebuild !== undefined) {
      this.needsCleanRebuild = options.needsCleanRebuild;
    }
    if (options.invalidatedReason !== undefined) {
      this.invalidatedReason = options.invalidatedReason;
    }
    if (options.createdBy !== undefined) this.createdBy = options.createdBy;
    if (options.publishedAt !== undefined) {
      this.publishedAt = normalizeTimestampText(options.publishedAt);
    } else if ((this.publishedAt as unknown) instanceof Date) {
      this.publishedAt = normalizeTimestampText(this.publishedAt);
    }
  }

  /** Parse ordered unique curated case IDs included in this revision. */
  getCaseIds(): string[] {
    return parseCaseIds(this.caseIdsJson);
  }

  /** Replace curated case IDs and update `caseCount` when non-empty. */
  setCaseIds(value: readonly string[]): void {
    const parsed = parseCaseIds(value);
    this.caseIdsJson = JSON.stringify(parsed);
  }

  protected override async validateBeforeSave(): Promise<void> {
    assertOptionalTenantScope(this.tenantId, 'SmrterDatasetRevision');
    this.projectId = this.projectId.trim();
    this.trackKey = this.trackKey.trim();
    this.title = this.title.trim();
    this.digest = this.digest.trim();
    this.outerDigest = this.outerDigest.trim();
    this.invalidatedReason = this.invalidatedReason.trim();
    this.createdBy = String(this.createdBy ?? '').trim();
    this.publishedAt = normalizeTimestampText(this.publishedAt);

    if (!this.projectId) {
      throw ValidationError.requiredField('projectId', 'SmrterDatasetRevision');
    }
    if (!this.title) {
      throw ValidationError.requiredField('title', 'SmrterDatasetRevision');
    }
    if (!(SMRTER_EXPORT_MODES as readonly string[]).includes(this.exportMode)) {
      throw ValidationError.invalidValue(
        'exportMode',
        this.exportMode,
        SMRTER_EXPORT_MODES.join(' | '),
      );
    }
    for (const [label, count] of [
      ['caseCount', this.caseCount],
      ['trainCount', this.trainCount],
      ['developmentCount', this.developmentCount],
      ['testCount', this.testCount],
    ] as const) {
      if (!Number.isSafeInteger(count) || count < 0) {
        throw new TypeError(
          `SmrterDatasetRevision ${label} must be a non-negative safe integer.`,
        );
      }
    }
    this.caseIdsJson = JSON.stringify(this.getCaseIds());
    await super.validateBeforeSave();
  }
}

function resolvePageSize(
  input: number | { pageSize?: number } | undefined,
  defaultSize = 250,
): number {
  const raw =
    typeof input === 'number'
      ? input
      : input && typeof input === 'object' && input.pageSize !== undefined
        ? input.pageSize
        : defaultSize;
  return Math.min(Math.max(1, Math.floor(raw)), 500);
}

/** Query filter options for {@link SmrterDatasetRevisionCollection.listForProject}. */
export interface ListDatasetRevisionsOptions {
  trackKey?: string;
  exportMode?: SmrterExportMode;
  includeInvalidated?: boolean;
  limit?: number;
}

/** Collection for {@link SmrterDatasetRevision} records. */
export class SmrterDatasetRevisionCollection extends SmrtCollection<SmrterDatasetRevision> {
  static readonly _itemClass = SmrterDatasetRevision;

  /** Find a dataset revision by ID within `tenantId`. */
  async findByIdInTenant(
    tenantId: string | null,
    id: string,
  ): Promise<SmrterDatasetRevision | null> {
    const clean = id.trim();
    if (!clean) return null;
    return runInOptionalTenant(
      tenantId,
      'SmrterDatasetRevisionCollection.findByIdInTenant',
      async () => {
        const rows = await this.list({
          where: {
            tenantId,
            id: clean,
          },
          limit: 5,
        });
        return (
          rows.find((item) => (item.tenantId ?? null) === tenantId) ?? null
        );
      },
    );
  }

  /** List dataset revisions for `(tenantId, projectId)` newest first. */
  async listForProject(
    tenantId: string | null,
    projectId: string,
    options: ListDatasetRevisionsOptions = {},
  ): Promise<SmrterDatasetRevision[]> {
    const cleanProject = projectId.trim();
    if (!cleanProject) return [];
    return runInOptionalTenant(
      tenantId,
      'SmrterDatasetRevisionCollection.listForProject',
      async () => {
        const where: Record<string, unknown> = {
          tenantId,
          projectId: cleanProject,
        };
        if (options.trackKey !== undefined) {
          where.trackKey = options.trackKey.trim();
        }
        if (options.exportMode) {
          where.exportMode = options.exportMode;
        }
        if (options.includeInvalidated === false) {
          where.needsCleanRebuild = false;
        }
        const limit = Math.min(
          Math.max(1, Math.floor(options.limit ?? 100)),
          500,
        );
        const rows = await this.list({
          where,
          orderBy: ['publishedAt DESC', 'created_at DESC'],
          limit,
        });
        return rows.filter((item) => (item.tenantId ?? null) === tenantId);
      },
    );
  }

  /** Exhaustively paginate all dataset revisions for `(tenantId, projectId)`. */
  async listAllForProject(
    tenantId: string | null,
    projectId: string,
    options?: { pageSize?: number },
  ): Promise<SmrterDatasetRevision[]> {
    const cleanProject = projectId.trim();
    if (!cleanProject) return [];
    const pageSize = resolvePageSize(options, 250);
    return runInOptionalTenant(
      tenantId,
      'SmrterDatasetRevisionCollection.listAllForProject',
      async () => {
        const out: SmrterDatasetRevision[] = [];
        let offset = 0;
        for (;;) {
          const batch = await this.list({
            where: {
              tenantId,
              projectId: cleanProject,
            },
            orderBy: 'id ASC',
            limit: pageSize,
            offset,
          });
          for (const item of batch) {
            if ((item.tenantId ?? null) === tenantId) out.push(item);
          }
          if (batch.length < pageSize) break;
          offset += batch.length;
        }
        return out;
      },
    );
  }

  /** Exhaustively paginate all dataset revisions in `tenantId` (used for source-erasure invalidation). */
  async listAllInTenant(
    tenantId: string | null,
    options?: number | { pageSize?: number },
  ): Promise<SmrterDatasetRevision[]> {
    const pageSize = resolvePageSize(options, 250);
    return runInOptionalTenant(
      tenantId,
      'SmrterDatasetRevisionCollection.listAllInTenant',
      async () => {
        const out: SmrterDatasetRevision[] = [];
        let offset = 0;
        for (;;) {
          const batch = await this.list({
            where: { tenantId },
            orderBy: 'id ASC',
            limit: pageSize,
            offset,
          });
          for (const item of batch) {
            if ((item.tenantId ?? null) === tenantId) out.push(item);
          }
          if (batch.length < pageSize) break;
          offset += batch.length;
        }
        return out;
      },
    );
  }
}
