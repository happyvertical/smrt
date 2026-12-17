/** Private workbook lineage. Only the version store commits a receipt. */
import { createHash } from 'node:crypto';
import {
  type ImportPlan,
  type PlanField,
  validatePlan,
} from '@happyvertical/smrt-spreadsheets/import';
import { range, type Workbook } from '@happyvertical/spreadsheets';
import type { DatabaseInterface } from '@happyvertical/sql';
import { snake, tableFor } from '../../engine/definition.ts';
import type { RetainedImportPlan } from '../../engine/import-names.ts';
import type { PublishPreview, VersionRecord } from '../../engine/index.ts';
import { canonical } from '../../engine/publish.ts';
import {
  validWorkbookBusinessCatalogPolicy,
  type WorkbookBusinessCatalogPolicy,
} from '../../engine/workbook-business-evidence.ts';
import type {
  WorkbookDesign,
  WorkbookDesignReview,
} from '../../engine/workbook-design.ts';
import type { WorkbookSaleHistoryDecision } from '../../engine/workbook-import-decisions.ts';
import {
  isWorkbookCurrencyCode,
  type WorkbookBindings,
  type WorkbookIntent,
} from '../../engine/workbook-intent.ts';
import type { ProvenWorkbookProposal } from '../../engine/workbook-proposal.ts';
import { AppApprovedImportCollection } from '../objects/AppApprovedImport.ts';
import { AppImportCollection } from '../objects/AppImport.ts';
import type { Principal } from './owner.ts';

const SHA256 = /^[0-9a-f]{64}$/;

export interface ApprovedWorkbookEtl {
  version: 1;
  plan: RetainedImportPlan;
  design: WorkbookDesign;
  source: {
    digest: string;
    catalogDigest: string;
    schemas: Record<string, string>;
    prefixFingerprints: Record<string, { endRow: number; digest: string }>;
    businessSetup?: WorkbookBusinessCatalogPolicy;
  };
  revision: string;
  intent: WorkbookIntent;
  bindings: WorkbookBindings;
  decisions: {
    saleHistory?: WorkbookSaleHistoryDecision;
    groupBuyerKeys?: string[];
    ownerCurrency?: string;
  };
  fingerprint: string;
}

function uniqueHashes(value: unknown): value is string[] {
  return (
    Array.isArray(value) &&
    value.every((key) => typeof key === 'string' && SHA256.test(key)) &&
    new Set(value).size === value.length
  );
}

type UnsignedEtl = Omit<ApprovedWorkbookEtl, 'fingerprint'>;
const etlFingerprint = (value: UnsignedEtl) =>
  createHash('sha256').update(canonical(value)).digest('hex');

/** Seal source evidence and executable selectors together before releasing review. */
export function sealApprovedWorkbookEtl(
  value: UnsignedEtl,
): ApprovedWorkbookEtl {
  return { ...value, fingerprint: etlFingerprint(value) };
}

