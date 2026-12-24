import { OperationError } from '@happyvertical/smrt-core/operation-surface';
import { currencyMinorUnitExponent } from './billing/units.js';

export type HistoricalSaleAmountBasis = 'source' | 'quantity-times-unit-price';

export interface HistoricalSaleInput {
  sourceId: string;
  groupKey: string;
  soldOn: string;
  currency: string;
  reference?: string;
  customerId?: string;
  counterparty?: string;
  lines: Array<{
    rowKey: string;
    description: string;
    amountMinor: number;
    amountBasis?: HistoricalSaleAmountBasis;
    quantity?: string;
    unit?: string;
    unitPriceMinor?: number;
    skuId?: string;
  }>;
}

/** Most source rows one historical sale holds. */
export const MAX_HISTORICAL_SALE_LINES = 1_000;

function invalid(message: string): never {
  throw new OperationError('invalid', message);
}

export function historicalSaleKey(value: unknown, label: string): string {
  if (
    typeof value !== 'string' ||
    !value.length ||
    value.length > 256 ||
    value.trim() !== value ||
    /\p{Cc}/u.test(value)
  )
    invalid(`${label} must be between 1 and 256 characters.`);
  return value;
}

export function historicalSaleDate(value: unknown): string {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/u.test(value))
    invalid('Use a calendar date in YYYY-MM-DD format.');
  const instant = new Date(`${value}T00:00:00.000Z`);
  if (
    !Number.isFinite(instant.getTime()) ||
    instant.toISOString().slice(0, 10) !== value
  )
    invalid('Use a valid calendar date.');
  return value;
}

function currencyCode(value: unknown): string {
  if (typeof value !== 'string' || !/^[A-Z]{3}$/u.test(value))
    invalid('Choose the supported currency recorded by the source.');
  try {
    currencyMinorUnitExponent(value);
  } catch {
    invalid('Choose the supported currency recorded by the source.');
  }
  return value;
}

function minor(value: unknown): number {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 0)
    invalid('Recorded amounts must be nonnegative whole minor currency units.');
  return value;
}

function optionalText(value: unknown, label: string): string | null {
  return value === undefined ? null : historicalSaleKey(value, label);
}

function quantityText(value: unknown): string | null {
  if (value === undefined) return null;
  if (
    typeof value !== 'string' ||
    !/^(?:0|[1-9]\d{0,17})(?:\.\d{1,12})?$/u.test(value) ||
    !/[1-9]/u.test(value)
  )
    invalid('A recorded quantity must be a positive decimal.');
  return value;
}

export function safeHistoricalSaleAmount(amount: bigint): number {
  if (amount > BigInt(Number.MAX_SAFE_INTEGER))
    invalid('Recorded totals exceed the supported exact currency range.');
  return Number(amount);
}

/** Extend the reviewed quantity and unit price when exact minor units suffice. */
export function historicalSaleAmountFromUnitPrice(
  quantity: string,
  unitPriceMinor: number,
): number {
  const exactQuantity = quantityText(quantity);
  if (!exactQuantity) invalid('A recorded quantity is required.');
  const [whole, fraction = ''] = exactQuantity.split('.');
  const divisor = 10n ** BigInt(fraction.length);
  const extension = BigInt(whole + fraction) * BigInt(minor(unitPriceMinor));
  if (extension % divisor !== 0n)
    invalid(
      'The quantity and unit price need a recorded amount or an explicit rounding policy.',
    );
  return safeHistoricalSaleAmount(extension / divisor);
}

/** Retain supplied source facts and explicit unknowns. Never derive taxes or prices. */
export function normalizeHistoricalSale(input: HistoricalSaleInput) {
  if (
    !input ||
    !Array.isArray(input.lines) ||
    !input.lines.length ||
    input.lines.length > MAX_HISTORICAL_SALE_LINES
  )
    invalid(
      `A historical sale needs between 1 and ${MAX_HISTORICAL_SALE_LINES} verified source rows. Split a longer sale.`,
    );
  const lines = Array.from(input.lines, (line) => {
    if (!line || typeof line !== 'object')
      invalid('Each historical sale line needs a source row.');
    const quantity = quantityText(line.quantity);
    const unitPriceMinor =
      line.unitPriceMinor === undefined ? null : minor(line.unitPriceMinor);
    const amountMinor = minor(line.amountMinor);
    const amountBasis =
      line.amountBasis === undefined ? 'source' : line.amountBasis;
    if (amountBasis !== 'source' && amountBasis !== 'quantity-times-unit-price')
      invalid('Select a known source for the recorded amount.');
    if (
      amountBasis === 'quantity-times-unit-price' &&
      (!quantity ||
        unitPriceMinor === null ||
        historicalSaleAmountFromUnitPrice(quantity, unitPriceMinor) !==
          amountMinor)
    )
      invalid('The amount differs from the exact quantity and unit price.');
    return {
      rowKey: historicalSaleKey(line.rowKey, 'Source row identity'),
      description: historicalSaleKey(line.description, 'Item description'),
      amountMinor,
      amountBasis,
      quantity,
      unit: optionalText(line.unit, 'Unit'),
      unitPriceMinor,
      skuId: optionalText(line.skuId, 'Stock item identity'),
    };
  }).sort((a, b) => (a.rowKey > b.rowKey ? 1 : a.rowKey < b.rowKey ? -1 : 0));
  if (new Set(lines.map(({ rowKey }) => rowKey)).size !== lines.length)
    invalid('Each row of a historical sale needs its own source identity.');
  return {
    sourceId: historicalSaleKey(input.sourceId, 'Source identity'),
    groupKey: historicalSaleKey(input.groupKey, 'Sale group identity'),
    soldOn: historicalSaleDate(input.soldOn),
    currency: currencyCode(input.currency),
    reference: optionalText(input.reference, 'Sale reference'),
    customerId: optionalText(input.customerId, 'Customer identity'),
    counterparty: optionalText(input.counterparty, 'Counterparty'),
    amountMinor: safeHistoricalSaleAmount(
      lines.reduce((sum, line) => sum + BigInt(line.amountMinor), 0n),
    ),
    rowCount: lines.length,
    lines,
  };
}
