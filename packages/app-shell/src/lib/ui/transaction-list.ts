import type { TransactionBinding } from '../../engine/definition.ts';
import {
  createLocalizedColumns,
  indexReferences,
  orderRows,
  selectColumns,
} from './columns.ts';
import type { ModelInfo, RecordRow } from './types.ts';

/** Official document first cells display the counterparty independently of
 * the document title/number and its editable reference ID. */
export function documentCounterpartyField(
  transaction?: TransactionBinding,
): string | undefined {
  if (transaction?.kind === 'invoice' || transaction?.kind === 'purchase-order')
    return transaction.header.counterparty;
}

/** Bound transaction fields are listed in reading order before extra columns. */
export function transactionListColumns(
  info: Pick<ModelInfo, 'fields'>,
  transaction: TransactionBinding | undefined,
  max = 5,
) {
  if (!transaction) return selectColumns(info, max);
  const { counterparty, date, total, reference, status } = transaction.header;
  const fields = selectColumns(info, Infinity);
  const primary = [
    ...new Set([counterparty, date, total, reference, status]),
  ].flatMap((name) => fields.filter((field) => field.name === name));
  return [
    ...primary,
    ...fields.filter((field) => !primary.includes(field)),
  ].slice(0, max);
}

/** The main view privileges bound facts. Schema fields remain available in Fields. */
export function defaultTransactionFields(
  info: Pick<ModelInfo, 'fields'>,
  transaction: TransactionBinding | undefined,
): string[] {
  const fields = transactionListColumns(info, transaction);
  if (!transaction) return fields.map(({ name }) => name);
  const { counterparty, date, total, reference, status } = transaction.header;
  const main = new Set([
    counterparty,
    date,
    total,
    status,
    transaction.kind === 'sale' ? undefined : reference,
  ]);
  const selected = fields.filter(({ name }) => main.has(name));
  return (selected.length ? selected : fields).map(({ name }) => name);
}

export type TransactionItemPreview = {
  subject: string;
  quantity: number | null;
  unit: string;
  /** Null means additional lines exist, but the preview did not count them. */
  additional: number | null;
};

/** Date-only presentation for the list. Stored dates and ordering stay intact. */
export function formatTransactionListDate(
  value: unknown,
  locale: string,
): string {
  if (value == null || value === '') return '';
  const date = new Date(String(value));
  if (Number.isNaN(date.getTime())) return String(value);
  return new Intl.DateTimeFormat(locale, {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
    timeZone: 'UTC',
  }).format(date);
}

export function sortListRows(
  info: ModelInfo,
  rows: RecordRow[],
  sort?: { field: string; direction: 'asc' | 'desc' },
  models: Record<string, ModelInfo> = {},
  references: Record<string, RecordRow[]> = {},
  locale = 'en',
) {
  const ordered = orderRows(info, rows);
  const def = sort && info.fields[sort.field];
  if (!sort || !def) return ordered;
  const { cellText } = createLocalizedColumns(undefined, locale);
  const lookup = indexReferences(references);
  const collator = new Intl.Collator(locale);
  return ordered.sort((a, b) => {
    const x = a[sort.field];
    const y = b[sort.field];
    const dateX =
      def.type === 'date' && x != null ? Date.parse(String(x)) : NaN;
    const dateY =
      def.type === 'date' && y != null ? Date.parse(String(y)) : NaN;
    const compared =
      x == null
        ? y == null
          ? 0
          : -1
        : y == null
          ? 1
          : Number.isFinite(dateX) && Number.isFinite(dateY)
            ? dateX - dateY
            : typeof x === 'number' && typeof y === 'number'
              ? x - y
              : collator.compare(
                  cellText(def, x, models, lookup),
                  cellText(def, y, models, lookup),
                );
    return sort.direction === 'desc' ? -compared : compared;
  });
}
