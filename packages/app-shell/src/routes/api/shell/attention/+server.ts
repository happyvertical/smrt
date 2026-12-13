/**
 * What needs the owner's attention (smrt-attention). Owner session required.
 *
 * `GET /api/shell/attention` -> { items: { key, sourceId, id, title, href,
 *   data }[], count: number }
 * Sources: approvals waiting for a decision, changes waiting for Apply. The
 * tenant and recipient are the verified owner's; any failing source fails the
 * whole read (500), never an empty list (`lib/server/attention.ts`).
 */

import { loadAttention } from '#lib/server/attention.js';
import { guarded, json, ownerOf } from '#lib/server/http.js';
import type { RequestHandler } from './$types';

export const GET: RequestHandler = guarded(async (event) => {
  const owner = await ownerOf(event);
  const items = await loadAttention(owner);
  return json({ items, count: items.length });
});
