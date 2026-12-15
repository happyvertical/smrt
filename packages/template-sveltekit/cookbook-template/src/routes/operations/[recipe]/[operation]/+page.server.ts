import { randomUUID } from 'node:crypto';
import { host } from '#lib/server/smrt.js';
import { OperationError } from '@happyvertical/smrt-core/operation-surface';
import { error, fail } from '@sveltejs/kit';
import { approvedOperationForms, operationFormView, parseOperationForm } from '../../../../lib/native-operations/forms.js';
import { nativeOperationForms } from '../../../../lib/server/native-recipes.js';
import { referenceLabels } from '../../../../lib/native-operations/profile-models.js';
import type { Actions, PageServerLoad } from './$types';

type Event = Parameters<PageServerLoad>[0];
type NativeSurface = NonNullable<typeof host.recipeSurfaces>;

async function admitted({ locals, params }: Pick<Event, 'locals' | 'params'>) {
  const surface = host.recipeSurfaces;
  if (!surface) error(404);
  const catalog = await surface.definitions(locals);
  const result = approvedOperationForms(catalog, nativeOperationForms).find(({ form }) => form.recipeId === params.recipe && form.operation === params.operation);
  if (!result) error(404);
  const references = new Map<string, ReturnType<typeof surface.references>>();
  function choices(model: string): ReturnType<NativeSurface['references']> {
    const prior = references.get(model);
    if (prior) return prior;
    const found = (async () => {
      const relation = referenceLabels[model];
      if (!relation) return (surface as NativeSurface).references(model, locals);
      const [rows, labels] = await Promise.all([
        (surface as NativeSurface).modelRows(model, locals),
        choices(relation.model),
      ]);
      const names = new Map(labels.map(({ id, label }) => [id, label]));
      return rows.flatMap((row) => {
        const name = names.get(String(row[relation.field] ?? ''));
        const prefix = relation.prefixField ? row[relation.prefixField] : null;
        const ownLabel = typeof prefix === 'string' ? prefix.trim() : '';
        if (!name?.trim()) return relation.useOwnLabel && ownLabel ? [{ id: row.id, label: ownLabel }] : [];
        return [{ id: row.id, label: ownLabel ? `${ownLabel} (${name})` : name }];
      });
    })();
    references.set(model, found);
    return found;
  }
  const view = await operationFormView(result, choices);
  return { surface, result, view };
}

export const load: PageServerLoad = async (event) => {
  const { view } = await admitted(event);
  return { view, operationId: randomUUID() };
};

export const actions: Actions = {
  default: async (event) => {
    const { surface, result, view } = await admitted(event);
    const parsed = parseOperationForm(result, view, await event.request.formData());
    const operationId = String(parsed.input.operationId ?? randomUUID());
    if (parsed.invalidField) return fail(400, { values: parsed.values, operationId, message: `Check ${parsed.invalidField}.` });
    try {
      await surface.invoke(view.recipeId, view.operation, event.locals, parsed.input);
      return { success: view.success };
    } catch (failure) {
      if (failure instanceof OperationError) return fail(failure.status, { values: parsed.values, operationId, message: failure.message });
      throw failure;
    }
  },
};