/** The caller separately enforces receipt ownership and rechecks current workbook evidence. */
export function verifyApprovedWorkbookEtl(
  value: unknown,
): ApprovedWorkbookEtl | undefined {
  if (!value || typeof value !== 'object') return;
  const { fingerprint, ...etl } = value as ApprovedWorkbookEtl;
  try {
    const { plan, source, design, intent, bindings, decisions } = etl;
    if (
      etl.version !== 1 ||
      typeof etl.revision !== 'string' ||
      !etl.revision ||
      !SHA256.test(fingerprint) ||
      etlFingerprint(etl) !== fingerprint ||
      !SHA256.test(source.digest) ||
      !SHA256.test(source.catalogDigest) ||
      (source.businessSetup !== undefined &&
        !validWorkbookBusinessCatalogPolicy(source.businessSetup)) ||
      !intent.sales ||
      !bindings.sales ||
      !design ||
      !decisions ||
      (decisions.ownerCurrency !== undefined &&
        (!isWorkbookCurrencyCode(decisions.ownerCurrency) ||
          decisions.ownerCurrency !== bindings.sales.currency))
    )
      return;
    const { engineNames, ...rawPlan } = plan;
    const checked = validatePlan(rawPlan);
    if (
      !engineNames ||
      canonical(rawPlan) !== canonical(checked) ||
      Object.keys(engineNames.tables).length !== checked.tables.length ||
      Object.keys(engineNames.reports).length !==
        (checked.reports?.length ?? 0) ||
      Object.keys(source.schemas).length !== checked.tables.length ||
      Object.keys(source.prefixFingerprints).length !== checked.tables.length
    )
      return;
    for (const table of checked.tables) {
      const names = engineNames.tables[table.key];
      const prefix = source.prefixFingerprints[table.key];
      if (
        !names?.model ||
        table.fields.some(({ key }) => !names.fields[key]) ||
        !SHA256.test(source.schemas[table.key]) ||
        !SHA256.test(prefix?.digest) ||
        prefix.endRow !== range(table.source.range).end.row
      )
        return;
    }
    const choice = decisions.saleHistory;
    if (
      bindings.history
        ? choice !== undefined
        : choice?.strategy !== 'rows' && choice?.strategy !== 'customer-date'
    )
      return;
    const { groupBuyerKeys } = decisions;
    if (choice?.strategy === 'customer-date') {
      if (
        !SHA256.test(choice.pairId) ||
        !choice.buyerColumn ||
        !choice.dateColumn ||
        !uniqueHashes(choice.separateBuyerKeys) ||
        !uniqueHashes(groupBuyerKeys) ||
        !groupBuyerKeys.length ||
        groupBuyerKeys.some((key) => choice.separateBuyerKeys.includes(key))
      )
        return;
    } else if (groupBuyerKeys !== undefined) return;
    return value as ApprovedWorkbookEtl;
  } catch {
    return;
  }
}

/** A versioned header signature over the selected columns. No cell text leaves this function. */
export function workbookSourceSchemas(
  plan: ImportPlan,
  book: Workbook,
): Record<string, string> {
  return Object.fromEntries(
    plan.tables.map(({ key, source }) => {
      const sheet = book.sheets.find((s) => s.name === source.sheet);
      if (!sheet) throw new Error('A proven workbook sheet is missing');
      const { start, end } = range(source.range);
      const hash = createHash('sha256').update(
        JSON.stringify([1, source.sheet, source.headerRow, start.col, end.col]),
      );
      for (let col = start.col; col <= end.col; col++) {
        const cell = sheet.cells.get(source.headerRow, col);
        hash.update(
          JSON.stringify([cell?.type ?? 'empty', cell?.value ?? null]),
        );
      }
      return [key, hash.digest('hex')];
    }),
  );
}

export interface WorkbookRecipeRef {
  id: 'products.simple' | 'inventory.stock' | 'commerce.sales';
  version: 1;
  models: string[];
  postingModel?: string;
}

interface ImportProofDetail {
  sourceDigest?: string;
  sourceSchemas?: Record<string, string>;
  proof?: { ok?: boolean };
  plan?: RetainedImportPlan;
  proposal?: Partial<ProvenWorkbookProposal>;
  unifiedSalesRequired?: true;
  revision?: string;
  design?: WorkbookDesignReview;
  decisionVersion?: 1;
  businessEvidenceVersion?: 1;
  etl?: ApprovedWorkbookEtl;
  acceptedIntent?: {
    runId: string;
    ownerId: string;
    tenantId: string;
    importId: string;
    revision: string;
    sourceDigest: string;
    catalogDigest: string;
    intent: WorkbookIntent;
  };
}

interface ImportCard {
  id: string;
  revision: number;
  draftVersions: number[];
  model?: string;
  report?: string;
  postingModel?: string;
  experience?: boolean;
}

export interface ImportPublication {
  owner: Principal;
  batchId: string;
  generation: number;
  digest: string;
  engineDigest: string;
  revisions?: Record<string, string>;
  versions: Pick<
    PublishPreview['versions'][number],
    'draftVersion' | 'version'
  >[];
  imports: Map<string, ImportCard[]>;
}

