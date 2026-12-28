import {
  deduplicateScopedReferences,
  field,
  isScopedReference,
  type ScopedReference,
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
  STUDIO_DATASET_SPLITS,
  STUDIO_REDACTION_KINDS,
  type StudioDatasetSplit,
  type StudioRedactionKind,
} from '../utils/studio-contract.js';

/** Allowed verification mechanisms backing a curated case. */
export const SMRTER_VERIFICATION_KINDS = [
  'human',
  'independent-check',
] as const;

/** Verification mechanism classification (`'human' | 'independent-check'`). */
export type SmrterVerificationKind = (typeof SMRTER_VERIFICATION_KINDS)[number];

/** Lifecycle statuses for a persisted {@link SmrterCuratedCase}. */
export const SMRTER_CURATED_CASE_STATUSES = [
  'nominated',
  'reviewed',
  'rejected',
  'tombstoned',
] as const;

/** Curated case lifecycle status. */
export type SmrterCuratedCaseStatus =
  (typeof SMRTER_CURATED_CASE_STATUSES)[number];

/** Canonical `ScopedReference.sourceType` for {@link SmrterCuratedCase}. */
export const SMRTER_CURATED_CASE_SOURCE_TYPE =
  '@happyvertical/smrter:SmrterCuratedCase';

/** Maximum `ScopedReference` lineage pointers retained on a single curated case. */
export const MAX_CURATED_CASE_LINEAGE_REFS = 50;

/** Construction options for {@link SmrterCuratedCase}. */
export interface SmrterCuratedCaseOptions extends SmrtObjectOptions {
  tenantId?: string | null;
  projectId?: string;
  trackKey?: string;
  sourceGroup?: string;
  split?: StudioDatasetSplit | string;
  splitLocked?: boolean;
  prompt?: string;
  chosenOutput?: string;
  rejectedOutput?: string;
  fixtureId?: string;
  fixtureVersion?: string;
  schemaFingerprint?: string;
  templateHash?: string;
  promptKey?: string;
  clusterHash?: string;
  sourceType?: string;
  sourceId?: string;
  lineageRefs?: readonly ScopedReference[];
  lineageRefsJson?: string;
  redactions?: readonly StudioRedactionKind[];
  redactionsJson?: string;
  verificationKind?: SmrterVerificationKind | string;
  selfDecision?: boolean;
  isRegressionHoldout?: boolean;
  status?: SmrterCuratedCaseStatus | string;
  reviewer?: string;
  reviewedAt?: string;
  license?: string;
  sourceLabel?: string;
  sourceDigest?: string;
  revision?: number;
  requestKey?: string;
}

function parseLineageRefs(
  raw: unknown,
  maxItems = MAX_CURATED_CASE_LINEAGE_REFS,
): ScopedReference[] {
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
  const deduped = deduplicateScopedReferences(list.filter(isScopedReference));
  const cap = Math.max(1, Math.floor(maxItems));
  return deduped.length > cap ? deduped.slice(-cap) : deduped;
}

function normalizeTimestampText(raw: unknown): string {
  if (raw === undefined || raw === null || raw === '') return '';
  if (raw instanceof Date) {
    return Number.isNaN(raw.getTime()) ? '' : raw.toISOString();
  }
  return String(raw).trim();
}

function parseRedactions(raw: unknown): StudioRedactionKind[] {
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
  const allowed = new Set<string>(STUDIO_REDACTION_KINDS);
  const valid = new Set<StudioRedactionKind>();
  for (const entry of list) {
    if (typeof entry === 'string' && allowed.has(entry)) {
      valid.add(entry as StudioRedactionKind);
    }
  }
  return [...valid].sort();
}

/**
 * Curated `(prompt, chosenOutput, rejectedOutput?)` training and held-out
 * evaluation evidence case (#6564).
 *
 * Declared `@smrt({ sensitive: true })` at the table level so `_smrt_changes`
 * never discloses row mutations, and `@field({ sensitive: true })` on
 * `prompt`, `chosenOutput`, and `rejectedOutput` so `toPublicJSON()`, AI
 * prompts, and `where`-filter probes never expose raw prompt/output text.
 */
