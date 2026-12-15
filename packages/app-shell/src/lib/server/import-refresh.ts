import {
  checkPlan,
  DEFAULT_IMPORT_LIMITS,
  planLoad,
  validatePlan,
  WorkBudget,
} from '@happyvertical/smrt-spreadsheets/import';
import { range, type Workbook } from '@happyvertical/spreadsheets';
import type { Row } from '../../engine/data-migrations.ts';
import type { AppDefinition } from '../../engine/definition.ts';
import {
  WORKBOOK_LOOKUP,
  WORKBOOK_ROW,
  WORKBOOK_SOURCE_DIGEST,
} from '../../engine/import-bookkeeping.ts';
import { canonical } from '../../engine/publish.ts';
import { lowerWorkbookBindings } from '../../engine/workbook-binding.ts';
import { projectWorkbookBusinessEvidence } from '../../engine/workbook-business-evidence.ts';
import { buildWorkbookCatalog } from '../../engine/workbook-catalog.ts';
import { prepareWorkbookDesign } from '../../engine/workbook-design.ts';
import { replayWorkbookSaleHistoryDecision } from '../../engine/workbook-import-decisions.ts';
import {
  validateWorkbookBindings,
  validateWorkbookIntent,
} from '../../engine/workbook-intent.ts';
import { composeWorkbookProposal } from '../../engine/workbook-proposal.ts';
import {
  salesTargetSignature,
  type WorkbookSalesAppend,
  workbookCoordinate,
  workbookLinksDigest,
} from '../../engine/workbook-refresh-records.ts';
import {
  type WorkbookSourcePrefixes,
  withWorkbookRefreshEnds,
  workbookRefreshPrefix,
} from '../../engine/workbook-refresh-source.ts';
import {
  type AppApprovedImport,
  AppApprovedImportCollection,
} from '../objects/AppApprovedImport.ts';
import {
  type ApprovedWorkbookEtl,
  verifyApprovedWorkbookEtl,
  workbookSourceSchemas,
} from './approved-import.ts';
import { changesState, serializeWorkbookReview } from './changes.ts';
import { startDraftWith } from './drafts.ts';
import {
  getDraftSlot,
  getHost,
  getLiveStore,
  getShellDb,
  requireLocalProfile,
} from './host.ts';
import { HttpError } from './http.ts';
import { importSettings } from './import-settings.ts';
import { readUpload, readWorkbook } from './import-workflow.ts';
import { type Principal, principalFor, requireOwner, runAs } from './owner.ts';

type SalesMapping = {
  format: 2;
  publication: { current: number; sourceVersion?: number };
  salesProjection: {
    engine: {
      sale: { model: string };
      line: { model: string };
      revenue: { report: string };
    };
    money: { currency: string; scale: number };
  };
  etl: ApprovedWorkbookEtl;
};

export class WorkbookRefreshError extends HttpError {
  constructor(
    status: number,
    readonly reason:
      | 'incompatible'
      | 'late_line'
      | 'source_unavailable'
      | 'changes_waiting',
    message: string,
  ) {
    super(status, message);
  }
}

function compatibleError() {
  return new WorkbookRefreshError(
    409,
    'incompatible',
    'This workbook does not match the approved import. Keep the source headings, currency and existing rows unchanged, then append new sales rows after them. Review and reconfirm other changes through a new import.',
  );
}

function approvedMapping(
  row: AppApprovedImport,
  owner: Principal,
): SalesMapping | undefined {
  if (row.ownerId !== owner.id || row.tenantId !== owner.tenantId) return;
  try {
    const mapping = JSON.parse(row.mapping) as SalesMapping;
    const { current, sourceVersion = current } = mapping.publication;
    if (
      mapping.format === 2 &&
      Number.isSafeInteger(current) &&
      Number.isSafeInteger(sourceVersion) &&
      sourceVersion > 0 &&
      sourceVersion <= current &&
      mapping.salesProjection.engine.sale.model &&
      mapping.salesProjection.engine.line.model &&
      mapping.salesProjection.engine.revenue.report &&
      verifyApprovedWorkbookEtl(mapping.etl)
    )
      return mapping;
  } catch {
    // Malformed and legacy receipts are ineligible.
  }
}

