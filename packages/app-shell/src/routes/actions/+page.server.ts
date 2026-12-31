import { loadError, ownerOf } from '#lib/server/http.js';
import { DEPENDS } from '#lib/ui/events.js';
import { load as loadApi, needOwner } from '#lib/ui/load.js';
import {
  operationForm,
  operationHref,
  operationTitle,
  type PackageOperationView,
} from '#lib/ui/operation-forms.js';
import type { PageServerLoad } from './$types';

/**
 * The actions of the packages this app has on (#6693), grouped by the recipe
 * that publishes them. Only the ones a form can hold are offered here; the
 * rest are still run by an assistant or the API.
 */
export const load: PageServerLoad = async (event) => {
  await ownerOf(event).catch((cause) => loadError(cause, event));
  const { parent, depends, fetch } = event;
  depends(DEPENDS.shell);
  const description = needOwner((await parent()).description);
  const { operations } = await loadApi<{ operations: PackageOperationView[] }>(
    fetch,
    '/api/shell/package-operations',
    'live',
  );
  const groups: {
    recipe: string;
    actions: { href: string; title: string; description: string }[];
  }[] = [];
  for (const operation of operations) {
    if (!operationForm(operation, description.models)) continue;
    let group = groups.find(({ recipe }) => recipe === operation.recipe);
    if (!group) {
      group = { recipe: operation.recipe, actions: [] };
      groups.push(group);
    }
    group.actions.push({
      href: operationHref(operation.recipe, operation.name),
      title: operationTitle(operation),
      description: operation.form?.consequence || operation.description,
    });
  }
  return { groups };
};
