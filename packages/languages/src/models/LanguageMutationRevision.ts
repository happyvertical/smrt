import {
  field,
  SmrtCollection,
  SmrtObject,
  smrt,
} from '@happyvertical/smrt-core';

/** Durable tombstone: RESET must invalidate work even when no override exists. */
@smrt({
  tableName: '_smrt_language_mutation_revisions',
  conflictColumns: ['key', 'locale', 'context'],
  api: false,
  cli: false,
  mcp: false,
})
export class LanguageMutationRevision extends SmrtObject {
  @field({ required: true, requiredFor: 'identity' })
  key: string = '';

  @field({ required: true, requiredFor: 'identity' })
  locale: string = '';

  @field({ required: true, requiredFor: 'idempotency' })
  revision: string = '';
}

export class LanguageMutationRevisionCollection extends SmrtCollection<LanguageMutationRevision> {
  static readonly _itemClass = LanguageMutationRevision;
}