export async function listWorkbookRefreshSources(owner: Principal) {
  await requireOwner(owner);
  await requireLocalProfile('Workbook refresh');
  return runAs(owner, async () => {
    const receipts = await AppApprovedImportCollection.create({
      db: await getShellDb(),
    });
    const rows = await receipts.list({
      where: { ownerId: owner.id, tenantId: owner.tenantId },
      orderBy: 'created_at DESC',
      limit: 100,
    });
    const eligible = rows.flatMap((row) => {
      const mapping = approvedMapping(row, owner);
      return mapping && row.id ? [{ id: row.id, mapping }] : [];
    });
    if (!eligible.length) return [];
    const live = await getHost();
    const versions = await getLiveStore();
    return (
      await Promise.all(
        eligible.map(async ({ id, mapping }) => {
          const original = await versions.get(
            mapping.publication.sourceVersion ?? mapping.publication.current,
          );
          if (
            !original ||
            !sameSalesTarget(mapping, original.definition, live.def)
          )
            return;
          const key = mapping.etl.design.sales?.history.table;
          const history = mapping.etl.plan.tables.find(
            (table) => table.key === key,
          );
          if (!history) return;
          return {
            id,
            label: history.label,
            sheet: history.source.sheet,
          };
        }),
      )
    ).filter((item) => item !== undefined);
  });
}

function sameSalesTarget(
  mapping: SalesMapping,
  original: AppDefinition,
  live: AppDefinition,
) {
  const { engine, money } = mapping.salesProjection;
  const sale = live.salePosting?.sale;
  return (
    sale?.model === engine.sale.model &&
    live.salePosting?.line.model === engine.line.model &&
    original.salePosting?.sale.model === sale.model &&
    original.salePosting?.line.model === engine.line.model &&
    canonical(live.models[sale.model]?.fields[sale.gross]?.money) ===
      canonical(money) &&
    canonical(live.reports?.[engine.revenue.report]?.spec) ===
      canonical(original.reports?.[engine.revenue.report]?.spec) &&
    salesTargetSignature(live) === salesTargetSignature(original)
  );
}

/** Retain the exact approved ETL. The newly lowered plan only proves that
 * the saved bindings still point to the same source coordinates and roles. */
