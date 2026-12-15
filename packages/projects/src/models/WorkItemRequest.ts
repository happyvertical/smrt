import {
  field,
  SmrtObject,
  type SmrtObjectOptions,
  smrt,
} from '@happyvertical/smrt-core';
import { TenantScoped, tenantId } from '@happyvertical/smrt-tenancy';

/** Permanent receipt for a caller-owned Work Item mutation key. */
@TenantScoped({ mode: 'required' })
@smrt({
  tableName: 'work_item_requests',
  api: false,
  mcp: false,
  cli: false,
  conflictColumns: ['tenant_id', 'request_scope'],
})
export class WorkItemRequest extends SmrtObject {
  @tenantId()
  tenantId = '';

  @field({ required: true, requiredFor: 'idempotency' })
  requestScope = '';

  @field({ required: true, requiredFor: 'idempotency' })
  digest = '';

  @field({ required: true, requiredFor: 'idempotency' })
  result = '';

  constructor(
    options: SmrtObjectOptions &
      Partial<
        Pick<WorkItemRequest, 'tenantId' | 'requestScope' | 'digest' | 'result'>
      > = {},
  ) {
    super(options);
    this.tenantId = options.tenantId ?? '';
    this.requestScope = options.requestScope ?? '';
    this.digest = options.digest ?? '';
    this.result = options.result ?? '';
  }
}
