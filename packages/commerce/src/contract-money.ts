/** Transactional Contract money aggregate persistence. */

import type { SmrtSaveOptions } from '@happyvertical/smrt-core';
import type { DatabaseInterface } from '@happyvertical/smrt-core/migrations';
import { getTenantId } from '@happyvertical/smrt-tenancy';
import { ContractCollection } from './collections/ContractCollection.js';
import { ContractLineItemCollection } from './collections/ContractLineItemCollection.js';
import { CustomerCollection } from './collections/CustomerCollection.js';
import {
  DocumentTaxCollection,
  type DocumentTaxWriteInput,
} from './collections/DocumentTaxCollection.js';
import { TaxCodeCollection } from './collections/TaxCodeCollection.js';
import { TaxComponentCollection } from './collections/TaxComponentCollection.js';
import { VendorCollection } from './collections/VendorCollection.js';
import {
  DOCUMENT_MONEY_WRITE,
  lockDocumentMoneyParents,
} from './document-money-internal.js';
import { CommerceOrderActionCollection } from './models/CommerceOrderAction.js';
import {
  type Contract,
  classifyContractPurchase,
  isContractSnapshotReportEligible,
  SupplierQuote,
} from './models/Contract.js';
import type { ContractLineItem } from './models/ContractLineItem.js';
import type { TaxSettings } from './models/TaxSettings.js';
import {
  calculateMoneyDocument,
  FROZEN_DOCUMENT_MESSAGE,
  MoneyValidationError,
  resolveLineTaxCode,
} from './money.js';
import { getReceivedPurchaseMoney } from './received-purchase-money.js';
import { withTenantMoneyRuntime } from './tenant-money-barrier.js';
import {
  ContractStatus,
  type ContractTaxComponentSnapshot,
  ContractType,
} from './types/index.js';

type DeleteOptions = { expectedUpdatedAt?: Date | string };
type ProductTaxDefaults = {
  tenantId: string | null;
  defaultSalesTaxCodeId: string;
  defaultPurchaseTaxCodeId: string;
};

const FROZEN_CONTRACT_FIELDS = [
  'tenantId',
  'moneyAuthority',
  'receivedPurchaseMoneyJson',
  'subtotal',
  'discountTotal',
  'taxAmount',
  'totalAmount',
  'currency',
  'lineAmountType',
  'taxRoundingScope',
  'sellerTaxRegistrationsJson',
  'partyTaxId',
  'moneySnapshotId',
  'reference',
  'issueDate',
] as const;
const FROZEN_LINE_FIELDS = [
  'tenantId',
  'contractId',
  'description',
  'productId',
  'sku',
  'skuId',
  'unit',
  'quantity',
  'unitPrice',
  'discountType',
  'discountRate',
  'discount',
  'taxMode',
  'taxCodeId',
  'taxCodeCode',
  'taxCodeName',
  'taxComponentsJson',
  'taxAmount',
  'taxRate',
  'amount',
  'startDate',
  'endDate',
  'billingPeriod',
  'sortOrder',
  'moneySnapshotId',
] as const;

function required(value: string | null | undefined, label: string): string {
  if (!value)
    throw new MoneyValidationError(
      'INVALID_MONEY_INPUT',
      `${label} requires an ID`,
    );
  return value;
}
/** Frozen-field identity: an absent optional reference (`''`) equals a stored NULL. */
function same(a: unknown, b: unknown): boolean {
  const value = (item: unknown) =>
    item instanceof Date
      ? item.toISOString()
      : item === '' || item === undefined
        ? null
        : item;
  return value(a) === value(b);
}
function assertUnchanged<T extends object>(
  proposed: T,
  stored: T,
  fields: readonly (keyof T)[],
  label: string,
): void {
  for (const field of fields)
    if (!same(proposed[field], stored[field]))
      throw new MoneyValidationError(
        'FROZEN_DOCUMENT',
        `${label} ${String(field)} is frozen`,
        FROZEN_DOCUMENT_MESSAGE,
      );
}
/** Reserved source reference for quotations sealed by the RFQ commands. */
export const PROCUREMENT_QUOTE_REFERENCE_PREFIX = 'procurement-rfq-invitation:';

const procurementQuoteAwardWriters = new WeakSet<Contract>();

/** @internal Allow the RFQ award command to accept this sealed source quote. */
export async function acceptProcurementQuote(
  quote: SupplierQuote,
): Promise<void> {
  procurementQuoteAwardWriters.add(quote);
  try {
    quote.status = ContractStatus.ACCEPTED;
    await quote.save();
  } finally {
    procurementQuoteAwardWriters.delete(quote);
  }
}

