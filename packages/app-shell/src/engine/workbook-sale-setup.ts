import {
  lowerWorkbookBindings,
  resolveVerifiedWorkbookBindings,
  verifiedWorkbookStockColumns,
  WorkbookBindingError,
} from './workbook-binding.ts';
import {
  type WorkbookCatalog,
  WorkbookCatalogError,
  type WorkbookCatalogRegion,
} from './workbook-catalog.ts';
import {
  isWorkbookCurrencyCode,
  salesLinks,
  validateWorkbookBindings,
  validateWorkbookIntent,
  type WorkbookBindings,
  type WorkbookIntent,
  WorkbookIntentError,
  workbookMarkedAmount,
} from './workbook-intent.ts';

export interface WorkbookSaleSetup {
  key: string;
  sourceLabel: string;
  targetLabel: string;
  balances: { key: string; label: string }[];
}

export interface WorkbookSaleSetupSelection {
  key: string;
  onHandColumn: string;
  currency: string;
}

const maxSetupPairs = 8;

function stockBackedIntent(
  catalog: WorkbookCatalog,
  stock: WorkbookCatalogRegion,
  history: WorkbookCatalogRegion,
  prior?: WorkbookIntent,
): WorkbookIntent | undefined {
  const sales = { stockRegion: stock.id, historyRegion: history.id };
  if (
    (prior?.sales &&
      (prior.sales.stockRegion !== stock.id ||
        prior.sales.historyRegion !== history.id)) ||
    (prior?.history && prior.history.region !== history.id)
  )
    return;

  const stockRole = prior?.regions.find(
    ({ region }) => region === stock.id,
  )?.role;
  if (prior && stockRole !== 'primary' && stockRole !== 'reference') return;

  const browseStock = {
    kind: 'browse' as const,
    key: 'browse_opening_stock',
    label: 'Browse stock',
    region: stock.id,
  };
  const tasks = prior?.tasks.filter(
    (task) => task.region !== history.id || task.kind === 'browse',
  );
  const design: WorkbookIntent = prior ?? {
    version: 1,
    goal: 'Browse the source workbook and record new sales.',
    activities: [
      {
        label: 'Match the historical lines to opening stock',
        status: 'observed',
        evidence: [{ region: history.id }, { region: stock.id }],
      },
    ],
    questions: [],
    regions: catalog.regions.map(({ id }) => ({
      region: id,
      role: id === stock.id ? 'primary' : 'reference',
      visibility: 'visible',
    })),
    tasks: [
      browseStock,
      {
        kind: 'browse',
        key: 'browse_sales_history',
        label: 'Browse sales history',
        region: history.id,
      },
    ],
    sales: null,
    history: null,
  };
  return {
    ...design,
    regions: design.regions.map((item) =>
      item.region === history.id ? { ...item, role: 'history' } : item,
    ),
    tasks: tasks?.length ? tasks : prior ? [browseStock] : design.tasks,
    sales,
    history: { region: history.id, kind: 'rows' },
  };
}

function pairKey(history: string, stock: string) {
  return `${history}:${stock}`;
}

