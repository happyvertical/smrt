// A workbook that fills the app's package models (products, stock, whatever
// the recipes turned on declare), from the import screens. The engine does
// the work (`engine/workbook-package-*.ts`); this is who asks, the upload,
// and what a refusal looks like to the browser.
//
// Nothing is kept on the server between the review and Apply: the browser
// sends the workbook and the mapping again with the fingerprint the person
// reviewed, and the engine refuses when they no longer give that plan. A
// mapping from the browser can only name operations this owner may run, and
// an Apply sent twice replays in the packages and adds nothing.
import { EngineError } from '../../engine/errors.ts';
import {
  importWorkbookPackages,
  reviewWorkbookPackageImport,
  WorkbookPackageError,
  type WorkbookPackagePlan,
  WorkbookPackageRefusal,
  type WorkbookPackageReview,
} from '../../engine/index.ts';
import { productionReviewRunner, type ReviewRunner } from './change-review.ts';
import { getHost } from './host.ts';
import { HttpError, json } from './http.ts';
import { importSettings } from './import-settings.ts';
import { readWorkbook } from './import-workflow.ts';
import { type Principal, principalFor } from './owner.ts';
import {
  MAX_PACKAGE_NOTE,
  PACKAGE_MAPPING_SYSTEM,
  packageMappingRequest,
  parsePackageMapping,
  workbookShape,
} from './package-import-proposal.ts';

/** The most a mapping may weigh, as JSON text. */
const MAX_MAPPING_BYTES = 200_000;
const MAX_UPLOAD_BYTES = 25 * 1024 * 1024 + MAX_MAPPING_BYTES + 10_000;

/** What the person reviews before anything is written. */
export interface PackageImportReview {
  /** Send it back with Apply: the plan that was reviewed. */
  fingerprint: string;
  /** How many saves the packages will be asked for. */
  runs: number;
  tables: WorkbookPackageReview['tables'];
  /** Who may import the same workbook again and have nothing saved twice. */
  repeat: WorkbookPackageReview['repeat'];
  /** Whether what Apply saves can be taken back by the app. */
  undo: 'none';
}

/** A refusal the person can act on, with the worksheet rows it is about. */
export interface PackageImportRefusal {
  error: string;
  /**
   * `rows`: the sheet has to change, or the table's end or left-out rows.
   * `mapping`: the mapping is wrong. `refused`: a package refused a row and
   * nothing was saved. `stale`: review again. `waiting`: other changes to
   * the app are waiting. `nothing`: no table fits what the app keeps.
   */
  code: 'rows' | 'mapping' | 'refused' | 'stale' | 'waiting' | 'nothing';
  sheet?: string;
  rows?: number[];
  /** The table of the mapping the rows are refused in, by its key. */
  table?: string;
}

export interface PackageImportUpload {
  bytes: Uint8Array;
  /** Absent only when the assistant is asked to propose one. */
  mapping?: unknown;
  reviewed?: string;
  /** The person's own words about the workbook, for the assistant. */
  note?: string;
}

/** The workbook, its mapping and the reviewed fingerprint, from one form. */
export async function readPackageImportUpload(
  request: Request,
  needs: 'mapping' | 'note' = 'mapping',
): Promise<PackageImportUpload> {
  if (Number(request.headers.get('content-length')) > MAX_UPLOAD_BYTES)
    throw new HttpError(
      413,
      'This workbook is larger than 25 MB. Save a smaller workbook and try again.',
    );
  const form = await request.formData().catch(() => {
    throw new HttpError(400, 'Choose a workbook to import.');
  });
  const file = form.get('workbook');
  const text = form.get('mapping');
  const reviewed = form.get('reviewed');
  if (!(file instanceof Blob))
    throw new HttpError(400, 'Choose a workbook to import.');
  const bytes = new Uint8Array(await file.arrayBuffer());
  if (needs === 'note') {
    const note = form.get('note');
    if (note !== null && typeof note !== 'string')
      throw new HttpError(400, 'Write the note as text.');
    const said = note?.trim().slice(0, MAX_PACKAGE_NOTE);
    return { bytes, ...(said ? { note: said } : {}) };
  }
  if (typeof text !== 'string' || text.length > MAX_MAPPING_BYTES)
    throw new HttpError(400, 'Say which sheets and columns to read.');
  let mapping: unknown;
  try {
    mapping = JSON.parse(text);
  } catch {
    throw new HttpError(400, 'Say which sheets and columns to read.');
  }
  return {
    bytes,
    mapping,
    ...(typeof reviewed === 'string' && reviewed ? { reviewed } : {}),
  };
}

const refusedWorkbook = (
  error: WorkbookPackageError,
): PackageImportRefusal => ({
  error: error.message,
  code: error.code,
  ...(error.sheet ? { sheet: error.sheet } : {}),
  ...(error.rows.length ? { rows: error.rows } : {}),
  ...(error.table ? { table: error.table } : {}),
});

function refusal(error: unknown): Response | undefined {
  const answer = (body: PackageImportRefusal, status: number) =>
    json(body, status);
  if (error instanceof WorkbookPackageError)
    return answer(refusedWorkbook(error), 422);
  if (error instanceof WorkbookPackageRefusal)
    return answer(
      {
        error: error.message,
        code: 'refused',
        sheet: error.run.sheet,
        rows: error.run.rows.slice(0, 1),
      },
      422,
    );
  if (error instanceof EngineError && error.code === 'refused')
    return answer({ error: error.message, code: 'stale' }, 409);
  if (error instanceof EngineError && error.code === 'changes_waiting')
    return answer(
      {
        error:
          'Changes to this app are waiting. Apply or discard them, then import the workbook.',
        code: 'waiting',
      },
      409,
    );
  return undefined;
}

