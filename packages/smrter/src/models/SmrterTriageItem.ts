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
import { sha256Hex } from '../utils/sha256.js';

export const SMRTER_TRIAGE_CATEGORIES = [
  'bug',
  'instruction',
  'tier-drift',
  'model-gap',
] as const;

export type SmrterTriageCategory = (typeof SMRTER_TRIAGE_CATEGORIES)[number];

export const SMRTER_TRIAGE_STATUSES = ['open', 'dismissed', 'snoozed'] as const;

export type SmrterTriageStatus = (typeof SMRTER_TRIAGE_STATUSES)[number];

export type SmrterTriageRung = 1 | 2 | 3 | 4;

export const MAX_TRIAGE_EVIDENCE_REFS = 50;
export const MAX_TRIAGE_PROCESSED_SIGNAL_IDS = 500;

export interface TriageFingerprintInput {
  scope: string;
  category: SmrterTriageCategory | string;
  packageOrClass: string;
  promptKey: string;
  failureCode: string;
}

/**
 * Compute the canonical SHA-256 hex fingerprint for one 4-rung triage bucket:
 * `(scope, category, packageOrClass, promptKey, failureCode)`.
 */
export function computeTriageFingerprint(
  input: TriageFingerprintInput,
): string {
  return sha256Hex(
    JSON.stringify([
      input.scope.trim(),
      input.category.trim(),
      input.packageOrClass.trim(),
      input.promptKey.trim(),
      input.failureCode.trim(),
    ]),
  );
}

/** Default ladder rung (`1..4`) for a triage category. */
export function defaultRungForTriageCategory(
  category: SmrterTriageCategory,
): SmrterTriageRung {
  switch (category) {
    case 'bug':
      return 1;
    case 'instruction':
      return 2;
    case 'tier-drift':
      return 3;
    case 'model-gap':
      return 4;
  }
}

export interface SmrterTriageItemOptions extends SmrtObjectOptions {
  tenantId?: string | null;
  fingerprint?: string;
  scope?: string;
  projectId?: string;
  category?: SmrterTriageCategory | string;
  rung?: SmrterTriageRung | number;
  packageOrClass?: string;
  promptKey?: string;
  failureCode?: string;
  status?: SmrterTriageStatus | string;
  occurrences?: number;
  windowRate?: number;
  baselineRate?: number;
  snoozedUntil?: Date | string | null;
  destinationRef?: ScopedReference | null;
  destinationRefJson?: string;
  evidenceRefs?: readonly ScopedReference[];
  evidenceRefsJson?: string;
  processedSignalIds?: readonly string[];
  processedSignalIdsJson?: string;
  summary?: string;
  lastWindowKey?: string;
  revision?: number;
}

