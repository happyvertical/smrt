import { createHash, randomUUID } from 'node:crypto';
import { withEmbeddedWriteTransaction } from '@happyvertical/smrt-core';
import { OperationError } from '@happyvertical/smrt-core/operation-surface';
import { withTenant } from '@happyvertical/smrt-tenancy';
import type { DatabaseInterface } from '@happyvertical/sql';
import type { RequestEvent } from '@sveltejs/kit';
import type {
  NativeWorkbookMapping,
  NativeWorkbookPreview,
} from './workbook.js';
import type { WorkbookMappingHint } from './workbook-advisor.js';
import {
  type StoredWorkbook,
  type WorkbookPlan,
  type WorkbookReceipt,
  workbookApplyStore,
} from './workbook-apply-store.js';
import type {
  WorkbookHistoricalSale,
  WorkbookHistoryFilters,
  WorkbookHistoryPeriod,
  WorkbookOwner,
  WorkbookOwnerAccess,
  WorkbookWriteScope,
} from './workbook-apply-types.js';
import {
  conflictingCounterpartyMessage,
  conflictingWorkbookCounterparties,
} from './workbook-counterparty.js';
import { conflictingWorkbookEvidence } from './workbook-import-overlap.js';

const legacyReviewVersion = 1;
const counterpartyReviewVersion = 2;
const uploadLimit = 4;
const uploadLifetimeMs = 20 * 60 * 1000;
// How long a request waits for an apply before the page follows it instead.
// Webviews give up on a silent request after about 60 seconds.
const applyAnswerMs = 5000;
// Rows applied under one savepoint. The SQLite adapter tracks every query of a
// scope until it ends, so one scope for a large workbook costs quadratic time.
const applyBatch = 25;
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const digest = (value: unknown) =>
  createHash('sha256').update(JSON.stringify(value)).digest('hex');

type WorkbookParser = typeof import('./workbook.js');
type Inspection = Awaited<ReturnType<WorkbookParser['inspectNativeWorkbook']>>;
type ScopedRequest = { event: RequestEvent };
type MappingRequest = ScopedRequest & {
  uploadId: string;
  mapping: unknown;
  openingOn?: string | null;
  existingProposalId?: string;
};

export interface SavedWorkbookView {
  proposalId: string;
  digest: string;
  filename: string;
  preview: NativeWorkbookPreview;
  openingOn: string | null;
  salesTotals: WorkbookPlan['salesTotals'];
  receipt: WorkbookReceipt | null;
  canApply: boolean;
  canReconfirm: boolean;
  refreshReason: 'counterparty' | null;
}

interface Upload {
  uploadId: string;
  filename: string;
  bytes: Uint8Array;
  inspection: Inspection;
  tenantId: string;
  actorId: string;
  expires: number;
  draft?: { mapping: NativeWorkbookMapping; openingOn: string | null };
}

async function parseWorkbook<T>(use: (parser: WorkbookParser) => Promise<T>) {
  const parser = await import('./workbook.js');
  try {
    return await use(parser);
  } catch (error) {
    if (error instanceof parser.NativeWorkbookError)
      throw new OperationError('invalid', error.message);
    throw error;
  }
}

function requireSameOrigin(event: RequestEvent) {
  if (
    event.request.method !== 'POST' ||
    event.request.headers.get('origin') !== event.url.origin
  )
    throw new OperationError('forbidden', 'Submit this workbook from the app.');
}

function calendarDay(date: string | null | undefined): string | null {
  if (!date) return null;
  const midnight = new Date(`${date}T00:00:00.000Z`);
  if (
    !/^\d{4}-\d{2}-\d{2}$/.test(date) ||
    !Number.isFinite(midnight.getTime()) ||
    midnight.toISOString().slice(0, 10) !== date
  )
    throw new OperationError('invalid', 'Enter a valid opening stock date.');
  return date;
}

function reviewDigest(plan: WorkbookPlan): string {
  return digest([
    plan.counterpartyReview ?? legacyReviewVersion,
    plan.preview.previewDigest,
    plan.openingOn,
  ]);
}

function unchangedPlan(plan: WorkbookPlan, expected: string): void {
  const { previewDigest, ...facts } = plan.preview;
  if (
    plan.preview.version !== 1 ||
    digest(facts) !== previewDigest ||
    reviewDigest(plan) !== expected
  )
    throw new OperationError('conflict', 'Review this workbook again.');
}

function hasUnspecifiedMappedCounterparties(preview: NativeWorkbookPreview) {
  const sales = preview.mapping.sales;
  const grouping = sales?.transaction;
  const mapped =
    sales?.counterparty !== undefined ||
    (grouping && 'mode' in grouping && grouping.mode === 'buyer-date');
  return mapped && preview.sales.some(({ counterparty }) => !counterparty);
}

// Earlier previews omitted both blank and unreadable mapped names.
function requiresCounterpartyReview(plan: WorkbookPlan) {
  return (
    plan.counterpartyReview !== counterpartyReviewVersion &&
    hasUnspecifiedMappedCounterparties(plan.preview)
  );
}

function requireReviewedCounterparties(plan: WorkbookPlan) {
  if (requiresCounterpartyReview(plan))
    throw new OperationError(
      'conflict',
      'Upload and preview the original workbook again to verify blank counterparty cells before applying.',
    );
}

