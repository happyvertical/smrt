import { createHash } from 'node:crypto';
import type { ImportPlan } from '@happyvertical/smrt-spreadsheets/import';
import type { Cell } from '@happyvertical/spreadsheets';
import { MAX_SALE_LINES } from './sale-posting.ts';
import {
  catalogColumnCells,
  catalogColumnSourceRows,
  type WorkbookCatalog,
  type WorkbookCatalogColumn,
  type WorkbookCatalogRegion,
} from './workbook-catalog.ts';
import {
  hasVerifiedWorkbookSaleReceipt,
  isWorkbookBuyerLabel,
  isWorkbookDateLabel,
  type WorkbookBindings,
  type WorkbookIntent,
} from './workbook-intent.ts';

export type WorkbookSaleHistoryDecision =
  | { strategy: 'rows' }
  | {
      strategy: 'customer-date';
      pairId: string;
      buyerColumn: string;
      dateColumn: string;
      separateBuyerKeys: string[];
    };

type GroupSize = { items: number; groups: number };
export interface WorkbookSaleHistoryPreview {
  sourceRows: number;
  sales: number;
  groupedSales: number;
  groupedRows: number;
  separateRows: number;
  largestGroup: number;
  groupSizes: GroupSize[];
  samples: { buyerKey: string; buyer: string; date: string; items: number }[];
}

export interface WorkbookImportDecisionOptions {
  version: 1;
  saleHistory?: {
    pairId: string;
    sourceLabel: string;
    buyerColumns: {
      id: string;
      label: string;
      separateBuyers: { key: string; label: string }[];
      alwaysSeparateBuyers?: string[];
    }[];
    dateColumns: { id: string; label: string }[];
    combinations: {
      buyerColumn: string;
      dateColumn: string;
      preview: WorkbookSaleHistoryPreview;
      buyerEffects: {
        key: string;
        groupedRows: number;
        groups: number;
        sizes: GroupSize[];
      }[];
    }[];
  };
}

export type WorkbookSaleHistoryProjection =
  | { strategy: 'rows' }
  | {
      strategy: 'customer-date';
      sourceDigest: string;
      source: ImportPlan['tables'][number]['source'];
      table: string;
      buyerField: string;
      dateField: string;
      groupBuyerKeys: string[];
      rows: ReadonlyMap<
        number,
        { buyer: string; date: string; firstRow: number }
      >;
      preview: WorkbookSaleHistoryPreview;
    };

export class WorkbookImportDecisionError extends Error {
  constructor() {
    super('Choose sales history options from the current workbook review.');
    this.name = 'WorkbookImportDecisionError';
  }
}

const MAX_COLUMNS = 4;
const MAX_BUYER_EXCEPTIONS = 100;
const MAX_SAMPLES = 3;
const MAX_LABEL_LENGTH = 100;
const DIGEST = /^[a-f0-9]{64}$/;
const sha256 = (parts: unknown[]) =>
  createHash('sha256').update(JSON.stringify(parts)).digest('hex');

function sourceOf({ sheet, range, headerRow }: WorkbookCatalogRegion) {
  return { sheet, range, headerRow };
}

function columnIdentity({ id, column, label, key }: WorkbookCatalogColumn) {
  return [id, column, label, key];
}

/** The saved label stays exact. The classification only recognizes labels
 * that explicitly describe a channel or venue. */
