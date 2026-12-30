import {
  field,
  foreignKey,
  SmrtObject,
  type SmrtSaveOptions,
  smrt,
} from '@happyvertical/smrt-core';
import { TenantScoped, tenantId } from '@happyvertical/smrt-tenancy';

const COMMAND_WRITE_CONTRACT = {
  owner: 'ProgressionEditorialService',
  refusal: 'Editorial records are written through ProgressionEditorialService',
} as const;

/** An immutable editorial snapshot, independent of any course or learner. */
@TenantScoped({ mode: 'required' })
@smrt({
  api: false,
  ai: { callable: [] },
  mcp: false,
  cli: false,
  tableName: 'editorial_progression_revisions',
  conflictColumns: ['tenant_id', 'progression_key', 'revision'],
})
export class EditorialProgressionRevision extends SmrtObject {
  static readonly commandWriteContract = COMMAND_WRITE_CONTRACT;

  @tenantId() tenantId = '';
  progressionKey = '';
  revision = 1;
  @field({ type: 'text' }) contentJson = '{}';
  authorUserId = '';
  override async save(_options?: SmrtSaveOptions): Promise<never> {
    throw new Error(COMMAND_WRITE_CONTRACT.refusal);
  }
  override async delete(): Promise<void> {
    throw new Error('Editorial progression revisions are immutable');
  }
}

/** An immutable regional mapping against exactly one editorial progression snapshot. */
@TenantScoped({ mode: 'required' })
@smrt({
  api: false,
  ai: { callable: [] },
  mcp: false,
  cli: false,
  tableName: 'editorial_progression_mappings',
  conflictColumns: [
    'tenant_id',
    'progression_revision_id',
    'jurisdiction',
    'source',
    'effective_period',
    'edition_key',
    'edition_revision',
    'mapping_revision',
  ],
})
export class EditorialProgressionMapping extends SmrtObject {
  static readonly commandWriteContract = COMMAND_WRITE_CONTRACT;

  @tenantId() tenantId = '';
  @foreignKey('EditorialProgressionRevision', {
    required: true,
    requiredFor: 'identity',
  })
  progressionRevisionId = '';
  jurisdiction = '';
  source = '';
  effectivePeriod = '';
  editionKey = '';
  editionRevision = 0;
  mappingRevision = 1;
  reviewStatus = 'draft';
  @field({ type: 'text' }) contentJson = '{}';
  authorUserId = '';
  override async save(_options?: SmrtSaveOptions): Promise<never> {
    throw new Error(COMMAND_WRITE_CONTRACT.refusal);
  }
  override async delete(): Promise<void> {
    throw new Error('Editorial mappings are immutable');
  }
}
