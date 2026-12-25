import type {
  NativeWorkbookPreview,
  WorkbookHistoricalSaleRow,
} from './workbook.js';
import { workbookBuyerKey } from './workbook-counterparty.js';

export const normalized = (value: string) =>
  value.normalize('NFKC').trim().replace(/\s+/g, ' ').toLowerCase();

/** One sales row that may already be in the app. */
export interface WorkbookRepeatedSale {
  row: number;
  /** `same`: an equal sale is imported. `changed`: the same receipt or line, with other figures. `in_file`: an equal line is on the same receipt above. */
  reason: 'same' | 'changed' | 'in_file';
  date: string;
  product: string;
  quantity: number;
  amountMinor: number;
  currency: string;
  reference?: string;
  /** The earlier workbook, when this person imported it. */
  filename?: string;
}

interface Sale {
  date: string;
  currency: string;
  amountMinor: number;
  quantity: number;
  skuId?: string;
  name: string;
  receipt: string;
  line: string;
  buyer: string;
  filename?: string;
  used?: boolean;
}

function saleOf(
  row: WorkbookHistoricalSaleRow,
  skuId: string | undefined,
  filename?: string,
): Sale {
  return {
    date: row.date,
    currency: row.currency,
    amountMinor: row.amountMinor,
    quantity: row.quantity,
    ...(skuId ? { skuId } : {}),
    name: normalized(row.product),
    receipt: row.sourceReference ? normalized(row.sourceReference) : '',
    line: row.sourceLineIdentity ?? '',
    buyer: row.counterparty ? workbookBuyerKey(row.counterparty) : '',
    ...(filename ? { filename } : {}),
  };
}

const sameProduct = (left: Sale, right: Sale) =>
  left.name === right.name || (!!left.skuId && left.skuId === right.skuId);
const sameFigures = (left: Sale, right: Sale) =>
  left.amountMinor === right.amountMinor &&
  left.quantity === right.quantity &&
  left.currency === right.currency &&
  sameProduct(left, right);
const either = (left: string, right: string) =>
  !left || !right || left === right;

/** Every sale already imported from a workbook, ready to compare with. */
export class ImportedSales {
  private byLine = new Map<string, Sale[]>();
  private byDay = new Map<string, Sale[]>();
  private byReceipt = new Map<string, Sale[]>();

  add(
    preview: Pick<NativeWorkbookPreview, 'sales'>,
    skuOf: (productKey: string) => string | undefined,
    filename?: string,
  ) {
    for (const row of preview.sales)
      this.put(saleOf(row, skuOf(row.productKey), filename));
  }

  private put(sale: Sale) {
    const into = (map: Map<string, Sale[]>, key: string) => {
      const list = map.get(key);
      if (list) list.push(sale);
      else map.set(key, [sale]);
    };
    into(this.byDay, `${sale.date}|${sale.amountMinor}`);
    if (sale.line) into(this.byLine, sale.line);
    if (sale.receipt) into(this.byReceipt, sale.receipt);
  }

  /**
   * Rows that may count a sale twice. Each imported sale accounts for one row,
   * so three equal sales against two imported ones flag two rows.
   */
  repeats(
    rows: readonly WorkbookHistoricalSaleRow[],
    skuOf: (productKey: string) => string | undefined,
  ): WorkbookRepeatedSale[] {
    const imported = [
      ...this.byDay.values(),
      ...this.byLine.values(),
      ...this.byReceipt.values(),
    ];
    for (const sales of imported) for (const sale of sales) sale.used = false;
    const open = rows.map((row) => ({
      row,
      sale: saleOf(row, skuOf(row.productKey)),
    }));
    const flagged = new Map<
      number,
      { reason: WorkbookRepeatedSale['reason']; sale?: Sale }
    >();
    const pass = (
      reason: WorkbookRepeatedSale['reason'],
      among: (sale: Sale) => Sale[] | undefined,
      equal: (imported: Sale, sale: Sale) => boolean,
      once = true,
    ) => {
      for (const { row, sale } of open) {
        if (flagged.has(row.row)) continue;
        const match = among(sale)?.find(
          (entry) => !(once && entry.used) && equal(entry, sale),
        );
        if (!match) continue;
        if (once) match.used = true;
        flagged.set(row.row, { reason, sale: match });
      }
    };
    const sameDay = ({ date, amountMinor }: Sale) =>
      this.byDay.get(`${date}|${amountMinor}`);
    const sameLine = ({ line }: Sale) =>
      line ? this.byLine.get(line) : undefined;
    const sameReceipt = ({ receipt }: Sale) =>
      receipt ? this.byReceipt.get(receipt) : undefined;

    // The same line of the same receipt is the same sale, corrected or not.
    pass(
      'same',
      sameLine,
      (entry, sale) =>
        !!sale.receipt &&
        entry.receipt === sale.receipt &&
        entry.date === sale.date &&
        sameFigures(entry, sale),
    );
    pass(
      'changed',
      sameLine,
      (entry, sale) => !!sale.receipt && entry.receipt === sale.receipt,
    );
    pass(
      'same',
      sameDay,
      (entry, sale) =>
        !!sale.receipt &&
        entry.receipt === sale.receipt &&
        sameFigures(entry, sale),
    );
    // Without a receipt on both sides, equal figures on the same day may be
    // the same sale. Different buyers make them different sales.
    pass(
      'same',
      sameDay,
      (entry, sale) =>
        (!entry.receipt || !sale.receipt) &&
        either(entry.buyer, sale.buyer) &&
        sameFigures(entry, sale),
    );
    pass(
      'changed',
      sameLine,
      (entry, sale) =>
        !entry.receipt &&
        !sale.receipt &&
        ((entry.date === sale.date && sameProduct(entry, sale)) ||
          // Perhaps a corrected date, perhaps lines numbered from 1 again.
          sameFigures(entry, sale)),
    );
    // The same line ID and figures under another receipt: perhaps a corrected
    // receipt number, perhaps two receipts that both number lines from 1.
    pass(
      'changed',
      sameLine,
      (entry, sale) =>
        entry.receipt !== sale.receipt && sameFigures(entry, sale),
    );
    // More of a receipt that is already imported, or another figure on it.
    // Line IDs that differ prove that a line is a different one.
    pass(
      'changed',
      sameReceipt,
      (entry, sale) =>
        either(entry.line, sale.line) &&
        (entry.date === sale.date || sameFigures(entry, sale)),
      false,
    );
    const seen = new Set<string>();
    for (const { row, sale } of open) {
      if (!sale.receipt || sale.line) continue;
      const key = JSON.stringify([
        sale.receipt,
        sale.date,
        row.productKey,
        sale.quantity,
        sale.amountMinor,
        sale.currency,
      ]);
      if (seen.has(key) && !flagged.has(row.row))
        flagged.set(row.row, { reason: 'in_file' });
      seen.add(key);
    }
    return open.flatMap(({ row }) => {
      const match = flagged.get(row.row);
      if (!match) return [];
      return [
        {
          row: row.row,
          reason: match.reason,
          date: row.date,
          product: row.product,
          quantity: row.quantity,
          amountMinor: row.amountMinor,
          currency: row.currency,
          ...(row.sourceReference ? { reference: row.sourceReference } : {}),
          ...(match.sale?.filename ? { filename: match.sale.filename } : {}),
        },
      ];
    });
  }
}
