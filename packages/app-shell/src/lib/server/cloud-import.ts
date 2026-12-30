/** Hosted workbook rehearsal. Only browser Changes can publish the resulting draft. */
import { createHash, randomUUID } from 'node:crypto';
import {
  DEFAULT_MAX_CELLS,
  type ImportPlan,
  PLAN_VALUE_LIMITS,
  type RunImportResult,
  runImport,
  validatePlan,
} from '@happyvertical/smrt-spreadsheets/import';
import type { Workbook } from '@happyvertical/spreadsheets';
import type { DatabaseInterface } from '@happyvertical/sql';
import { createEngineImportTarget } from '../../engine/import-target.ts';
import {
  buildWorkbookCatalog,
  type WorkbookCatalog,
} from '../../engine/workbook-catalog.ts';
import { AppCollection } from '../objects/App.ts';
import { AppDraftCollection } from '../objects/AppDraft.ts';
import { ChangeBatchCollection } from '../objects/ChangeBatch.ts';
import {
  CLOUD_WORKBOOK_HOLD,
  type CloudWorkbookImport,
  CloudWorkbookImportCollection,
  saveCloudWorkbookImport,
} from '../objects/CloudWorkbookImport.ts';
import {
  changesState,
  discardWorkbookReview,
  recordImportCommand,
  serializeWorkbookReview,
  workbookReviewBatch,
} from './changes.ts';
import { discardNow, startDraft } from './drafts.ts';
import {
  appSchemaName,
  getAppDatabaseProvider,
  getDraftSlot,
  getHost,
  getShellDb,
  requireCloudProfile,
  withAppLease,
} from './host.ts';
import { HttpError } from './http.ts';
import { readWorkbook } from './import-workflow.ts';
import { type Principal, principalFor, requireOwner, runAs } from './owner.ts';
import type { RemoteWorkbookSourceCleanupResult } from './remote-mcp-contract.ts';
import { shellRlsState } from './shell-tenancy.ts';
import { createTenantQueue } from './tenant-queue.ts';
import { APP_SLUG } from './version-store.ts';

export const CLOUD_IMPORT_MAX_BYTES = 5 * 1024 * 1024;
export const CLOUD_IMPORT_MAX_NOTE = 500;
export const CLOUD_IMPORT_REVISION_INSTRUCTIONS =
  'Rename column: <sheet> / <heading> / <new label>';
const RETENTION_MS = 24 * 60 * 60 * 1000;
const GROUP_PREFIX = 'cloud-import:';
const queue = createTenantQueue();
const changed = () =>
  new HttpError(
    409,
    'The workbook review has changed. Open the current review and try again.',
  );
const unavailable = () =>
  new HttpError(404, 'This workbook import is no longer available.');
const digest = (bytes: Uint8Array) =>
  createHash('sha256').update(bytes).digest('hex');

interface CloudImportReview {
  tables: {
    sheet: string;
    label: string;
    sourceRows: number;
    loadedRows: number;
    excludedSubtotalRows: number[];
  }[];
  quantity?: { total: number; sheet: string; heading: string };
  revisionChoices: { sheet: string; heading: string }[];
  excludedSheets: string[];
  truncated: boolean;
}

type CheckState = 'checking' | 'ready' | 'blocked';

export interface CloudImportProjection {
  importId: string;
  revision: string;
  status: CloudWorkbookImport['status'];
  counts?: { tables: number; rows: number };
  reviewPath?: '/changes';
  revisionInstructions?: string;
  review?: CloudImportReview & { checkState: CheckState };
}

interface ImportTargetPin {
  appId: string;
}

