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
import { getHost } from './host.ts';
import { HttpError, json } from './http.ts';
import { importSettings } from './import-settings.ts';
import { readWorkbook } from './import-workflow.ts';
import { type Principal, principalFor } from './owner.ts';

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
   * the app are waiting.
   */
  code: 'rows' | 'mapping' | 'refused' | 'stale' | 'waiting';
  sheet?: string;
  rows?: number[];
}

export interface PackageImportUpload {
  bytes: Uint8Array;
  mapping: unknown;
  reviewed?: string;
}

/** The workbook, its mapping and the reviewed fingerprint, from one form. */
export async function readPackageImportUpload(
  request: Request,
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
  if (typeof text !== 'string' || text.length > MAX_MAPPING_BYTES)
    throw new HttpError(400, 'Say which sheets and columns to read.');
  let mapping: unknown;
  try {
    mapping = JSON.parse(text);
  } catch {
    throw new HttpError(400, 'Say which sheets and columns to read.');
  }
  return {
    bytes: new Uint8Array(await file.arrayBuffer()),
    mapping,
    ...(typeof reviewed === 'string' && reviewed ? { reviewed } : {}),
  };
}

function refusal(error: unknown): Response | undefined {
  const answer = (body: PackageImportRefusal, status: number) =>
    json(body, status);
  if (error instanceof WorkbookPackageError)
    return answer(
      {
        error: error.message,
        code: error.code,
        ...(error.sheet ? { sheet: error.sheet } : {}),
        ...(error.rows.length ? { rows: error.rows } : {}),
      },
      422,
    );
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
