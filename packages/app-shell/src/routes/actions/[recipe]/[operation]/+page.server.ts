import { randomUUID } from 'node:crypto';
import {
  fieldBase,
  MAX_FORM_ROWS,
  operationFormView,
} from '@happyvertical/smrt-svelte/operations/forms';
import { error } from '@sveltejs/kit';
import { loadError, nativeText, ownerOf } from '#lib/server/http.js';
import { operationChoices } from '#lib/server/package-operations.js';
import { can } from '#lib/ui/access.js';
import { DEPENDS } from '#lib/ui/events.js';
import { recordLabel } from '#lib/ui/fields.js';
import { load as loadApi, needOwner } from '#lib/ui/load.js';
import {
  appModelFor,
  operationForm,
  operationTitle,
  type PackageOperationView,
} from '#lib/ui/operation-forms.js';
import type { RecordRow } from '#lib/ui/types.js';
import type { PageServerLoad } from './$types';

/**
 * One package action as a form (#6693). The page sends what was typed to
 * `/api/shell/package-operations/<recipe>/<operation>`, the same route an API
 * client uses, so the engine's caller check and the package's own rules
 * answer both.
 */
export const load: PageServerLoad = async (event) => {
  const owner = await ownerOf(event).catch((cause) => loadError(cause, event));
  const { params, parent, depends, fetch, url } = event;
  depends(DEPENDS.shell);
  depends(DEPENDS.records);
  const description = needOwner((await parent()).description);
  const { operations } = await loadApi<{ operations: PackageOperationView[] }>(
    fetch,
    '/api/shell/package-operations',
    'live',
  );
  const operation = operations.find(
    (o) => o.recipe === params.recipe && o.name === params.operation,
  );
  const admitted = operation && operationForm(operation, description.models);
  if (!operation || !admitted) error(404);
  // A list starts with one row to fill in and one spare; `?rows=` adds more.
  const asked = Number(url.searchParams.get('rows'));
  const rows = admitted.form.list
    ? Math.min(Math.max(2, Number.isInteger(asked) ? asked : 2), MAX_FORM_ROWS)
    : 1;
  const lists = new Map<string, Promise<{ id: string; label: string }[]>>();
  /** Lists the app has no model for: the page says where the gap is. */
  const unknown = new Set<string>();
  const view = await operationFormView(
    admitted,
    (model, name) => {
      // Every row of a list offers the same choices.
      const field = fieldBase(name);
      const listed =
        lists.get(field) ??
        (async () => {
          const found = await operationChoices(
            owner,
            model,
            admitted.form.fields[field]?.among,
          );
          const info = found && description.models[found.model];
          if (!found || !info) {
            unknown.add(field);
            return [];
          }
          return found.rows.map((row) => ({
            id: String(row.id),
            label: recordLabel(info, row as RecordRow),
          }));
        })();
      lists.set(field, listed);
      return listed;
    },
    rows,
    {
      priceForOne: await nativeText(event, 'app_shell.actions.price_for_one'),
      currency: await nativeText(event, 'app_shell.actions.currency'),
      date: await nativeText(event, 'app_shell.actions.date'),
      operation: await nativeText(event, 'app_shell.actions.request'),
    },
  );
  // A needed list with nothing in it: say which records to add, and where.
  // Two fields may point at one list (from a place, to a place): say it once.
  const told = new Set<string>();
  const missing = view.fields.flatMap(
    ({ name, label, model, required, options }) => {
      const field = fieldBase(name);
      if (name !== field || !required || !model || options?.length) return [];
      const app = appModelFor(description.models, model);
      if (!app || unknown.has(field) || told.has(app)) return [];
      told.add(app);
      // A list its package keeps is filled by another action, not by hand.
      return [{ label, model: app, addable: can(description, app, 'create') }];
    },
  );
  return {
    recipe: operation.recipe,
    operation: operation.name,
    title: operationTitle(operation),
    effect: operation.effect,
    admitted,
    view,
    missing,
    rows: admitted.form.list ? rows : null,
    // One key per form opened: sending it twice records it once.
    operationId: admitted.hiddenOperationId ? randomUUID() : null,
  };
};