function salesReport(plan: ImportPlan, catalog: WorkbookCatalog) {
  const sales = catalog.regions.filter(
    (region) => region.sheet.toLowerCase() === 'sales',
  );
  const products = catalog.regions.filter(
    (region) => region.sheet.toLowerCase() === 'products',
  );
  if (sales.length !== 1 || products.length !== 1) return;
  const [from] = sales;
  const [to] = products;
  const code = (column: { label: string }) =>
    column.label.toLowerCase() === 'product code';
  const source = from.columns.filter(code);
  const key = to.columns.filter(code);
  const title = to.columns.filter(
    (column) =>
      column.label.toLowerCase() === 'product name' &&
      column.kind === 'text' &&
      column.complete,
  );
  const qty = from.columns.filter(
    (column) =>
      /^(qty|quantity|units sold)$/i.test(column.label) &&
      column.kind === 'integer' &&
      column.complete,
  );
  if (
    source.length !== 1 ||
    key.length !== 1 ||
    title.length !== 1 ||
    qty.length !== 1
  )
    return;
  const verified = catalog.links.some(
    (link) => link.fromColumn === source[0].id && link.toColumn === key[0].id,
  );
  if (!verified) return;
  const salesTable = plan.tables.find((table) => table.key === from.key);
  const productTable = plan.tables.find((table) => table.key === to.key);
  if (!salesTable || !productTable) return;
  productTable.lookupKey = [key[0].key];
  productTable.titleField = title[0].key;
  const reference = salesTable.fields.find(
    (field) => field.key === source[0].key,
  );
  if (!reference) return;
  delete reference.column;
  reference.label = 'Product';
  reference.type = 'reference';
  reference.required = true;
  reference.reference = {
    table: to.key,
    by: [key[0].key],
    columns: [source[0].column],
  };
  const date = from.columns.find(
    (column) =>
      column.label.toLowerCase() === 'date' &&
      column.kind === 'date' &&
      column.complete,
  );
  const label = 'Sales by product';
  plan.reports = [
    {
      key: 'sales_by_product',
      label,
      spec: {
        version: 1,
        source: from.key,
        title: label,
        dimensions: [
          ...(date ? [{ field: date.key, as: 'month', bucket: 'month' }] : []),
          { field: reference.key, as: 'product' },
        ],
        measures: [{ fn: 'sum', field: qty[0].key, as: 'units_sold' }],
        sort: [{ by: 'units_sold', direction: 'desc' }],
      },
    },
  ];
}

interface ColumnRename {
  sheet: string;
  heading: string;
  label: string;
}

const MAX_COLUMN_RENAMES = 20;

function parseColumnRename(note: string): ColumnRename {
  const parts =
    /^rename column:\s*([^/\p{Cc}]+)\s*\/\s*([^/\p{Cc}]+)\s*\/\s*([^/\p{Cc}]+)$/iu
      .exec(note)
      ?.slice(1)
      .map((part) => part.trim());
  if (!parts?.every(Boolean) || parts[2].length > PLAN_VALUE_LIMITS.maxLabel)
    throw new HttpError(422, CLOUD_IMPORT_REVISION_INSTRUCTIONS);
  const [sheet, heading, label] = parts;
  return { sheet, heading, label };
}

function storedRenameNotes(value: string): string[] {
  if (!value) return [];
  // Earlier rows saved one instruction as plain text.
  if (!value.startsWith('[')) return [value];
  try {
    const notes: unknown = JSON.parse(value);
    if (
      Array.isArray(notes) &&
      notes.length <= MAX_COLUMN_RENAMES &&
      notes.every(
        (note) =>
          typeof note === 'string' && note.length <= CLOUD_IMPORT_MAX_NOTE,
      )
    )
      return notes;
  } catch {
    // A malformed saved plan must not be replayed over the workbook.
  }
  throw new HttpError(409, 'The saved workbook revisions could not be read.');
}

function cloudWorkbookPlan(
  book: Workbook,
  renames: readonly ColumnRename[] = [],
): ImportPlan {
  try {
    const visible = {
      ...book,
      sheets: book.sheets.filter((sheet) => sheet.state === 'visible'),
    };
    const catalog = buildWorkbookCatalog(visible, DEFAULT_MAX_CELLS, {
      excludeSummaryRows: true,
    });
    const plan: ImportPlan = {
      version: 1,
      tables: catalog.regions.map((region) => {
        if (region.columns.some((column) => column.uncachedFormulaCount))
          throw new Error('uncached formula');
        return {
          key: region.key,
          label: region.label,
          source: {
            sheet: region.sheet,
            range: region.range,
            headerRow: region.headerRow,
            ...(region.summaryRows?.length
              ? { skipRows: region.summaryRows }
              : {}),
          },
          fields: region.columns.map((column) => ({
            key: column.key,
            label: column.label,
            type: column.kind,
            column: column.column,
          })),
        };
      }),
    };
    salesReport(plan, catalog);
    // Resolve every override against its original heading before changing any
    // labels. An earlier rename may otherwise shadow a different source column.
    const overrides = renames.map(({ sheet, heading, label }) => {
      const fields = plan.tables
        .filter((table) => table.source.sheet === sheet)
        .flatMap((table) =>
          table.fields.filter((field) => field.label === heading),
        );
      if (fields.length !== 1)
        throw new HttpError(422, 'Name an exact sheet and a unique heading.');
      return { field: fields[0], label };
    });
    for (const { field, label } of overrides) field.label = label;
    return validatePlan(plan);
  } catch (error) {
    if (error instanceof HttpError) throw error;
    throw new HttpError(
      422,
      'The workbook could not be mapped to checked tables. Save formulas with their results or simplify the workbook.',
    );
  }
}

