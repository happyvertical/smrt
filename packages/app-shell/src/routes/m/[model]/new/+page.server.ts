import { redirect } from '@sveltejs/kit';
import { hostFor } from '#lib/server/host.js';
import { callerOf, loadError, principalOfCaller } from '#lib/server/http.js';
import { transactionEntryAllowed } from '#lib/server/transactions.js';
import { can } from '#lib/ui/access.js';
import { documentDrafts } from '#lib/ui/document-drafts.js';
import { DEPENDS } from '#lib/ui/events.js';
import { recordLabel } from '#lib/ui/fields.js';
import {
  loadRecords,
  loadReferences,
  needModel,
  needOwner,
} from '#lib/ui/load.js';
import { modelHref } from '#lib/ui/menu.js';
import { recordParentHref, recordParentReturn } from '#lib/ui/record-return.js';
import { parseLinkParam } from '#lib/ui/related.js';
import {
  isTransactionLineModel,
  isTransactionParentField,
} from '#lib/ui/transaction-lines.js';
import { purchaseOrderDraftDefaults } from '../../../../engine/transaction-drafts.ts';
import { transactionSegment } from '../../../../engine/transaction-projection.ts';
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
  const host = await hostFor(description.mode);
  const parentEntryOnly = isTransactionLineModel(host.def, params.model);
  const parentInfo =
    link && Object.hasOwn(description.models, link.ref)
      ? description.models[link.ref]
      : undefined;
  const principal = parentEntryOnly
    ? await principalOfCaller(who, host.def)
    : null;
  const parentRow =
    parentEntryOnly &&
    principal &&
    link &&
    parentInfo &&
    can(description, params.model, 'create') &&
    transactionSegment(link.id) &&
    isTransactionParentField(host.def, params.model, link.field, link.ref) &&
    (await transactionEntryAllowed(() =>
      host.checkTransactionParentForCreate(
        principal,
        params.model,
        link.field,
        link.id,
      ),
    ))
      ? await host.get(principal, link.ref, link.id)
      : null;
  const transactionParent =
    link && parentInfo && parentRow?.id === link.id
      ? {
          field: link.field,
          id: link.id,
          label: recordLabel(parentInfo, { ...parentRow, id: link.id }),
          href:
            recordParentReturn(
              link.ref,
              link.id,
              url.searchParams.get('returnTo'),
            ) ?? recordParentHref(link.ref, link.id),
        }
      : null;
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
  const authorizedLink = !parentEntryOnly ? link : transactionParent;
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
    canCreate:
      (!sale || saleOwner) && (!parentEntryOnly || Boolean(transactionParent)),
    parentEntryOnly,
    transactionParent,
    model: params.model,
    documentDraft: draft?.label ?? null,
    prefill: {
      ...defaults,
      ...draft?.prefill,
      ...(authorizedLink ? { [authorizedLink.field]: authorizedLink.id } : {}),
    },
    returnTo: parentEntryOnly
      ? (transactionParent?.href ?? null)
      : link
        ? `${modelHref(link.ref)}/${encodeURIComponent(link.id)}`
        : null,
    references:
      parentEntryOnly && !transactionParent
        ? {}
        : await loadReferences(
            fetch,
            transactionParent
              ? Object.fromEntries(
                  Object.entries(info.fields).filter(
                    ([field]) => field !== transactionParent.field,
                  ),
                )
              : info.fields,
            description.models,
            description.mode,
          ),
  };
};
