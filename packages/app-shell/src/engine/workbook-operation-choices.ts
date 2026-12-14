import {
  lowerWorkbookBindings,
  resolveVerifiedWorkbookBindings,
  WorkbookBindingError,
} from './workbook-binding.ts';
import {
  allocateWorkbookKey,
  type WorkbookCatalog,
  type WorkbookCatalogColumn,
  WorkbookCatalogError,
  type WorkbookCatalogLink,
  type WorkbookCatalogRegion,
} from './workbook-catalog.ts';
import {
  validateWorkbookBindings,
  validateWorkbookIntent,
  type WorkbookIntent,
  WorkbookIntentError,
  workbookMarkedAmount,
} from './workbook-intent.ts';

export interface WorkbookOperationChoice {
  key: string;
  kind: 'sale' | 'related';
  sourceLabel: string;
  targetLabel: string;
  intent: WorkbookIntent;
}

const maxCandidatePairs = 8;
type Source = WorkbookIntent['regions'][number] & {
  evidence: WorkbookCatalogRegion;
  label: string;
};
type Pair = { source: Source; target: Source; links: WorkbookCatalogLink[] };

const pairKey = (from: string, to: string) => `${from}:${to}`;

function referenceColumn(column: WorkbookCatalogColumn | undefined) {
  return (
    column?.complete &&
    !column.uncachedFormulaCount &&
    (column.kind === 'text' || column.kind === 'integer') &&
    !workbookMarkedAmount(column)
  );
}

function possibleTransaction(
  { columns }: WorkbookCatalogRegion,
  reference?: string,
  requireAmountEvidence = true,
): boolean {
  const numbers = columns.filter(
    ({ id, complete, kind }) =>
      id !== reference && complete && (kind === 'integer' || kind === 'number'),
  );
  // Currency marks (even an unidentified symbol) and saved numeric formulas
  // warrant protecting possible transaction history from generic entries.
  return (
    numbers.length >= 2 &&
    numbers.some(
      (column) => column.kind === 'integer' && !workbookMarkedAmount(column),
    ) &&
    (!requireAmountEvidence ||
      numbers.some(
        (column) => workbookMarkedAmount(column) || column.formulaCount,
      ))
  );
}

function acceptedChoice(
  catalog: WorkbookCatalog,
  { source, target }: Pair,
  kind: WorkbookOperationChoice['kind'],
  proposed: WorkbookIntent,
): WorkbookOperationChoice | undefined {
  try {
    const intent = validateWorkbookIntent(proposed, catalog, {
      requireExplicitReceipt: true,
    });
    const binding = resolveVerifiedWorkbookBindings(catalog, intent);
    if (!binding) return;
    const { sales } = binding;
    if (kind === 'sale') {
      if (!sales) return;
      const converted = new Set([sales.unitPrice, sales.total]);
      if (
        intent.reports?.some(
          ({ region, field, groupBy }) =>
            region === source.region &&
            ((field && converted.has(field)) ||
              (groupBy && converted.has(groupBy))),
        )
      )
        return;
    }
    lowerWorkbookBindings(
      catalog,
      intent,
      validateWorkbookBindings(binding, catalog, intent),
    );
    return {
      key: `${kind}:${pairKey(source.region, target.region)}`,
      kind,
      sourceLabel: source.label,
      targetLabel: target.label,
      intent,
    };
  } catch (error) {
    if (
      !(error instanceof WorkbookIntentError) &&
      !(error instanceof WorkbookBindingError) &&
      !(error instanceof WorkbookCatalogError)
    )
      throw error;
  }
}