function assertEmpty(
  live: Awaited<ReturnType<typeof getHost>>,
  baseVersion = live.version,
) {
  if (
    live.version !== baseVersion ||
    Object.keys(live.def.models).length ||
    live.def.recipes.length ||
    Object.keys(live.def.reports ?? {}).length
  )
    throw new HttpError(
      409,
      'A workbook can only start a fresh app at the original live version.',
    );
}

async function target(owner: Principal, pin: ImportTargetPin) {
  await requireCloudProfile('Workbook import');
  await requireOwner(owner);
  const db = await getShellDb();
  const provider = getAppDatabaseProvider();
  if ((db as { engine?: string }).engine !== 'postgres' || !provider)
    throw unavailable();
  if (typeof pin?.appId !== 'string' || !/^[a-f0-9-]{36}$/i.test(pin.appId))
    throw unavailable();
  const app = await (await AppCollection.create({ db })).get(pin.appId);
  if (!app || app.slug !== APP_SLUG || Number(app.currentVersion) < 0)
    throw unavailable();
  if (
    provider.config(appSchemaName(owner.tenantId, pin.appId)).kind !==
    'postgres'
  )
    throw unavailable();
  const [posture, role] = await Promise.all([
    shellRlsState(db),
    db.query(
      'SELECT rolsuper, rolbypassrls FROM pg_roles WHERE rolname = current_user',
    ),
  ]);
  const state = posture.find(
    (entry) => entry.table === 'cloud_workbook_imports',
  );
  const login = (
    role as { rows?: { rolsuper: boolean; rolbypassrls: boolean }[] }
  ).rows?.[0];
  if (
    !state?.rls ||
    !state.forced ||
    state.policies !== 4 ||
    login?.rolsuper !== false ||
    login.rolbypassrls !== false
  )
    throw unavailable();
  return CloudWorkbookImportCollection.create({ db });
}

export async function assertCloudImportTarget(
  owner: Principal,
  pin: ImportTargetPin,
): Promise<void> {
  await runAs(owner, async () => {
    const collection = await target(owner, pin);
    const [published] = await collection.list({
      where: {
        id: pin.appId,
        ownerId: owner.id,
        tenantId: owner.tenantId,
        status: 'published',
      },
      select: ['id'],
      limit: 1,
    });
    if (published) return;
    assertEmpty(await getHost());
  });
}

const REVIEW_TABLES_MAX = 20;
const REVIEW_SUBTOTAL_MAX = 32;
const REVIEW_CHOICES_MAX = 20;

