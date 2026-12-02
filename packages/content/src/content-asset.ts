import type { SmrtObjectOptions } from '@happyvertical/smrt-core';
import {
  crossPackageRef,
  field,
  foreignKey,
  SmrtObject,
  smrt,
} from '@happyvertical/smrt-core';
import { TenantScoped, tenantId } from '@happyvertical/smrt-tenancy';

export interface ContentAssetOptions extends SmrtObjectOptions {
  contentId?: string;
  assetId?: string;
  relationship?: string;
  sortOrder?: number;
  tenantId?: string | null;
}

@TenantScoped({ mode: 'optional' })
@smrt({
  tableName: 'content_assets',
  conflictColumns: ['content_id', 'asset_id', 'relationship'],
  api: false,
  mcp: false,
  cli: false,
})
export class ContentAsset extends SmrtObject {
  @tenantId({ nullable: true })
  tenantId: string | null = null;

  @field({ labelKey: 'content.schema.ContentAsset.contentId.label' })
  @foreignKey('Content', { required: true, requiredFor: 'identity' })
  contentId = '';

  @field({ labelKey: 'content.schema.ContentAsset.assetId.label' })
  @crossPackageRef('@happyvertical/smrt-assets:Asset', {
    required: true,
    requiredFor: 'identity',
  })
  assetId = '';

  @field({
    required: true,
    labelKey: 'content.schema.ContentAsset.relationship.label',
  })
  relationship = 'attachment';

  @field({ labelKey: 'content.schema.ContentAsset.sortOrder.label' })
  sortOrder = 0;

  constructor(options: ContentAssetOptions = {}) {
    super(options);
    if (options.contentId) this.contentId = options.contentId;
    if (options.assetId) this.assetId = options.assetId;
    if (options.relationship) this.relationship = options.relationship;
    if (options.sortOrder !== undefined) this.sortOrder = options.sortOrder;
    if (options.tenantId !== undefined) this.tenantId = options.tenantId;
  }
}
