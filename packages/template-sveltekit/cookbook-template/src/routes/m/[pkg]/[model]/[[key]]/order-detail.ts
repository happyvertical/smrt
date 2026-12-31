export type OrderRow = {
  id: string;
  [field: string]: string | number | boolean | null;
};

/** Keep stored package amounts; never derive an invoice or payment from an order. */
export function orderDetail(
  row: OrderRow,
  lines: readonly OrderRow[],
  party: string | null,
  purchase: boolean,
) {
  const currency =
    typeof row.currency === 'string' && /^[A-Z]{3}$/.test(row.currency)
      ? row.currency
      : null;
  const amount = (value: unknown) =>
    typeof value === 'number' && Number.isSafeInteger(value) ? value : null;
  return {
    id: row.id,
    reference:
      typeof row.reference === 'string' && row.reference.trim()
        ? row.reference
        : row.id,
    status: typeof row.status === 'string' ? row.status : null,
    party,
    purchase,
    currency,
    total: amount(row.totalAmount),
    lines: lines.map((line) => ({
      id: line.id,
      description:
        typeof line.description === 'string' ? line.description : null,
      quantity:
        typeof line.quantity === 'number' && Number.isFinite(line.quantity)
          ? line.quantity
          : null,
      unit: typeof line.unit === 'string' ? line.unit : null,
      unitPrice: amount(line.unitPrice),
    })),
  };
}
/** What a person can do with a sale while it has this status, first choice first. */
export const saleTasks: Readonly<Record<string, readonly string[]>> = {
  draft: ['postMarketSale', 'changeDraftOrder', 'cancelDraftOrder'],
  accepted: ['reverseMarketSale'],
};
export type OrderTask = { title: string; href: string };
export type OrderDetail = ReturnType<typeof orderDetail>;
