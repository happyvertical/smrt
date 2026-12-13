import { guarded, json, ownerOf } from '#lib/server/http.js';
import { describeLocalHelp } from '#lib/server/local-help.js';
import type { RequestHandler } from './$types';

export const GET: RequestHandler = guarded(async (event) => {
  const owner = await ownerOf(event);
  return json(await describeLocalHelp(owner));
});