async function planned(
  owner: Principal,
  upload: PackageImportUpload,
): Promise<{
  book: Awaited<ReturnType<typeof readWorkbook>>;
  host: Awaited<ReturnType<typeof getHost>>;
}> {
  const { maxCells } = await importSettings(owner);
  return {
    book: await readWorkbook(upload.bytes, maxCells),
    host: await getHost(),
  };
}

const reviewOf = (plan: WorkbookPackagePlan): PackageImportReview => ({
  fingerprint: plan.fingerprint,
  runs: plan.runs.length,
  tables: plan.review.tables,
  repeat: plan.review.repeat,
  undo: 'none',
});

/** What importing the workbook through the mapping would do. Writes nothing. */
export async function reviewPackageImport(
  owner: Principal,
  upload: PackageImportUpload,
): Promise<Response> {
  const { book, host } = await planned(owner, upload);
  try {
    return json(
      reviewOf(
        await reviewWorkbookPackageImport(
          host,
          principalFor(owner, host.def),
          book,
          upload.mapping,
        ),
      ),
    );
  } catch (error) {
    const answered = refusal(error);
    if (answered) return answered;
    throw error;
  }
}

/** Import the workbook as reviewed: every row is saved, or none is. */
export async function applyPackageImport(
  owner: Principal,
  upload: PackageImportUpload,
): Promise<Response> {
  if (!upload.reviewed)
    throw new HttpError(400, 'Review the rows before importing them.');
  const { book, host } = await planned(owner, upload);
  try {
    const receipt = await importWorkbookPackages(
      host,
      principalFor(owner, host.def),
      book,
      upload.mapping,
      upload.reviewed,
    );
    return json({ status: 'imported', saved: receipt.ran });
  } catch (error) {
    const answered = refusal(error);
    if (answered) return answered;
    throw error;
  }
}

/** Whether this app keeps anything a workbook can fill for this owner. */
export async function packageImportOffered(owner: Principal): Promise<boolean> {
  const host = await getHost();
  const operations = await host.packageOperations(
    principalFor(owner, host.def),
  );
  return operations.some((operation) => operation.effect === 'write');
}

/** How often a mapping the checks refuse goes back to the assistant. */
const PROPOSAL_TRIES = 3;
const PROPOSAL_TIMEOUT_MS = 120_000;
const PROPOSAL_MAX_TOKENS = 6000;

let ask: ReviewRunner | undefined;
/** Tests: a scripted assistant. Production asks the owner's connected one. */
export function setPackageMappingRunner(runner: ReviewRunner | undefined) {
  ask = runner;
}

/**
 * Ask the assistant which columns fill which operation, check its answer as
 * any mapping is checked, and say what importing through it would do. A
 * mapping the checks refuse goes back to the assistant with the reason; rows
 * the workbook itself has wrong go to the person, with the mapping, so they
 * can end the table or leave a row out. Writes nothing.
 */
export async function proposePackageImport(
  owner: Principal,
  upload: PackageImportUpload,
): Promise<Response> {
  const { book, host } = await planned(owner, upload);
  const principal = principalFor(owner, host.def);
  const operations = (await host.packageOperations(principal)).filter(
    (operation) => operation.effect === 'write',
  );
  if (!operations.length)
    throw new HttpError(409, 'This app keeps nothing a workbook can fill yet.');
  const shape = workbookShape(book);
  const runner = ask ?? productionReviewRunner();
  let problem: { mapping: unknown; message: string } | undefined;
  for (let attempt = 1; ; attempt++) {
    const raw = await runner({
      owner,
      system: PACKAGE_MAPPING_SYSTEM,
      user: packageMappingRequest(shape, operations, {
        ...(upload.note ? { note: upload.note } : {}),
        ...(problem ? { problem } : {}),
      }),
      signal: AbortSignal.timeout(PROPOSAL_TIMEOUT_MS),
      maxTokens: PROPOSAL_MAX_TOKENS,
    });
    if (raw === null)
      throw new HttpError(
        409,
        'Your assistant did not answer. Check it is connected in Settings → Assistant, then try again.',
      );
    let mapping: unknown;
    try {
      mapping = parsePackageMapping(raw);
      const tables = (mapping as { tables?: unknown }).tables;
      if (Array.isArray(tables) && tables.length === 0)
        return json(
          {
            error:
              'The assistant found nothing in this workbook that fits what this app keeps.',
            code: 'nothing',
          },
          422,
        );
      const plan = await reviewWorkbookPackageImport(
        host,
        principal,
        book,
        mapping,
      );
      return json({ mapping, review: reviewOf(plan) });
    } catch (error) {
      if (!(error instanceof WorkbookPackageError)) throw error;
      if (error.code === 'rows')
        // The mapping stands; the person decides about the rows.
        return json({
          mapping,
          refusal: refusedWorkbook(error),
        });
      if (attempt >= PROPOSAL_TRIES)
        return json(
          {
            error:
              'The assistant could not work out how to read this workbook. Add a note saying what each sheet holds, then try again.',
            code: 'mapping',
          } satisfies PackageImportRefusal,
          422,
        );
      problem = { mapping, message: error.message };
    }
  }
}
