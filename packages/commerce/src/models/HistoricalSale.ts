import {
  crossPackageRef,
  field,
  foreignKey,
  SmrtCollection,
  SmrtObject,
  type SmrtSaveOptions,
  smrt,
} from '@happyvertical/smrt-core';
import { TenantScoped, tenantId } from '@happyvertical/smrt-tenancy';
import type { HistoricalSaleAmountBasis } from '../historical-sale-facts.js';

/** @internal Only the historical sales command can append source evidence. */
export const HISTORICAL_SALE_WRITE = Symbol('historical sale write');

const commandWriteContract = {
  owner: 'Commerce historical sales',
  refusal: 'Historical sales require their owning command',
} as const;

function requireAppend(
  record: SmrtObject,
  capability: typeof HISTORICAL_SALE_WRITE,
): void {
  if (capability !== HISTORICAL_SALE_WRITE || record.isPersisted)
    throw new Error('Historical sales can only be appended');
  record.requireInsertOnSave();
}

/** A reviewed sale as recorded by its original source. */
@TenantScoped({ mode: 'required' })
@smrt({
  tableName: 'historical_sales',
  api: false,
  cli: false,
  mcp: false,
  indexes: [
    {
      name: 'historical_sale_source_group',
      columns: ['tenantId', 'sourceId', 'groupKey'],
      unique: true,
    },
    { name: 'historical_sale_period', columns: ['tenantId', 'soldOn', 'id'] },
  ],
})
export class HistoricalSale extends SmrtObject {
  static readonly commandWriteContract = commandWriteContract;

  @tenantId() tenantId = '';
  sourceId = '';
  groupKey = '';
  soldOn = '';
  currency = '';
  amountMinor = 0;
  rowCount = 0;
  @field({ type: 'text', nullable: true }) reference: string | null = null;
  @foreignKey('Customer', { nullable: true }) customerId: string | null = null;
  @field({ type: 'text', nullable: true }) counterparty: string | null = null;
  recordedBy = '';
  factsDigest = '';

  override async save(_options?: SmrtSaveOptions): Promise<this> {
    throw new Error(commandWriteContract.refusal);
  }

  async append(capability: typeof HISTORICAL_SALE_WRITE): Promise<this> {
    requireAppend(this, capability);
    return super.save({ trackSync: false });
  }

  override async delete(): Promise<void> {
    throw new Error('Historical sales cannot be deleted');
  }
}

/** One claimed source row. The same row cannot belong to another sale. */
@TenantScoped({ mode: 'required' })
@smrt({
  tableName: 'historical_sale_source_rows',
  api: false,
  cli: false,
  mcp: false,
  indexes: [
    {
      name: 'historical_sale_source_row',
      columns: ['tenantId', 'sourceId', 'rowKey'],
      unique: true,
    },
    { name: 'historical_sale_rows', columns: ['tenantId', 'saleId', 'rowKey'] },
  ],
})
export class HistoricalSaleSourceRow extends SmrtObject {
  static readonly commandWriteContract = commandWriteContract;

  @tenantId() tenantId = '';
  @foreignKey('HistoricalSale') saleId = '';
  sourceId = '';
  rowKey = '';
  description = '';
  amountMinor = 0;
  @field({ type: 'text' }) amountBasis: HistoricalSaleAmountBasis = 'source';
  @field({ type: 'text', nullable: true }) quantity: string | null = null;
  @field({ type: 'text', nullable: true }) unit: string | null = null;
  @field({ type: 'integer', nullable: true }) unitPriceMinor: number | null =
    null;
  @crossPackageRef('@happyvertical/smrt-products:Sku', { nullable: true })
  skuId: string | null = null;

  override async save(_options?: SmrtSaveOptions): Promise<this> {
    throw new Error(commandWriteContract.refusal);
  }

  async append(capability: typeof HISTORICAL_SALE_WRITE): Promise<this> {
    requireAppend(this, capability);
    return super.save({ trackSync: false });
  }

  override async delete(): Promise<void> {
    throw new Error('Historical sale source rows cannot be deleted');
  }
}

export class HistoricalSaleCollection extends SmrtCollection<HistoricalSale> {
  static readonly _itemClass = HistoricalSale;
}

export class HistoricalSaleSourceRowCollection extends SmrtCollection<HistoricalSaleSourceRow> {
  static readonly _itemClass = HistoricalSaleSourceRow;
}
