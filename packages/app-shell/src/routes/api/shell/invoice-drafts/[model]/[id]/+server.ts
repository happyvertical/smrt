import { hostFor } from '#lib/server/host.js';
import { guarded, ident, json, ownerOf, readJson } from '#lib/server/http.js';
import { authorCaller } from '#lib/server/owner.js';
import { EngineError } from '../../../../../../engine/errors.ts';
import { parseInvoiceDraftFacts } from '../../../../../../engine/transaction-drafts.ts';
import type { RequestHandler } from './$types';

/** Save one owner-reviewed invoice draft from an authorized sale. */
export const POST: RequestHandler = guarded(async (event) => {
  const owner = await ownerOf(event);
  const source = {
    model: ident(event.params.model, 'sale model'),
    id: ident(event.params.id, 'sale id'),
  };
  const {
    targetModel,
    expectedRevision,
    attemptId,
    afterRecordId,
    afterGeneration,
    facts,
    ...unexpected
  } = await readJson(event.request, 8192);
  if (
    Object.keys(unexpected).length ||
    typeof targetModel !== 'string' ||
    typeof expectedRevision !== 'string' ||
    !/^[a-f0-9]{64}$/.test(expectedRevision) ||
    (afterRecordId === undefined && afterGeneration !== undefined) ||
    (afterRecordId !== undefined &&
      (typeof afterRecordId !== 'string' ||
        typeof afterGeneration !== 'number' ||
        !Number.isSafeInteger(afterGeneration) ||
        afterGeneration < 0)) ||
    typeof attemptId !== 'string' ||
    !/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(
      attemptId,
    )
  )
    throw new EngineError('Enter a valid invoice draft request.');
  const input = {
    source,
    targetModel: ident(targetModel, 'invoice model'),
    expectedRevision,
    attemptId,
    ...(typeof afterRecordId === 'string' && typeof afterGeneration === 'number'
      ? {
          afterRecordId: ident(afterRecordId, 'current invoice id'),
          afterGeneration,
        }
      : {}),
    facts: parseInvoiceDraftFacts(facts),
  };
  const host = await hostFor('live');
  const draft = await host.createInvoiceDraft(authorCaller(owner, host), input);
  return json(draft, draft.reused ? 200 : 201);
});