function workbookReview(
  proof: RunImportResult,
  book: Workbook,
): CloudImportReview {
  const { plan, facts } = proof;
  const tables = plan.tables.slice(0, REVIEW_TABLES_MAX).map((table) => ({
    sheet: table.source.sheet,
    label: table.label,
    sourceRows: facts.tables[table.key].read,
    loadedRows: facts.tables[table.key].planned,
    excludedSubtotalRows: (table.source.skipRows ?? []).slice(
      0,
      REVIEW_SUBTOTAL_MAX,
    ),
  }));
  const choicesBySource = new Map<
    string,
    { sheet: string; heading: string } | null
  >();
  for (const table of plan.tables) {
    const sheet = book.sheets.find(
      (candidate) => candidate.name === table.source.sheet,
    );
    if (!sheet || /[\p{Cc}/]/u.test(sheet.name)) continue;
    for (const field of table.fields) {
      const sourceColumn = field.column ?? field.reference?.columns[0];
      const value = sourceColumn
        ? sheet.cells.get(table.source.headerRow, sourceColumn)?.value
        : null;
      const heading =
        typeof value === 'string'
          ? value.trim().slice(0, PLAN_VALUE_LIMITS.maxLabel)
          : '';
      if (!heading || /[\p{Cc}/]/u.test(heading)) continue;
      const key = JSON.stringify([sheet.name, heading]);
      // References advertise a different display name, so they contribute
      // to ambiguity checks but have no rename directive of their own.
      choicesBySource.set(
        key,
        choicesBySource.has(key) || field.reference
          ? null
          : { sheet: sheet.name, heading },
      );
    }
  }
  const revisionChoices = [...choicesBySource.values()].filter(
    (choice) => choice !== null,
  );
  const excludedSheets = book.sheets
    .filter((sheet) => sheet.state !== 'visible')
    .map((sheet) => sheet.name);
  const report = plan.reports?.find(
    (entry) => entry.key === 'sales_by_product',
  );
  const spec = report?.spec as
    | { source: string; measures: { field: string }[] }
    | undefined;
  const sales = plan.tables.find((table) => table.key === spec?.source);
  const field = sales?.fields.find(
    (candidate) => candidate.key === spec?.measures[0]?.field,
  );
  const total = sales && field ? facts.sums[sales.key][field.key] : undefined;
  // runImport accepts these source sums only after proving equality with the draft.
  const quantity =
    sales && field && typeof total === 'number'
      ? { total, sheet: sales.source.sheet, heading: field.label }
      : undefined;
  return {
    tables,
    revisionChoices: revisionChoices.slice(0, REVIEW_CHOICES_MAX),
    excludedSheets: excludedSheets.slice(0, REVIEW_TABLES_MAX),
    truncated:
      plan.tables.length > REVIEW_TABLES_MAX ||
      excludedSheets.length > REVIEW_TABLES_MAX ||
      revisionChoices.length > REVIEW_CHOICES_MAX ||
      plan.tables.some(
        (table) => (table.source.skipRows?.length ?? 0) > REVIEW_SUBTOTAL_MAX,
      ),
    ...(quantity ? { quantity } : {}),
  };
}

function projection(
  row: Pick<
    CloudWorkbookImport,
    'importId' | 'revision' | 'status' | 'tables' | 'rows' | 'reviewData'
  >,
  checkState: CheckState = 'checking',
): CloudImportProjection {
  const checked = row.status === 'review' || row.status === 'published';
  let review: CloudImportProjection['review'];
  if (checked && row.reviewData) {
    const { tables, quantity, revisionChoices, excludedSheets, truncated } =
      JSON.parse(row.reviewData) as CloudImportReview;
    review = {
      tables,
      quantity,
      revisionChoices,
      excludedSheets,
      truncated,
      checkState: row.status === 'published' ? 'ready' : checkState,
    };
  }
  return {
    importId: row.importId,
    revision: row.revision,
    status: row.status,
    ...(review ? { review } : {}),
    ...(checked
      ? { counts: { tables: Number(row.tables), rows: Number(row.rows) } }
      : {}),
    ...(row.status === 'review'
      ? {
          reviewPath: '/changes',
          revisionInstructions: CLOUD_IMPORT_REVISION_INSTRUCTIONS,
        }
      : {}),
  };
}

const groupFor = (row: CloudWorkbookImport) => GROUP_PREFIX + row.importId;

async function ownedRow(
  collection: CloudWorkbookImportCollection,
  pin: ImportTargetPin,
  owner: Principal,
  importId: string,
) {
  const row = await collection.get(pin.appId);
  if (
    !row ||
    row.importId !== importId ||
    row.ownerId !== owner.id ||
    row.tenantId !== owner.tenantId
  )
    throw unavailable();
  return row;
}

async function retireDraft(owner: Principal, row: CloudWorkbookImport) {
  if (!row.draftId || (await getDraftSlot())?.id !== row.draftId) return;
  const batch = await workbookReviewBatch(
    owner,
    row.importId,
    row.draftId,
    groupFor(row),
  );
  if (batch) await discardWorkbookReview(batch);
  else await discardNow(row.draftId);
}

