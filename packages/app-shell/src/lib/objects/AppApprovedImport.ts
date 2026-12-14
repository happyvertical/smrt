import {
  field,
  SmrtCollection,
  SmrtObject,
  smrt,
} from '@happyvertical/smrt-core';

/** A desktop publication receipt. Its id is the id of the source AppImport. */
@smrt({
  tableName: 'app_approved_imports',
  visibility: 'internal',
  api: false,
  mcp: false,
  cli: false,
  conflictColumns: ['id'],
})
export class AppApprovedImport extends SmrtObject {
  @field({ type: 'text', required: true, requiredFor: 'identity' })
  ownerId: string = '';
  @field({ type: 'text', required: true, requiredFor: 'tenant-scope' })
  tenantId: string = '';
  @field({ type: 'text', required: true, requiredFor: 'identity' })
  mapping: string = '';
}

export class AppApprovedImportCollection extends SmrtCollection<AppApprovedImport> {
  static readonly _itemClass = AppApprovedImport;
}