function channelBuyer(label: string) {
  const words = label.trim().toLowerCase();
  return (
    /^(?:market|farm stand|online(?: sale)?|web(?:site)?|retail|wholesale|walk[ -]in(?: customer)?|cash sale|point of sale|sales channel)$/.test(
      words,
    ) ||
    /^(?:monday|tuesday|wednesday|thursday|friday|saturday|sunday|weekend) market$/.test(
      words,
    ) ||
    /(?:^| )farmers[’']? market$/.test(words)
  );
}

function buyerText(cell: Cell | undefined): string | undefined {
  const value = cell?.value;
  return cell?.type === 'text' && typeof value === 'string' && value.trim()
    ? value
    : undefined;
}

function exactDate(cell: Cell | undefined): string | undefined {
  const value = cell?.value;
  if (value instanceof Date) {
    return Number.isFinite(value.valueOf()) &&
      value.valueOf() % 86_400_000 === 0
      ? value.toISOString().slice(0, 10)
      : undefined;
  }
  if (
    cell?.type !== 'text' ||
    typeof value !== 'string' ||
    !/^\d{4}-\d{2}-\d{2}$/.test(value)
  )
    return;
  const parsed = new Date(value);
  if (
    Number.isFinite(parsed.valueOf()) &&
    parsed.toISOString().startsWith(value)
  )
    return value;
}

function describePair(
  catalog: WorkbookCatalog,
  intent: WorkbookIntent,
  bindings: WorkbookBindings,
  sourceDigest: string,
) {
  const { sales } = intent;
  const measures = bindings.sales;
  if (
    !sales ||
    !measures ||
    intent.history?.kind === 'receipts' ||
    bindings.history ||
    !DIGEST.test(sourceDigest)
  )
    return;

  const history = catalog.regions.find(({ id }) => id === sales.historyRegion);
  const stock = catalog.regions.find(({ id }) => id === sales.stockRegion);
  if (
    !history ||
    !stock ||
    history.summaryRows?.length ||
    stock.summaryRows?.length
  )
    return;
  const stockKey = bindings.lookups.find(({ region }) => region === stock.id);
  const canonical = catalog.links.find(
    ({ fromRegion, fromColumn, toRegion, toColumn }) =>
      fromRegion === history.id &&
      fromColumn === measures.product &&
      toRegion === stock.id &&
      toColumn === stockKey?.column,
  );
  if (
    !canonical ||
    !bindings.links.some(
      (link) =>
        link.fromRegion === canonical.fromRegion &&
        link.fromColumn === canonical.fromColumn &&
        link.toRegion === canonical.toRegion &&
        link.toColumn === canonical.toColumn,
    ) ||
    hasVerifiedWorkbookSaleReceipt(catalog, sales)
  )
    return;

  const bound = new Set([
    measures.product,
    measures.quantity,
    measures.unitPrice,
    measures.total,
  ]);
  const buyers = history.columns.filter(
    (column) =>
      !bound.has(column.id) &&
      !column.formulaCount &&
      column.kind === 'text' &&
      isWorkbookBuyerLabel(column.label),
  );
  const dateContexts = history.columns.filter(
    (column) => column.kind === 'date' || isWorkbookDateLabel(column.label),
  );
  const dates = dateContexts.filter(
    (column) =>
      !bound.has(column.id) &&
      !column.formulaCount &&
      (column.kind === 'date' || column.kind === 'text'),
  );
  if (
    !buyers.length ||
    !dates.length ||
    buyers.length > MAX_COLUMNS ||
    dates.length > MAX_COLUMNS
  )
    return;

  const pairId = sha256([
    1,
    sourceDigest,
    sourceOf(history),
    sourceOf(stock),
    [
      measures.onHand,
      measures.product,
      measures.quantity,
      measures.unitPrice,
      measures.total,
    ],
    [
      canonical.fromRegion,
      canonical.fromColumn,
      canonical.toRegion,
      canonical.toColumn,
    ],
    history.columns.filter(({ id }) => bound.has(id)).map(columnIdentity),
    stock.columns
      .filter(({ id }) => id === stockKey?.column || id === measures.onHand)
      .map(columnIdentity),
    buyers.map(columnIdentity),
    dateContexts.map(columnIdentity),
  ]);
  return { pairId, history, buyers, dates, dateContexts };
}

type SourceGroup = { buyer: string; date: string; rows: number[] };

function buyerKey(
  history: WorkbookCatalogRegion,
  buyer: WorkbookCatalogColumn,
  exactLabel: string,
  approvedSourceDigest: string,
) {
  return sha256([
    1,
    approvedSourceDigest,
    history.sheet,
    history.headerRow,
    buyer.column,
    exactLabel,
  ]);
}

function candidateGroups(
  catalog: WorkbookCatalog,
  pair: NonNullable<ReturnType<typeof describePair>>,
  buyer: WorkbookCatalogColumn,
  date: WorkbookCatalogColumn,
  approvedSourceDigest: string,
) {
  const { history, dateContexts } = pair;
  const buyers = catalogColumnCells(catalog, buyer.id);
  const dates = catalogColumnCells(catalog, date.id);
  const rows = catalogColumnSourceRows(catalog, buyer.id);
  const conflicts = dateContexts
    .filter(({ id }) => id !== date.id)
    .map(({ id }) => catalogColumnCells(catalog, id));
  const byBuyer = new Map<string, Map<string, SourceGroup>>();
  for (const [index, cell] of buyers.entries()) {
    const label = buyerText(cell);
    const day = exactDate(dates[index]);
    if (
      !label ||
      !day ||
      channelBuyer(label) ||
      conflicts.some((column) => {
        const other = column[index];
        return (
          other?.value != null && other.value !== '' && exactDate(other) !== day
        );
      })
    )
      continue;
    const groups = byBuyer.get(label) ?? new Map<string, SourceGroup>();
    const group = groups.get(day) ?? { buyer: label, date: day, rows: [] };
    group.rows.push(rows[index]);
    groups.set(day, group);
    byBuyer.set(label, groups);
  }
  return [...byBuyer.values()]
    .flatMap((groups) => [...groups.values()])
    .filter(({ rows }) => rows.length > 1 && rows.length <= MAX_SALE_LINES)
    .sort((a, b) => a.rows[0] - b.rows[0])
    .map((group) => ({
      ...group,
      key: buyerKey(history, buyer, group.buyer, approvedSourceDigest),
    }));
}

type Group = ReturnType<typeof candidateGroups>[number];

function groupSizes(groups: readonly Group[]): GroupSize[] {
  const sizes = new Map<number, number>();
  for (const { rows } of groups)
    sizes.set(rows.length, (sizes.get(rows.length) ?? 0) + 1);
  return [...sizes]
    .sort(([a], [b]) => b - a)
    .map(([items, groups]) => ({ items, groups }));
}

function summarize(
  sourceRows: number,
  groups: readonly Group[],
): WorkbookSaleHistoryPreview {
  const sizes = groupSizes(groups);
  const groupedRows = sizes.reduce(
    (sum, { items, groups }) => sum + items * groups,
    0,
  );
  const separateRows = sourceRows - groupedRows;
  return {
    sourceRows,
    sales: separateRows + groups.length,
    groupedSales: groups.length,
    groupedRows,
    separateRows,
    largestGroup: sizes[0]?.items ?? 0,
    groupSizes: sizes,
    samples: groups.slice(0, MAX_SAMPLES).map(({ key, buyer, date, rows }) => ({
      buyerKey: key,
      buyer: buyer.slice(0, MAX_LABEL_LENGTH),
      date,
      items: rows.length,
    })),
  };
}

type PublicOptions = NonNullable<WorkbookImportDecisionOptions['saleHistory']>;

function choiceOptions(
  catalog: WorkbookCatalog,
  pair: NonNullable<ReturnType<typeof describePair>>,
  buyer: WorkbookCatalogColumn,
  sourceDigest: string,
) {
  const byDate = pair.dates.flatMap((date) => {
    const groups = candidateGroups(catalog, pair, buyer, date, sourceDigest);
    return groups.length ? [{ date, groups }] : [];
  });
  const separateBuyers = new Map<string, string>();
  for (const { groups } of byDate)
    for (const { key, buyer } of groups)
      if (
        separateBuyers.size < MAX_BUYER_EXCEPTIONS &&
        buyer.length <= MAX_LABEL_LENGTH
      )
        separateBuyers.set(key, buyer);
  return {
    separateBuyers,
    byDate: byDate.flatMap(({ date, groups }) => {
      const offered = groups.filter(({ key }) => separateBuyers.has(key));
      return offered.length ? [{ date, groups: offered }] : [];
    }),
  };
}

export function deriveWorkbookImportDecisions(
  catalog: WorkbookCatalog,
  intent: WorkbookIntent,
  bindings: WorkbookBindings,
  sourceDigest: string,
): WorkbookImportDecisionOptions {
  const pair = describePair(catalog, intent, bindings, sourceDigest);
  if (!pair) return { version: 1 };
  const buyerColumns: PublicOptions['buyerColumns'] = [];
  const combinations: PublicOptions['combinations'] = [];
  const usedDates = new Set<string>();
  for (const buyer of pair.buyers) {
    const { byDate, separateBuyers } = choiceOptions(
      catalog,
      pair,
      buyer,
      sourceDigest,
    );
    if (!byDate.length) continue;
    const channelLabels = new Set<string>();
    for (const cell of catalogColumnCells(catalog, buyer.id)) {
      const label = buyerText(cell);
      if (label && label.length <= MAX_LABEL_LENGTH && channelBuyer(label))
        channelLabels.add(label);
      if (channelLabels.size >= MAX_BUYER_EXCEPTIONS) break;
    }
    buyerColumns.push({
      id: buyer.id,
      label: buyer.label,
      ...(channelLabels.size
        ? { alwaysSeparateBuyers: [...channelLabels] }
        : {}),
      separateBuyers: [...separateBuyers].map(([key, label]) => ({
        key,
        label,
      })),
    });
    for (const { date, groups } of byDate) {
      usedDates.add(date.id);
      const byBuyer = new Map<string, Group[]>();
      for (const group of groups) {
        const owned = byBuyer.get(group.key) ?? [];
        owned.push(group);
        byBuyer.set(group.key, owned);
      }
      combinations.push({
        buyerColumn: buyer.id,
        dateColumn: date.id,
        preview: summarize(pair.history.rows, groups),
        buyerEffects: [...byBuyer].map(([key, groups]) => ({
          key,
          groupedRows: groups.reduce((sum, { rows }) => sum + rows.length, 0),
          groups: groups.length,
          sizes: groupSizes(groups),
        })),
      });
    }
  }
  if (!combinations.length) return { version: 1 };
  return {
    version: 1,
    saleHistory: {
      pairId: pair.pairId,
      sourceLabel: pair.history.label,
      buyerColumns,
      dateColumns: pair.dates
        .filter(({ id }) => usedDates.has(id))
        .map(({ id, label }) => ({ id, label })),
      combinations,
    },
  };
}

export function resolveWorkbookSaleHistoryDecision(
  catalog: WorkbookCatalog,
  intent: WorkbookIntent,
  bindings: WorkbookBindings,
  sourceDigest: string,
  decision: WorkbookSaleHistoryDecision,
): WorkbookSaleHistoryProjection {
  if (decision?.strategy === 'rows' && Object.keys(decision).length === 1)
    return { strategy: 'rows' };
  if (
    decision?.strategy !== 'customer-date' ||
    Object.keys(decision).length !== 5 ||
    !Array.isArray(decision.separateBuyerKeys) ||
    decision.separateBuyerKeys.length > MAX_BUYER_EXCEPTIONS
  )
    throw new WorkbookImportDecisionError();
  const pair = describePair(catalog, intent, bindings, sourceDigest);
  const buyer = pair?.buyers.find(({ id }) => id === decision.buyerColumn);
  if (!pair || !buyer || pair.pairId !== decision.pairId)
    throw new WorkbookImportDecisionError();
  const { byDate, separateBuyers } = choiceOptions(
    catalog,
    pair,
    buyer,
    sourceDigest,
  );
  const selected = byDate.find(({ date }) => date.id === decision.dateColumn);
  const exceptions = new Set(decision.separateBuyerKeys);
  if (
    !selected ||
    exceptions.size !== decision.separateBuyerKeys.length ||
    [...exceptions].some((key) => !separateBuyers.has(key))
  )
    throw new WorkbookImportDecisionError();
  const groups = selected.groups.filter(({ key }) => !exceptions.has(key));
  if (!groups.length) throw new WorkbookImportDecisionError();
  return compileProjection(
    sourceDigest,
    pair.history,
    buyer,
    selected.date,
    groups,
  );
}

/** Called after refresh has proved compatibility of the original source
 * selector, columns and canonical mapping. New buyers have no approval. */
export function replayWorkbookSaleHistoryDecision(
  catalog: WorkbookCatalog,
  intent: WorkbookIntent,
  bindings: WorkbookBindings,
  sourceDigest: string,
  {
    buyerColumn,
    dateColumn,
    groupBuyerKeys,
    approvedSourceDigest,
  }: {
    buyerColumn: string;
    dateColumn: string;
    groupBuyerKeys: readonly string[];
    approvedSourceDigest: string;
  },
): WorkbookSaleHistoryProjection {
  const pair = describePair(catalog, intent, bindings, sourceDigest);
  const buyer = pair?.buyers.find(({ id }) => id === buyerColumn);
  const date = pair?.dates.find(({ id }) => id === dateColumn);
  const approved = new Set(groupBuyerKeys);
  if (
    !pair ||
    !buyer ||
    !date ||
    !DIGEST.test(approvedSourceDigest) ||
    !approved.size ||
    approved.size > MAX_BUYER_EXCEPTIONS ||
    approved.size !== groupBuyerKeys.length ||
    [...approved].some((key) => !DIGEST.test(key))
  )
    throw new WorkbookImportDecisionError();
  const groups = candidateGroups(
    catalog,
    pair,
    buyer,
    date,
    approvedSourceDigest,
  ).filter(({ key }) => approved.has(key));
  return compileProjection(sourceDigest, pair.history, buyer, date, groups, [
    ...approved,
  ]);
}

function compileProjection(
  sourceDigest: string,
  history: WorkbookCatalogRegion,
  buyer: WorkbookCatalogColumn,
  date: WorkbookCatalogColumn,
  groups: readonly Group[],
  groupBuyerKeys = [...new Set(groups.map(({ key }) => key))],
): WorkbookSaleHistoryProjection {
  return {
    strategy: 'customer-date',
    sourceDigest,
    source: sourceOf(history),
    table: history.key,
    buyerField: buyer.key,
    dateField: date.key,
    groupBuyerKeys,
    rows: new Map(
      groups.flatMap(({ buyer, date, rows }) =>
        rows.map((row) => [row, { buyer, date, firstRow: rows[0] }]),
      ),
    ),
    preview: summarize(history.rows, groups),
  };
}