export function prepareWorkbookRefresh(
  mapping: SalesMapping,
  book: Workbook,
  approved: AppDefinition,
  sourceId: string,
  previous: WorkbookSourcePrefixes,
  maxCells: number,
): WorkbookSalesAppend | undefined {
  const { etl, salesProjection } = mapping;
  const { engineNames, ...retained } = etl.plan;
  const selected = etl.design.sales;
  if (!engineNames || !selected) throw compatibleError();
  const plan = validatePlan(retained);
  const priorPlan = withWorkbookRefreshEnds(plan, previous);
  if (
    canonical(workbookRefreshPrefix(priorPlan, book)) !== canonical(previous) ||
    canonical(workbookSourceSchemas(plan, book)) !==
      canonical(etl.source.schemas)
  )
    throw compatibleError();

  let catalogBook = book;
  const businessSetup = etl.source.businessSetup;
  if (businessSetup) {
    const present = book.sheets.filter(({ name }) =>
      businessSetup.sheets.includes(name),
    );
    const projected = projectWorkbookBusinessEvidence(
      book,
      businessSetup.sheets,
    );
    if (projected.excludedSheets.length !== present.length)
      throw compatibleError();
    catalogBook = projected.catalogBook;
  }
  const catalog = buildWorkbookCatalog(catalogBook, maxCells);
  const intent = validateWorkbookIntent(etl.intent, catalog);
  const bindings = validateWorkbookBindings(etl.bindings, catalog, intent);
  const lowered = lowerWorkbookBindings(catalog, intent, bindings, {
    ownerCurrency: etl.decisions.ownerCurrency,
    unifiedSales: true,
  });
  const fresh = prepareWorkbookDesign(lowered.plan, lowered.design, {
    unifiedSales: true,
  });
  if (
    !fresh.proposal ||
    canonical(fresh.design.sales) !== canonical(selected) ||
    canonical(fresh.design.history) !== canonical(etl.design.history) ||
    canonical(fresh.proposal.money) !== canonical(salesProjection.money) ||
    fresh.plan.tables.length !== plan.tables.length
  )
    throw compatibleError();

  const lineKey = selected.history.table;
  const headerKey =
    etl.design.history.kind === 'receipts'
      ? etl.design.history.headers
      : lineKey;
  const nextEnds: WorkbookSourcePrefixes = {};
  for (const table of plan.tables) {
    const candidate = fresh.plan.tables.find(({ key }) => key === table.key);
    const before = previous[table.key];
    const source = candidate?.source;
    if (!source || !before) throw compatibleError();
    const originalBox = range(table.source.range);
    const newBox = range(source.range);
    if (
      source.sheet !== table.source.sheet ||
      source.headerRow !== table.source.headerRow ||
      canonical(source.skipRows) !== canonical(table.source.skipRows) ||
      Boolean(source.distinct) !== Boolean(table.source.distinct) ||
      canonical(newBox.start) !== canonical(originalBox.start) ||
      newBox.end.col !== originalBox.end.col ||
      newBox.end.row < before.endRow ||
      (table.key !== lineKey &&
        table.key !== headerKey &&
        newBox.end.row !== before.endRow)
    )
      throw compatibleError();
    nextEnds[table.key] = { endRow: newBox.end.row, digest: before.digest };
  }
  if (canonical(nextEnds) === canonical(previous)) return;

  const extended = withWorkbookRefreshEnds(plan, nextEnds);
  const budget = new WorkBudget(DEFAULT_IMPORT_LIMITS.maxWork);
  if (!checkPlan(extended, book, undefined, { maxCells }, budget).ok)
    throw compatibleError();
  const stock = extended.tables.find(({ key }) => key === selected.stock.table);
  if (!stock?.lookupKey) throw compatibleError();

  const savedChoice = etl.decisions.saleHistory;
  const saleHistory =
    savedChoice?.strategy === 'customer-date'
      ? replayWorkbookSaleHistoryDecision(
          catalog,
          intent,
          bindings,
          etl.source.digest,
          {
            buyerColumn: savedChoice.buyerColumn,
            dateColumn: savedChoice.dateColumn,
            approvedSourceDigest: etl.source.digest,
            groupBuyerKeys: etl.decisions.groupBuyerKeys ?? [],
          },
        )
      : undefined;
  const occupied = structuredClone(approved);
  delete occupied.models[salesProjection.engine.sale.model];
  delete occupied.models[salesProjection.engine.line.model];
  delete occupied.reports?.[salesProjection.engine.revenue.report];
  const candidate = composeWorkbookProposal(
    fresh.proposal,
    engineNames,
    occupied,
    stock.lookupKey,
    {
      plan: extended,
      design: etl.design,
      sourceDigest: etl.source.digest,
      saleHistory,
    },
  );
  if (
    !candidate.plannedRows ||
    candidate.saleModel !== salesProjection.engine.sale.model ||
    candidate.lineModel !== salesProjection.engine.line.model ||
    !approved.salePosting
  )
    throw compatibleError();
  for (const batch of planLoad(extended, book, {
    limits: { maxCells },
    budget,
  }).batches())
    candidate.observe(batch);

  const projected = candidate.plannedRows();
  const { sale, line } = approved.salePosting;
  const stable = ({ ...row }: Row): Row => ({
    ...row,
    [WORKBOOK_SOURCE_DIGEST]: sourceId,
    [WORKBOOK_LOOKUP]: JSON.stringify([
      sourceId,
      ...JSON.parse(workbookCoordinate(row)),
    ]),
  });
  const originalSales = new Map(
    projected.sales.map((row) => [row[WORKBOOK_LOOKUP], row]),
  );
  const sales = projected.sales.filter(
    (row) => Number(row[WORKBOOK_ROW]) > previous[headerKey].endRow,
  );
  const newSales = new Set(sales.map((row) => row[WORKBOOK_LOOKUP]));
  const previousLinks: [string, string][] = [];
  const items: Row[] = [];
  for (const row of projected.items) {
    const key = row[line.sale];
    const parent = originalSales.get(key);
    if (!parent) throw compatibleError();
    if (Number(row[WORKBOOK_ROW]) <= previous[lineKey].endRow) {
      if (newSales.has(key)) throw compatibleError();
      previousLinks.push([workbookCoordinate(row), workbookCoordinate(parent)]);
      continue;
    }
    if (!newSales.has(key))
      throw new WorkbookRefreshError(
        409,
        'late_line',
        'A new workbook line belongs to a sale already in the app. Review that sale before refreshing.',
      );
    items.push({
      ...stable(row),
      [line.sale]: stable(parent)[WORKBOOK_LOOKUP],
    });
  }
  if (!items.length || !sales.length) throw compatibleError();
  return {
    sourceId,
    sourceDigest: etl.source.digest,
    etlFingerprint: etl.fingerprint,
    targetSignature: salesTargetSignature(approved),
    sourcePrefixes: workbookRefreshPrefix(extended, book),
    previousLinks: workbookLinksDigest(previousLinks),
    sales: sales.map(stable),
    items,
    revenue: sales.reduce((total, row) => total + Number(row[sale.gross]), 0),
  };
}