/** Literals, choice values and report filters live in the versioned app definition. */
function fieldMapping(field: PlanField, name: string) {
  return {
    key: field.key,
    type: field.type,
    column: field.column,
    cachedColumn: field.cachedColumn,
    required: field.required,
    reference: field.reference,
    money: field.money,
    calculated: field.calculated !== undefined ? true : undefined,
    engine: { field: name, column: snake(name) },
  };
}

const inconsistent = () =>
  new Error('The workbook mapping no longer matches the reviewed changes.');

function approvedRecipes(
  refs: WorkbookRecipeRef[] | undefined,
  cards: ImportCard[],
): WorkbookRecipeRef[] {
  const models = new Set(cards.map((c) => c.model));
  const postings = new Set(cards.map((c) => c.postingModel));
  return (refs ?? []).flatMap(
    ({ id, version, models: required, postingModel }) => {
      if (
        version !== 1 ||
        !['products.simple', 'inventory.stock', 'commerce.sales'].includes(
          id,
        ) ||
        !required.length ||
        !required.every((name) => models.has(name)) ||
        (id === 'commerce.sales' &&
          (!postingModel || !postings.has(postingModel)))
      )
        return [];
      return [{ id, version, models: required, postingModel }];
    },
  );
}

function approvedSalesProjection(
  review: ProvenWorkbookProposal['review'] | undefined,
  names: NonNullable<RetainedImportPlan['engineNames']>,
  applied: ReadonlyMap<ImportCard, VersionRecord[]>,
  final: VersionRecord,
) {
  const sales = review?.unifiedSales;
  if (review?.projection !== 'unified-sale-v1' || !sales) throw inconsistent();
  const stock = names.tables[review.stock.table];
  const staging = sales.sourceTables.map((key) => names.tables[key]?.model);
  const cards = [...applied.keys()];
  const versionOf = (card: ImportCard | undefined) =>
    card ? applied.get(card)?.at(-1)?.version : undefined;
  const seedOf = (model: string) => {
    const card = cards.find((item) => item.model === model);
    let rows = 0;
    let loadedAt = 0;
    for (const version of (card && applied.get(card)) || []) {
      for (const step of version.migration?.steps ?? []) {
        if (step.op === 'loadRecords' && step.command.model === model) {
          rows += step.command.rows.length;
          loadedAt = version.version;
        }
      }
    }
    return { rows, loadedAt, version: versionOf(card) };
  };
  const sale = seedOf(review.saleModel);
  const line = seedOf(review.lineModel);
  const postingVersion = versionOf(
    cards.find(({ postingModel }) => postingModel === review.saleModel),
  );
  const reportVersion = versionOf(
    cards.find(({ report }) => report === sales.revenueReport),
  );
  const posting = final.definition.salePosting;
  const report = final.definition.reports?.[sales.revenueReport];
  const navigation = final.definition.experience?.navigation ?? [];
  if (
    !stock ||
    !cards.some(({ model }) => model === stock.model) ||
    !cards.some(({ experience }) => experience) ||
    !sales.sourceTables.includes(review.history.table) ||
    staging.some(
      (name) =>
        !name ||
        !cards.some(({ model }) => model === name) ||
        !navigation.some(({ model, internal }) => model === name && internal),
    ) ||
    !navigation.some(
      ({ model, visible }) => model === review.saleModel && visible,
    ) ||
    !navigation.some(
      ({ model, internal }) => model === review.lineModel && internal,
    ) ||
    sale.version === undefined ||
    line.version === undefined ||
    postingVersion === undefined ||
    reportVersion === undefined ||
    !sale.loadedAt ||
    !line.loadedAt ||
    sale.rows !== sales.sales ||
    line.rows !== sales.items ||
    postingVersion <= Math.max(sale.loadedAt, line.loadedAt) ||
    posting?.sale.model !== review.saleModel ||
    posting.line.model !== review.lineModel ||
    posting.stock.model !== stock.model ||
    posting.stock.onHand !== stock.fields[review.stock.onHand] ||
    report?.spec.source !== review.saleModel ||
    !report.spec.measures.some(
      ({ fn, field }) => fn === 'sum' && field === posting.sale.gross,
    )
  )
    throw inconsistent();
  return {
    version: 1,
    grouping: sales.grouping,
    sourceTables: sales.sourceTables,
    sales: sales.sales,
    items: sales.items,
    revenue: review.history.revenue,
    money: review.money,
    engine: {
      sale: { model: review.saleModel, version: sale.version },
      line: { model: review.lineModel, version: line.version },
      posting: { version: postingVersion },
      revenue: { report: sales.revenueReport, version: reportVersion },
    },
  };
}

