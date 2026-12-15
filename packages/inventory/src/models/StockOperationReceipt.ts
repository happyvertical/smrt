import {
  field,
  foreignKey,
  SmrtObject,
  type SmrtObjectOptions,
  type SmrtSaveOptions,
  smrt,
} from '@happyvertical/smrt-core';
import { TenantScoped, tenantId } from '@happyvertical/smrt-tenancy';
import { StockMovement } from './StockMovement.js';

export const STOCK_OPERATION_RECEIPT_WRITE = Symbol(
  'stock operation receipt write',
);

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
  static readonly commandWriteContract = {
    owner: 'StockService',
    refusal: 'Stock operation receipts require StockService',
  } as const;

  #canAppend = false;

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

  override async save(_options?: SmrtSaveOptions): Promise<this> {
    throw new Error(StockOperationReceipt.commandWriteContract.refusal);
  }

  /** @internal Only StockService may append receipt evidence. */
  async append(
    capability: typeof STOCK_OPERATION_RECEIPT_WRITE,
  ): Promise<this> {
    if (
      capability !== STOCK_OPERATION_RECEIPT_WRITE ||
      (await this.isSaved())
    ) {
      throw new Error(
        'Stock operation receipts can only be appended by StockService',
      );
    }
    this.requireInsertOnSave();
    this.#canAppend = true;
    try {
      return await super.save({ trackSync: false });
    } finally {
      this.#canAppend = false;
    }
  }

  protected override async validateBeforeSave(): Promise<void> {
    if (!this.#canAppend) {
      throw new Error(StockOperationReceipt.commandWriteContract.refusal);
    }
    await super.validateBeforeSave();
  }

  override async delete(): Promise<void> {
    throw new Error('Stock operation receipts cannot be deleted');
  }
}
