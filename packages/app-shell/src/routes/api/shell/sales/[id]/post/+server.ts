import { guarded, ident, json, ownerOf } from '#lib/server/http.js';
import { postSale } from '#lib/server/sales.js';
import type { RequestHandler } from './$types';

export const POST: RequestHandler = guarded(async (event) => {
  const owner = await ownerOf(event);
  return json(await postSale(owner, ident(event.params.id, 'id')));
});