/** Runs on the exact transaction that points the app to the committed versions. */
export async function saveApprovedImports(
  db: DatabaseInterface,
  publication: ImportPublication,
  draftId: string,
  records: VersionRecord[],
  current: number,
): Promise<void> {
  const { owner, batchId, generation, digest, engineDigest, versions } =
    publication;
  const final = records.at(-1);
  if (
    versions.length !== records.length ||
    final?.version !== current ||
    !versions.every(({ version }, i) => version === records[i].version)
  )
    throw inconsistent();
  const byDraft = new Map(
    versions.map(({ draftVersion }, i) => [draftVersion, records[i]]),
  );
  const imports = await AppImportCollection.create({ db });
  const receipts = await AppApprovedImportCollection.create({ db });
  for (const [id, cards] of publication.imports) {
    const row = await imports.get(id);
    if (
      !row ||
      row.ownerId !== owner.id ||
      row.tenantId !== owner.tenantId ||
      row.draftId !== draftId ||
      row.status !== 'review'
    )
      throw inconsistent();
    const {
      sourceDigest,
      sourceSchemas,
      proof,
      plan,
      proposal,
      unifiedSalesRequired,
      revision,
      design,
      decisionVersion,
      businessEvidenceVersion,
      etl: stagedEtl,
      acceptedIntent,
    } = JSON.parse(row.detail) as ImportProofDetail;
    if (revision !== publication.revisions?.[id] || (revision && !design))
      throw inconsistent();
    // Older waiting imports predate source descriptors and can still publish.
    if (!revision && sourceDigest === undefined && sourceSchemas === undefined)
      continue;
    if (
      !sourceDigest ||
      !SHA256.test(sourceDigest) ||
      !sourceSchemas ||
      !proof?.ok ||
      !plan?.engineNames
    )
      throw inconsistent();
    const etl = verifyApprovedWorkbookEtl(stagedEtl);
    if (
      (decisionVersion === 1 && unifiedSalesRequired && !etl) ||
      (stagedEtl &&
        (!etl ||
          etl.source.digest !== sourceDigest ||
          etl.source.businessSetup?.version !== businessEvidenceVersion ||
          canonical(etl.source.schemas) !== canonical(sourceSchemas) ||
          canonical(etl.plan) !== canonical(plan) ||
          etl.revision !== revision ||
          acceptedIntent?.runId !== row.runId ||
          acceptedIntent.ownerId !== row.ownerId ||
          acceptedIntent.tenantId !== row.tenantId ||
          acceptedIntent.importId !== id ||
          acceptedIntent.revision !== revision ||
          acceptedIntent.sourceDigest !== sourceDigest ||
          acceptedIntent.catalogDigest !== etl.source.catalogDigest ||
          canonical(acceptedIntent.intent) !== canonical(etl.intent)))
    )
      throw inconsistent();
    const { engineNames, ...rawPlan } = plan;
    const checked = validatePlan(rawPlan);
    const applied = new Map(
      cards.map((card) => {
        const committed = [...new Set(card.draftVersions)].map((v) =>
          byDraft.get(v),
        );
        if (!committed.length || committed.some((rec) => !rec))
          throw inconsistent();
        return [card, committed as VersionRecord[]];
      }),
    );
    const tables = checked.tables.flatMap(
      ({ key, source, fields, lookupKey, titleField }) => {
        const names = engineNames.tables[key];
        const card = cards.find((c) => c.model === names?.model);
        if (!names || !card) return [];
        const version = applied.get(card)?.at(-1);
        const name = names.model;
        const model = version?.definition.models[name];
        const schemaDigest = sourceSchemas[key];
        if (!model || !version || !schemaDigest || !SHA256.test(schemaDigest))
          throw inconsistent();
        return [
          {
            key,
            source,
            schemaDigest,
            lookupKey,
            titleField,
            engine: {
              model: name,
              table: tableFor(name, model),
              version: version.version,
            },
            fields: fields.map((field) => {
              const target = names.fields[field.key];
              if (!target || model.fields[target]?.type !== field.type)
                throw inconsistent();
              return fieldMapping(field, target);
            }),
          },
        ];
      },
    );
    const reports = (checked.reports ?? []).flatMap(({ key }) => {
      const name = engineNames.reports[key];
      const card = cards.find((c) => c.report === name);
      if (!name || !card) return [];
      const version = applied.get(card)?.at(-1);
      if (!version?.definition.reports?.[name]) throw inconsistent();
      return [{ key, engine: { report: name, version: version.version } }];
    });
    const experienceCard = cards.find((card) => card.experience);
    const experienceVersion = experienceCard
      ? applied.get(experienceCard)?.at(-1)
      : undefined;
    const experience = experienceVersion?.definition.experience;
    if (experienceCard && (!design || !experience)) throw inconsistent();
    const salesProjection =
      unifiedSalesRequired || proposal?.review?.projection === 'unified-sale-v1'
        ? approvedSalesProjection(proposal?.review, engineNames, applied, final)
        : undefined;
    if (
      etl &&
      (tables.length !== checked.tables.length ||
        reports.length !== (checked.reports?.length ?? 0) ||
        !salesProjection ||
        salesProjection.grouping !==
          (etl.bindings.history
            ? 'receipts'
            : etl.decisions.saleHistory?.strategy) ||
        salesProjection.money.currency !== etl.bindings.sales?.currency ||
        salesProjection.money.scale !== etl.bindings.sales?.scale)
    )
      throw inconsistent();
    // The full batch head remains the publication receipt. Refresh depends only
    // on the latest source card, so changes after that card can be undone independently.
    const sourceVersion = [...applied.values()].reduce(
      (latest, entries) =>
        Math.max(latest, ...entries.map(({ version }) => version)),
      0,
    );
    const mapping = JSON.stringify({
      format: etl ? 2 : 1,
      etl,
      planVersion: checked.version,
      source: { type: 'xlsx', digest: sourceDigest },
      revision,
      design: experienceCard &&
        design && {
          proposal: design.design,
          history: design.history,
          experience: final.definition.experience,
          cardId: experienceCard.id,
          version: experienceVersion?.version,
        },
      tables,
      reports,
      salesProjection,
      recipeRefs: approvedRecipes(proposal?.recipeRefs, cards),
      publication: {
        draftId,
        batchId,
        generation,
        digest,
        engineDigest,
        current,
        ...(sourceVersion !== current ? { sourceVersion } : {}),
        cards: [...applied].map(([card, versions]) => ({
          id: card.id,
          revision: card.revision,
          versions: versions.map((v) => v.version),
        })),
      },
    });
    const existing = await receipts.get(id);
    if (existing) {
      if (
        existing.ownerId !== owner.id ||
        existing.tenantId !== owner.tenantId ||
        existing.mapping !== mapping
      )
        throw inconsistent();
      continue;
    }
    const receipt = await receipts.create({
      id,
      ownerId: owner.id,
      tenantId: owner.tenantId,
      mapping,
    });
    await receipt.save();
  }
}