function parseDestinationRef(raw: unknown): ScopedReference | null {
  if (!raw) return null;
  if (typeof raw === 'object' && !Array.isArray(raw)) {
    return isScopedReference(raw) ? raw : null;
  }
  if (typeof raw !== 'string' || !raw.trim()) return null;
  try {
    const parsed = JSON.parse(raw);
    return isScopedReference(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

function parseScopedReferences(
  raw: unknown,
  maxItems = MAX_TRIAGE_EVIDENCE_REFS,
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

function parseSignalIds(
  raw: unknown,
  maxItems = MAX_TRIAGE_PROCESSED_SIGNAL_IDS,
): string[] {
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
  const unique: string[] = [];
  const seen = new Set<string>();
  for (const item of list) {
    if (typeof item !== 'string') continue;
    const trimmed = item.trim();
    if (!trimmed || seen.has(trimmed)) continue;
    seen.add(trimmed);
    unique.push(trimmed);
  }
  const cap = Math.max(1, Math.floor(maxItems));
  return unique.length > cap ? unique.slice(-cap) : unique;
}

function normalizeSnoozedUntil(
  raw: Date | string | null | undefined,
): string | null {
  if (raw === undefined || raw === null || raw === '') return null;
  if (raw instanceof Date) {
    if (Number.isNaN(raw.getTime())) {
      throw new TypeError('Invalid SmrterTriageItem snoozedUntil Date.');
    }
    return raw.toISOString();
  }
  const trimmed = String(raw).trim();
  if (!trimmed) return null;
  const parsed = new Date(trimmed);
  if (Number.isNaN(parsed.getTime())) {
    throw new TypeError(
      `Invalid SmrterTriageItem snoozedUntil timestamp: "${trimmed}".`,
    );
  }
  return parsed.toISOString();
}

/**
 * Deduplicated 4-rung periodic introspection triage item (#6563).
 *
 * Keyed by `(tenantId, fingerprint)` where `fingerprint` is the SHA-256 of
 * `(scope, category, packageOrClass, promptKey, failureCode)`. Stores bounded
 * `ScopedReference` evidence pointers, processed signal IDs for idempotent
 * window replays, and tombstone state (`dismissed` / `snoozed`) — never raw
 * cross-principal secrets or prompts.
 */
@TenantScoped({ mode: 'optional', autoPopulate: false })
@smrt({
  tableName: 'smrter_triage_items',
  api: false,
  mcp: false,
  cli: false,
  conflictColumns: ['tenant_id', 'fingerprint'],
  indexes: [
    {
      name: 'smrter_triage_items_fingerprint_idx',
      columns: ['tenantId', 'fingerprint'],
    },
    {
      name: 'smrter_triage_items_scope_status_idx',
      columns: ['tenantId', 'scope', 'status'],
    },
  ],
})
export class SmrterTriageItem extends SmrtObject {
  @tenantId({ nullable: true, required: false, autoPopulate: false })
  tenantId: string | null = null;

  @field({ required: true, requiredFor: 'identity' })
  fingerprint: string = '';

  @field({ required: true, requiredFor: 'identity' })
  scope: string = '';

  @field()
  projectId: string = '';

  @field()
  category: SmrterTriageCategory = 'bug';

  @field({ type: 'integer' })
  rung: number = 1;

  @field()
  packageOrClass: string = '';

  @field()
  promptKey: string = '';

  @field()
  failureCode: string = '';

  @field()
  status: SmrterTriageStatus = 'open';

  @field({ type: 'integer' })
  occurrences: number = 0;

  @field({ type: 'decimal' })
  windowRate: number = 0.0;

  @field({ type: 'decimal' })
  baselineRate: number = 0.0;

  @field({ nullable: true })
  snoozedUntil: string | null = null;

  @field({ default: '{}' })
  destinationRefJson: string = '{}';

  @field({ default: '[]' })
  evidenceRefsJson: string = '[]';

  @field({ default: '[]' })
  processedSignalIdsJson: string = '[]';

  @field()
  summary: string = '';

  @field()
  lastWindowKey: string = '';

  @field({ type: 'integer' })
  revision: number = 1;

  constructor(options: SmrterTriageItemOptions = {}) {
    super(options);
    if (options.tenantId !== undefined) this.tenantId = options.tenantId;
    if (options.scope !== undefined) this.scope = options.scope;
    if (options.projectId !== undefined) this.projectId = options.projectId;
    if (options.category !== undefined) {
      this.category = options.category as SmrterTriageCategory;
    }
    if (options.rung !== undefined) {
      this.rung = options.rung;
    } else if (
      options.category !== undefined &&
      (SMRTER_TRIAGE_CATEGORIES as readonly string[]).includes(options.category)
    ) {
      this.rung = defaultRungForTriageCategory(
        options.category as SmrterTriageCategory,
      );
    }
    if (options.packageOrClass !== undefined)
      this.packageOrClass = options.packageOrClass;
    if (options.promptKey !== undefined) this.promptKey = options.promptKey;
    if (options.failureCode !== undefined)
      this.failureCode = options.failureCode;
    if (options.fingerprint !== undefined) {
      this.fingerprint = options.fingerprint;
    } else if (this.scope.trim()) {
      this.fingerprint = computeTriageFingerprint({
        scope: this.scope,
        category: this.category,
        packageOrClass: this.packageOrClass,
        promptKey: this.promptKey,
        failureCode: this.failureCode,
      });
    }
    if (options.status !== undefined) {
      this.status = options.status as SmrterTriageStatus;
    }
    if (options.occurrences !== undefined)
      this.occurrences = options.occurrences;
    if (options.windowRate !== undefined) this.windowRate = options.windowRate;
    if (options.baselineRate !== undefined)
      this.baselineRate = options.baselineRate;
    if (options.snoozedUntil !== undefined) {
      this.snoozedUntil = normalizeSnoozedUntil(options.snoozedUntil);
    }
    if (options.destinationRef !== undefined) {
      this.setDestinationRef(options.destinationRef);
    } else if (options.destinationRefJson !== undefined) {
      const parsed = parseDestinationRef(options.destinationRefJson);
      this.destinationRefJson = parsed ? JSON.stringify(parsed) : '{}';
    }
    if (options.evidenceRefs !== undefined) {
      this.setEvidenceRefs(options.evidenceRefs);
    } else if (options.evidenceRefsJson !== undefined) {
      this.evidenceRefsJson = JSON.stringify(
        parseScopedReferences(options.evidenceRefsJson),
      );
    }
    if (options.processedSignalIds !== undefined) {
      this.setProcessedSignalIds(options.processedSignalIds);
    } else if (options.processedSignalIdsJson !== undefined) {
      this.processedSignalIdsJson = JSON.stringify(
        parseSignalIds(options.processedSignalIdsJson),
      );
    }
    if (options.summary !== undefined) this.summary = options.summary;
    if (options.lastWindowKey !== undefined)
      this.lastWindowKey = options.lastWindowKey;
    if (options.revision !== undefined) this.revision = options.revision;
  }

  getDestinationRef(): ScopedReference | null {
    return parseDestinationRef(this.destinationRefJson);
  }

  setDestinationRef(value: ScopedReference | null): void {
    this.destinationRefJson =
      value && isScopedReference(value) ? JSON.stringify(value) : '{}';
  }

  getEvidenceRefs(): ScopedReference[] {
    return parseScopedReferences(this.evidenceRefsJson);
  }

  setEvidenceRefs(
    value: readonly ScopedReference[],
    maxItems = MAX_TRIAGE_EVIDENCE_REFS,
  ): void {
    this.evidenceRefsJson = JSON.stringify(
      parseScopedReferences(value, maxItems),
    );
  }

  appendEvidenceRefs(
    incoming: readonly ScopedReference[],
    maxItems = MAX_TRIAGE_EVIDENCE_REFS,
  ): ScopedReference[] {
    const merged = parseScopedReferences(
      [...this.getEvidenceRefs(), ...incoming],
      maxItems,
    );
    this.evidenceRefsJson = JSON.stringify(merged);
    return merged;
  }

  getProcessedSignalIds(): string[] {
    return parseSignalIds(this.processedSignalIdsJson);
  }

  setProcessedSignalIds(
    value: readonly string[],
    maxItems = MAX_TRIAGE_PROCESSED_SIGNAL_IDS,
  ): void {
    this.processedSignalIdsJson = JSON.stringify(
      parseSignalIds(value, maxItems),
    );
  }

  /**
   * Append signal IDs to the bounded FIFO deduplication window and return only
   * the newly observed IDs (preventing replays from double-counting).
   */
  recordProcessedSignals(
    incoming: readonly string[],
    maxItems = MAX_TRIAGE_PROCESSED_SIGNAL_IDS,
  ): string[] {
    const existing = this.getProcessedSignalIds();
    const seen = new Set(existing);
    const unseen: string[] = [];
    for (const raw of incoming) {
      const id = raw.trim();
      if (!id || seen.has(id)) continue;
      seen.add(id);
      unseen.push(id);
    }
    if (unseen.length > 0) {
      this.setProcessedSignalIds([...existing, ...unseen], maxItems);
    }
    return unseen;
  }

  /**
   * True when this item is currently suppressed by a `dismissed` or unexpired
   * `snoozed` tombstone as of `now`.
   */
  isSuppressed(now: Date = new Date()): boolean {
    if (this.status === 'dismissed') return true;
    if (this.status === 'snoozed') {
      if (!this.snoozedUntil) return true;
      const untilMs = new Date(this.snoozedUntil).getTime();
      return Number.isFinite(untilMs) && untilMs > now.getTime();
    }
    return false;
  }

  protected override async validateBeforeSave(): Promise<void> {
    assertOptionalTenantScope(this.tenantId, 'SmrterTriageItem');
    this.scope = this.scope.trim();
    this.projectId = this.projectId.trim();
    this.packageOrClass = this.packageOrClass.trim();
    this.promptKey = this.promptKey.trim();
    this.failureCode = this.failureCode.trim();
    this.fingerprint = this.fingerprint.trim();

    if (!this.scope) {
      throw ValidationError.requiredField('scope', 'SmrterTriageItem');
    }
    if (
      !(SMRTER_TRIAGE_CATEGORIES as readonly string[]).includes(this.category)
    ) {
      throw ValidationError.invalidValue(
        'category',
        this.category,
        SMRTER_TRIAGE_CATEGORIES.join(' | '),
      );
    }
    if (!(SMRTER_TRIAGE_STATUSES as readonly string[]).includes(this.status)) {
      throw ValidationError.invalidValue(
        'status',
        this.status,
        SMRTER_TRIAGE_STATUSES.join(' | '),
      );
    }
    if (!Number.isSafeInteger(this.rung) || this.rung < 1 || this.rung > 4) {
      throw ValidationError.rangeError('rung', this.rung, 1, 4);
    }
    if (!this.fingerprint) {
      this.fingerprint = computeTriageFingerprint({
        scope: this.scope,
        category: this.category,
        packageOrClass: this.packageOrClass,
        promptKey: this.promptKey,
        failureCode: this.failureCode,
      });
    }
    if (!Number.isSafeInteger(this.occurrences) || this.occurrences < 0) {
      throw new TypeError(
        'SmrterTriageItem occurrences must be a non-negative safe integer.',
      );
    }
    if (!Number.isFinite(this.windowRate) || this.windowRate < 0) {
      throw new TypeError(
        'SmrterTriageItem windowRate must be a non-negative finite number.',
      );
    }
    if (!Number.isFinite(this.baselineRate) || this.baselineRate < 0) {
      throw new TypeError(
        'SmrterTriageItem baselineRate must be a non-negative finite number.',
      );
    }
    this.snoozedUntil = normalizeSnoozedUntil(this.snoozedUntil);
    if (!Number.isSafeInteger(this.revision) || this.revision < 1) {
      throw new TypeError(
        'SmrterTriageItem revision must be a positive safe integer.',
      );
    }

    const dest = this.getDestinationRef();
    this.destinationRefJson = dest ? JSON.stringify(dest) : '{}';
    this.evidenceRefsJson = JSON.stringify(this.getEvidenceRefs());
    this.processedSignalIdsJson = JSON.stringify(this.getProcessedSignalIds());
    await super.validateBeforeSave();
  }
}

export interface ListTriageItemsOptions {
  scope?: string;
  projectId?: string;
  status?: SmrterTriageStatus | 'all';
  category?: SmrterTriageCategory;
  limit?: number;
}

export class SmrterTriageItemCollection extends SmrtCollection<SmrterTriageItem> {
  static readonly _itemClass = SmrterTriageItem;

  async findByFingerprint(
    tenantId: string | null,
    fingerprint: string,
  ): Promise<SmrterTriageItem | null> {
    const clean = fingerprint.trim();
    if (!clean) return null;
    return runInOptionalTenant(
      tenantId,
      'SmrterTriageItemCollection.findByFingerprint',
      async () => {
        const candidates = await this.list({
          where: {
            tenantId,
            fingerprint: clean,
          },
          limit: 20,
        });
        return (
          candidates.find((item) => (item.tenantId ?? null) === tenantId) ??
          null
        );
      },
    );
  }

  async findByIdOrFingerprint(
    tenantId: string | null,
    idOrFingerprint: string,
  ): Promise<SmrterTriageItem | null> {
    const clean = idOrFingerprint.trim();
    if (!clean) return null;
    const byFingerprint = await this.findByFingerprint(tenantId, clean);
    if (byFingerprint) return byFingerprint;

    return runInOptionalTenant(
      tenantId,
      'SmrterTriageItemCollection.findByIdOrFingerprint',
      async () => {
        const candidates = await this.list({
          where: {
            tenantId,
            id: clean,
          },
          limit: 5,
        });
        return (
          candidates.find((item) => (item.tenantId ?? null) === tenantId) ??
          null
        );
      },
    );
  }

  async listForScope(
    tenantId: string | null,
    options: ListTriageItemsOptions = {},
  ): Promise<SmrterTriageItem[]> {
    return runInOptionalTenant(
      tenantId,
      'SmrterTriageItemCollection.listForScope',
      async () => {
        const where: Record<string, unknown> = { tenantId };
        if (options.scope?.trim()) where.scope = options.scope.trim();
        if (options.projectId?.trim())
          where.projectId = options.projectId.trim();
        if (options.status && options.status !== 'all') {
          where.status = options.status;
        }
        if (options.category) {
          where.category = options.category;
        }

        const limit = Math.min(
          Math.max(1, Math.floor(options.limit ?? 100)),
          500,
        );
        const items = await this.list({
          where,
          orderBy: ['rung ASC', 'occurrences DESC'],
          limit,
        });
        return items.filter((item) => (item.tenantId ?? null) === tenantId);
      },
    );
  }

  async dismissItem(
    tenantId: string | null,
    idOrFingerprint: string,
  ): Promise<SmrterTriageItem | null> {
    return runInOptionalTenant(
      tenantId,
      'SmrterTriageItemCollection.dismissItem',
      async () => {
        const existing = await this.findByIdOrFingerprint(
          tenantId,
          idOrFingerprint,
        );
        if (!existing) return null;
        existing.status = 'dismissed';
        existing.snoozedUntil = null;
        existing.revision += 1;
        await existing.save();
        return existing;
      },
    );
  }

  async snoozeItem(
    tenantId: string | null,
    idOrFingerprint: string,
    snoozedUntil: Date | string,
  ): Promise<SmrterTriageItem | null> {
    const normalized = normalizeSnoozedUntil(snoozedUntil);
    if (!normalized) {
      throw new TypeError(
        'snoozeItem requires a non-empty snoozedUntil timestamp.',
      );
    }
    return runInOptionalTenant(
      tenantId,
      'SmrterTriageItemCollection.snoozeItem',
      async () => {
        const existing = await this.findByIdOrFingerprint(
          tenantId,
          idOrFingerprint,
        );
        if (!existing) return null;
        existing.status = 'snoozed';
        existing.snoozedUntil = normalized;
        existing.revision += 1;
        await existing.save();
        return existing;
      },
    );
  }
}