function assertProcurementQuoteStatus(
  contract: Contract,
  stored: Contract,
): void {
  if (
    stored instanceof SupplierQuote &&
    stored.reference?.startsWith(PROCUREMENT_QUOTE_REFERENCE_PREFIX) &&
    contract.status !== stored.status &&
    !procurementQuoteAwardWriters.has(contract)
  ) {
    throw new MoneyValidationError(
      'FROZEN_DOCUMENT',
      'A sealed RFQ SupplierQuote can only be accepted by its procurement award',
    );
  }
}

const CONVERSION_LINEAGE_FIELDS = [
  'sourceEstimateId',
  'conversionRequestId',
  'acceptanceEvidenceRef',
] as const;
const conversionWriters = new WeakSet<object>();
/** @internal Lets convertEstimateToOrder, and nothing else, set an Order's conversion lineage. */
export function allowConversionLineageWrite(order: Contract): void {
  conversionWriters.add(order);
}
/** Conversion lineage is written once by the conversion command and is immutable after. */
function assertConversionLineage(
  contract: Contract,
  existing: Contract | null,
): void {
  if (!('sourceEstimateId' in contract)) return;
  const proposed = contract as unknown as Record<string, string | null>;
  const stored = (existing ?? {}) as Record<string, string | null | undefined>;
  // Lineage discovery filters on the contract type, so a converted Order keeps it.
  if (
    existing &&
    stored.sourceEstimateId &&
    (contract.contractType !== existing.contractType ||
      contract.constructor !== existing.constructor)
  )
    throw new MoneyValidationError(
      'FROZEN_DOCUMENT',
      'The type of an Order converted from an Estimate is immutable',
    );
  for (const field of CONVERSION_LINEAGE_FIELDS) {
    const before = stored[field] ?? '';
    if (
      (proposed[field] ?? '') !== before &&
      (before !== '' || !conversionWriters.has(contract))
    )
      throw new MoneyValidationError(
        'FROZEN_DOCUMENT',
        `Order ${field} is written only by convertEstimateToOrder and is immutable`,
      );
  }
}
/**
 * Documents that are only their lines, so an empty one is unfinished. An
 * `Order` can be billed on a schedule instead, so it may have none.
 */
const NEEDS_LINES: ReadonlySet<ContractType> = new Set([
  ContractType.ESTIMATE,
  ContractType.WHOLESALE_ORDER,
  ContractType.PURCHASE_ORDER,
]);
/** A sent Contract, or a draft whose money is already fixed. */
export function isFrozen(contract: Contract): boolean {
  return contract.status !== ContractStatus.DRAFT || !!contract.moneySnapshotId;
}

export { classifyContractPurchase, isContractSnapshotReportEligible };

function direction(contract: Contract): 'sales' | 'purchases' {
  return classifyContractPurchase(contract) ? 'purchases' : 'sales';
}
function discount(line: ContractLineItem) {
  if (line.discountType === 'percent')
    return { kind: 'percent' as const, rate: String(line.discountRate) };
  if (line.discountType === 'amount')
    return { kind: 'amount' as const, minor: line.discount };
  return { kind: 'none' as const };
}

async function loadContract(
  db: DatabaseInterface,
  id: string,
): Promise<Contract | null> {
  return (await ContractCollection.create({ db })).get(
    { id },
    { cache: false },
  );
}
/** @internal Lock and reload the contract aggregate on the tenant transaction. */
export async function withLockedContract<T>(
  db: DatabaseInterface,
  tenantId: string,
  contractId: string,
  operation: (contract: Contract, lines: ContractLineItem[]) => Promise<T>,
): Promise<T> {
  const contracts = await ContractCollection.create({ db });
  await lockDocumentMoneyParents([
    { id: contractId, tenantId, collection: contracts },
  ]);
  const contract = await contracts.get({ id: contractId }, { cache: false });
  if (!contract || contract.tenantId !== tenantId)
    throw new MoneyValidationError(
      'INVALID_MONEY_INPUT',
      'Contract was not found in its tenant',
    );
  const lines = await (
    await ContractLineItemCollection.create({ db })
  ).findByContract(contractId);
  return operation(contract, lines);
}