export async function stageWorkbookRefresh(
  owner: Principal,
  sourceId: string,
  request: Request,
) {
  await requireOwner(owner);
  await requireLocalProfile('Workbook refresh');
  const result = await runAs(owner, async () => {
    const receipts = await AppApprovedImportCollection.create({
      db: await getShellDb(),
    });
    const row = await receipts.get(sourceId);
    const mapping = row && approvedMapping(row, owner);
    if (!mapping)
      throw new WorkbookRefreshError(
        404,
        'source_unavailable',
        'That approved workbook is unavailable.',
      );
    const { maxCells } = await importSettings(owner);
    const bytes = await readUpload(request);
    const book = await readWorkbook(bytes, maxCells);
    return serializeWorkbookReview(owner, async () => {
      await requireOwner(owner);
      const live = await getHost();
      const store = await getLiveStore();
      const sourceVersion =
        mapping.publication.sourceVersion ?? mapping.publication.current;
      const original = await store.get(sourceVersion);
      if (!original || !sameSalesTarget(mapping, original.definition, live.def))
        throw compatibleError();

      // Only migrations on the live ancestry supply a checkpoint. A discarded
      // draft, rolled-back publication or unrelated branch cannot advance it.
      let current = await store.get(live.version);
      let previous = mapping.etl.source.prefixFingerprints;
      let pinned = false;
      while (current && current.version !== sourceVersion) {
        for (const step of current.migration?.steps ?? []) {
          if (
            step.op === 'appendWorkbookSales' &&
            step.seed.sourceId === sourceId &&
            !pinned
          ) {
            if (step.seed.etlFingerprint !== mapping.etl.fingerprint)
              throw compatibleError();
            previous = step.seed.sourcePrefixes;
            pinned = true;
          }
        }
        current =
          current.parent === null ? null : await store.get(current.parent);
      }
      if (!current) throw compatibleError();
      let append: WorkbookSalesAppend | undefined;
      try {
        append = prepareWorkbookRefresh(
          mapping,
          book,
          original.definition,
          sourceId,
          previous,
          maxCells,
        );
      } catch (error) {
        if (error instanceof HttpError) throw error;
        throw compatibleError();
      }
      if (!append) return { status: 'unchanged' } as const;
      if (await getDraftSlot())
        throw new WorkbookRefreshError(
          409,
          'changes_waiting',
          'You have changes waiting. Apply or discard them before refreshing your workbook.',
        );
      const seed = append;
      const draft = await startDraftWith(
        async ({ dir, store: draftStore, live: base }) => {
          const caller = principalFor(owner, base.def);
          const copy = await base.forkDraft(caller, dir, { store: draftStore });
          try {
            await copy.appendWorkbookSales(caller, seed, owner.id);
            return copy;
          } catch (error) {
            await copy.discard();
            throw error;
          }
        },
        'Workbook sales refresh',
        owner.id,
      );
      return {
        status: 'review',
        draftId: draft.id,
        sales: seed.sales.length,
        items: seed.items.length,
        revenue: seed.revenue,
        ...mapping.salesProjection.money,
      } as const;
    });
  });
  if (result.status === 'review') await runAs(owner, () => changesState());
  return result;
}
