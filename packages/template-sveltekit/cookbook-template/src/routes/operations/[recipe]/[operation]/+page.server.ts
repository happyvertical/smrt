import { randomUUID } from 'node:crypto';
import { OperationError } from '@happyvertical/smrt-core/operation-surface';
import {
  approvedOperationForms,
  fieldBase,
  MAX_FORM_ROWS,
  operationFormView,
  parseOperationForm,
  type RecordPageState,
  recordPage,
  recordValues,
  sentRows,
} from '@happyvertical/smrt-svelte/operations/forms';
import { error, fail, redirect } from '@sveltejs/kit';
import { host } from '#lib/server/smrt.js';
import {
  referenceLabels,
  scopeModels,
} from '../../../../lib/native-operations/profile-models.js';
import {
  nativeOperationForms,
  nativeRecordSetupLink,
} from '../../../../lib/server/native-recipes.js';
import { distinctProducts } from '../../../../lib/server/product-labels.js';
import type { Actions, PageServerLoad } from './$types';

type Event = Parameters<PageServerLoad>[0];
type NativeSurface = NonNullable<typeof host.recipeSurfaces>;

async function admitted({ locals, params }: Pick<Event, 'locals' | 'params'>) {
  const surface = host.recipeSurfaces;
  if (!surface) error(404);
  const catalog = await surface.definitions(locals);
  const forms = approvedOperationForms(catalog, nativeOperationForms).filter(
    ({ form }) => form.recipeId === params.recipe,
  );
  const result = forms.find(({ form }) => form.operation === params.operation);
  if (!result) error(404);
  // A draft sale changes no stock until it is posted, so posting comes next.
  const next =
    params.operation === 'createDraftOrder' ||
    params.operation === 'changeDraftOrder'
      ? forms.find(({ form }) => form.operation === 'postMarketSale')?.form
      : undefined;
  return { surface, result, next };
}

async function choices(
  surface: NativeSurface,
  locals: Event['locals'],
  model: string,
  read: { ids: readonly string[] } | ReturnType<typeof recordPage>,
  among?: { field: string; values: readonly string[] },
): Promise<{
  options: { id: string; label: string }[];
  more: boolean;
  searchable: boolean;
}> {
  const relation = referenceLabels[model];
  const result =
    'ids' in read
      ? {
          rows: await surface.modelRowsByIds(model, locals, read.ids),
          more: false,
          searchable: false,
        }
      : await surface.modelPage(
          model,
          locals,
          read.page,
          relation ? '' : read.search,
          among,
        );
  if (!relation) {
    const label = surface.referenceLabelField(model);
    const options = label
      ? result.rows.flatMap((row) => {
          const value = row[label];
          return typeof value === 'string' && value.trim()
            ? [{ id: row.id, label: value }]
            : [];
        })
      : [];
    return {
      ...result,
      options:
        model === scopeModels.product
          ? await distinctProducts(surface, locals, result.rows, options)
          : options,
    };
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
      if (!name?.trim())
        return relation.useOwnLabel && ownLabel
          ? [{ id: row.id, label: ownLabel }]
          : [];
      return [{ id: row.id, label: ownLabel ? `${ownLabel} (${name})` : name }];
    }),
  };
}

const ordersHref = '/m/commerce/Order';
/** A sale with no reference and no customer name still has to be told apart. */
const unnamed = (id: string) => ({ id, label: `#${id.slice(0, 8)}` });
const orderHref = (id: string) =>
  `${ordersHref}?record=${encodeURIComponent(id)}`;

/** The stored sale a form opens on, with what the form should start from. */
async function opened(
  surface: NativeSurface,
  event: Event,
  form: Awaited<ReturnType<typeof admitted>>['result']['form'],
) {
  if (!form.record) return null;
  const { model, among } = form.fields[form.record];
  const id = event.url.searchParams.get('record');
  if (!id || id.length > 200 || model !== scopeModels.order) {
    // This form replaces the whole sale, so it cannot start from nothing.
    if (form.list) redirect(303, ordersHref);
    return null;
  }
  const record = await surface.modelRecord(model, id, event.locals);
  if (!record) error(404);
  // After a post the status has just changed; its answer is shown first.
  if (
    event.request.method !== 'POST' &&
    among &&
    !among.values.includes(String(record[among.field]))
  )
    redirect(303, orderHref(record.id));
  const lines = form.list
    ? await surface.modelChildren(
        scopeModels.line,
        'contractId',
        record.id,
        event.locals,
      )
    : [];
  if (lines.length > MAX_FORM_ROWS - 1)
    error(400, 'This sale has too many products to change here.');
  const values = recordValues(form, record, lines);
  const selected: Record<string, { id: string; label: string }> = {};
  for (const [name, value] of Object.entries(values)) {
    const field = form.fields[fieldBase(name)];
    if (field.widget !== 'reference' || !field.model || !value) continue;
    const [option] = (
      await choices(surface, event.locals, field.model, { ids: [value] })
    ).options;
    // A record nobody can name any more is chosen again, not kept unseen.
    if (option) selected[name] = option;
    else if (name === form.record) selected[name] = unnamed(record.id);
    else delete values[name];
  }
  return {
    values,
    selected,
    rows: lines.length + 1,
    href: orderHref(record.id),
  };
}