async function recompute(
  db: DatabaseInterface,
  contract: Contract,
  lines: ContractLineItem[],
  settings: TaxSettings,
  persist: boolean,
  snapshotId = '',
): Promise<DocumentTaxWriteInput[]> {
  const tenantId = required(contract.tenantId, 'Contract tenant');
  const codes = await (await TaxCodeCollection.create({ db })).list({
    where: { tenantId },
  });
  const components = await (await TaxComponentCollection.create({ db })).list({
    where: { tenantId },
  });
  const byCode = Object.fromEntries(
    codes.flatMap((code) => {
      if (!code.id) return [];
      return [
        [
          code.id,
          {
            id: code.id,
            kind: code.kind,
            active: code.active,
            appliesTo: code.appliesTo,
            components: code.components.map((part) => ({
              taxComponentId: part.taxComponentId,
              percent:
                components.find(
                  (component) => component.id === part.taxComponentId,
                )?.percent ?? '0',
              compound: part.compound,
            })),
          },
        ],
      ] as const;
    }),
  );
  const codeById = new Map(
    codes.flatMap((code) => (code.id ? ([[code.id, code]] as const) : [])),
  );
  // Product owns catalog reads. Load defaults on the aggregate transaction so
  // Contract follows the same line > product > party > tenant precedence as
  // Invoice without adding a static package edge.
  const productIds = [
    ...new Set(
      lines
        .map((line) => line.productId)
        .filter((productId): productId is string => !!productId),
    ),
  ];
  const productById = new Map<string, ProductTaxDefaults>();
  if (productIds.length > 0) {
    const { ProductCollection } = await import(
      '@happyvertical/smrt-products/collections'
    );
    const products = await ProductCollection.create({ db });
    for (const productId of productIds) {
      const product = await products.get({ id: productId }, { cache: false });
      if (!product)
        throw new MoneyValidationError(
          'INVALID_MONEY_INPUT',
          `Contract product ${productId} was not found`,
        );
      if (product.tenantId !== null && product.tenantId !== tenantId)
        throw new MoneyValidationError(
          'INVALID_MONEY_INPUT',
          `Contract product ${productId} must be global or belong to its tenant`,
        );
      productById.set(productId, product);
    }
  }
  const customer =
    'customerId' in contract && contract.customerId
      ? await (await CustomerCollection.create({ db })).get(
          { id: contract.customerId },
          { cache: false },
        )
      : null;
  const vendor =
    'vendorId' in contract && contract.vendorId
      ? await (await VendorCollection.create({ db })).get(
          { id: contract.vendorId },
          { cache: false },
        )
      : null;
  const resolved = new Map<string, string | null>();
  const result = calculateMoneyDocument({
    currency: contract.currency,
    lineAmountType: contract.lineAmountType,
    roundingScope: contract.taxRoundingScope,
    lines: lines.map((line) => {
      const selected = resolveLineTaxCode(
        {
          lineAmountType: contract.lineAmountType,
          lineOverride: line.taxMode === 'override' ? line.taxCodeId : null,
        },
        {
          direction: direction(contract),
          codes: byCode,
          customerTaxExempt: customer?.taxExempt ?? false,
          exemptCodeId:
            codes.find((code) => code.kind === 'exempt')?.id ?? null,
          productCodeId: line.productId
            ? direction(contract) === 'sales'
              ? productById.get(line.productId)?.defaultSalesTaxCodeId || null
              : productById.get(line.productId)?.defaultPurchaseTaxCodeId ||
                null
            : null,
          partyCodeId:
            customer?.defaultTaxCodeId ?? vendor?.defaultTaxCodeId ?? null,
          appDefaultCodeId:
            direction(contract) === 'sales'
              ? settings.defaultSalesTaxCodeId
              : settings.defaultPurchaseTaxCodeId,
          outOfScopeCodeId:
            codes.find((code) => code.kind === 'out-of-scope')?.id ?? null,
        },
      );
      resolved.set(
        required(line.id, 'Contract line'),
        selected.taxCode?.id ?? null,
      );
      return {
        id: required(line.id, 'Contract line'),
        quantity: line.quantity,
        unitPrice: line.unitPrice,
        discount: discount(line),
        taxCode: selected.taxCode,
      };
    }),
  });
  const resultById = new Map(result.lines.map((row) => [row.id, row]));
  for (const line of lines) {
    const lineId = required(line.id, 'Contract line');
    const row = resultById.get(lineId);
    if (!row)
      throw new MoneyValidationError(
        'INVALID_MONEY_INPUT',
        `Calculated Contract line ${lineId} was not loaded`,
      );
    const codeId = resolved.get(lineId) ?? null;
    const code = codeId ? (codeById.get(codeId) ?? null) : null;
    line.discount = row.discountMinor;
    line.amount = row.amountMinor;
    line.taxAmount = row.taxMinor;
    line.taxCodeId = code?.id ?? null;
    line.taxCodeCode = code?.code ?? null;
    line.taxCodeName = code?.name ?? null;
    line.taxComponents = row.components.map(
      (part): ContractTaxComponentSnapshot => {
        const component = components.find(
          (item) => item.id === part.taxComponentId,
        );
        if (!component)
          throw new MoneyValidationError(
            'TAX_CODE_NOT_FOUND',
            `Tax component ${part.taxComponentId} was not loaded`,
          );
        return {
          taxComponentId: part.taxComponentId,
          name: component.name,
          percent: component.percent,
          taxMinor: part.taxMinor,
          ...(part.compound
            ? { compound: true, taxableMinor: part.taxableMinor }
            : {}),
        };
      },
    );
    line.taxRate = row.components.some((part) => part.compound)
      ? row.netMinor === 0
        ? 0
        : row.taxMinor / row.netMinor
      : line.taxComponents.reduce(
          (sum, part) => sum + Number(part.percent) / 100,
          0,
        );
    if (snapshotId) line.moneySnapshotId = snapshotId;
    if (persist) await line.saveDerived(DOCUMENT_MONEY_WRITE);
  }
  const taxRows = result.taxes.map((tax): DocumentTaxWriteInput => {
    const code = tax.taxCodeId ? (codeById.get(tax.taxCodeId) ?? null) : null;
    const component = tax.taxComponentId
      ? (components.find((item) => item.id === tax.taxComponentId) ?? null)
      : null;
    return {
      tenantId,
      documentType: 'contract',
      documentId: required(contract.id, 'Contract'),
      currency: contract.currency,
      taxCodeId: code?.id ?? null,
      taxCodeCode: code?.code ?? null,
      kind: code?.kind ?? null,
      taxComponentId: component?.id ?? null,
      taxComponentName: component?.name ?? null,
      percent: component?.percent ?? null,
      liabilityAccountId: component?.liabilityAccountId ?? null,
      taxableMinor: tax.taxableMinor,
      netMinor: tax.netMinor ?? null,
      taxMinor: tax.taxMinor,
      recoverableMinor:
        direction(contract) === 'purchases' && component?.recoverable
          ? tax.taxMinor
          : 0,
    };
  });
  contract.subtotal = result.subtotalMinor;
  contract.discountTotal = result.discountTotalMinor;
  contract.taxAmount = result.taxMinor;
  contract.totalAmount = result.totalMinor;
  if (persist)
    await (
      await DocumentTaxCollection.create({ db })
    ).replaceDerivedForDocument(DOCUMENT_MONEY_WRITE, {
      tenantId,
      documentType: 'contract',
      documentId: required(contract.id, 'Contract'),
      rows: taxRows,
    });
  return taxRows;
}

