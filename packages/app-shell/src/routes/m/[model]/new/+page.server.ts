import { redirect } from '@sveltejs/kit';
import { callerOf, loadError } from '#lib/server/http.js';
import { DEPENDS } from '#lib/ui/events.js';
import {
  loadReferences,
  loadRelated,
  needModel,
  needOwner,
} from '#lib/ui/load.js';
import { modelHref } from '#lib/ui/menu.js';
import { parseLinkParam } from '#lib/ui/related.js';
import type { PageServerLoad } from './$types';

export const load: PageServerLoad = async (event) => {
  // The owner, or staff: the record route re-checks every write per model.
  await callerOf(event).catch((cause) => loadError(cause, event));
  const { params, parent, depends, fetch, url } = event;
  depends(DEPENDS.records);
  const description = needOwner((await parent()).description);
  if (!Object.hasOwn(description.models, params.model)) redirect(303, '/');
  const info = needModel(description, params.model);
  // `?with=field:id` starts the record linked to another one (Add on a
  // record page); finishing returns to that record.
  const link = parseLinkParam(url.searchParams.get('with'), info);
  const posting = description.salePosting;
  const sale = posting?.sale.model === params.model;
  const saleOwner = sale && description.mode === 'live' && !description.staff;
  const addLater = saleOwner && url.searchParams.get('items') === 'later';
  const inventory =
    posting && saleOwner && !link && !addLater
      ? await loadRelated(fetch, posting.stock.model, 500, description.mode)
      : null;
  return {
    inventory,
    addLater,
    canCreate: !sale || saleOwner,
    model: params.model,
    prefill: link ? { [link.field]: link.id } : {},
    returnTo: link
      ? `${modelHref(link.ref)}/${encodeURIComponent(link.id)}`
      : null,
    references: await loadReferences(
      fetch,
      info.fields,
      description.models,
      description.mode,
    ),
  };
};
