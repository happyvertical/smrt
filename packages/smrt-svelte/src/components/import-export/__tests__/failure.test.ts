import { SmrtWebRequestError } from '@happyvertical/smrt-web';
import { expect, it } from 'vitest';
import { importExportFailure } from '../failure.js';

it('uses typed provenance without parsing names, prefixes, text or HTTP status', () => {
  const diagnostic = '[smrt-web] items request failed: server error';
  const ordinary = new Error(diagnostic);
  ordinary.name = 'SmrtWebRequestError';
  expect(importExportFailure(ordinary)).toEqual({ detail: diagnostic });
  expect(importExportFailure(new SmrtWebRequestError(diagnostic))).toEqual({
    detail: 'The request failed. Please try again.',
    detailKey: 'ui.importExport.failure.generic',
  });
  expect(importExportFailure('Unknown item')).toEqual({
    detail: 'Unknown item',
  });
});

it('preserves exact public source text, including empty and diagnostic-looking text', () => {
  for (const message of ['', 'Unknown item', '[smrt-web] literal user text']) {
    expect(
      importExportFailure(
        new SmrtWebRequestError(
          'diagnostic',
          undefined,
          422,
          'invalid_input',
          undefined,
          message,
        ),
      ),
    ).toEqual({ detail: message });
  }
});

it('uses the retained reference without retaining a typed private diagnostic', () => {
  const requestId = 'a94aca10-d898-4dc6-beb8-973a5f632655';
  expect(
    importExportFailure(
      new SmrtWebRequestError(
        'SERVER_PRIVATE_FIXTURE',
        undefined,
        500,
        undefined,
        requestId,
      ),
    ),
  ).toEqual({
    detail: `The request failed. Reference: ${requestId}.`,
    detailKey: 'ui.importExport.failure.reference',
    detailVariables: { requestId },
  });
});