/** Every money document belongs to a tenant. */
function requireContractTenant(tenantId: string | null): string {
  if (!tenantId)
    throw new MoneyValidationError(
      'INVALID_MONEY_INPUT',
      'Commerce money documents require a tenant',
    );
  return tenantId;
}

/** Save a Contract and recompute its money aggregate. */
export async function saveContract(
  input: Contract,
  options?: SmrtSaveOptions,
): Promise<Contract> {
  const tenantId = requireContractTenant(
    input.tenantId ?? getTenantId() ?? null,
  );
  return withTenantMoneyRuntime(input.db, tenantId, async (scope) =>
    input.withDatabase(scope.db, async (contract) => {
      const settings = scope.settings;
      const existing = contract.id
        ? await loadContract(scope.db, contract.id)
        : null;
      // NULL (a row written before the column had a default) and `''` both
      // mean no schedule (#4155); any other difference is a schedule change.
      contract.billingScheduleJson ??= '';
      if (
        contract.billingScheduleJson !== (existing?.billingScheduleJson ?? '')
      )
        throw new MoneyValidationError(
          'FROZEN_DOCUMENT',
          'Billing schedule is managed by schedule commands',
        );
      assertConversionLineage(contract, existing);
      if (existing && existing.tenantId !== scope.tenantId)
        throw new MoneyValidationError(
          'FROZEN_DOCUMENT',
          'Contract tenant identity cannot change',
        );
      if (!existing) {
        if (
          contract.moneyAuthority !== 'calculated' ||
          contract.receivedPurchaseMoneyJson
        )
          throw new MoneyValidationError(
            'INVALID_MONEY_INPUT',
            'Use recordReceivedPurchaseMoney or recordReceivedSalesContractMoney to record received evidence',
          );
        contract.tenantId = tenantId;
        contract.lineAmountType = settings.defaultLineAmountType;
        contract.taxRoundingScope = settings.taxRoundingScope;
        // A new Contract has no lines yet: its totals start at zero and are
        // derived from lines on every later save, never taken from the caller.
        contract.subtotal = 0;
        contract.discountTotal = 0;
        contract.taxAmount = 0;
        contract.totalAmount = 0;
        // A blank is not a status. Anything but draft freezes the document.
        contract.status ||= ContractStatus.DRAFT;
        if (contract.status !== ContractStatus.DRAFT) {
          contract.moneySnapshotId = crypto.randomUUID();
          contract.sellerTaxRegistrations = structuredClone(
            settings.taxRegistrations,
          );
        }
        return contract.saveDerived(DOCUMENT_MONEY_WRITE, options);
      }
      return withLockedContract(
        scope.db,
        tenantId,
        required(existing.id, 'Contract'),
        async (stored, lines) => {
          assertUnchanged(
            contract,
            stored,
            ['moneyAuthority', 'receivedPurchaseMoneyJson'],
            'Contract money authority',
          );
          const received = getReceivedPurchaseMoney(stored);
          if (received) {
            assertProcurementQuoteStatus(contract, stored);
            if (
              contract.constructor !== stored.constructor ||
              contract.contractType !== stored.contractType
            )
              throw new MoneyValidationError(
                'FROZEN_DOCUMENT',
                'Received purchase document type is frozen',
              );
            assertUnchanged(
              contract,
              stored,
              [
                ...FROZEN_CONTRACT_FIELDS,
                'vendorId' as keyof Contract,
                'customerId' as keyof Contract,
              ],
              'Received purchase money',
            );
            if (lines.length)
              throw new MoneyValidationError(
                'INVALID_MONEY_INPUT',
                'Received money cannot mix with calculated lines',
              );
            if (
              contract.status !== ContractStatus.DRAFT &&
              !stored.moneySnapshotId
            )
              contract.moneySnapshotId = crypto.randomUUID();
            return contract.saveDerived(DOCUMENT_MONEY_WRITE, options);
          }
          if (isFrozen(stored)) {
            assertUnchanged(
              contract,
              stored,
              FROZEN_CONTRACT_FIELDS,
              'Contract',
            );
            return contract.saveDerived(DOCUMENT_MONEY_WRITE, options);
          }
          const freezing = contract.status !== ContractStatus.DRAFT;
          if (
            freezing &&
            contract.status !== ContractStatus.CANCELLED &&
            lines.length === 0 &&
            NEEDS_LINES.has(contract.contractType)
          )
            throw new MoneyValidationError(
              'INVALID_MONEY_INPUT',
              'Add at least one line before you change the status.',
            );
          const snapshotId = freezing
            ? stored.moneySnapshotId || crypto.randomUUID()
            : '';
          await recompute(
            scope.db,
            contract,
            lines,
            settings,
            true,
            snapshotId,
          );
          if (freezing) {
            const party =
              'customerId' in contract && contract.customerId
                ? await (await CustomerCollection.create({ db: scope.db })).get(
                    { id: contract.customerId },
                    { cache: false },
                  )
                : 'vendorId' in contract && contract.vendorId
                  ? await (await VendorCollection.create({ db: scope.db })).get(
                      { id: contract.vendorId },
                      { cache: false },
                    )
                  : null;
            contract.sellerTaxRegistrations = structuredClone(
              settings.taxRegistrations,
            );
            contract.partyTaxId = party?.taxId ?? '';
            contract.moneySnapshotId = snapshotId;
          }
          return contract.saveDerived(DOCUMENT_MONEY_WRITE, options);
        },
      );
    }),
  );
}