function candidates(catalog: WorkbookCatalog, prior?: WorkbookIntent) {
  const linking = new Map<string, number>();
  for (const link of catalog.links) {
    const key = pairKey(link.fromRegion, link.toRegion);
    linking.set(key, (linking.get(key) ?? 0) + 1);
  }
  const regions = new Map(catalog.regions.map((region) => [region.id, region]));
  const pairs = salesLinks(catalog).flatMap((link) => {
    const key = pairKey(link.fromRegion, link.toRegion);
    const history = regions.get(link.fromRegion);
    const stock = regions.get(link.toRegion);
    if (
      !history ||
      !stock ||
      history === stock ||
      history.summaryRows?.length ||
      stock.summaryRows?.length ||
      linking.get(key) !== 1
    )
      return [];
    const identifier = history.columns.find(({ id }) => id === link.fromColumn);
    const lookup = stock.columns.find(({ id }) => id === link.toColumn);
    if (
      !identifier?.complete ||
      !['text', 'integer'].includes(identifier.kind) ||
      workbookMarkedAmount(identifier) ||
      !lookup?.unique ||
      workbookMarkedAmount(lookup)
    )
      return [];
    const intent = stockBackedIntent(catalog, stock, history, prior);
    return intent ? [{ key, history, stock, link, intent }] : [];
  });
  if (pairs.length > maxSetupPairs) return [];

  const choices = pairs.flatMap(({ key, history, stock, link, intent }) => {
    // Keep the lookup and reference columns needed by existing related tasks.
    const related = resolveVerifiedWorkbookBindings(catalog, {
      ...intent,
      sales: null,
    });
    const existingLookup = related?.lookups.find(
      ({ region }) => region === stock.id,
    );
    if (!related || (existingLookup && existingLookup.column !== link.toColumn))
      return [];
    const excluded = new Set([
      link.toColumn,
      ...related.lookups.map(({ column }) => column),
      ...related.links.map(({ fromColumn }) => fromColumn),
    ]);
    const eligible = verifiedWorkbookStockColumns(catalog, stock, excluded);
    const names = new Map<string, number>();
    for (const { label } of eligible)
      names.set(label, (names.get(label) ?? 0) + 1);
    const balances = eligible
      .filter(({ label }) => names.get(label) === 1)
      .map(({ id, label }) => ({ key: id, label }));
    const offered: WorkbookSaleSetup = {
      key,
      sourceLabel: history.label,
      targetLabel: stock.label,
      balances,
    };
    return balances.length ? [{ offered, intent }] : [];
  });

  // Two visually identical pairs cannot be distinguished by workbook names.
  const labels = new Map<string, number>();
  const labelKey = ({ sourceLabel, targetLabel }: WorkbookSaleSetup) =>
    JSON.stringify([sourceLabel, targetLabel]);
  for (const { offered } of choices) {
    const key = labelKey(offered);
    labels.set(key, (labels.get(key) ?? 0) + 1);
  }
  return choices.filter(({ offered }) => labels.get(labelKey(offered)) === 1);
}

/** Discover evidence-backed sales setups before an owner chooses balance and currency. */
export function discoverWorkbookSaleSetups(
  catalog: WorkbookCatalog,
  intent?: WorkbookIntent,
): WorkbookSaleSetup[] {
  try {
    return candidates(catalog, intent).map(({ offered }) => offered);
  } catch (error) {
    if (error instanceof WorkbookCatalogError) return [];
    throw error;
  }
}

/** Re-prove a current setup selection from the original rows and complete binding. */
export function resolveWorkbookSaleSetup(
  catalog: WorkbookCatalog,
  { key, currency, onHandColumn }: WorkbookSaleSetupSelection,
  prior?: WorkbookIntent,
): { intent: WorkbookIntent; bindings: WorkbookBindings } | undefined {
  if (!isWorkbookCurrencyCode(currency)) return;
  try {
    const selected = candidates(catalog, prior).find(
      ({ offered }) =>
        offered.key === key &&
        offered.balances.some((balance) => balance.key === onHandColumn),
    );
    if (!selected) return;
    const intent = validateWorkbookIntent(selected.intent, catalog, {
      requireExplicitReceipt: true,
    });
    const options = { ownerCurrency: currency, onHandColumn };
    const proved = resolveVerifiedWorkbookBindings(catalog, intent, options);
    if (!proved?.sales) return;
    const { unitPrice, total } = proved.sales;
    const converted = new Set([unitPrice, total]);
    // Sales installs currency-aware revenue reports. Keep the other reports,
    // but retire draft reports that would display minor units as raw amounts.
    const reports = intent.reports?.filter(
      ({ region, field, groupBy }) =>
        region !== intent.sales?.historyRegion ||
        !(
          (field && converted.has(field)) ||
          (groupBy && converted.has(groupBy))
        ),
    );
    const setup = reports ? { ...intent, reports } : intent;
    const bindings = validateWorkbookBindings(proved, catalog, setup);
    lowerWorkbookBindings(catalog, setup, bindings, options);
    return { intent: setup, bindings };
  } catch (error) {
    if (
      !(error instanceof WorkbookBindingError) &&
      !(error instanceof WorkbookCatalogError) &&
      !(error instanceof WorkbookIntentError)
    )
      throw error;
  }
}
