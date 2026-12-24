import type { OperationContext } from '@happyvertical/smrt-core/operation-surface';
import type { DatabaseInterface } from '@happyvertical/sql';
import type { RequestEvent } from '@sveltejs/kit';

type OperationPermission = {
  slug: string;
  category: string;
  name: string;
  description: string;
};

type OperationTarget = { recipeId: string; operation: string };
export type WorkbookOperation = 'product' | 'location' | 'opening';

export interface WorkbookHistoricalSale {
  sourceId: string;
  groupKey: string;
  soldOn: string;
  currency: string;
  reference?: string;
  customerId?: string;
  counterparty?: string;
  lines: {
    rowKey: string;
    description: string;
    amountMinor: number;
    amountBasis?: 'source' | 'quantity-times-unit-price';
    quantity?: string;
    unit?: string;
    unitPriceMinor?: number;
    skuId?: string;
  }[];
}

export interface WorkbookHistorySummary {
  id: string;
  sourceId: string;
  groupKey: string;
  soldOn: string;
  currency: string;
  amountMinor: number;
  rowCount: number;
  reference: string | null;
  customerId: string | null;
  counterparty: string | null;
}

export interface WorkbookHistoryDetail extends WorkbookHistorySummary {
  lines: {
    rowKey: string;
    description: string;
    amountMinor: number;
    amountBasis: 'source' | 'quantity-times-unit-price';
    quantity: string | null;
    unit: string | null;
    unitPriceMinor: number | null;
    skuId: string | null;
  }[];
}

export interface WorkbookHistoryFilters {
  from?: string;
  to?: string;
  cursor?: string;
  /** Sales a page; the package decides when it is left out. */
  limit?: number;
}

export type WorkbookHistoryPeriod = { from: string; to: string };
export type WorkbookHistoryReport = WorkbookHistoryPeriod & {
  totals: {
    currency: string;
    amountMinor: number;
    saleCount: number;
    rowCount: number;
  }[];
};

type HistoryReadScope = { tenantId: string; permissions: readonly string[] };

type WorkbookCatalogIdentity = {
  productId: string;
  skuId: string;
  skuCode: string;
};
type WorkbookCatalogItem = { sku: string; product: string; unit: string };

export interface NativeWorkbookOperations {
  cookbookRecipeId: string;
  operations: Readonly<Record<WorkbookOperation, OperationTarget>>;
  catalog: (
    database: DatabaseInterface,
    tenantId: string,
  ) => Promise<
    (item: WorkbookCatalogItem) => Promise<WorkbookCatalogIdentity | null>
  >;
  history?: {
    recipeId: string;
    permission: OperationPermission;
    readPermission: OperationPermission;
    list: (
      database: DatabaseInterface,
      context: HistoryReadScope,
      filters: WorkbookHistoryFilters,
    ) => Promise<{
      sales: WorkbookHistorySummary[];
      nextCursor: string | null;
    }>;
    get: (
      database: DatabaseInterface,
      context: HistoryReadScope,
      id: string,
    ) => Promise<WorkbookHistoryDetail | null>;
    report: (
      database: DatabaseInterface,
      context: HistoryReadScope,
      period: WorkbookHistoryPeriod,
    ) => Promise<WorkbookHistoryReport>;
    record: (
      database: DatabaseInterface,
      context: OperationContext & { permissions: readonly string[] },
      input: WorkbookHistoricalSale,
    ) => Promise<{
      id: string;
      groupKey: string;
      currency: string;
      amountMinor: number;
      rowCount: number;
    }>;
  };
}

export interface WorkbookOperationNeeds {
  opening: boolean;
  history: boolean;
}

export interface WorkbookWriteScope {
  fingerprint: string;
  contractFingerprint: string;
  previousFingerprint?: string;
  invoke: (
    operation: WorkbookOperation,
    input: Record<string, unknown>,
  ) => Promise<Record<string, unknown>>;
  resolveProduct: (
    item: WorkbookCatalogItem,
  ) => Promise<WorkbookCatalogIdentity | null>;
  recordHistory: (input: WorkbookHistoricalSale) => Promise<{
    id: string;
    groupKey: string;
    currency: string;
    amountMinor: number;
    rowCount: number;
  }>;
}

export interface WorkbookOwner {
  tenantId: string;
  actorId: string;
  database: DatabaseInterface;
  history: () => Promise<{
    list: (filters: WorkbookHistoryFilters) => Promise<{
      sales: WorkbookHistorySummary[];
      nextCursor: string | null;
    }>;
    get: (id: string) => Promise<WorkbookHistoryDetail | null>;
    report: (period: WorkbookHistoryPeriod) => Promise<WorkbookHistoryReport>;
  }>;
  authority: (
    transaction: DatabaseInterface,
    needs: WorkbookOperationNeeds,
  ) => Promise<WorkbookWriteScope>;
}

export type WorkbookOwnerAccess = (
  event: RequestEvent,
) => Promise<WorkbookOwner>;
