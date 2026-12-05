import { inferenceHistoryResponse } from '@happyvertical/smrt-inference/server';
import { guarded, ownerOf } from '#lib/server/http.js';
import {
  ownerSession,
  shellInferenceController,
} from '#lib/server/inference.js';
import { runAs } from '#lib/server/owner.js';
import type { RequestHandler } from './$types';
export const POST: RequestHandler = guarded(async (event) => {
  const owner = await ownerOf(event);
  return runAs(owner, () =>
    inferenceHistoryResponse(
      shellInferenceController(),
      ownerSession(owner),
      event.request,
    ),
  );
});
