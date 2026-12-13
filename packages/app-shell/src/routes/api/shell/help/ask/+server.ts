import { guarded, json, ownerOf, readJson } from '#lib/server/http.js';
import { answerLocalHelp } from '#lib/server/local-help.js';
import type { RequestHandler } from './$types';

export const POST: RequestHandler = guarded(async (event) => {
  const owner = await ownerOf(event);
  const input = await readJson(event.request, 4096);
  return json(await answerLocalHelp(owner, input, event.request.signal));
});
