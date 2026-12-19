import {
  field,
  SmrtObject,
  type SmrtObjectOptions,
  smrt,
} from '@happyvertical/smrt-core';
import { TenantScoped, tenantId } from '@happyvertical/smrt-tenancy';

/**
 * The workspace-level key setting: the prefix for work items that belong to no
 * project, and the last number issued under it. One row per tenant. Written by
 * `WorkItemKeySettingsService` and the create service, never by generated APIs.
 */
@TenantScoped({ mode: 'required' })
@smrt({
  tableName: 'work_item_key_settings',
  api: false,
  mcp: false,
  cli: false,
  conflictColumns: ['tenant_id'],
})
export class WorkItemKeySettings extends SmrtObject {
  @tenantId()
  tenantId = '';

  @field({
    type: 'text',
    nullable: true,
    description:
      'Prefix for the keys of work items without a project, such as WORK for WORK-12. Empty means no keys.',
  })
  prefix: string | null = null;

  @field({
    type: 'integer',
    description:
      'Last number issued for a workspace work item key. Managed when work items are created.',
  })
  sequence = 0;

  constructor(
    options: SmrtObjectOptions &
      Partial<
        Pick<WorkItemKeySettings, 'tenantId' | 'prefix' | 'sequence'>
      > = {},
  ) {
    super(options);
    this.tenantId = options.tenantId ?? '';
    this.prefix = options.prefix ?? null;
    this.sequence = options.sequence ?? 0;
  }
}
