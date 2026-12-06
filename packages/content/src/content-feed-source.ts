import type { SmrtObjectOptions } from '@happyvertical/smrt-core';
import { field, SmrtObject, smrt } from '@happyvertical/smrt-core';
import { TenantScoped, tenantId } from '@happyvertical/smrt-tenancy';
import type { ContentFeedFormat } from './content-feed-parser';

export type ContentFeedSourceStatus =
  | 'active'
  | 'paused'
  | 'error'
  | 'archived';

export interface ContentFeedSourceOptions extends SmrtObjectOptions {
  tenantId?: string | null;
  name?: string;
  feedUrl?: string;
  homepageUrl?: string | null;
  format?: ContentFeedFormat | null;
  status?: ContentFeedSourceStatus;
  defaultCategory?: string | null;
  sourceGroup?: string | null;
  pollIntervalMinutes?: number;
  etag?: string | null;
  lastModified?: string | null;
  lastFetchedAt?: Date | string | null;
  lastSuccessAt?: Date | string | null;
  lastError?: string | null;
  metadata?: Record<string, unknown> | string;
  createdAt?: Date | string;
  updatedAt?: Date | string;
}

const SOURCE_STATUSES = new Set<ContentFeedSourceStatus>([
  'active',
  'paused',
  'error',
  'archived',
]);

function parseDate(value: Date | string | null | undefined): Date | null {
  if (!value) return null;
  if (value instanceof Date) return value;
  const parsed = new Date(value);
  return Number.isNaN(parsed.getTime()) ? null : parsed;
}

