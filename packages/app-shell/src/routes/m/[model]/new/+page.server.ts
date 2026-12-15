import { redirect } from '@sveltejs/kit';
import { hostFor } from '#lib/server/host.js';
import { callerOf, loadError } from '#lib/server/http.js';
import { documentDrafts } from '#lib/ui/document-drafts.js';
import { DEPENDS } from '#lib/ui/events.js';
import {
  loadRecords,
  loadReferences,
  needModel,
  needOwner,
} from '#lib/ui/load.js';
import { modelHref } from '#lib/ui/menu.js';
import { parseLinkParam } from '#lib/ui/related.js';
import { purchaseOrderDraftDefaults } from '../../../../engine/transaction-drafts.ts';
import type { PageServerLoad } from './$types';

export const load: PageServerLoad = async (event) => {
  // The owner, or staff: the record route re-checks every write per model.
  const who = await callerOf(event).catch((cause) => loadError(cause, event));
  const { params, parent, depends, fetch, url } = event;
  depends(DEPENDS.records);
  const description = needOwner((await parent()).description);
  if (!Object.hasOwn(description.models, params.model)) redirect(303, '/');
  const info = needModel(description, params.model);
  // `?with=field:id` starts the record linked to another one (Add on a
  // record page); finishing returns to that record.
  const link = parseLinkParam(url.searchParams.get('with'), info);
  const draft = documentDrafts(description).find(
    (document) => document.model === params.model,
  );
  const defaults =
    draft?.kind === 'purchase-order' && who.kind === 'owner'
      ? purchaseOrderDraftDefaults((await hostFor('live')).def, params.model)
      : {};
  const posting = description.salePosting;
  const sale = posting?.sale.model === params.model;
  const saleOwner = sale && description.mode === 'live' && !description.staff;
  const addLater = saleOwner && url.searchParams.get('items') === 'later';
  const productLimit = 500;
  const products =
    posting && saleOwner && !link && !addLater
      ? await loadRecords(
          fetch,
          posting.stock.model,
          productLimit + 1,
          description.mode,
        )
      : null;
  return {
    inventory: products
      ? {
          records: products.slice(0, productLimit),
          truncated: products.length > productLimit,
        }
      : null,
    addLater,
    canCreate: !sale || saleOwner,
    model: params.model,
    documentDraft: draft?.label ?? null,
    prefill: {
      ...defaults,
      ...draft?.prefill,
      ...(link ? { [link.field]: link.id } : {}),
    },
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
