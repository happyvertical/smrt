import { guarded, HttpError, ownerOf } from '#lib/server/http.js';
import {
  applyPackageImport,
  readPackageImportUpload,
  reviewPackageImport,
} from '#lib/server/package-import.js';
import type { RequestHandler } from './$types';

/** `review` says what an import would do; `apply` does what was reviewed. */
export const POST: RequestHandler = guarded(async (event) => {
  const owner = await ownerOf(event);
  const { step } = event.params;
  if (step !== 'review' && step !== 'apply')
    throw new HttpError(404, 'Not found');
  const upload = await readPackageImportUpload(event.request);
  return step === 'review'
    ? reviewPackageImport(owner, upload)
    : applyPackageImport(owner, upload);
});