async function reconcile(owner: Principal, row: CloudWorkbookImport) {
  if (row.status === 'published' || row.status === 'discarded') return;
  if (row.draftId) {
    const db = await getShellDb();
    const draft = await (await AppDraftCollection.create({ db })).get(
      row.draftId,
    );
    if (draft?.status === 'published') {
      row.status = 'published';
      row.workbook = '';
      row.revisionNote = '';
      await saveCloudWorkbookImport(row);
      return;
    }
    if (row.status === 'review' && draft?.status === 'discarded') {
      row.status = 'discarded';
      row.reviewData = '';
      row.workbook = '';
      row.revisionNote = '';
      await saveCloudWorkbookImport(row);
      return;
    }
  }
  if (Number(row.expiresMs) > Date.now()) return;
  if (row.ownerId === owner.id) await retireDraft(owner, row);
  row.status = 'discarded';
  row.reviewData = '';
  row.workbook = '';
  row.revisionNote = '';
  await saveCloudWorkbookImport(row);
}

async function rehearse(
  owner: Principal,
  row: CloudWorkbookImport,
  book: Workbook,
  plan: ImportPlan,
): Promise<CloudImportProjection> {
  const live = await getHost();
  assertEmpty(live, Number(row.baseVersion));
  await serializeWorkbookReview(owner, async () => {
    await retireDraft(owner, row);
    if (await getDraftSlot())
      throw new HttpError(
        409,
        'Finish or discard the waiting changes before importing a workbook.',
      );
  });
  try {
    await startDraft(
      'Workbook import',
      owner,
      async (id) => {
        assertEmpty(live, Number(row.baseVersion));
        if (Number(row.expiresMs) <= Date.now()) throw changed();
        row.draftId = id;
        row.status = 'pending';
        await saveCloudWorkbookImport(row);
      },
      { message: CLOUD_WORKBOOK_HOLD, reason: 'cloud_workbook_import' },
    );
    const slot = await getDraftSlot();
    if (!slot?.host || slot.id !== row.draftId) throw changed();
    const host = slot.host;
    const engine = createEngineImportTarget(
      host,
      () => principalFor(owner, host.def),
      async () => {
        if (Number(row.expiresMs) <= Date.now()) throw changed();
        await requireOwner(owner);
      },
      undefined,
      ({ command, run }) =>
        recordImportCommand(owner, {
          host,
          group: groupFor(row),
          command,
          run: async () => {
            if (Number(row.expiresMs) <= Date.now()) throw changed();
            return run();
          },
        }),
    );
    const proof = await runImport({ workbook: book, plan, target: engine });
    if (!proof.ok)
      throw new HttpError(
        422,
        'The loaded tables did not match the checked workbook rows.',
      );
    await engine.seal();
    const staged = await serializeWorkbookReview(owner, async () => {
      const batch = await workbookReviewBatch(
        owner,
        row.importId,
        slot.id,
        groupFor(row),
      );
      if (
        batch?.status !== 'held' ||
        (await getDraftSlot()) !== slot ||
        Number(row.expiresMs) <= Date.now()
      )
        throw changed();
      assertEmpty(live, Number(row.baseVersion));
      row.tables = plan.tables.length;
      // The proof compared these source counts with the stored draft counts.
      row.rows = Object.values(proof.facts.tables).reduce(
        (total, table) => total + table.planned,
        0,
      );
      row.generation = Number(batch.generation);
      row.reviewData = JSON.stringify(workbookReview(proof, book));
      row.status = 'review';
      await saveCloudWorkbookImport(row);
      slot.hold = null;
      slot.holdReason = undefined;
      return projection(row);
    });
    await changesState().catch(() => {});
    return staged;
  } catch (error) {
    await serializeWorkbookReview(owner, async () => {
      const collection = await CloudWorkbookImportCollection.create({
        db: await getShellDb(),
      });
      const fresh = await ownedRow(
        collection,
        { appId: row.id as string },
        owner,
        row.importId,
      );
      if (
        fresh.revision !== row.revision ||
        fresh.draftId !== row.draftId ||
        fresh.status !== 'pending'
      )
        return;
      await retireDraft(owner, fresh).catch(() => {});
      fresh.status = 'failed';
      await saveCloudWorkbookImport(fresh);
    }).catch(() => {});
    if (error instanceof HttpError) throw error;
    throw new HttpError(
      409,
      'The workbook could not be checked. Retry the saved upload from the same chat.',
    );
  }
}