@TenantScoped({ mode: 'optional', autoPopulate: false })
@smrt({
  tableName: 'smrter_curated_cases',
  sensitive: true,
  api: false,
  mcp: false,
  cli: false,
  indexes: [
    {
      name: 'smrter_curated_cases_project_group_idx',
      columns: ['tenantId', 'projectId', 'sourceGroup'],
    },
    {
      name: 'smrter_curated_cases_source_idx',
      columns: ['tenantId', 'sourceType', 'sourceId'],
    },
    {
      name: 'smrter_curated_cases_track_status_idx',
      columns: ['tenantId', 'projectId', 'trackKey', 'status'],
    },
    {
      name: 'smrter_curated_cases_cluster_idx',
      columns: ['tenantId', 'projectId', 'split', 'clusterHash'],
    },
    {
      name: 'smrter_curated_cases_request_key_idx',
      columns: ['tenantId', 'projectId', 'requestKey'],
    },
  ],
})
export class SmrterCuratedCase extends SmrtObject {
  @tenantId({ nullable: true, required: false, autoPopulate: false })
  tenantId: string | null = null;

  @field({ required: true, requiredFor: 'identity' })
  projectId: string = '';

  @field()
  trackKey: string = '';

  @field({ required: true, requiredFor: 'identity' })
  sourceGroup: string = '';

  @field()
  split: StudioDatasetSplit = 'train';

  @field()
  splitLocked: boolean = true;

  @field({ sensitive: true })
  prompt: string = '';

  @field({ sensitive: true })
  chosenOutput: string = '';

  @field({ sensitive: true })
  rejectedOutput: string = '';

  @field()
  fixtureId: string = 'smrter-curated';

  @field()
  fixtureVersion: string = '1';

  @field()
  schemaFingerprint: string = '';

  @field()
  templateHash: string = '';

  @field()
  promptKey: string = '';

  @field()
  clusterHash: string = '';

  @field()
  sourceType: string = '';

  @field()
  sourceId: string = '';

  @field({ default: '[]' })
  lineageRefsJson: string = '[]';

  @field({ default: '[]' })
  redactionsJson: string = '[]';

  @field()
  verificationKind: SmrterVerificationKind = 'human';

  @field()
  selfDecision: boolean = false;

  @field()
  isRegressionHoldout: boolean = false;

  @field()
  status: SmrterCuratedCaseStatus = 'nominated';

  @field()
  reviewer: string = '';

  @field()
  reviewedAt: string = '';

  @field()
  license: string = '';

  @field()
  sourceLabel: string = '';

  @field()
  sourceDigest: string = '';

  @field({ type: 'integer' })
  revision: number = 1;

  @field()
  requestKey: string = '';

  constructor(options: SmrterCuratedCaseOptions = {}) {
    super(options);
    if (options.tenantId !== undefined) this.tenantId = options.tenantId;
    if (options.projectId !== undefined) this.projectId = options.projectId;
    if (options.trackKey !== undefined) this.trackKey = options.trackKey;
    if (options.sourceGroup !== undefined) {
      this.sourceGroup = options.sourceGroup.trim().toLowerCase();
    }
    if (options.split !== undefined) {
      this.split = options.split as StudioDatasetSplit;
    }
    if (options.splitLocked !== undefined) {
      this.splitLocked = options.splitLocked;
    }
    if (options.prompt !== undefined) this.prompt = options.prompt;
    if (options.chosenOutput !== undefined) {
      this.chosenOutput = options.chosenOutput;
    }
    if (options.rejectedOutput !== undefined) {
      this.rejectedOutput = options.rejectedOutput;
    }
    if (options.fixtureId !== undefined) this.fixtureId = options.fixtureId;
    if (options.fixtureVersion !== undefined) {
      this.fixtureVersion = options.fixtureVersion;
    }
    if (options.schemaFingerprint !== undefined) {
      this.schemaFingerprint = options.schemaFingerprint;
    }
    if (options.templateHash !== undefined) {
      this.templateHash = options.templateHash;
    }
    if (options.promptKey !== undefined) this.promptKey = options.promptKey;
    if (options.clusterHash !== undefined) {
      this.clusterHash = options.clusterHash;
    }
    if (options.sourceType !== undefined) this.sourceType = options.sourceType;
    if (options.sourceId !== undefined) this.sourceId = options.sourceId;
    if (options.lineageRefs !== undefined) {
      this.setLineageRefs(options.lineageRefs);
    } else if (options.lineageRefsJson !== undefined) {
      this.lineageRefsJson = JSON.stringify(
        parseLineageRefs(options.lineageRefsJson),
      );
    }
    if (options.redactions !== undefined) {
      this.setRedactions(options.redactions);
    } else if (options.redactionsJson !== undefined) {
      this.redactionsJson = JSON.stringify(
        parseRedactions(options.redactionsJson),
      );
    }
    if (options.verificationKind !== undefined) {
      this.verificationKind =
        options.verificationKind as SmrterVerificationKind;
    }
    if (options.selfDecision !== undefined) {
      this.selfDecision = options.selfDecision;
    }
    if (options.isRegressionHoldout !== undefined) {
      this.isRegressionHoldout = options.isRegressionHoldout;
    }
    if (options.status !== undefined) {
      this.status = options.status as SmrterCuratedCaseStatus;
    }
    if (options.reviewer !== undefined) this.reviewer = options.reviewer;
    if (options.reviewedAt !== undefined) {
      this.reviewedAt = normalizeTimestampText(options.reviewedAt);
    } else if ((this.reviewedAt as unknown) instanceof Date) {
      this.reviewedAt = normalizeTimestampText(this.reviewedAt);
    }
    if (options.license !== undefined) this.license = options.license;
    if (options.sourceLabel !== undefined) {
      this.sourceLabel = options.sourceLabel;
    }
    if (options.sourceDigest !== undefined) {
      this.sourceDigest = options.sourceDigest;
    }
    if (options.revision !== undefined) this.revision = options.revision;
    if (options.requestKey !== undefined) this.requestKey = options.requestKey;
  }