function parseMetadata(
  value: Record<string, unknown> | string | undefined,
): Record<string, unknown> {
  if (!value) return {};
  if (typeof value === 'object') return structuredClone(value);

  try {
    const parsed = JSON.parse(value);
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

function normalizePollIntervalMinutes(value: unknown): number {
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed > 0 ? Math.floor(parsed) : 15;
}

function normalizeStatus(value: unknown): ContentFeedSourceStatus {
  return typeof value === 'string' &&
    SOURCE_STATUSES.has(value as ContentFeedSourceStatus)
    ? (value as ContentFeedSourceStatus)
    : 'active';
}

@TenantScoped({ mode: 'optional' })
@smrt({
  tableName: 'content_feed_sources',
  conflictColumns: ['tenant_id', 'feed_url'],
  api: { include: ['list', 'get', 'create', 'update', 'delete'] },
  mcp: { include: ['list', 'get', 'create', 'update', 'delete'] },
  cli: { skipApiCheck: true },
})
export class ContentFeedSource extends SmrtObject {
  @tenantId({ nullable: true })
  tenantId: string | null = null;

  @field({ labelKey: 'content.schema.ContentFeedSource.name.label' })
  name = '';

  @field({
    required: true,
    requiredFor: 'identity',
    labelKey: 'content.schema.ContentFeedSource.feedUrl.label',
  })
  feedUrl = '';

  @field({ labelKey: 'content.schema.ContentFeedSource.homepageUrl.label' })
  homepageUrl: string | null = null;
  @field({ labelKey: 'content.schema.ContentFeedSource.format.label' })
  format: ContentFeedFormat | null = null;
  @field({
    type: 'text',
    required: true,
    default: 'active',
    labelKey: 'content.schema.ContentFeedSource.status.label',
  })
  status: ContentFeedSourceStatus = 'active';
  @field({ labelKey: 'content.schema.ContentFeedSource.defaultCategory.label' })
  defaultCategory: string | null = null;
  @field({ labelKey: 'content.schema.ContentFeedSource.sourceGroup.label' })
  sourceGroup: string | null = null;
  @field({
    labelKey: 'content.schema.ContentFeedSource.pollIntervalMinutes.label',
  })
  pollIntervalMinutes = 15;
  @field({ labelKey: 'content.schema.ContentFeedSource.etag.label' })
  etag: string | null = null;
  @field({ labelKey: 'content.schema.ContentFeedSource.lastModified.label' })
  lastModified: string | null = null;
  @field({ labelKey: 'content.schema.ContentFeedSource.lastFetchedAt.label' })
  lastFetchedAt: Date | null = null;
  @field({ labelKey: 'content.schema.ContentFeedSource.lastSuccessAt.label' })
  lastSuccessAt: Date | null = null;
  @field({ labelKey: 'content.schema.ContentFeedSource.lastError.label' })
  lastError: string | null = null;
  @field({ labelKey: 'content.schema.ContentFeedSource.metadata.label' })
  metadata: Record<string, unknown> = {};
  createdAt = new Date();
  updatedAt = new Date();

  constructor(options: ContentFeedSourceOptions = {}) {
    super(options);
    if (options.tenantId !== undefined) this.tenantId = options.tenantId;
    if (options.name !== undefined) this.name = options.name;
    if (options.feedUrl !== undefined) this.feedUrl = options.feedUrl;
    if (options.homepageUrl !== undefined)
      this.homepageUrl = options.homepageUrl;
    if (options.format !== undefined) this.format = options.format;
    if (options.status !== undefined)
      this.status = normalizeStatus(options.status);
    if (options.defaultCategory !== undefined)
      this.defaultCategory = options.defaultCategory;
    if (options.sourceGroup !== undefined)
      this.sourceGroup = options.sourceGroup;
    if (options.pollIntervalMinutes !== undefined) {
      this.pollIntervalMinutes = normalizePollIntervalMinutes(
        options.pollIntervalMinutes,
      );
    }
    if (options.etag !== undefined) this.etag = options.etag;
    if (options.lastModified !== undefined)
      this.lastModified = options.lastModified;
    if (options.lastFetchedAt !== undefined)
      this.lastFetchedAt = parseDate(options.lastFetchedAt);
    if (options.lastSuccessAt !== undefined)
      this.lastSuccessAt = parseDate(options.lastSuccessAt);
    if (options.lastError !== undefined) this.lastError = options.lastError;
    if (options.metadata !== undefined)
      this.metadata = parseMetadata(options.metadata);
    if (options.createdAt !== undefined)
      this.createdAt = parseDate(options.createdAt) ?? new Date();
    if (options.updatedAt !== undefined)
      this.updatedAt = parseDate(options.updatedAt) ?? new Date();
  }

  getMetadata(): Record<string, unknown> {
    return structuredClone(this.metadata);
  }

  setMetadata(metadata: Record<string, unknown>): void {
    this.metadata = structuredClone(metadata);
    this.updatedAt = new Date();
  }

  markFetchStarted(at = new Date()): void {
    this.lastFetchedAt = at;
    this.updatedAt = at;
  }

  markFetchSucceeded(
    at = new Date(),
    headers: { etag?: string | null; lastModified?: string | null } = {},
  ): void {
    this.status = 'active';
    this.lastFetchedAt = at;
    this.lastSuccessAt = at;
    this.lastError = null;
    if (headers.etag !== undefined) this.etag = headers.etag;
    if (headers.lastModified !== undefined)
      this.lastModified = headers.lastModified;
    this.updatedAt = at;
  }

  markFetchFailed(error: unknown, at = new Date()): void {
    this.status = 'error';
    this.lastFetchedAt = at;
    this.lastError = error instanceof Error ? error.message : String(error);
    this.updatedAt = at;
  }

  protected override transformJSON(
    json: Record<string, unknown>,
  ): Record<string, unknown> {
    return {
      ...json,
      tenantId: this.tenantId,
      name: this.name,
      feedUrl: this.feedUrl,
      homepageUrl: this.homepageUrl,
      format: this.format,
      status: this.status,
      defaultCategory: this.defaultCategory,
      sourceGroup: this.sourceGroup,
      pollIntervalMinutes: this.pollIntervalMinutes,
      etag: this.etag,
      lastModified: this.lastModified,
      lastFetchedAt: this.lastFetchedAt?.toISOString() ?? null,
      lastSuccessAt: this.lastSuccessAt?.toISOString() ?? null,
      lastError: this.lastError,
      metadata: this.metadata,
      createdAt: this.createdAt.toISOString(),
      updatedAt: this.updatedAt.toISOString(),
    };
  }
}