/** Save a line and atomically recompute its Contract aggregate. */
export async function saveContractLineItem(
  input: ContractLineItem,
  options?: SmrtSaveOptions,
): Promise<ContractLineItem> {
  const tenantId = requireContractTenant(
    input.tenantId ?? getTenantId() ?? null,
  );
  return withTenantMoneyRuntime(input.db, tenantId, async (scope) =>
    input.withDatabase(scope.db, async (line) => {
      const persisted = line.id
        ? await (await ContractLineItemCollection.create({ db: scope.db })).get(
            { id: line.id },
            { cache: false },
          )
        : null;
      const contractId = persisted?.contractId ?? line.contractId;
      const settings = scope.settings;
      return withLockedContract(
        scope.db,
        scope.tenantId,
        contractId,
        async (contract, lines) => {
          if (getReceivedPurchaseMoney(contract))
            throw new MoneyValidationError(
              'FROZEN_DOCUMENT',
              'Received purchase evidence cannot contain calculated lines',
            );
          if (persisted && line.contractId !== persisted.contractId)
            throw new MoneyValidationError(
              'FROZEN_DOCUMENT',
              'Contract line cannot move between parents',
            );
          if (isFrozen(contract)) {
            if (!persisted)
              throw new MoneyValidationError(
                'FROZEN_DOCUMENT',
                'Cannot add a line to a frozen Contract',
                FROZEN_DOCUMENT_MESSAGE,
              );
            assertUnchanged(
              line,
              persisted,
              FROZEN_LINE_FIELDS,
              'Contract line',
            );
            return line.saveDerived(DOCUMENT_MONEY_WRITE, options);
          }
          line.contractId = contractId;
          line.tenantId = scope.tenantId;
          await line.saveDerived(DOCUMENT_MONEY_WRITE, options);
          const all = [
            ...lines.filter((candidate) => candidate.id !== line.id),
            line,
          ];
          await recompute(scope.db, contract, all, settings, true);
          await contract.saveDerived(DOCUMENT_MONEY_WRITE);
          return line;
        },
      );
    }),
  );
}

