import { guarded, json, ownerOf, readJson } from '#lib/server/http.js';
import { createPostedSale } from '#lib/server/sales.js';
import type { RequestHandler } from './$types';

export const POST: RequestHandler = guarded(async (event) => {
  const owner = await ownerOf(event);
  return json(await createPostedSale(owner, await readJson(event.request)));
});
