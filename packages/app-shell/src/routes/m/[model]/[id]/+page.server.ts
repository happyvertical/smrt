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
  columnReferenceModels,
  relatedColumns,
  reverseRelations,
  TAB_ROWS,
} from '#lib/ui/related.js';
import type { Description, ModelInfo, RecordRow } from '#lib/ui/types.js';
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
  const host = await hostFor('live');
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
  const [record, references] = await Promise.all([
    loadApi<RecordRow>(
      fetch,
      `/api/shell/records/${encodeURIComponent(params.model)}/${encodeURIComponent(params.id)}`,
      description.mode,
    ),
    loadReferences(fetch, info.fields, description.models, description.mode),
  ]);
  const posting = description.salePosting;
  const saleId =
    posting?.line.model === params.model ? record[posting.line.sale] : null;
  const sale =
    typeof saleId === 'string' && posting
      ? await loadApi<RecordRow>(
          fetch,
          `/api/shell/records/${encodeURIComponent(posting.sale.model)}/${encodeURIComponent(saleId)}`,
          description.mode,
        )
      : posting?.sale.model === params.model
        ? record
        : null;
  const saleLocked = Boolean(
    sale && posting && sale[posting.sale.gross] != null,
  );
  // One level only: the records that link to this one, never theirs. The
  // routes check the owner and name the copy; counts come from the same
  // filtered records route the table uses.
  const relations = reverseRelations(description.models, params.model);
  const [referenceLinks, related] = await Promise.all([
    resolveReferenceLinks(who, info, record, description.models),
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
  relations.forEach((r, i) => {
    if (related[i].records.length === 0) return;
    for (const m of columnReferenceModels(
      relatedColumns(description.models[r.model], r.field),
    ))
      if (Object.hasOwn(description.models, m)) labelModels.add(m);
  });
  const relatedReferences = Object.fromEntries(
    await Promise.all(
      [...labelModels].map(
        async (m) =>
          [
            m,
            m in references
              ? references[m]
              : await loadRecords(fetch, m, 500, description.mode),
          ] as const,
      ),
    ),
  );
  return {
    saleLocked,
    model: params.model,
    record,
    references,
    referenceLinks,
    related,
    relatedReferences,
  };
};