export async function deleteContractLineItem(
  input: ContractLineItem,
  options: DeleteOptions,
): Promise<void> {
  const tenantId = requireContractTenant(
    input.tenantId ?? getTenantId() ?? null,
  );
  await withTenantMoneyRuntime(input.db, tenantId, async (scope) =>
    input.withDatabase(scope.db, async (line) => {
      const persisted = line.id
        ? await (await ContractLineItemCollection.create({ db: scope.db })).get(
            { id: line.id },
            { cache: false },
          )
        : null;
      if (!persisted) return;
      const settings = scope.settings;
      await withLockedContract(
        scope.db,
        scope.tenantId,
        persisted.contractId,
        async (contract, lines) => {
          if (isFrozen(contract))
            throw new MoneyValidationError(
              'FROZEN_DOCUMENT',
              'Cannot delete a line from a frozen Contract',
              FROZEN_DOCUMENT_MESSAGE,
            );
          await line.deleteDerived(DOCUMENT_MONEY_WRITE, options);
          await recompute(
            scope.db,
            contract,
            lines.filter((candidate) => candidate.id !== persisted.id),
            settings,
            true,
          );
          await contract.saveDerived(DOCUMENT_MONEY_WRITE);
        },
      );
    }),
  );
}

/** Recompute a Contract through its normal runtime gate. */
export async function recalculateContractTotals(
  contract: Contract,
): Promise<void> {
  await saveContract(contract);
}

/** Delete only a calculated Contract under the same lock as received-fact recording. */
export async function deleteContract(
  input: Contract,
  options: DeleteOptions,
): Promise<void> {
  const contractId = input.id;
  if (!contractId) return;
  const tenantId = requireContractTenant(
    input.tenantId ?? getTenantId() ?? null,
  );
  await withTenantMoneyRuntime(input.db, tenantId, async ({ db }) => {
    const existing = await loadContract(db, contractId);
    if (!existing) return;
    await withLockedContract(db, tenantId, contractId, async (stored) => {
      if ((stored as { sourceEstimateId?: string }).sourceEstimateId)
        throw new MoneyValidationError(
          'FROZEN_DOCUMENT',
          'An Order converted from an Estimate cannot be deleted',
        );
      if (stored.billingScheduleJson)
        throw new MoneyValidationError(
          'FROZEN_DOCUMENT',
          'Contract billing schedule history cannot be deleted',
        );
      if (getReceivedPurchaseMoney(stored))
        throw new MoneyValidationError(
          'FROZEN_DOCUMENT',
          'Received purchase monetary history cannot be deleted',
        );
      if (
        await (await CommerceOrderActionCollection.create({ db })).get(
          { contractId, tenantId },
          { cache: false },
        )
      )
        throw new MoneyValidationError(
          'FROZEN_DOCUMENT',
          'Commerce order action history cannot be deleted',
        );
      await input.withDatabase(db, (bound) =>
        bound.deleteDerived(DOCUMENT_MONEY_WRITE, options),
      );
    });
  });
}