  /** Parse bounded {@link ScopedReference} lineage pointers. */
  getLineageRefs(): ScopedReference[] {
    return parseLineageRefs(this.lineageRefsJson);
  }

  /** Replace bounded {@link ScopedReference} lineage pointers. */
  setLineageRefs(
    value: readonly ScopedReference[],
    maxItems = MAX_CURATED_CASE_LINEAGE_REFS,
  ): void {
    this.lineageRefsJson = JSON.stringify(parseLineageRefs(value, maxItems));
  }

  /** Parse sorted unique {@link StudioRedactionKind} markers declared on this case. */
  getRedactions(): StudioRedactionKind[] {
    return parseRedactions(this.redactionsJson);
  }

  /** Replace declared {@link StudioRedactionKind} markers. */
  setRedactions(value: readonly StudioRedactionKind[]): void {
    this.redactionsJson = JSON.stringify(parseRedactions(value));
  }

  /**
   * Erase sensitive prompt/output payloads and free-text labels on source
   * tombstone while preserving `sourceGroup`, `split`, and `(sourceType, sourceId)`.
   */
  scrubSensitivePayloads(): void {
    this.prompt = '';
    this.chosenOutput = '';
    this.rejectedOutput = '';
    this.sourceLabel = '';
    this.redactionsJson = '[]';
    const strippedRefs = this.getLineageRefs().map((ref) => ({
      sourceType: ref.sourceType,
      sourceId: ref.sourceId,
      revision: ref.revision,
    }));
    this.lineageRefsJson = JSON.stringify(strippedRefs);
    this.status = 'tombstoned';
  }