/** The currency of the newest order or imported sale, offered as the first answer. */
async function usualCurrency(
  surface: NativeSurface,
  event: Event,
): Promise<string | undefined> {
  const { rows } = await surface
    .modelPage(scopeModels.order, event.locals, 1, '')
    .catch(() => ({ rows: [] as Record<string, unknown>[] }));
  if (typeof rows[0]?.currency === 'string') return rows[0].currency;
  // No imported sales, or none this person may read: they type it.
  const past = await host.workbookImport
    ?.historyList({ event })
    .catch(() => undefined);
  return past?.sales[0]?.currency;
}

export const load: PageServerLoad = async (event) => {
  const { surface, result, next } = await admitted(event);
  const record = await opened(surface, event, result.form);
  const paging: Record<string, RecordPageState> = {};
  const lists = new Map<string, Promise<{ id: string; label: string }[]>>();
  const view = await operationFormView(
    result,
    (model, name) => {
      // Every row of a list offers the same choices.
      const field = fieldBase(name);
      if (record && field === result.form.record)
        return Promise.resolve([record.selected[field]]);
      const listed =
        lists.get(field) ??
        (async () => {
          const query = recordPage(event.url, field);
          const { options, more, searchable } = await choices(
            surface,
            event.locals,
            model,
            query,
            result.form.fields[field].among,
          );
          paging[field] = { ...query, more, searchable };
          return options;
        })();
      lists.set(field, listed);
      return listed;
    },
    record?.rows,
  );
  const { cookbookApp } = await event.parent();
  const recipes = cookbookApp?.cookbook.recipes ?? [];
  // A required list with nothing in it: say which record to add, and where.
  const missing = view.fields.flatMap(
    ({ name, label, model, required, options }) => {
      // Rows of a list share the paging kept under the first row's name.
      const paged = paging[fieldBase(name)];
      if (
        !required ||
        !model ||
        options?.length ||
        paged?.search ||
        (paged?.page ?? 1) > 1
      )
        return [];
      // An order comes from its own task, so its list is the place to look.
      if (name === view.record)
        return [
          {
            name,
            label,
            href:
              model === scopeModels.purchaseOrder
                ? '/m/commerce/PurchaseOrder'
                : ordersHref,
            choose: true,
          },
        ];
      const link = nativeRecordSetupLink(model, recipes);
      return [
        {
          name,
          label,
          href:
            link?.href ??
            '/m/' +
              model.replace(/^@[^/]+\/smrt-/, '').replace(':', '/') +
              '?new=1',
          choose: false,
        },
      ];
    },
  );
  const currency =
    !record && view.fields.some(({ name }) => name === 'currency')
      ? await usualCurrency(surface, event)
      : undefined;
  return {
    view,
    paging,
    missing,
    currency,
    operationId: randomUUID(),
    record: record && {
      values: record.values,
      selected: record.selected,
      href: record.href,
    },
    next: next
      ? {
          title: next.title,
          href: `/operations/${encodeURIComponent(next.recipeId)}/${encodeURIComponent(next.operation)}`,
        }
      : null,
  };
};

export const actions: Actions = {
  default: async (event) => {
    const { surface, result } = await admitted(event);
    const formData = await event.request.formData();
    const selected: Record<string, { id: string; label: string }> = {};
    const view = await operationFormView(
      result,
      async (model, field) => {
        const id = formData.get(field);
        if (typeof id !== 'string' || !id.trim() || id.trim().length > 200)
          return [];
        const { options } = await choices(surface, event.locals, model, {
          ids: [id.trim()],
        });
        if (!options.length && field === result.form.record) {
          const record = await surface.modelRecord(
            model,
            id.trim(),
            event.locals,
          );
          if (record) options.push(unnamed(record.id));
        }
        if (options[0]) selected[field] = options[0];
        return options;
      },
      sentRows(result.form, formData),
    );
    const parsed = parseOperationForm(result, view, formData);
    const operationId = String(parsed.input.operationId ?? randomUUID());
    if (parsed.emptyList && !parsed.invalidField)
      return fail(400, {
        values: parsed.values,
        selected,
        operationId,
        message: '',
        emptyList: true,
        insufficientStock: false,
      });
    if (parsed.invalidField)
      return fail(400, {
        values: parsed.values,
        selected,
        operationId,
        message: `Check ${parsed.invalidField}.`,
        emptyList: false,
        insufficientStock: false,
      });
    try {
      const saved = (await surface.invoke(
        view.recipeId,
        view.operation,
        event.locals,
        parsed.input,
      )) as { receipt?: { contractId?: unknown } } | undefined;
      const order = saved?.receipt?.contractId;
      // What was just recorded is where a person goes next, not a blank form.
      return {
        success: view.success,
        ...(view.recipeId === 'commerce.market-stock' &&
        typeof order === 'string'
          ? { order }
          : {}),
      };
    } catch (failure) {
      if (failure instanceof OperationError)
        return fail(failure.status, {
          values: parsed.values,
          selected,
          operationId,
          message: failure.message,
          emptyList: false,
          insufficientStock: /^Insufficient stock/.test(failure.message),
        });
      throw failure;
    }
  },
};
