import {
  field,
  SmrtCollection,
  SmrtObject,
  type SmrtObjectOptions,
  smrt,
} from '@happyvertical/smrt-core';
import { TenantScoped, tenantId } from '@happyvertical/smrt-tenancy';
import {
  assertOptionalTenantScope,
  runInOptionalTenant,
} from '../utils/optional-tenant.js';

export const SMRTER_WATERMARK_SOURCES = [
  'runs',
  'usage',
  'outcomes',
  'questions',
  'jobs',
  'feedback',
] as const;

export type SmrterWatermarkSource = (typeof SMRTER_WATERMARK_SOURCES)[number];

export interface SmrterWatermarkOptions extends SmrtObjectOptions {
  tenantId?: string | null;
  scopeKey?: string;
  sourceName?: SmrterWatermarkSource | string;
  projectId?: string;
  cursorTimestamp?: string;
  cursorId?: string;
  windowKey?: string;
  processedCount?: number;
  revision?: number;
  metadata?: Record<string, unknown> | string;
  metadataJson?: string;
}

function parseMetadata(raw: unknown): Record<string, unknown> {
  if (raw && typeof raw === 'object' && !Array.isArray(raw)) {
    return { ...(raw as Record<string, unknown>) };
  }
  if (typeof raw !== 'string' || !raw.trim()) return {};
  try {
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : {};
  } catch {
    return {};
  }
}

/**
 * Monotonic per-source introspection watermark (#6562).
 *
 * Uses optional tenancy (`tenantId: string | null`) so both tenant-scoped
 * project introspection and `tenantId: null` zero-PII structural introspection
 * share one schema contract.
 */
@TenantScoped({ mode: 'optional', autoPopulate: false })
@smrt({
  tableName: 'smrter_watermarks',
  api: false,
  mcp: false,
  cli: false,
  conflictColumns: ['tenant_id', 'scope_key', 'source_name'],
  indexes: [
    {
      name: 'smrter_watermarks_scope_source_idx',
      columns: ['tenantId', 'scopeKey', 'sourceName'],
    },
  ],
})
export class SmrterWatermark extends SmrtObject {
  @tenantId({ nullable: true, required: false, autoPopulate: false })
  tenantId: string | null = null;

  @field({ required: true, requiredFor: 'identity' })
  scopeKey: string = '';

  @field({ required: true, requiredFor: 'identity' })
  sourceName: string = '';

  @field()
  projectId: string = '';

  @field()
  cursorTimestamp: string = '';

  @field()
  cursorId: string = '';

  @field()
  windowKey: string = '';

  @field({ type: 'integer' })
  processedCount: number = 0;

  @field({ type: 'integer' })
  revision: number = 1;

  @field({ default: '{}' })
  metadataJson: string = '{}';

  constructor(options: SmrterWatermarkOptions = {}) {
    super(options);
    if (options.tenantId !== undefined) this.tenantId = options.tenantId;
    if (options.scopeKey !== undefined) this.scopeKey = options.scopeKey;
    if (options.sourceName !== undefined) this.sourceName = options.sourceName;
    if (options.projectId !== undefined) this.projectId = options.projectId;
    if (options.cursorTimestamp !== undefined)
      this.cursorTimestamp = options.cursorTimestamp;
    if (options.cursorId !== undefined) this.cursorId = options.cursorId;
    if (options.windowKey !== undefined) this.windowKey = options.windowKey;
    if (options.processedCount !== undefined)
      this.processedCount = options.processedCount;
    if (options.revision !== undefined) this.revision = options.revision;
    if (options.metadata !== undefined) {
      this.metadataJson = JSON.stringify(parseMetadata(options.metadata));
    } else if (options.metadataJson !== undefined) {
      this.metadataJson = JSON.stringify(parseMetadata(options.metadataJson));
    }
  }

  getMetadata(): Record<string, unknown> {
    return parseMetadata(this.metadataJson);
  }

  setMetadata(value: Record<string, unknown>): void {
    this.metadataJson = JSON.stringify(parseMetadata(value));
  }

  protected override async validateBeforeSave(): Promise<void> {
    assertOptionalTenantScope(this.tenantId, 'SmrterWatermark');
    this.scopeKey = this.scopeKey.trim();
    this.sourceName = this.sourceName.trim();
    this.projectId = this.projectId.trim();
    if (!this.scopeKey) {
      throw new TypeError('SmrterWatermark requires scopeKey.');
    }
    if (!this.sourceName) {
      throw new TypeError('SmrterWatermark requires sourceName.');
    }
    if (!Number.isSafeInteger(this.processedCount) || this.processedCount < 0) {
      throw new TypeError(
        'SmrterWatermark processedCount must be a non-negative safe integer.',
      );
    }
    if (!Number.isSafeInteger(this.revision) || this.revision < 1) {
      throw new TypeError(
        'SmrterWatermark revision must be a positive safe integer.',
      );
    }
    this.metadataJson = JSON.stringify(this.getMetadata());
    await super.validateBeforeSave();
  }
}

export class SmrterWatermarkCollection extends SmrtCollection<SmrterWatermark> {
  static readonly _itemClass = SmrterWatermark;

  async findCursor(
    tenantId: string | null,
    scopeKey: string,
    sourceName: string,
  ): Promise<SmrterWatermark | null> {
    return runInOptionalTenant(
      tenantId,
      'SmrterWatermarkCollection.findCursor',
      async () => {
        const candidates = await this.list({
          where: {
            tenantId,
            scopeKey: scopeKey.trim(),
            sourceName: sourceName.trim(),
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

  async advanceCursor(input: {
    tenantId: string | null;
    scopeKey: string;
    sourceName: SmrterWatermarkSource | string;
    projectId?: string;
    cursorTimestamp: string;
    cursorId?: string;
    windowKey?: string;
    processedDelta?: number;
    metadata?: Record<string, unknown>;
  }): Promise<SmrterWatermark> {
    const { tenantId } = input;
    return runInOptionalTenant(
      tenantId,
      'SmrterWatermarkCollection.advanceCursor',
      async () => {
        const existing = await this.findCursor(
          tenantId,
          input.scopeKey,
          input.sourceName,
        );
        if (existing) {
          // Monotonic cursor progression: never move timestamp backward.
          if (
            !existing.cursorTimestamp ||
            input.cursorTimestamp >= existing.cursorTimestamp
          ) {
            existing.cursorTimestamp = input.cursorTimestamp;
            if (input.cursorId !== undefined)
              existing.cursorId = input.cursorId;
          }
          if (input.windowKey !== undefined)
            existing.windowKey = input.windowKey;
          if (input.projectId !== undefined)
            existing.projectId = input.projectId;
          existing.processedCount += Math.max(
            0,
            Math.floor(input.processedDelta ?? 0),
          );
          existing.revision += 1;
          if (input.metadata) {
            existing.setMetadata({
              ...existing.getMetadata(),
              ...input.metadata,
            });
          }
          await existing.save();
          return existing;
        }

        const created = await this.create({
          tenantId,
          scopeKey: input.scopeKey.trim(),
          sourceName: input.sourceName.trim(),
          projectId: input.projectId ?? '',
          cursorTimestamp: input.cursorTimestamp,
          cursorId: input.cursorId ?? '',
          windowKey: input.windowKey ?? '',
          processedCount: Math.max(0, Math.floor(input.processedDelta ?? 0)),
          revision: 1,
          metadataJson: JSON.stringify(input.metadata ?? {}),
        });
        await created.save();
        return created;
      },
    );
  }
}