  protected override async validateBeforeSave(): Promise<void> {
    assertOptionalTenantScope(this.tenantId, 'SmrterCuratedCase');
    this.projectId = this.projectId.trim();
    this.trackKey = this.trackKey.trim();
    this.sourceGroup = this.sourceGroup.trim().toLowerCase();
    this.fixtureId = this.fixtureId.trim() || 'smrter-curated';
    this.fixtureVersion = this.fixtureVersion.trim() || '1';
    this.schemaFingerprint = this.schemaFingerprint.trim();
    this.templateHash = this.templateHash.trim();
    this.promptKey = this.promptKey.trim();
    this.clusterHash = this.clusterHash.trim();
    this.sourceType = this.sourceType.trim();
    this.sourceId = this.sourceId.trim();
    this.reviewer = String(this.reviewer ?? '').trim();
    this.reviewedAt = normalizeTimestampText(this.reviewedAt);
    this.license = String(this.license ?? '').trim();
    this.sourceLabel = this.sourceLabel.trim();
    this.sourceDigest = this.sourceDigest.trim();
    this.requestKey = this.requestKey.trim();

    if (!this.projectId) {
      throw ValidationError.requiredField('projectId', 'SmrterCuratedCase');
    }
    if (!this.sourceGroup) {
      throw ValidationError.requiredField('sourceGroup', 'SmrterCuratedCase');
    }
    if (!(STUDIO_DATASET_SPLITS as readonly string[]).includes(this.split)) {
      throw ValidationError.invalidValue(
        'split',
        this.split,
        STUDIO_DATASET_SPLITS.join(' | '),
      );
    }
    if (
      !(SMRTER_VERIFICATION_KINDS as readonly string[]).includes(
        this.verificationKind,
      )
    ) {
      throw ValidationError.invalidValue(
        'verificationKind',
        this.verificationKind,
        SMRTER_VERIFICATION_KINDS.join(' | '),
      );
    }
    if (
      !(SMRTER_CURATED_CASE_STATUSES as readonly string[]).includes(this.status)
    ) {
      throw ValidationError.invalidValue(
        'status',
        this.status,
        SMRTER_CURATED_CASE_STATUSES.join(' | '),
      );
    }
    if (this.selfDecision) {
      throw ValidationError.invalidValue(
        'selfDecision',
        true,
        'false (autonomous self-decisions cannot be persisted as curated cases)',
      );
    }
    if (!Number.isSafeInteger(this.revision) || this.revision < 1) {
      throw new TypeError(
        'SmrterCuratedCase revision must be a positive safe integer.',
      );
    }
    if (this.status === 'tombstoned') {
      this.prompt = '';
      this.chosenOutput = '';
      this.rejectedOutput = '';
    }
    this.lineageRefsJson = JSON.stringify(this.getLineageRefs());
    this.redactionsJson = JSON.stringify(this.getRedactions());
    await super.validateBeforeSave();
  }
}

function resolvePageSize(
  input: number | { pageSize?: number } | undefined,
  defaultSize = 500,
): number {
  const raw =
    typeof input === 'number'
      ? input
      : input && typeof input === 'object' && input.pageSize !== undefined
        ? input.pageSize
        : defaultSize;
  return Math.min(Math.max(1, Math.floor(raw)), 1000);
}

/** Query filter options for {@link SmrterCuratedCaseCollection.listForProject}. */
export interface ListCuratedCasesOptions {
  trackKey?: string;
  status?: SmrterCuratedCaseStatus | 'all';
  split?: StudioDatasetSplit;
  isRegressionHoldout?: boolean;
  limit?: number;
}

/** Collection for {@link SmrterCuratedCase} records. */
export class SmrterCuratedCaseCollection extends SmrtCollection<SmrterCuratedCase> {
  static readonly _itemClass = SmrterCuratedCase;