const required = (plan: WorkbookPlan) => ({
  opening: plan.preview.opening.length > 0,
  history: plan.preview.sales.length > 0,
});

function isAuthorityUnavailable(error: unknown) {
  return (
    error instanceof OperationError &&
    ['conflict', 'forbidden', 'not_found'].includes(error.code)
  );
}

function fromOperation(result: Record<string, unknown>, key: string) {
  const value = result[key];
  if (typeof value !== 'string' || !value)
    throw new OperationError(
      'unavailable',
      'A package returned an incomplete workbook receipt.',
    );
  return value;
}

function transactionGroups(plan: WorkbookPlan) {
  const groups = new Map<string, WorkbookHistoricalSale>();
  const hasSourceTotal = !!plan.preview.mapping.sales?.lineTotal;
  for (const row of plan.preview.sales) {
    let group = groups.get(row.transactionKey);
    if (!group) {
      group = {
        sourceId: plan.preview.sourceKey,
        groupKey: row.transactionKey,
        soldOn: row.date,
        currency: row.currency,
        ...(row.sourceReference ? { reference: row.sourceReference } : {}),
        lines: [],
      };
      groups.set(row.transactionKey, group);
    }
    if (
      conflictingWorkbookCounterparties(
        plan.preview.mapping.sales,
        group.counterparty,
        row.counterparty,
      )
    )
      throw new OperationError(
        'invalid',
        `${conflictingCounterpartyMessage} (Row ${row.row}.)`,
      );
    if (!group.counterparty && row.counterparty)
      group.counterparty = row.counterparty;
    group.lines.push({
      rowKey: row.sourceRowId,
      description: row.product,
      quantity: String(row.quantity),
      unit: row.unit,
      amountMinor: row.amountMinor,
      amountBasis: hasSourceTotal ? 'source' : 'quantity-times-unit-price',
      unitPriceMinor: row.unitPriceMinor,
    });
  }
  return groups;
}

type CatalogMatch = Awaited<ReturnType<WorkbookWriteScope['resolveProduct']>>;
type CatalogMatches = ReadonlyMap<string, CatalogMatch>;
type PriorWorkbookCatalog = {
  byCode: Map<string, { productId: string; skuId: string }[]>;
  unitsBySku: Map<string, Set<string>>;
};

export interface WorkbookImportRun {
  proposalId: string;
  state: 'running' | 'done' | 'failed';
  /** Steps of the apply finished and expected; 0 until the plan is read. */
  done: number;
  total: number;
  /** A failed run, worded as the direct apply would have answered. */
  failure?: { status: number; message: string; recovery?: string };
}

interface Run extends WorkbookImportRun {
  cookie: string | null;
  digest: string;
  /** Holding-page sentence in the person's language, with `{percent}`. */
  waiting: string;
  cause?: unknown;
}

type Progress = Pick<WorkbookImportRun, 'done' | 'total'>;

const percent = ({ done, total }: Progress) =>
  total ? Math.min(99, Math.floor((done * 100) / total)) : 0;

