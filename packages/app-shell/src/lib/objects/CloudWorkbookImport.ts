import {
  field,
  SmrtCollection,
  SmrtObject,
  smrt,
} from '@happyvertical/smrt-core';

export const CLOUD_WORKBOOK_HOLD =
  'The workbook import is still being checked. Repeat the upload in the connected chat to resume it.';

/** One private import slot per hosted app. The primary key is the live App id. */
@smrt({
  tableName: 'cloud_workbook_imports',
  visibility: 'internal',
  api: false,
  mcp: false,
  cli: false,
  conflictColumns: ['id'],
  tenantScoped: { mode: 'optional' },
})
export class CloudWorkbookImport extends SmrtObject {
  @field({ type: 'text' })
  ownerId: string = '';
  @field({ type: 'text', required: true, requiredFor: 'tenant-scope' })
  tenantId: string = '';
  @field({ type: 'text' })
  importId: string = '';
  @field({ type: 'text' })
  revision: string = '';
  @field({ type: 'text' })
  status: 'pending' | 'review' | 'failed' | 'published' | 'discarded' =
    'pending';
  @field({ type: 'text' })
  draftId: string = '';
  @field({ type: 'integer' })
  baseVersion: number = -1;
  @field({ type: 'integer' })
  generation: number = -1;
  @field({ type: 'integer' })
  expiresMs: number = 0;
  @field({ type: 'text' })
  workbook: string = '';
  @field({ type: 'text' })
  sourceDigest: string = '';
  @field({ type: 'text' })
  revisionNote: string = '';
  @field({ type: 'text' })
  reviewData: string = '';
  @field({ type: 'integer' })
  tables: number = 0;
  @field({ type: 'integer' })
  rows: number = 0;
}

export class CloudWorkbookImportCollection extends SmrtCollection<CloudWorkbookImport> {
  static readonly _itemClass = CloudWorkbookImport;
}

/** Fence concurrent source and proof updates on the persisted revision. */
export function saveCloudWorkbookImport(row: CloudWorkbookImport) {
  return row.save(
    row.isPersisted && row.updated_at
      ? { expectedUpdatedAt: row.updated_at }
      : undefined,
  );
}