export async function startCloudImport(
  owner: Principal,
  bytes: Uint8Array,
  pin: ImportTargetPin & { fileName?: string },
): Promise<CloudImportProjection> {
  return runAs(owner, async () => {
    const collection = await target(owner, pin);
    if (bytes.byteLength > CLOUD_IMPORT_MAX_BYTES)
      throw new HttpError(
        413,
        'This workbook is larger than the 5 MB hosted import limit.',
      );
    const source = Buffer.from(bytes);
    const book = await readWorkbook(source, DEFAULT_MAX_CELLS);
    const plan = cloudWorkbookPlan(book);
    const sourceDigest = digest(source);
    return queue(() =>
      withAppLease(async () => {
        const live = await getHost();
        let row = await collection.get(pin.appId);
        if (
          row &&
          (row.ownerId !== owner.id || row.tenantId !== owner.tenantId)
        )
          throw unavailable();
        if (row) {
          const saved = row;
          await serializeWorkbookReview(owner, () => reconcile(owner, saved));
          const same = row.sourceDigest === sourceDigest;
          if ((row.status === 'review' || row.status === 'published') && same)
            return projection(row);
          if ((row.status === 'pending' || row.status === 'failed') && same)
            return rehearse(
              owner,
              row,
              book,
              cloudWorkbookPlan(
                book,
                storedRenameNotes(row.revisionNote).map(parseColumnRename),
              ),
            );
          if (row.status === 'review' || row.status === 'pending')
            throw new HttpError(
              409,
              'Finish or discard the saved workbook import before starting another.',
            );
          if (row.status === 'failed')
            await serializeWorkbookReview(owner, () =>
              retireDraft(owner, saved),
            );
        }
        assertEmpty(live);
        if (await getDraftSlot())
          throw new HttpError(
            409,
            'Finish or discard the waiting changes before importing a workbook.',
          );
        row ??= await collection.create({
          id: pin.appId,
          ownerId: owner.id,
          tenantId: owner.tenantId,
        });
        Object.assign(row, {
          importId: randomUUID(),
          revision: randomUUID(),
          status: 'pending',
          draftId: '',
          generation: -1,
          baseVersion: live.version,
          expiresMs: Date.now() + RETENTION_MS,
          workbook: source.toString('base64'),
          sourceDigest,
          revisionNote: '',
          reviewData: '',
        });
        await saveCloudWorkbookImport(row);
        return rehearse(owner, row, book, plan);
      }),
    );
  });
}

async function retained(row: CloudWorkbookImport) {
  const bytes = Buffer.from(row.workbook, 'base64');
  if (
    bytes.byteLength > CLOUD_IMPORT_MAX_BYTES ||
    row.sourceDigest !== digest(bytes)
  )
    throw unavailable();
  return readWorkbook(bytes, DEFAULT_MAX_CELLS);
}

async function readCloudImport(
  owner: Principal,
  pin: ImportTargetPin,
  importId?: string,
): Promise<CloudImportProjection | null> {
  return runAs(owner, async () => {
    const collection = await target(owner, pin);
    const [row] = await collection.list({
      where: {
        id: pin.appId,
        ownerId: owner.id,
        tenantId: owner.tenantId,
        ...(importId !== undefined ? { importId } : {}),
      },
      select: [
        'importId',
        'revision',
        'status',
        'expiresMs',
        'draftId',
        'generation',
        'tables',
        'rows',
        'reviewData',
      ],
      limit: 1,
    });
    if (!row) return null;
    if (row.status === 'published' || row.status === 'discarded')
      return projection(row);
    const db = await getShellDb();
    const draft = row.draftId
      ? await (await AppDraftCollection.create({ db })).get(row.draftId)
      : null;
    if (
      Number(row.expiresMs) <= Date.now() ||
      (row.status === 'review' && draft?.status !== 'open')
    )
      return {
        importId: row.importId,
        revision: row.revision,
        status: 'discarded',
      };
    if (row.status !== 'review')
      return { ...projection(row), reviewPath: '/changes' };
    const changes = await ChangeBatchCollection.create({ db });
    const [batch] = await changes.list({
      where: {
        draftId: row.draftId,
        tenantId: owner.tenantId,
        createdBy: owner.id,
      },
      select: ['generation', 'checkState'],
      limit: 1,
    });
    const checkState =
      !batch || Number(batch.generation) !== Number(row.generation)
        ? 'blocked'
        : batch.checkState === 'ok'
          ? 'ready'
          : batch.checkState === 'blocked'
            ? 'blocked'
            : 'checking';
    return projection(row, checkState);
  });
}

