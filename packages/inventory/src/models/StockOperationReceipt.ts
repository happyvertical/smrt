import {
  field,
  foreignKey,
  SmrtObject,
  type SmrtObjectOptions,
  smrt,
} from '@happyvertical/smrt-core';
import { TenantScoped, tenantId } from '@happyvertical/smrt-tenancy';
import { StockMovement } from './StockMovement.js';

interface StockOperationReceiptOptions extends SmrtObjectOptions {
  tenantId?: string;
  operationId?: string;
  fingerprint?: string;
  movementId?: string;
}

/** Durable replay record written by StockService in the movement's transaction. */
@TenantScoped({ mode: 'required' })
@smrt({
  tableName: 'inventory_stock_operation_receipts',
  conflictColumns: ['id'],
  api: false,
  cli: false,
  mcp: false,
})
export class StockOperationReceipt extends SmrtObject {
  @tenantId()
  tenantId?: string;

  @field({ required: true, requiredFor: 'idempotency' })
  operationId: string = '';

  @field({ required: true, requiredFor: 'idempotency' })
  fingerprint: string = '';

  @foreignKey(StockMovement, { required: true, requiredFor: 'identity' })
  movementId: string = '';

  constructor(options: StockOperationReceiptOptions = {}) {
    super(options);
    this.tenantId = options.tenantId;
    this.operationId = options.operationId ?? '';
    this.fingerprint = options.fingerprint ?? '';
    this.movementId = options.movementId ?? '';
  }
}