const escaped = (text: string) =>
  text.replace(/[&<>"]/g, (char) => `&#${char.charCodeAt(0)};`);

/** Visit items in order, each batch with write access scoped to its savepoint. */
type Batched = <T>(
  items: Iterable<T>,
  use: (item: T, scope: WorkbookWriteScope) => Promise<void>,
) => Promise<void>;

function batched(
  tx: DatabaseInterface,
  authority: (savepoint: DatabaseInterface) => Promise<WorkbookWriteScope>,
  progress?: Progress,
): Batched {
  return async (items, use) => {
    const all = [...items];
    for (let start = 0; start < all.length; start += applyBatch) {
      const run = async (savepoint: DatabaseInterface) => {
        const scope = await authority(savepoint);
        for (const item of all.slice(start, start + applyBatch)) {
          await use(item, scope);
          if (progress) progress.done++;
        }
      };
      await (tx.transaction ? tx.transaction(run) : run(tx));
    }
  };
}

async function matchWorkbookSkus(plan: WorkbookPlan, batches: Batched) {
  const rows = new Map<string, { product: string; unit: string }>();
  for (const { sku, product, unit } of [
    ...plan.preview.opening,
    ...plan.preview.sales,
  ]) {
    if (sku && !rows.has(sku)) rows.set(sku, { product, unit });
  }
  const matches = new Map<string, CatalogMatch>();
  await batches(rows, async ([sku, { product, unit }], scope) => {
    matches.set(sku, await scope.resolveProduct({ sku, product, unit }));
  });
  return matches;
}

async function applyPlan(
  plan: WorkbookPlan,
  batches: Batched,
  matchedSkus: CatalogMatches,
  priorSkus: PriorWorkbookCatalog,
): Promise<WorkbookReceipt> {
  const { preview } = plan;
  const groups = transactionGroups(plan);
  const products = new Map<string, WorkbookReceipt['products'][number]>();
  const locations = new Map<string, string>();
  const openings: WorkbookReceipt['openings'] = [];
  const sales: WorkbookReceipt['sales'] = [];
  const firstRows = new Map<
    string,
    NativeWorkbookPreview['opening' | 'sales'][number]
  >();
  for (const row of [...preview.opening, ...preview.sales])
    if (!firstRows.has(row.productKey)) firstRows.set(row.productKey, row);
  await batches(firstRows.values(), async (row, scope) => {
    const existing = row.sku ? matchedSkus.get(row.sku) : undefined;
    const prior = row.sku ? priorSkus.byCode.get(row.sku) : undefined;
    if (
      prior?.some(
        ({ productId, skuId }) =>
          productId !== existing?.productId || skuId !== existing?.skuId,
      )
    )
      throw new OperationError(
        'conflict',
        `SKU ${row.sku} no longer matches the catalog identity from an earlier workbook. Reconcile the catalog before applying.`,
      );
    const units = existing && priorSkus.unitsBySku.get(existing.skuId);
    if (units && (units.size !== 1 || !units.has(row.unit)))
      throw new OperationError(
        'conflict',
        `The mapped unit for SKU ${row.sku} differs from earlier workbook evidence. Reconcile the units before applying.`,
      );
    if (existing) {
      products.set(row.productKey, { key: row.productKey, ...existing });
      return;
    }
    const product = await scope.invoke('product', {
      operationId: digest([
        'workbook-product-v1',
        preview.sourceKey,
        row.productKey,
      ]),
      name: row.product,
      ...(row.sku ? { skuCode: row.sku } : {}),
    });
    const receipt = {
      key: row.productKey,
      productId: fromOperation(product, 'productId'),
      skuId: fromOperation(product, 'skuId'),
      skuCode: fromOperation(product, 'skuCode'),
    };
    // A setup operation may return an old receipt. Bind only to a live catalog identity.
    const resolved = await scope.resolveProduct({
      ...row,
      sku: receipt.skuCode,
    });
    if (
      resolved?.productId !== receipt.productId ||
      resolved.skuId !== receipt.skuId
    )
      throw new OperationError(
        'conflict',
        `SKU ${receipt.skuCode} could not be linked to its current catalog item. Reconcile the catalog before applying.`,
      );
    products.set(row.productKey, receipt);
  });
  await batches(preview.opening, async (row, scope) => {
    let locationId = locations.get(row.location);
    if (!locationId) {
      const location = await scope.invoke('location', {
        operationId: digest([
          'workbook-location-v1',
          preview.sourceKey,
          row.location,
        ]),
        name: row.location,
        mode: 'named',
      });
      locationId = fromOperation(location, 'id');
      locations.set(row.location, locationId);
    }
    if (row.quantity === 0) return;
    const product = products.get(row.productKey);
    if (!product) throw new Error('Workbook product could not be resolved.');
    const result = await scope.invoke('opening', {
      operationId: row.sourceRowId,
      skuId: product.skuId,
      locationId,
      qty: row.quantity,
      effectiveAt: `${row.effectiveDate ?? plan.openingOn}T00:00:00.000Z`,
      reasonCode: 'opening-balance',
      sourceType: 'WorkbookOpening',
      sourceId: row.sourceRowId,
      note: 'Workbook opening balance',
    });
    openings.push({
      sourceRowId: row.sourceRowId,
      movementId: fromOperation(result, 'movementId'),
      effectiveAt: fromOperation(result, 'effectiveAt'),
    });
  });
  const salesByRow = new Map(
    preview.sales.map((evidence) => [evidence.sourceRowId, evidence]),
  );
  await batches(groups.values(), async (group, scope) => {
    const lines = group.lines.map((line) => {
      const evidence = salesByRow.get(line.rowKey);
      const product = evidence && products.get(evidence.productKey);
      if (!product)
        throw new Error('Workbook historical SKU could not be resolved.');
      return { ...line, skuId: product.skuId };
    });
    const result = await scope.recordHistory({ ...group, lines });
    const { id, groupKey, currency, amountMinor, rowCount } = result;
    sales.push({ id, groupKey, currency, amountMinor, rowCount });
  });
  return {
    appliedAt: new Date().toISOString(),
    products: [...products.values()],
    openings,
    sales,
  };
}

function encodeCursor(cursor: { createdAt: string; id: string }) {
  return Buffer.from(JSON.stringify(cursor)).toString('base64url');
}

function decodeCursor(value: string) {
  try {
    const parsed = JSON.parse(Buffer.from(value, 'base64url').toString());
    if (typeof parsed?.createdAt === 'string' && typeof parsed.id === 'string')
      return { createdAt: parsed.createdAt, id: parsed.id };
  } catch {}
  throw new OperationError('invalid', 'Open the saved imports list again.');
}

export function createWorkbookApply(
  access: WorkbookOwnerAccess,
  setupCompleted: (
    owner: WorkbookOwner,
    tx: DatabaseInterface,
  ) => Promise<boolean>,
  /** Which columns look like stock or sales. A suggestion the person reviews. */
  suggest?: (
    inspection: Upload['inspection'],
  ) => Promise<readonly WorkbookMappingHint[]>,
) {
  const uploads = new Map<string, Upload>();
  const runs = new Map<string, Run>();
  const store = (owner: WorkbookOwner, db = owner.database) =>
    workbookApplyStore(db, owner.tenantId, owner.actorId);

  async function publicUpload(owner: WorkbookOwner, upload: Upload) {
    const { uploadId, filename, inspection, draft } = upload;
    const applied = await store(owner).appliedByContent(
      inspection.sourceDigest,
    );
    const priorAppliedProposalId =
      applied && (await availableApplied(owner, applied))
        ? applied.proposalId
        : undefined;
    return { uploadId, filename, inspection, draft, priorAppliedProposalId };
  }

  async function availableApplied(owner: WorkbookOwner, entry: StoredWorkbook) {
    try {
      unchangedPlan(entry.plan, entry.digest);
      await owner.authority(owner.database, required(entry.plan));
      return true;
    } catch (error) {
      if (!isAuthorityUnavailable(error)) throw error;
      return false;
    }
  }

  function readUpload(
    owner: Pick<WorkbookOwner, 'tenantId' | 'actorId'>,
    id: string,
  ) {
    const upload = uploads.get(id);
    if (!upload) return null;
    if (upload.expires <= Date.now()) {
      uploads.delete(id);
      return null;
    }
    return upload.tenantId === owner.tenantId &&
      upload.actorId === owner.actorId
      ? upload
      : null;
  }

  async function mappingPlan(
    owner: WorkbookOwner,
    request: MappingRequest,
  ): Promise<{ plan: WorkbookPlan; replay?: StoredWorkbook }> {
    const upload = readUpload(owner, request.uploadId);
    if (!upload)
      throw new OperationError(
        'not_found',
        'Upload the workbook again to review its mapping.',
      );
    const earlier = request.existingProposalId
      ? await store(owner).get(request.existingProposalId)
      : null;
    if (request.existingProposalId && !earlier)
      throw new OperationError(
        'not_found',
        'Saved workbook review unavailable.',
      );
    const sourceDigest = upload.inspection.sourceDigest;
    const sourceKey = earlier?.plan.preview.sourceKey ?? sourceDigest;
    const openingOn = calendarDay(request.openingOn);
    const applied = await store(owner).appliedByContent(sourceDigest);
    if (
      applied?.plan.preview.sourceKey === sourceKey &&
      applied.plan.preview.sourceDigest === sourceDigest &&
      applied.plan.openingOn === openingOn
    ) {
      const mapping = await parseWorkbook(async (parser) =>
        parser.normalizeNativeWorkbookMapping(request.mapping),
      );
      if (
        digest(mapping) === digest(applied.plan.preview.mapping) &&
        (await availableApplied(owner, applied))
      )
        return { plan: applied.plan, replay: applied };
    }
    const preview = await parseWorkbook((parser) =>
      parser.previewNativeWorkbook(upload.bytes, request.mapping, sourceKey),
    );
    if (
      preview.sourceDigest !== upload.inspection.sourceDigest ||
      (!preview.opening.length && !preview.sales.length)
    )
      throw new OperationError(
        'invalid',
        'Review a workbook with at least one accepted data row.',
      );
    if (preview.opening.some((row) => !row.effectiveDate && !openingOn))
      throw new OperationError(
        'invalid',
        'Confirm an opening stock effective date.',
      );
    const names = new Set(preview.opening.map(({ location }) => location));
    if (
      [...names].some((name) => name.length > 80) ||
      [...preview.opening, ...preview.sales].some(
        ({ product, sku }) => product.length > 120 || (sku?.length ?? 0) > 80,
      )
    )
      throw new OperationError(
        'invalid',
        'Use a shorter product, SKU, or stock location name.',
      );
    const totals = new Map<string, number>();
    for (const row of preview.sales) {
      const total = (totals.get(row.currency) ?? 0) + row.amountMinor;
      if (!Number.isSafeInteger(total))
        throw new OperationError(
          'invalid',
          'Workbook sales total is outside the supported range.',
        );
      totals.set(row.currency, total);
    }
    return {
      plan: {
        preview,
        ...(hasUnspecifiedMappedCounterparties(preview)
          ? { counterpartyReview: counterpartyReviewVersion }
          : {}),
        filename: upload.filename,
        openingOn,
        salesTotals: [...totals].map(([currency, amountMinor]) => ({
          currency,
          amountMinor,
        })),
      },
    };
  }

  async function requireCompletedSetup(
    owner: WorkbookOwner,
    tx: DatabaseInterface,
  ) {
    if (!(await setupCompleted(owner, tx)))
      throw new OperationError(
        'conflict',
        'Finish app setup before applying the saved workbook.',
      );
  }

  function compatibleReview(entry: StoredWorkbook, scope: WorkbookWriteScope) {
    return entry.plan.contractFingerprint
      ? entry.plan.contractFingerprint === scope.contractFingerprint
      : entry.authority === scope.previousFingerprint;
  }

  async function savedView(
    owner: WorkbookOwner,
    entry: StoredWorkbook,
    superseded = false,
  ): Promise<SavedWorkbookView> {
    const pending = !entry.receipt && !superseded;
    const refreshReason =
      pending && requiresCounterpartyReview(entry.plan) ? 'counterparty' : null;
    let canApply = false;
    let canReconfirm = false;
    if (pending && !refreshReason) {
      try {
        const scope = await owner.authority(
          owner.database,
          required(entry.plan),
        );
        canApply = entry.authority === scope.fingerprint;
        canReconfirm = !canApply && compatibleReview(entry, scope);
      } catch (error) {
        if (!isAuthorityUnavailable(error)) throw error;
      }
    }
    return {
      proposalId: entry.proposalId,
      digest: entry.digest,
      preview: entry.plan.preview,
      filename: entry.plan.filename,
      openingOn: entry.plan.openingOn,
      salesTotals: entry.plan.salesTotals,
      receipt: entry.receipt,
      canApply,
      canReconfirm,
      refreshReason,
    };
  }

  function sameAppliedReview(plan: WorkbookPlan, applied: StoredWorkbook) {
    const retainedVersion =
      applied.plan.counterpartyReview ?? legacyReviewVersion;
    const retainedReviewDigest = (previewDigest: string) =>
      digest([retainedVersion, previewDigest, plan.openingOn]);
    if (retainedReviewDigest(plan.preview.previewDigest) === applied.digest)
      return true;
    const { previewDigest: _currentDigest, ...facts } = plan.preview;
    const retained = applied.plan.preview;
    if (
      facts.sourceKey !== retained.sourceKey ||
      facts.sourceDigest !== retained.sourceDigest ||
      retained.sales.some(({ sourceLineIdentity }) => !!sourceLineIdentity) ||
      !facts.sales.some(({ sourceLineIdentity }) => !!sourceLineIdentity)
    )
      return false;
    // Old receipts predate the derived, source-independent line hashes.
    // Recover only their exact digest from the same bytes and saved mapping.
    const previousFacts = {
      ...facts,
      sales: facts.sales.map(
        ({ sourceLineIdentity: _lineIdentity, ...row }) => row,
      ),
    };
    return (
      digest(previousFacts) === retained.previewDigest &&
      retainedReviewDigest(retained.previewDigest) === applied.digest
    );
  }

  /** A conflict whose owned, already applied receipt the caller can reopen. */
  const recoverableConflict = (message: string, proposalId: string) =>
    Object.assign(new OperationError('conflict', message), { proposalId });

  const crossOwnerConflict = () =>
    new OperationError(
      'conflict',
      'This workbook cannot be imported automatically. Reconcile the source before trying again.',
    );

  async function checkDistinctEvidence(
    repository: ReturnType<typeof store>,
    plan: WorkbookPlan,
    matchedSkus?: CatalogMatches,
  ) {
    const resolvedIds = new Set<string>();
    for (const match of matchedSkus?.values() ?? []) {
      if (match) resolvedIds.add(match.skuId);
    }
    const priorSkus: PriorWorkbookCatalog = {
      byCode: new Map(),
      unitsBySku: new Map(),
    };
    const lineIdentities = new Set<string>();
    for (const { sourceLineIdentity } of plan.preview.sales) {
      if (!sourceLineIdentity) continue;
      if (lineIdentities.has(sourceLineIdentity))
        throw new OperationError(
          'conflict',
          'This workbook review repeats a historical line ID. Upload and preview it again with unique line IDs.',
        );
      lineIdentities.add(sourceLineIdentity);
    }
    for await (const applied of repository.appliedEvidence(
      !!matchedSkus?.size,
    )) {
      const overlap = conflictingWorkbookEvidence(
        plan.preview,
        applied.preview,
      );
      if (overlap) {
        if (!applied.owned) throw crossOwnerConflict();
        const role =
          overlap === 'opening' ? 'opening stock' : 'historical sales';
        throw recoverableConflict(
          `This workbook may repeat applied ${role}. Open the prior import receipt and reconcile the source before importing.`,
          applied.proposalId,
        );
      }
      if (applied.receipt) {
        const units = new Map(
          [...applied.preview.opening, ...applied.preview.sales].map(
            ({ productKey, unit }) => [productKey, unit],
          ),
        );
        for (const { key, productId, skuId, skuCode } of applied.receipt
          .products) {
          if (matchedSkus?.has(skuCode)) {
            const matches = priorSkus.byCode.get(skuCode) ?? [];
            matches.push({ productId, skuId });
            priorSkus.byCode.set(skuCode, matches);
          }
          if (resolvedIds.has(skuId)) {
            const unit = units.get(key);
            if (!unit) continue;
            const skuUnits =
              priorSkus.unitsBySku.get(skuId) ?? new Set<string>();
            skuUnits.add(unit);
            priorSkus.unitsBySku.set(skuId, skuUnits);
          }
        }
      }
    }
    return priorSkus;
  }

  async function savedExact(
    owner: WorkbookOwner,
    entry: StoredWorkbook,
    matches: Awaited<ReturnType<ReturnType<typeof store>['appliedFor']>>,
  ) {
    const [match] = matches;
    if (!match) return null;
    if (matches.some(({ owned }) => !owned)) throw crossOwnerConflict();
    if (matches.length !== 1 || !sameAppliedReview(entry.plan, match))
      throw recoverableConflict(
        'This workbook source was already applied with a different review. Open its saved receipt to reconcile the change before importing.',
        match.proposalId,
      );
    return savedView(owner, match);
  }

  // Runs are matched by the whole cookie header, without a database read: an
  // apply holds the only connection, so any read would wait for it to end.
  function ownRun(event: RequestEvent, proposalId: string) {
    const run = runs.get(proposalId);
    return run?.cookie && run.cookie === event.request.headers.get('cookie')
      ? run
      : null;
  }

  const runView = ({
    cookie: _cookie,
    digest: _digest,
    waiting: _waiting,
    cause: _cause,
    ...run
  }: Run): WorkbookImportRun => run;

  const service = {
    /** Internal composition proposal evidence. The caller supplies an already
     * authorized owner identity; no workbook bytes or cross-owner upload lookup. */
    compositionSource(
      owner: Pick<WorkbookOwner, 'tenantId' | 'actorId'>,
      uploadId: string,
    ) {
      const upload = readUpload(owner, uploadId);
      if (!upload) return null;
      return {
        inspection: structuredClone(upload.inspection),
        draftDigest: digest(upload.draft ?? null),
      };
    },
    async inspect({
      event,
      bytes,
      filename,
    }: ScopedRequest & { bytes: Uint8Array; filename: string }) {
      requireSameOrigin(event);
      const owner = await access(event);
      const clean = filename.trim();
      if (!clean || clean.length > 160 || /[\p{Cc}/\\]/u.test(clean))
        throw new OperationError(
          'invalid',
          'Choose a workbook with a valid file name.',
        );
      const { inspection, copy } = await parseWorkbook(async (parser) => {
        if (
          !bytes.byteLength ||
          bytes.byteLength > parser.NATIVE_WORKBOOK_MAX_BYTES
        )
          throw new OperationError('invalid', parser.NATIVE_WORKBOOK_TOO_LARGE);
        const copy = new Uint8Array(bytes);
        return { copy, inspection: await parser.inspectNativeWorkbook(copy) };
      });
      while (uploads.size >= uploadLimit) {
        const oldest = uploads.keys().next();
        if (oldest.done) break;
        uploads.delete(oldest.value);
      }
      const upload = {
        uploadId: randomUUID(),
        filename: clean,
        bytes: copy,
        inspection,
        tenantId: owner.tenantId,
        actorId: owner.actorId,
        expires: Date.now() + uploadLifetimeMs,
      };
      uploads.set(upload.uploadId, upload);
      return publicUpload(owner, upload);
    },
    async loadUpload({
      event,
      uploadId,
    }: ScopedRequest & { uploadId: string }) {
      const owner = await access(event);
      const upload = readUpload(owner, uploadId);
      if (!upload) return null;
      return {
        ...(await publicUpload(owner, upload)),
        mappingHints: (await suggest?.(upload.inspection)) ?? [],
      };
    },
    async buyers({
      event,
      uploadId,
      ...selection
    }: ScopedRequest & {
      uploadId: string;
      sheet: string;
      headerRow: number;
      lastRow?: number;
      column: number;
    }) {
      const owner = await access(event);
      const upload = readUpload(owner, uploadId);
      if (!upload)
        throw new OperationError(
          'not_found',
          'Upload the workbook again to inspect its buyers.',
        );
      return parseWorkbook((parser) =>
        parser.listNativeWorkbookBuyers(upload.bytes, selection),
      );
    },
    async preview(request: MappingRequest) {
      requireSameOrigin(request.event);
      const owner = await access(request.event);
      const { plan, replay } = await mappingPlan(owner, request);
      const upload = readUpload(owner, request.uploadId);
      if (upload)
        upload.draft = {
          mapping: plan.preview.mapping,
          openingOn: plan.openingOn,
        };
      if (replay) return { ...plan, digest: replay.digest, canSave: true };
      let canSave = false;
      try {
        await owner.authority(owner.database, required(plan));
        canSave = true;
      } catch (error) {
        if (!isAuthorityUnavailable(error)) throw error;
      }
      if (canSave) {
        const repository = store(owner);
        const applied = await repository.appliedFor(plan);
        if (applied.some(({ owned }) => !owned)) throw crossOwnerConflict();
        if (applied.length) {
          if (applied.length !== 1 || !sameAppliedReview(plan, applied[0]))
            throw recoverableConflict(
              'This workbook source was already applied. Open its saved receipt to reconcile changes.',
              applied[0].proposalId,
            );
        } else {
          await checkDistinctEvidence(repository, plan);
        }
      }
      return { ...plan, digest: reviewDigest(plan), canSave };
    },
    async save(request: MappingRequest & { digest: string }) {
      requireSameOrigin(request.event);
      const owner = await access(request.event);
      const { plan, replay } = await mappingPlan(owner, request);
      unchangedPlan(plan, request.digest);
      if (replay) return savedView(owner, replay);
      const entry = await withEmbeddedWriteTransaction(
        owner.database,
        true,
        async (tx) => {
          const authority = await owner.authority(tx, required(plan));
          const repository = store(owner, tx);
          const checked: StoredWorkbook = {
            proposalId: randomUUID(),
            digest: request.digest,
            authority: authority.fingerprint,
            plan: {
              ...plan,
              contractFingerprint: authority.contractFingerprint,
            },
            receipt: null,
          };
          const existing = await savedExact(
            owner,
            checked,
            await repository.appliedFor(plan),
          );
          if (existing) return existing;
          await checkDistinctEvidence(repository, plan);
          await repository.save(checked);
          return checked;
        },
      );
      return 'plan' in entry ? savedView(owner, entry) : entry;
    },
    async load({ event, proposalId }: ScopedRequest & { proposalId: string }) {
      const owner = await access(event);
      const repository = store(owner);
      const entry = uuid.test(proposalId)
        ? await repository.get(proposalId)
        : null;
      if (!entry) return null;
      if (entry.receipt) return savedView(owner, entry);
      const applied = await repository.appliedByContent(
        entry.plan.preview.sourceDigest,
      );
      try {
        if (applied) {
          unchangedPlan(entry.plan, entry.digest);
          // Verify the stored review and the current authority before sharing the receipt.
          if (
            applied.plan.preview.sourceKey === entry.plan.preview.sourceKey &&
            sameAppliedReview(entry.plan, applied) &&
            (await availableApplied(owner, applied))
          )
            return savedView(owner, applied);
          return savedView(owner, entry, true);
        }
        await owner.authority(owner.database, required(entry.plan));
        await checkDistinctEvidence(repository, entry.plan);
      } catch (error) {
        if (!isAuthorityUnavailable(error)) throw error;
        return savedView(owner, entry, true);
      }
      return savedView(owner, entry);
    },
    async reconfirm({
      event,
      proposalId,
      digest: expected,
    }: ScopedRequest & { proposalId: string; digest: string }) {
      requireSameOrigin(event);
      const owner = await access(event);
      const revised = await withEmbeddedWriteTransaction(
        owner.database,
        true,
        async (tx) => {
          await requireCompletedSetup(owner, tx);
          const repository = store(owner, tx);
          const entry = uuid.test(proposalId)
            ? await repository.get(proposalId)
            : null;
          if (!entry)
            throw new OperationError(
              'not_found',
              'Saved workbook review unavailable.',
            );
          if (entry.digest !== expected)
            throw new OperationError('conflict', 'Review this workbook again.');
          unchangedPlan(entry.plan, expected);
          const authority = await owner.authority(tx, required(entry.plan));
          if (
            entry.authority !== authority.fingerprint &&
            !compatibleReview(entry, authority)
          )
            throw new OperationError(
              'conflict',
              'The installed workbook operations changed. Review a new upload.',
            );
          const applied = await repository.appliedFor(entry.plan);
          if (applied.some(({ owned }) => !owned)) throw crossOwnerConflict();
          const [receipt] = applied;
          if (receipt) {
            if (
              applied.length === 1 &&
              receipt.owned &&
              receipt.digest === entry.digest &&
              receipt.authority === authority.fingerprint
            )
              return receipt;
            throw new OperationError(
              'conflict',
              'Open the saved receipt for this applied workbook.',
            );
          }
          requireReviewedCounterparties(entry.plan);
          await checkDistinctEvidence(repository, entry.plan);
          if (entry.authority === authority.fingerprint) return entry;
          const pending = await repository.pending(
            entry.digest,
            authority.fingerprint,
          );
          if (pending) return pending;
          const replacement: StoredWorkbook = {
            ...entry,
            proposalId: randomUUID(),
            authority: authority.fingerprint,
            plan: {
              ...entry.plan,
              contractFingerprint: authority.contractFingerprint,
            },
          };
          await repository.save(replacement);
          return replacement;
        },
      );
      return savedView(owner, revised);
    },
    /** Saved imports newest first; `before` continues from a prior page's `next`. */
    async list({ event, before }: ScopedRequest & { before?: string }) {
      const owner = await access(event);
      const { entries, next } = await store(owner).list(
        before ? decodeCursor(before) : undefined,
      );
      return {
        entries: entries.map(({ proposalId, filename, applied }) => ({
          proposalId,
          filename,
          receipt: applied,
        })),
        next: next ? encodeCursor(next) : null,
      };
    },
    async historyList({
      event,
      ...filters
    }: ScopedRequest & WorkbookHistoryFilters) {
      const owner = await access(event);
      const history = await owner.history();
      return withTenant(
        { tenantId: owner.tenantId, userId: owner.actorId },
        () => history.list(filters),
      );
    },
    async historyGet({ event, id }: ScopedRequest & { id: string }) {
      const owner = await access(event);
      const history = await owner.history();
      return withTenant(
        { tenantId: owner.tenantId, userId: owner.actorId },
        () => history.get(id),
      );
    },
    async historyReport({
      event,
      ...period
    }: ScopedRequest & WorkbookHistoryPeriod) {
      const owner = await access(event);
      const history = await owner.history();
      return withTenant(
        { tenantId: owner.tenantId, userId: owner.actorId },
        () => history.report(period),
      );
    },
    async apply({
      event,
      proposalId,
      digest: expected,
      progress,
    }: ScopedRequest & {
      proposalId: string;
      digest: string;
      progress?: Progress;
    }) {
      requireSameOrigin(event);
      const owner = await access(event);
      return withTenant(
        { tenantId: owner.tenantId, userId: owner.actorId },
        () =>
          withEmbeddedWriteTransaction(owner.database, true, async (tx) => {
            await requireCompletedSetup(owner, tx);
            const repository = store(owner, tx);
            const entry = uuid.test(proposalId)
              ? await repository.get(proposalId)
              : null;
            if (!entry)
              throw new OperationError(
                'not_found',
                'Saved workbook review unavailable.',
              );
            if (entry.digest !== expected)
              throw new OperationError(
                'conflict',
                'Review this workbook again.',
              );
            unchangedPlan(entry.plan, expected);
            const scope = await owner.authority(tx, required(entry.plan));
            if (scope.fingerprint !== entry.authority)
              throw new OperationError(
                'conflict',
                'The cookbook or operation approval changed. Review the workbook again.',
              );
            const replay = await savedExact(
              owner,
              entry,
              await repository.appliedFor(entry.plan),
            );
            if (replay) return replay;
            requireReviewedCounterparties(entry.plan);
            if (progress) {
              const rows = [
                ...entry.plan.preview.opening,
                ...entry.plan.preview.sales,
              ];
              progress.total =
                new Set(rows.flatMap(({ sku }) => sku ?? [])).size +
                new Set(rows.map(({ productKey }) => productKey)).size +
                entry.plan.preview.opening.length +
                new Set(
                  entry.plan.preview.sales.map((row) => row.transactionKey),
                ).size;
            }
            const batches = batched(
              tx,
              (savepoint) => owner.authority(savepoint, required(entry.plan)),
              progress,
            );
            const matchedSkus = await matchWorkbookSkus(entry.plan, batches);
            const priorSkus = await checkDistinctEvidence(
              repository,
              entry.plan,
              matchedSkus,
            );
            const receipt = await applyPlan(
              entry.plan,
              batches,
              matchedSkus,
              priorSkus,
            );
            await repository.complete(entry.proposalId, receipt);
            return savedView(owner, { ...entry, receipt });
          }),
      );
    },
    /** This session's import of a review, if one is running or has ended. */
    importRun(event: RequestEvent, proposalId: string) {
      const run = ownRun(event, proposalId);
      return run && runView(run);
    },
    /**
     * Apply independently of the request: starts it, or joins the one already
     * running, and answers within a few seconds either way. A failure that
     * ends inside that time is thrown here, as `apply` throws it.
     */
    async startApply({
      event,
      proposalId,
      digest: expected,
      waiting = '',
      answerMs = applyAnswerMs,
    }: ScopedRequest & {
      proposalId: string;
      digest: string;
      waiting?: string;
      answerMs?: number;
    }): Promise<WorkbookImportRun> {
      requireSameOrigin(event);
      let run = ownRun(event, proposalId);
      if (run?.state !== 'running' || run.digest !== expected) {
        const started: Run = {
          proposalId,
          digest: expected,
          cookie: event.request.headers.get('cookie'),
          waiting,
          state: 'running',
          done: 0,
          total: 0,
        };
        run = started;
        const settled = service
          .apply({ event, proposalId, digest: expected, progress: started })
          .then(
            (saved) => {
              started.proposalId = saved.proposalId;
              started.state = 'done';
            },
            (cause) => {
              const known = cause instanceof OperationError;
              // The page can only say that it failed; this says why.
              if (!known)
                // biome-ignore lint/suspicious/noConsole: the owner's local log.
                console.error('Workbook import failed', cause);
              started.cause = cause;
              started.failure = {
                status: known ? cause.status : 500,
                message: known ? cause.message : '',
                ...(known &&
                  'proposalId' in cause && {
                    recovery: String(cause.proposalId),
                  }),
              };
              started.state = 'failed';
            },
          );
        runs.set(proposalId, started);
        for (const [id, old] of runs)
          if (runs.size > uploadLimit && old.state !== 'running')
            runs.delete(id);
        let timer: NodeJS.Timeout | undefined;
        await Promise.race([
          settled,
          new Promise<void>((resolve) => {
            timer = setTimeout(resolve, answerMs);
          }),
        ]);
        clearTimeout(timer);
        if (started.state === 'failed') {
          runs.delete(proposalId);
          throw started.cause;
        }
      }
      return runView(run);
    },
    /**
     * Answers that must not wait for the database while an import runs: the
     * page's progress poll, and a reload of this session's own window.
     */
    whileImporting(event: RequestEvent): Response | null {
      if (event.request.method !== 'GET') return null;
      const { pathname, searchParams } = event.url;
      const headers = { 'cache-control': 'private, no-store' };
      if (pathname === '/workbook/progress') {
        const run = ownRun(event, searchParams.get('proposal') ?? '');
        return run && Response.json(runView(run), { headers });
      }
      if (!event.request.headers.get('accept')?.includes('text/html'))
        return null;
      const run = [...runs.values()].find(
        (entry) => entry.state === 'running' && ownRun(event, entry.proposalId),
      );
      if (!run) return null;
      const text = escaped(
        run.waiting.replace('{percent}', String(percent(run))),
      );
      return new Response(
        `<!doctype html><meta charset="utf-8"><meta http-equiv="refresh" content="3"><meta name="color-scheme" content="light dark"><title>${text}</title><body style="font-family:system-ui;margin:3rem"><p role="status">${text}</p><progress max="100" value="${percent(run)}"></progress>`,
        { headers: { ...headers, 'content-type': 'text/html; charset=utf-8' } },
      );
    },
  };
  return service;
}
