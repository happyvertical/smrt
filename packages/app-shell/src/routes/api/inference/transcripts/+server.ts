import { inferenceTranscriptResponse } from '@happyvertical/smrt-inference/server';
import { getShellDb } from '#lib/server/host.js';
import { guarded, ownerOf } from '#lib/server/http.js';
import { ownerSession } from '#lib/server/inference.js';
import { runAs } from '#lib/server/owner.js';
import type { RequestHandler } from './$types';
export const GET: RequestHandler = guarded(async (event) => {
  const owner = await ownerOf(event);
  return runAs(owner, async () =>
    inferenceTranscriptResponse(
      await getShellDb(),
      ownerSession(owner),
      owner.id,
      event.request,
    ),
  );
});
