import { redirect } from '@sveltejs/kit';
import { hostFor } from '#lib/server/host.js';
import {
  type AuthenticatedCaller,
  assertNativeRecordId,
  callerOf,
  ident,
  loadError,
  principalOfCaller,
} from '#lib/server/http.js';
import { protectedSaleLocked } from '#lib/server/sale-record-locks.js';
import {
  readTransactionDocument,
  transactionEntryAllowed,
} from '#lib/server/transactions.js';
import { DEPENDS } from '#lib/ui/events.js';
import { recordLabel } from '#lib/ui/fields.js';
import {
  load as loadApi,
  loadRecords,
  loadReferences,
  loadRelated,
  needModel,
  needOwner,
} from '#lib/ui/load.js';
import { modelHref } from '#lib/ui/menu.js';
import {
  recordParentHref,
  recordParentReturn,
  recordReturnHref,
} from '#lib/ui/record-return.js';
import {
  columnReferenceModels,
  internalWorkbookSources,
  relatedColumnsFor,
  reverseRelations,
  saleItemRelation,
  TAB_ROWS,
} from '#lib/ui/related.js';
import {
  isTransactionLineModel,
  isTransactionParentField,
} from '#lib/ui/transaction-lines.js';
import type { Description, ModelInfo, RecordRow } from '#lib/ui/types.js';
import { recordLabelFields } from '../../../../engine/record-search-contract.js';
import type { PageServerLoad } from './$types';

function isProfileSegment(value: unknown): value is string {
  // URL normalization resolves dot segments, and the model's new route is reserved.
  if (typeof value !== 'string' || ['.', '..', 'new'].includes(value))
    return false;
  try {
    ident(value, 'reference');
    return true;
  } catch {
    return false;
  }
}

async function resolveReferenceLinks(
  host: Awaited<ReturnType<typeof hostFor>>,
  who: AuthenticatedCaller,
  info: ModelInfo,
  record: RecordRow,
  models: Description['models'],
) {
  const candidates = Object.entries(info.fields).flatMap(([field, def]) => {
    const model = def.ref;
    const id = record[field];
    return def.type === 'reference' &&
      !def.hidden &&
      isProfileSegment(model) &&
      Object.hasOwn(models, model) &&
      isProfileSegment(id)
      ? [{ field, model, id }]
      : [];
  });
  if (candidates.length === 0) return {};

  // Use the same host and caller as the record GET. Keep the exact reads
  // independent of the editor's bounded options, and send only link text and href.
  const caller = await principalOfCaller(who, host.def);
  const found = await Promise.all(
    candidates.map(async ({ field, model, id }) => {
      const target = await host.get(caller, model, id).catch(() => null);
      if (target?.id !== id) return null;
      return [
        field,
        {
          href: `${modelHref(model)}/${encodeURIComponent(target.id)}`,
          label: recordLabel(models[model], { ...target, id: target.id }),
        },
      ] as const;
    }),
  );
  return Object.fromEntries(found.filter((entry) => entry !== null));
}

