import { guarded, HttpError, ownerOf } from '#lib/server/http.js';
import {
  applyPackageImport,
  proposePackageImport,
  readPackageImportUpload,
  reviewPackageImport,
} from '#lib/server/package-import.js';
import type { RequestHandler } from './$types';

/**
 * `propose` asks the assistant how to read the workbook; `review` says what
 * an import would do; `apply` does what was reviewed.
 */
export const POST: RequestHandler = guarded(async (event) => {
  const owner = await ownerOf(event);
  const { step } = event.params;
  if (step === 'propose')
    return proposePackageImport(
      owner,
      await readPackageImportUpload(event.request, 'note'),
    );
  if (step !== 'review' && step !== 'apply')
    throw new HttpError(404, 'Not found');
  const upload = await readPackageImportUpload(event.request);
  return step === 'review'
    ? reviewPackageImport(owner, upload)
    : applyPackageImport(owner, upload);
});