/** Offer only source-proved operations for the owner to select explicitly. */
export function deriveWorkbookOperationChoices(
  catalog: WorkbookCatalog,
  intent: WorkbookIntent,
): WorkbookOperationChoice[] {
  const sources = new Map<string, Source>();
  const selections = new Map(intent.regions.map((item) => [item.region, item]));
  const columns = new Map<string, WorkbookCatalogColumn>();
  for (const evidence of catalog.regions) {
    const selection = selections.get(evidence.id);
    if (!selection) continue;
    sources.set(evidence.id, {
      ...selection,
      label: selection.label ?? evidence.label,
      evidence,
    });
    for (const column of evidence.columns) columns.set(column.id, column);
  }

  const pairs = new Map<string, Pair>();
  const targetCounts = new Map<string, number>();
  for (const link of catalog.links) {
    const { fromRegion, toRegion, fromColumn, toColumn } = link;
    const source = sources.get(fromRegion);
    const target = sources.get(toRegion);
    if (!source || !target || source === target) continue;
    const key = pairKey(fromRegion, toRegion);
    const pair = pairs.get(key) ?? { source, target, links: [] };
    pair.links.push(link);
    pairs.set(key, pair);
    if (
      referenceColumn(columns.get(fromColumn)) &&
      referenceColumn(columns.get(toColumn))
    ) {
      targetCounts.set(fromColumn, (targetCounts.get(fromColumn) ?? 0) + 1);
    }
  }

  const liveRegions = new Set<string>();
  for (const task of intent.tasks) {
    if (task.kind === 'browse') continue;
    liveRegions.add(task.region);
    if (task.kind === 'related') liveRegions.add(task.parent);
  }
  const transactionRegions = new Set(
    [...sources.values()]
      .filter(({ evidence }) => possibleTransaction(evidence))
      .map(({ region }) => region),
  );
  if (intent.sales) transactionRegions.add(intent.sales.historyRegion);
  if (intent.history?.kind === 'receipts') {
    transactionRegions.add(intent.history.region);
    if (intent.history.headerRegion)
      transactionRegions.add(intent.history.headerRegion);
  }

  const salePairs: Pair[] = [];
  const saleUses = new Map<string, number>();
  for (const pair of pairs.values()) {
    const { source, target, links } = pair;
    if (
      !links.some(
        ({ fromColumn, toColumn }) =>
          referenceColumn(columns.get(fromColumn)) &&
          referenceColumn(columns.get(toColumn)) &&
          // A linked stock-shaped pair may be transactional even when the
          // amounts lack enough evidence to offer stock-backed posting.
          possibleTransaction(source.evidence, fromColumn, false) &&
          target.evidence.columns.some(
            (column) =>
              column.id !== toColumn &&
              column.complete &&
              column.kind === 'integer' &&
              !workbookMarkedAmount(column),
          ),
      )
    )
      continue;
    for (const { region } of [source, target])
      saleUses.set(region, (saleUses.get(region) ?? 0) + 1);
    if (
      !intent.sales &&
      transactionRegions.has(source.region) &&
      !liveRegions.has(source.region) &&
      !liveRegions.has(target.region) &&
      source.role !== 'related' &&
      source.role !== 'reference' &&
      (target.role === 'primary' || target.role === 'reference') &&
      (!intent.history || intent.history.region === source.region)
    )
      salePairs.push(pair);
  }

  const candidates: { kind: WorkbookOperationChoice['kind']; pair: Pair }[] =
    salePairs
      .filter(
        ({ source, target }) =>
          saleUses.get(source.region) === 1 &&
          saleUses.get(target.region) === 1,
      )
      .map((pair) => ({ kind: 'sale', pair }));

  for (const pair of pairs.values()) {
    const { source, target, links } = pair;
    if (
      links.length !== 1 ||
      source.role === 'reference' ||
      target.role === 'history' ||
      source.evidence.summaryRows?.length ||
      target.evidence.summaryRows?.length ||
      transactionRegions.has(source.region) ||
      saleUses.has(source.region) ||
      liveRegions.has(source.region)
    )
      continue;
    const [{ fromColumn, toColumn }] = links;
    const child = columns.get(fromColumn);
    const parent = columns.get(toColumn);
    if (
      !referenceColumn(child) ||
      !referenceColumn(parent) ||
      targetCounts.get(fromColumn) !== 1 ||
      (child?.unique &&
        source.evidence.rows === target.evidence.rows &&
        source.role === 'primary' &&
        target.role === 'primary')
    )
      continue;
    candidates.push({ kind: 'related', pair });
  }
  if (candidates.length > maxCandidatePairs) return [];

  const choices: WorkbookOperationChoice[] = [];
  for (const { kind, pair } of candidates) {
    const { source, target } = pair;
    const regions = intent.regions.map<WorkbookIntent['regions'][number]>(
      (item) =>
        item.region === source.region
          ? { ...item, role: kind === 'sale' ? 'history' : 'related' }
          : item,
    );
    let proposed: WorkbookIntent;
    if (kind === 'sale') {
      proposed = {
        ...intent,
        regions,
        sales: { historyRegion: source.region, stockRegion: target.region },
        history: intent.history ?? { kind: 'rows', region: source.region },
      };
    } else {
      const label = `Add record to ${source.label}`.slice(0, 100);
      proposed = {
        ...intent,
        regions,
        history:
          intent.history?.region === source.region ? null : intent.history,
        tasks: [
          ...intent.tasks,
          {
            kind: 'related',
            key: allocateWorkbookKey(
              label,
              'add_related_record',
              new Set(['record_sale', ...intent.tasks.map(({ key }) => key)]),
            ),
            label,
            region: source.region,
            parent: target.region,
          },
        ],
      };
    }
    const choice = acceptedChoice(catalog, pair, kind, proposed);
    if (choice) choices.push(choice);
  }
  return choices;
}
