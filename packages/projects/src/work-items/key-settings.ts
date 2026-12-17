import {
  isEmbeddedDatabase,
  SmrtCollection,
  withEmbeddedWriteTransaction,
} from '@happyvertical/smrt-core';
import type { DatabaseInterface } from '@happyvertical/sql';
import { isTransactionHandle } from '@happyvertical/sql';
import { WORK_ITEM_KEY_PREFIX } from '../models/Project.js';
import { WorkItemKeySettings } from '../models/WorkItemKeySettings.js';
import { lockWorkItemKeySettings } from './key-settings-lock.js';
import {
  inWorkItemTenant,
  WorkItemAccessDenied,
  type WorkItemCaller,
} from './requests.js';

class WorkItemKeySettingsCollection extends SmrtCollection<WorkItemKeySettings> {
  static readonly _itemClass = WorkItemKeySettings;
}

/** The prefix is already used by a project or is malformed. */
export class WorkItemKeyPrefixError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'WorkItemKeyPrefixError';
  }
}

export interface WorkItemKeySettingsOptions {
  readonly db: DatabaseInterface;
  /** Grant the caller permission to read or change the workspace key prefix. */
  authorize(input: {
    caller: WorkItemCaller;
    operation: 'read' | 'write';
    db: DatabaseInterface;
  }): boolean | Promise<boolean>;
}

/**
 * Read and set the workspace key prefix. With a prefix, work items created
 * without a project get `PREFIX-1`, `PREFIX-2` and so on. No prefix, no keys.
 */
export class WorkItemKeySettingsService {
  constructor(private readonly options: WorkItemKeySettingsOptions) {}

  async getPrefix(caller: WorkItemCaller): Promise<string | null> {
    return inWorkItemTenant(caller, async () => {
      await this.permit(caller, 'read', this.options.db);
      const { rows } = await this.options.db.query(
        'SELECT prefix FROM work_item_key_settings WHERE tenant_id = ?',
        caller.tenantId,
      );
      const prefix = rows[0]?.prefix;
      return typeof prefix === 'string' && prefix ? prefix : null;
    });
  }

  /** Set the prefix, or pass null to stop issuing workspace keys. Numbers already issued stay. */
  async setPrefix(
    caller: WorkItemCaller,
    prefix: string | null,
  ): Promise<void> {
    if (prefix === '') prefix = null;
    if (prefix !== null && !WORK_ITEM_KEY_PREFIX.test(prefix))
      throw new WorkItemKeyPrefixError(
        'The work item key prefix must be 2 to 16 capital letters or digits and start with a letter.',
      );
    const db = this.options.db;
    const apply = async (tx: DatabaseInterface) => {
      await this.permit(caller, 'write', tx);
      await lockWorkItemKeySettings(tx, caller.tenantId);
      if (prefix !== null) {
        const { rows } = await tx.query(
          'SELECT id FROM projects WHERE tenant_id = ? AND work_item_key_prefix = ?',
          caller.tenantId,
          prefix,
        );
        if (rows.length > 0)
          throw new WorkItemKeyPrefixError(
            'A project in this tenant already uses that work item key prefix.',
          );
      }
      const settings = await WorkItemKeySettingsCollection.create({ db: tx });
      const row = await settings.get(
        { tenantId: caller.tenantId },
        { cache: false },
      );
      if (!row) throw new Error('The work item key settings row is missing.');
      row.prefix = prefix;
      await row.save();
    };
    return inWorkItemTenant(caller, () =>
      isTransactionHandle(db)
        ? apply(db)
        : withEmbeddedWriteTransaction(db, isEmbeddedDatabase(db), apply),
    );
  }

  private async permit(
    caller: WorkItemCaller,
    operation: 'read' | 'write',
    db: DatabaseInterface,
  ) {
    if ((await this.options.authorize({ caller, operation, db })) !== true)
      throw new WorkItemAccessDenied();
  }
}
