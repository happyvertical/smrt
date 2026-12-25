import { randomUUID } from 'node:crypto';
import { host } from '#lib/server/smrt.js';
import { OperationError } from '@happyvertical/smrt-core/operation-surface';
import { error, fail } from '@sveltejs/kit';
import { approvedOperationForms, operationFormView, parseOperationForm } from '../../../../lib/native-operations/forms.js';
import { nativeOperationForms, nativeRecordSetupLink } from '../../../../lib/server/native-recipes.js';
import { nativePage, type NativePageState } from '../../../../lib/native-operations/paging.js';
import { referenceLabels, scopeModels } from '../../../../lib/native-operations/profile-models.js';
import { distinctProducts } from '../../../../lib/server/product-labels.js';
import type { Actions, PageServerLoad } from './$types';

type Event = Parameters<PageServerLoad>[0];
type NativeSurface = NonNullable<typeof host.recipeSurfaces>;

async function admitted({ locals, params }: Pick<Event, 'locals' | 'params'>) {
  const surface = host.recipeSurfaces;
  if (!surface) error(404);
  const catalog = await surface.definitions(locals);
  const forms = approvedOperationForms(catalog, nativeOperationForms).filter(({ form }) => form.recipeId === params.recipe);
  const result = forms.find(({ form }) => form.operation === params.operation);
  if (!result) error(404);
  // A draft sale changes no stock until it is posted, so posting comes next.
  const next = params.operation === 'createDraftOrder' ? forms.find(({ form }) => form.operation === 'postMarketSale')?.form : undefined;
  return { surface, result, next };
}

async function choices(
  surface: NativeSurface,
  locals: Event['locals'],
  model: string,
  read: { ids: readonly string[] } | ReturnType<typeof nativePage>,
): Promise<{ options: { id: string; label: string }[]; more: boolean; searchable: boolean }> {
  const relation = referenceLabels[model];
  const result = 'ids' in read
    ? { rows: await surface.modelRowsByIds(model, locals, read.ids), more: false, searchable: false }
    : await surface.modelPage(model, locals, read.page, relation ? '' : read.search);
  if (!relation) {
    const label = surface.referenceLabelField(model);
    const options = label ? result.rows.flatMap((row) => {
      const value = row[label];
      return typeof value === 'string' && value.trim() ? [{ id: row.id, label: value }] : [];
    }) : [];
    return { ...result, options: model === scopeModels.product ? await distinctProducts(surface, locals, result.rows, options) : options };
  }
  const ids = result.rows.flatMap((row) => {
    const id = row[relation.field];
    return typeof id === 'string' && id ? [id] : [];
  });
  const labels = await choices(surface, locals, relation.model, { ids });
  const names = new Map(labels.options.map(({ id, label }) => [id, label]));
  return {
    more: result.more,
    searchable: false,
    options: result.rows.flatMap((row) => {
      const name = names.get(String(row[relation.field] ?? ''));
      const prefix = relation.prefixField ? row[relation.prefixField] : null;
      const ownLabel = typeof prefix === 'string' ? prefix.trim() : '';
      if (!name?.trim()) return relation.useOwnLabel && ownLabel ? [{ id: row.id, label: ownLabel }] : [];
      return [{ id: row.id, label: ownLabel ? `${ownLabel} (${name})` : name }];
    }),
  };
}

/** The currency of the newest order or imported sale, offered as the first answer. */
async function usualCurrency(surface: NativeSurface, event: Event): Promise<string | undefined> {
  const { rows } = await surface.modelPage(scopeModels.order, event.locals, 1, '').catch(() => ({ rows: [] as Record<string, unknown>[] }));
  if (typeof rows[0]?.currency === 'string') return rows[0].currency;
  // No imported sales, or none this person may read: they type it.
  const past = await host.workbookImport?.historyList({ event }).catch(() => undefined);
  return past?.sales[0]?.currency;
}

export const load: PageServerLoad = async (event) => {
  const { surface, result, next } = await admitted(event);
  const paging: Record<string, NativePageState> = {};
  const view = await operationFormView(result, async (model, field) => {
    const query = nativePage(event.url, field);
    const { options, more, searchable } = await choices(surface, event.locals, model, query);
    paging[field] = { ...query, more, searchable };
    return options;
  });
  const { cookbookApp } = await event.parent();
  const recipes = cookbookApp?.cookbook.recipes ?? [];
  // A required list with nothing in it: say which record to add, and where.
  const missing = view.fields.flatMap(({ name, label, model, required, options }) => {
    if (!required || !model || options?.length || paging[name]?.search || (paging[name]?.page ?? 1) > 1) return [];
    const link = nativeRecordSetupLink(model, recipes);
    return [{ name, label, href: link?.href ?? '/m/' + model.replace(/^@[^/]+\/smrt-/, '').replace(':', '/') + '?new=1' }];
  });
  const currency = view.fields.some(({ name }) => name === 'currency') ? await usualCurrency(surface, event) : undefined;
  return {
    view, paging, missing, currency, operationId: randomUUID(),
    next: next ? { title: next.title, href: `/operations/${encodeURIComponent(next.recipeId)}/${encodeURIComponent(next.operation)}` } : null,
  };
};

export const actions: Actions = {
  default: async (event) => {
    const { surface, result } = await admitted(event);
    const formData = await event.request.formData();
    const selected: Record<string, { id: string; label: string }> = {};
    const view = await operationFormView(result, async (model, field) => {
      const id = formData.get(field);
      if (typeof id !== 'string' || !id.trim() || id.trim().length > 200) return [];
      const { options } = await choices(surface, event.locals, model, { ids: [id.trim()] });
      if (options[0]) selected[field] = options[0];
      return options;
    });
    const parsed = parseOperationForm(result, view, formData);
    const operationId = String(parsed.input.operationId ?? randomUUID());
    if (parsed.invalidField) return fail(400, { values: parsed.values, selected, operationId, message: `Check ${parsed.invalidField}.`, insufficientStock: false });
    try {
      await surface.invoke(view.recipeId, view.operation, event.locals, parsed.input);
      return { success: view.success };
    } catch (failure) {
      if (failure instanceof OperationError) return fail(failure.status, { values: parsed.values, selected, operationId, message: failure.message, insufficientStock: /^Insufficient stock/.test(failure.message) });
      throw failure;
    }
  },
};