export const load: PageServerLoad = async (event) => {
  // The owner, or staff: the record route re-checks every read per model.
  const who = await callerOf(event).catch((cause) => loadError(cause, event));
  const { params, parent, depends, fetch } = event;
  depends(DEPENDS.records);
  const description = needOwner((await parent()).description);
  if (!Object.hasOwn(description.models, params.model)) redirect(303, '/');
  const info = needModel(description, params.model);
  await assertNativeRecordId(params.id, event);
  const host = await hostFor(description.mode);
  const rawReturn = event.url.searchParams.get('returnTo');
  const listReturn = recordReturnHref(params.model, rawReturn);
  const [record, references, transaction] = await Promise.all([
    loadApi<RecordRow>(
      fetch,
      `/api/shell/records/${encodeURIComponent(params.model)}/${encodeURIComponent(params.id)}`,
      description.mode,
    ),
    loadReferences(fetch, info.fields, description.models, description.mode),
    readTransactionDocument(host, who, params.model, params.id, listReturn),
  ]);
  const principal = await principalOfCaller(who, host.def);
  const lineLocked =
    isTransactionLineModel(host.def, params.model) &&
    !(await transactionEntryAllowed(() =>
      host.checkTransactionLineParents(principal, params.model, params.id),
    ));
  const posting = description.salePosting;
  const saleLocked =
    (host.def.salePosting?.sale.model === params.model ||
      host.def.salePosting?.line.model === params.model) &&
    (await protectedSaleLocked(host, principal, params.model, record));
  const relevantDocument = host.def.transactions?.some(
    ({ kind, model, lines }) =>
      (kind === 'invoice' || kind === 'purchase-order') &&
      (model === params.model || lines.model === params.model),
  );
  const documentLocked = relevantDocument
    ? (await host.documentRecordState(principal, params.model, params.id))
        .locked
    : false;
  // Other relationships retain their ordinary bounded browse previews. The
  // transaction's line items have their own exact, authorized document read.
  const relations = reverseRelations(description.models, params.model).filter(
    ({ key }) => key !== transaction?.lineRelationKey,
  );
  const [referenceLinks, related] = await Promise.all([
    resolveReferenceLinks(host, who, info, record, description.models),
    Promise.all(
      relations.map(async (r) => {
        const out = await loadRelated(
          fetch,
          r.model,
          TAB_ROWS,
          description.mode,
          { field: r.field, id: record.id },
        );
        return { key: r.key, ...out };
      }),
    ),
  ]);
  // Labels for the link cells those tables show (never this model's own).
  const labelModels = new Set<string>();
  const saleProducts = new Set<string>();
  relations.forEach((r, i) => {
    if (related[i].records.length === 0) return;
    const line = saleItemRelation(posting, params.model, r);
    if (line)
      for (const item of related[i].records) {
        const id = item[line.product];
        if (isProfileSegment(id)) saleProducts.add(id);
      }
    for (const m of columnReferenceModels(
      relatedColumnsFor(description, params.model, r),
    ))
      if (Object.hasOwn(description.models, m)) labelModels.add(m);
  });
  const relatedReferences = Object.fromEntries(
    await Promise.all(
      [...labelModels].map(async (model) => {
        const rows = Object.hasOwn(references, model)
          ? references[model]
          : await loadRecords(fetch, model, 500, description.mode);
        if (model !== posting?.stock.model || !saleProducts.size)
          return [model, rows] as const;
        const loaded = new Set(rows.map(({ id }) => id));
        const missing = [...saleProducts].filter((id) => !loaded.has(id));
        if (!missing.length) return [model, rows] as const;
        const host = await hostFor(description.mode);
        const principal = await principalOfCaller(who, host.def);
        // Products on the shown items can fall outside the bounded picker list.
        const products = await host
          .listByIds(principal, model, missing)
          .catch(() => []);
        const { fields, titleField } = description.models[model];
        const labelFields = recordLabelFields(fields, titleField);
        const labels: RecordRow[] = products.flatMap((product) =>
          typeof product.id === 'string'
            ? [
                {
                  id: product.id,
                  ...Object.fromEntries(
                    labelFields.map((field) => [field, product[field]]),
                  ),
                },
              ]
            : [],
        );
        const withLabels = [...rows, ...labels];
        return [model, withLabels] as const;
      }),
    ),
  );
  const parentOrigin = Object.entries(referenceLinks).flatMap(
    ([field, link]) => {
      const model = info.fields[field].ref;
      const id = record[field];
      if (
        !model ||
        typeof id !== 'string' ||
        !isTransactionParentField(host.def, params.model, field, model)
      )
        return [];
      const href = recordParentReturn(model, id, rawReturn);
      return href ? [{ href, label: link.label }] : [];
    },
  )[0];
  const transactionLineModels = Object.keys(description.models).filter(
    (model) => isTransactionLineModel(host.def, model),
  );
  // Only the actual editable parent can offer line creation, even when an
  // unreadable or disabled transaction view falls back to generic relations.
  const lineRelations = reverseRelations(
    description.models,
    params.model,
  ).filter(({ model, field }) =>
    isTransactionParentField(host.def, model, field, params.model),
  );
  const editableLineRelations =
    saleLocked || documentLocked || !lineRelations.length
      ? []
      : (
          await Promise.all(
            lineRelations.map(async ({ model, field, key }) =>
              (await transactionEntryAllowed(() =>
                host.checkTransactionParentForCreate(
                  principal,
                  model,
                  field,
                  record.id,
                ),
              ))
                ? key
                : undefined,
            ),
          )
        ).filter((key): key is string => key !== undefined);

  return {
    saleLocked,
    documentLocked,
    lineLocked,
    model: params.model,
    record,
    references,
    referenceLinks,
    related,
    relatedReferences,
    transaction,
    returnTo: listReturn,
    parentOrigin,
    parentHref: recordParentHref(params.model, record.id, listReturn),
    transactionLineModels,
    internalWorkbookSourceModels: internalWorkbookSources(
      host.def,
      description.models,
    ),
    editableLineRelations,
  };
};
