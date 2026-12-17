export const INVOICE_DRAFT_FIELDS = [
  'organization',
  'organizationAddress',
  'counterparty',
  'counterpartyId',
  'counterpartyAddress',
  'date',
  'dueDate',
  'terms',
  'tax',
  'discount',
] as const;

export type InvoiceDraftField = (typeof INVOICE_DRAFT_FIELDS)[number];
export type InvoiceDraftFields = Partial<Record<InvoiceDraftField, string>>;

export function documentDate(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(`${value}T00:00:00Z`);
  return (
    Number.isFinite(date.valueOf()) && date.toISOString().slice(0, 10) === value
  );
}

export function documentDueDate(
  date: string | undefined,
  days: number | undefined,
) {
  if (!date || days === undefined || !documentDate(date)) return;
  const due = new Date(`${date}T00:00:00Z`);
  due.setUTCDate(due.getUTCDate() + days);
  if (!Number.isFinite(due.valueOf())) return;
  const result = due.toISOString().slice(0, 10);
  if (documentDate(result)) return result;
}
