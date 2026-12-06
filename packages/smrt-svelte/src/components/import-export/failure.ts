import { SmrtWebRequestError } from '@happyvertical/smrt-web';
import type { ImportIssue } from './types.js';

/** Private presentation projection; retain opaque host errors as literal text. */
export function importExportFailure(
  error: unknown,
): Pick<ImportIssue, 'detailKey' | 'detailVariables'> & { detail: string } {
  if (error instanceof SmrtWebRequestError) {
    if (error.publicMessage !== undefined)
      return { detail: error.publicMessage };
    if (error.requestId) {
      return {
        detail: `The request failed. Reference: ${error.requestId}.`,
        detailKey: 'ui.importExport.failure.reference',
        detailVariables: { requestId: error.requestId },
      };
    }
    return {
      detail: 'The request failed. Please try again.',
      detailKey: 'ui.importExport.failure.generic',
    };
  }
  return { detail: error instanceof Error ? error.message : String(error) };
}
