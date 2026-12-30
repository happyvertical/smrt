import type { SmrtObjectOptions } from '@happyvertical/smrt-core';
// Register the package manifest before this module's @smrt() decorator
// runs, whichever chunk the library build places it in (#3098).
import '../__smrt-register__.js';
import { field, SmrtObject, smrt } from '@happyvertical/smrt-core';
import { TenantScoped, tenantId } from '@happyvertical/smrt-tenancy/decorators';

export interface MailDeletionOptions extends SmrtObjectOptions {
  tenantId?: string | null;
  deletedTable?: string;
  rowId?: string | null;
  accountId?: string | null;
  ownerUserId?: string | null;
}

/** The table below, for the statements of `mail-deletions.ts`. */
export const MAIL_DELETIONS_TABLE = 'mail_deletions';

/**
 * The account a deleted mail row belonged to, so its change feed entries are
 * decided by the account rules after the row is gone.
 *
 * Written by `mail-deletions.ts` in the transaction that deletes the row and
 * pruned with the change feed. One record per delete: an id given to a new row
 * and deleted again has several. The ids outlive what they name, so they carry
 * no foreign key. Nothing but the feed check reads it: no generated surface,
 * and no change feed entries of its own.
 */
@TenantScoped({ mode: 'optional' })
@smrt({
  tableName: 'mail_deletions',
  api: false,
  mcp: false,
  cli: false,
  sensitive: true,
  conflictColumns: ['id'],
  indexes: [{ name: 'mail_deletions_row_id_idx', columns: ['rowId'] }],
})
export class MailDeletion extends SmrtObject {
  @tenantId({ nullable: true })
  tenantId: string | null = null;

  /** Table the row was stored in. */
  @field({ required: true, requiredFor: 'integrity' })
  deletedTable = '';

  @field({ sqlType: 'UUID', required: true, requiredFor: 'integrity' })
  rowId: string | null = null;

  /** The account of the row; its own id for an account. Null: it had none. */
  @field({ sqlType: 'UUID', nullable: true })
  accountId: string | null = null;

  /**
   * The owner a deleted account had. Null for any other row. Not a reference:
   * the record must not keep that user from being deleted.
   */
  @field({ sqlType: 'UUID', nullable: true })
  ownerUserId: string | null = null;

  constructor(options: MailDeletionOptions = {}) {
    super(options);
    if (options.tenantId !== undefined) this.tenantId = options.tenantId;
    if (options.deletedTable !== undefined)
      this.deletedTable = options.deletedTable;
    if (options.rowId !== undefined) this.rowId = options.rowId;
    if (options.accountId !== undefined) this.accountId = options.accountId;
    if (options.ownerUserId !== undefined)
      this.ownerUserId = options.ownerUserId;
  }
}