/**
 * The embedding host schedules this with identities from its own provisioning
 * registry. It can erase one expired source without opening the app or draft.
 */
export async function cleanupExpiredCloudWorkbookSource(
  owner: Principal,
  pin: ImportTargetPin,
): Promise<RemoteWorkbookSourceCleanupResult> {
  return runAs(owner, async () => {
    await target(owner, pin);
    return serializeWorkbookReview(owner, async () => {
      const db = await getShellDb();
      if (typeof db.transaction !== 'function') throw unavailable();
      return db.transaction(async (tx) => {
        const locked = await tx.query(
          `SELECT expires_ms, workbook <> '' AS has_source
             FROM cloud_workbook_imports
             WHERE id = ? AND tenant_id = ? AND owner_id = ? FOR UPDATE`,
          [pin.appId, owner.tenantId, owner.id],
        );
        const [source] = locked.rows ?? [];
        if (!source?.has_source) return 'absent';
        if (Number(source.expires_ms) > Date.now()) return 'unexpired';
        const imports = await CloudWorkbookImportCollection.create({
          db: tx as unknown as DatabaseInterface,
        });
        const row = await imports.get(pin.appId);
        if (!row || row.tenantId !== owner.tenantId || row.ownerId !== owner.id)
          throw unavailable();
        row.workbook = '';
        row.revisionNote = '';
        row.reviewData = '';
        await saveCloudWorkbookImport(row);
        return 'cleared';
      });
    });
  });
}

export async function currentCloudImport(
  owner: Principal,
  pin: ImportTargetPin,
): Promise<CloudImportProjection | null> {
  return readCloudImport(owner, pin);
}

export async function reviewCloudImport(
  owner: Principal,
  importId: string,
  pin: ImportTargetPin,
): Promise<CloudImportProjection> {
  const row = await readCloudImport(owner, pin, importId);
  if (!row) throw unavailable();
  return row;
}

export async function reviseCloudImport(
  owner: Principal,
  importId: string,
  revision: string,
  note: string,
  pin: ImportTargetPin,
): Promise<CloudImportProjection> {
  return runAs(owner, async () => {
    const collection = await target(owner, pin);
    const revisionNote = typeof note === 'string' ? note.trim() : '';
    if (!revisionNote || revisionNote.length > CLOUD_IMPORT_MAX_NOTE)
      throw new HttpError(422, CLOUD_IMPORT_REVISION_INSTRUCTIONS);
    return queue(() =>
      withAppLease(async () => {
        const row = await ownedRow(collection, pin, owner, importId);
        const { book, plan } = await serializeWorkbookReview(
          owner,
          async () => {
            await reconcile(owner, row);
            if (row.status !== 'review' || row.revision !== revision)
              throw changed();
            const batch = await workbookReviewBatch(
              owner,
              row.importId,
              row.draftId,
              groupFor(row),
            );
            if (!batch || Number(batch.generation) !== Number(row.generation))
              throw changed();
            assertEmpty(await getHost(), Number(row.baseVersion));
            const book = await retained(row);
            const rename = parseColumnRename(revisionNote);
            const notes = storedRenameNotes(row.revisionNote).filter((note) => {
              const previous = parseColumnRename(note);
              return (
                previous.sheet !== rename.sheet ||
                previous.heading !== rename.heading
              );
            });
            if (notes.length >= MAX_COLUMN_RENAMES)
              throw new HttpError(
                422,
                'You can revise up to 20 source headings per workbook.',
              );
            notes.push(revisionNote);
            const plan = cloudWorkbookPlan(book, notes.map(parseColumnRename));
            row.revision = randomUUID();
            row.revisionNote = JSON.stringify(notes);
            row.status = 'pending';
            await saveCloudWorkbookImport(row);
            return { book, plan };
          },
        );
        return rehearse(owner, row, book, plan);
      }),
    );
  });
}
