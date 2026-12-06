import type { SmrtObjectOptions } from '@happyvertical/smrt-core';
import {
  crossPackageRef,
  field,
  foreignKey,
  SmrtObject,
  smrt,
} from '@happyvertical/smrt-core';
import { TenantScoped, tenantId } from '@happyvertical/smrt-tenancy';
import type {
  ContentCorrectionStatus,
  ContentCorrectionType,
} from './content-governance';

export interface ContentCorrectionOptions extends SmrtObjectOptions {
  contentId?: string;
  contentVersionId?: string;
  factId?: string;
  replacementFactId?: string;
  correctionType?: ContentCorrectionType;
  status?: ContentCorrectionStatus;
  summary?: string;
  incorrectText?: string;
  correctedText?: string;
  publicNote?: string;
  metadata?: string | Record<string, unknown>;
  tenantId?: string | null;
  publishedAt?: Date | null;
  createdAt?: Date;
  updatedAt?: Date;
}

@TenantScoped({ mode: 'optional' })
@smrt({
  tableName: 'content_corrections',
  api: { include: ['list', 'get', 'create', 'update'] },
  mcp: { include: ['list', 'get', 'create', 'update'] },
  cli: { skipApiCheck: true },
})
export class ContentCorrection extends SmrtObject {
  @foreignKey('Content', {
    required: true,
    requiredFor: 'identity',
    onDelete: 'CASCADE',
  })
  @field({
    description: 'The piece being corrected.',
    descriptionKey: 'content.schema.ContentCorrection.contentId.description',
    labelKey: 'content.schema.ContentCorrection.contentId.label',
  })
  contentId = '';

  @field({
    labelKey: 'content.schema.ContentCorrection.contentVersionId.label',
  })
  @foreignKey('ContentVersion', { onDelete: 'CASCADE' })
  contentVersionId = '';

  @field({ labelKey: 'content.schema.ContentCorrection.factId.label' })
  @crossPackageRef('@happyvertical/smrt-facts:Fact')
  factId = '';

  @field({
    labelKey: 'content.schema.ContentCorrection.replacementFactId.label',
  })
  @crossPackageRef('@happyvertical/smrt-facts:Fact')
  replacementFactId = '';
  @field({
    description:
      'What kind of mistake it fixes: a fact, a safety concern, wording or something else.',
    descriptionKey:
      'content.schema.ContentCorrection.correctionType.description',
    labelKey: 'content.schema.ContentCorrection.correctionType.label',
  })
  correctionType: ContentCorrectionType = 'fact';

  @field({
    description:
      'Where the correction stands: a draft, published or retracted.',
    descriptionKey: 'content.schema.ContentCorrection.status.description',
    labelKey: 'content.schema.ContentCorrection.status.label',
  })
  status: ContentCorrectionStatus = 'draft';

  @field({
    description: 'A short note on what was wrong and how it was fixed.',
    descriptionKey: 'content.schema.ContentCorrection.summary.description',
    labelKey: 'content.schema.ContentCorrection.summary.label',
  })
  summary = '';

  @field({
    description: 'The wording that was wrong.',
    descriptionKey:
      'content.schema.ContentCorrection.incorrectText.description',
    labelKey: 'content.schema.ContentCorrection.incorrectText.label',
  })
  incorrectText = '';

  @field({
    description: 'The wording that replaces it.',
    descriptionKey:
      'content.schema.ContentCorrection.correctedText.description',
    labelKey: 'content.schema.ContentCorrection.correctedText.label',
  })
  correctedText = '';

  @field({
    description: 'The note readers see about this correction.',
    descriptionKey: 'content.schema.ContentCorrection.publicNote.description',
    labelKey: 'content.schema.ContentCorrection.publicNote.label',
  })
  publicNote = '';
  @field({ labelKey: 'content.schema.ContentCorrection.metadata.label' })
  metadata = '';

  @tenantId({ nullable: true })
  tenantId: string | null = null;

  @field({
    description: 'When the correction was made public.',
    descriptionKey: 'content.schema.ContentCorrection.publishedAt.description',
    labelKey: 'content.schema.ContentCorrection.publishedAt.label',
  })
  publishedAt: Date | null = null;
  createdAt = new Date();
  updatedAt = new Date();

  constructor(options: ContentCorrectionOptions = {}) {
    super(options);
    if (options.contentId) this.contentId = options.contentId;
    if (options.contentVersionId !== undefined)
      this.contentVersionId = options.contentVersionId;
    if (options.factId !== undefined) this.factId = options.factId;
    if (options.replacementFactId !== undefined)
      this.replacementFactId = options.replacementFactId;
    if (options.correctionType !== undefined)
      this.correctionType = options.correctionType;
    if (options.status !== undefined) this.status = options.status;
    if (options.summary !== undefined) this.summary = options.summary;
    if (options.incorrectText !== undefined)
      this.incorrectText = options.incorrectText;
    if (options.correctedText !== undefined)
      this.correctedText = options.correctedText;
    if (options.publicNote !== undefined) this.publicNote = options.publicNote;
    if (options.tenantId !== undefined) this.tenantId = options.tenantId;
    if (options.publishedAt !== undefined)
      this.publishedAt = options.publishedAt;
    if (options.createdAt) this.createdAt = options.createdAt;
    if (options.updatedAt) this.updatedAt = options.updatedAt;

    if (options.metadata !== undefined) {
      this.metadata =
        typeof options.metadata === 'string'
          ? options.metadata
          : JSON.stringify(options.metadata);
    }
  }

  getMetadata(): Record<string, unknown> {
    try {
      return this.metadata ? JSON.parse(this.metadata) : {};
    } catch {
      return {};
    }
  }
}