  /** Find a single curated case by primary key within `tenantId`. */
  async findByIdInTenant(
    tenantId: string | null,
    id: string,
  ): Promise<SmrterCuratedCase | null> {
    const clean = id.trim();
    if (!clean) return null;
    return runInOptionalTenant(
      tenantId,
      'SmrterCuratedCaseCollection.findByIdInTenant',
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

  /** Find an existing curated case by `(tenantId, projectId, requestKey)` for replay idempotency. */
  async findByRequestKey(
    tenantId: string | null,
    projectId: string,
    requestKey: string,
  ): Promise<SmrterCuratedCase | null> {
    const cleanProject = projectId.trim();
    const cleanKey = requestKey.trim();
    if (!cleanProject || !cleanKey) return null;
    return runInOptionalTenant(
      tenantId,
      'SmrterCuratedCaseCollection.findByRequestKey',
      async () => {
        const rows = await this.list({
          where: {
            tenantId,
            projectId: cleanProject,
            requestKey: cleanKey,
          },
          limit: 10,
        });
        return (
          rows.find((item) => (item.tenantId ?? null) === tenantId) ?? null
        );
      },
    );
  }

  /**
   * List every row (including `'tombstoned'` and `'rejected'`) recorded for
   * `(tenantId, projectId, sourceGroup)` across all tracks so permanent
   * `sourceGroup -> split` locking never shifts.
   */
  async listBySourceGroup(
    tenantId: string | null,
    projectId: string,
    sourceGroup: string,
    options?: { pageSize?: number },
  ): Promise<SmrterCuratedCase[]> {
    const cleanProject = projectId.trim();
    const cleanGroup = sourceGroup.trim().toLowerCase();
    if (!cleanProject || !cleanGroup) return [];
    const pageSize = resolvePageSize(options, 500);
    return runInOptionalTenant(
      tenantId,
      'SmrterCuratedCaseCollection.listBySourceGroup',
      async () => {
        const out: SmrterCuratedCase[] = [];
        let offset = 0;
        for (;;) {
          const batch = await this.list({
            where: {
              tenantId,
              projectId: cleanProject,
              sourceGroup: cleanGroup,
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

  /**
   * List every curated case in `tenantId` linked directly to `(sourceType, sourceId)`
   * across all projects, tracks, and statuses (including `'tombstoned'`).
   */
  async listBySource(
    tenantId: string | null,
    sourceType: string,
    sourceId: string,
    options?: { pageSize?: number },
  ): Promise<SmrterCuratedCase[]> {
    const cleanType = sourceType.trim();
    const cleanId = sourceId.trim();
    if (!cleanType || !cleanId) return [];
    const pageSize = resolvePageSize(options, 500);
    return runInOptionalTenant(
      tenantId,
      'SmrterCuratedCaseCollection.listBySource',
      async () => {
        const out: SmrterCuratedCase[] = [];
        let offset = 0;
        for (;;) {
          const batch = await this.list({
            where: {
              tenantId,
              sourceType: cleanType,
              sourceId: cleanId,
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

  /** List curated cases for `(tenantId, projectId)` with optional status/track/split filters. */
  async listForProject(
    tenantId: string | null,
    projectId: string,
    options: ListCuratedCasesOptions = {},
  ): Promise<SmrterCuratedCase[]> {
    const cleanProject = projectId.trim();
    if (!cleanProject) return [];
    return runInOptionalTenant(
      tenantId,
      'SmrterCuratedCaseCollection.listForProject',
      async () => {
        const where: Record<string, unknown> = {
          tenantId,
          projectId: cleanProject,
        };
        if (options.trackKey !== undefined) {
          where.trackKey = options.trackKey.trim();
        }
        if (options.status && options.status !== 'all') {
          where.status = options.status;
        }
        if (options.split) {
          where.split = options.split;
        }
        if (options.isRegressionHoldout !== undefined) {
          where.isRegressionHoldout = options.isRegressionHoldout;
        }
        const limit = Math.min(
          Math.max(1, Math.floor(options.limit ?? 250)),
          1000,
        );
        const rows = await this.list({
          where,
          orderBy: ['created_at ASC', 'id ASC'],
          limit,
        });
        return rows.filter((item) => (item.tenantId ?? null) === tenantId);
      },
    );
  }

  /** Exhaustively paginate every curated case for `(tenantId, projectId)`. */
  async listAllForProject(
    tenantId: string | null,
    projectId: string,
    options: Omit<ListCuratedCasesOptions, 'limit'> & {
      pageSize?: number;
    } = {},
  ): Promise<SmrterCuratedCase[]> {
    const cleanProject = projectId.trim();
    if (!cleanProject) return [];
    const pageSize = resolvePageSize(options, 500);
    return runInOptionalTenant(
      tenantId,
      'SmrterCuratedCaseCollection.listAllForProject',
      async () => {
        const where: Record<string, unknown> = {
          tenantId,
          projectId: cleanProject,
        };
        if (options.trackKey !== undefined) {
          where.trackKey = options.trackKey.trim();
        }
        if (options.status && options.status !== 'all') {
          where.status = options.status;
        }
        if (options.split) {
          where.split = options.split;
        }
        if (options.isRegressionHoldout !== undefined) {
          where.isRegressionHoldout = options.isRegressionHoldout;
        }
        const out: SmrterCuratedCase[] = [];
        let offset = 0;
        for (;;) {
          const batch = await this.list({
            where,
            orderBy: ['created_at ASC', 'id ASC'],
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

  /** Exhaustively paginate all curated cases in `tenantId` (used for lineage tombstone sweeps). */
  async listAllInTenant(
    tenantId: string | null,
    options?: number | { pageSize?: number },
  ): Promise<SmrterCuratedCase[]> {
    const pageSize = resolvePageSize(options, 500);
    return runInOptionalTenant(
      tenantId,
      'SmrterCuratedCaseCollection.listAllInTenant',
      async () => {
        const out: SmrterCuratedCase[] = [];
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
