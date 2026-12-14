import { inputToMinor } from './money.ts';
import type { TransactionDocument } from './transaction-document.ts';

type Header = TransactionDocument['header'];
export type InvoiceDraftFacts = Omit<Header, 'status'> & {
  tax?: string;
  discount?: string;
};

function canonicalDate(value: string) {
  const parsed = new Date(`${value}T00:00:00Z`);
  return (
    /^\d{4}-\d{2}-\d{2}$/.test(value) &&
    Number.isFinite(parsed.valueOf()) &&
    parsed.toISOString().slice(0, 10) === value
  );
}

/** Reuse the verified line amounts and accept only owner-entered invoice facts. */
export function prepareInvoiceDraft(
  sale: TransactionDocument,
  facts: InvoiceDraftFacts,
  draftLabel: string,
) {
  const firstAmount = sale.lines[0]?.amount;
  if (
    sale.kind !== 'sale' ||
    !sale.printable ||
    sale.postingState === 'draft' ||
    !firstAmount
  )
    return { problem: 'source' } as const;
  let sum = 0n;
  for (const { amount } of sale.lines) {
    if (
      !amount ||
      amount.currency !== firstAmount.currency ||
      amount.scale !== firstAmount.scale
    )
      return { problem: 'source' } as const;
    sum += BigInt(amount.amountMinor);
  }

  const { tax, discount, ...header } = facts;
  const date = header.date?.trim();
  const due = header.dueDate?.trim();
  if (
    (date && !canonicalDate(date)) ||
    (due && !canonicalDate(due)) ||
    (date && due && due < date)
  )
    return { problem: 'date' } as const;

  const minor = (value?: string) => {
    const entered = value?.trim();
    if (!entered) return undefined;
    if (!/^\d+(\.\d+)?$/.test(entered)) return null;
    return inputToMinor(entered, firstAmount.scale);
  };
  const taxMinor = minor(tax);
  const discountMinor = minor(discount);
  if (taxMinor === null || discountMinor === null)
    return { problem: 'money' } as const;

  const money = (value: bigint | number) => ({
    ...firstAmount,
    amountMinor: String(value),
  });
  const total =
    taxMinor !== undefined && discountMinor !== undefined
      ? sum + BigInt(taxMinor) - BigInt(discountMinor)
      : undefined;

  const document: TransactionDocument = {
    model: sale.model,
    id: sale.id,
    title: draftLabel,
    kind: 'invoice',
    header: {
      ...Object.fromEntries(
        Object.entries(header).flatMap(([key, value]) =>
          value?.trim() ? [[key, value.trim()]] : [],
        ),
      ),
      status: draftLabel,
    },
    lines: sale.lines,
    totals: {
      subtotal: money(sum),
      ...(taxMinor !== undefined ? { tax: money(taxMinor) } : {}),
      ...(discountMinor !== undefined
        ? { discount: money(discountMinor) }
        : {}),
      ...(total !== undefined ? { total: money(total) } : {}),
    },
    archived: false,
    issues: [],
    printable: true,
  };
  return { document } as const;
}
