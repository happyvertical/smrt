import type { SmrtObjectOptions } from '@happyvertical/smrt-core';
import { field, foreignKey, SmrtObject, smrt } from '@happyvertical/smrt-core';
import { TenantScoped, tenantId } from '@happyvertical/smrt-tenancy';
import type {
  ContentReviewFinding,
  ContentReviewKind,
  ContentReviewStatus,
} from './content-governance';

export interface ContentReviewOptions extends SmrtObjectOptions {
  contentId?: string;
  contentVersionId?: string;
  kind?: ContentReviewKind;
  policyKey?: string;
  status?: ContentReviewStatus;
  summary?: string;
  findings?: string | ContentReviewFinding[];
  reviewer?: string;
  metadata?: string | Record<string, unknown>;
  tenantId?: string | null;
  createdAt?: Date;
  updatedAt?: Date;
}

@TenantScoped({ mode: 'optional' })
@smrt({
  tableName: 'content_reviews',
  api: { include: ['list', 'get', 'create', 'update'] },
  mcp: { include: ['list', 'get', 'create', 'update'] },
  cli: { skipApiCheck: true },
})
export class ContentReview extends SmrtObject {
  @foreignKey('Content', {
    required: true,
    requiredFor: 'identity',
    onDelete: 'CASCADE',
  })
  @field({
    description: 'The piece that was reviewed.',
    descriptionKey: 'content.schema.ContentReview.contentId.description',
    labelKey: 'content.schema.ContentReview.contentId.label',
  })
  contentId = '';

  @field({ labelKey: 'content.schema.ContentReview.contentVersionId.label' })
  @foreignKey('ContentVersion', { onDelete: 'CASCADE' })
  contentVersionId = '';
  @field({
    description: 'What the review checked: facts, safety or a custom policy.',
    descriptionKey: 'content.schema.ContentReview.kind.description',
    labelKey: 'content.schema.ContentReview.kind.label',
  })
  kind: ContentReviewKind = 'custom';

  @field({
    description: 'The policy the piece was checked against.',
    descriptionKey: 'content.schema.ContentReview.policyKey.description',
    labelKey: 'content.schema.ContentReview.policyKey.label',
  })
  policyKey = '';

  @field({
    description: 'The outcome: pending, passed, flagged, failed or waived.',
    descriptionKey: 'content.schema.ContentReview.status.description',
    labelKey: 'content.schema.ContentReview.status.label',
  })
  status: ContentReviewStatus = 'pending';

  @field({
    description: 'A short account of what the review found.',
    descriptionKey: 'content.schema.ContentReview.summary.description',
    labelKey: 'content.schema.ContentReview.summary.label',
  })
  summary = '';
  @field({ labelKey: 'content.schema.ContentReview.findings.label' })
  findings = '[]';

  @field({
    description: 'Who or what carried out the review.',
    descriptionKey: 'content.schema.ContentReview.reviewer.description',
    labelKey: 'content.schema.ContentReview.reviewer.label',
  })
  reviewer = 'system';
  @field({ labelKey: 'content.schema.ContentReview.metadata.label' })
  metadata = '';

  @tenantId({ nullable: true })
  tenantId: string | null = null;

  @field({
    description: 'When the review was done.',
    descriptionKey: 'content.schema.ContentReview.createdAt.description',
  })
  createdAt = new Date();
  updatedAt = new Date();

  constructor(options: ContentReviewOptions = {}) {
    super(options);
    if (options.contentId) this.contentId = options.contentId;
    if (options.contentVersionId !== undefined)
      this.contentVersionId = options.contentVersionId;
    if (options.kind !== undefined) this.kind = options.kind;
    if (options.policyKey !== undefined) this.policyKey = options.policyKey;
    if (options.status !== undefined) this.status = options.status;
    if (options.summary !== undefined) this.summary = options.summary;
    if (options.reviewer !== undefined) this.reviewer = options.reviewer;
    if (options.tenantId !== undefined) this.tenantId = options.tenantId;
    if (options.createdAt) this.createdAt = options.createdAt;
    if (options.updatedAt) this.updatedAt = options.updatedAt;

    if (options.findings !== undefined) {
      this.findings =
        typeof options.findings === 'string'
          ? options.findings
          : JSON.stringify(options.findings);
    }

    if (options.metadata !== undefined) {
      this.metadata =
        typeof options.metadata === 'string'
          ? options.metadata
          : JSON.stringify(options.metadata);
    }
  }

  getFindings(): ContentReviewFinding[] {
    if (Array.isArray(this.findings)) {
      return this.findings as ContentReviewFinding[];
    }

    try {
      return this.findings ? JSON.parse(this.findings) : [];
    } catch {
      return [];
    }
  }

  getMetadata(): Record<string, unknown> {
    if (this.metadata && typeof this.metadata === 'object') {
      return { ...(this.metadata as Record<string, unknown>) };
    }

    try {
      return this.metadata ? JSON.parse(this.metadata) : {};
    } catch {
      return {};
    }
  }
}
