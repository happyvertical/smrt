import { cookbookApiModelRefs } from '@happyvertical/smrt-core/cookbook';
import {
  CookbookToolError,
  type CookbookToolOptions,
} from '@happyvertical/smrt-core/cookbook/tools';
import type { Cookbook } from '@happyvertical/smrt-types';

/** One compiled-coverage check for tool drafts and the durable editor. */
export function createCompositionAdmission(
  catalog: CookbookToolOptions['catalog'],
  hostedModels: readonly string[] | undefined,
) {
  if (hostedModels === undefined) return undefined;
  const hosted = new Set(hostedModels);
  const recipes = new Map(catalog.recipes.map((recipe) => [recipe.id, recipe]));

  function navigationRefs(doc: Cookbook) {
    return doc.recipes.flatMap(
      (id) => recipes.get(id)?.nav.map(({ model }) => model) ?? [],
    );
  }

  return (before: Cookbook, after: Cookbook) => {
    const existingApi = new Set(cookbookApiModelRefs(before, recipes));
    const existingNavigation = new Set(navigationRefs(before));
    const introduced = new Set([
      ...cookbookApiModelRefs(after, recipes).filter(
        (ref) => !existingApi.has(ref),
      ),
      ...navigationRefs(after).filter((ref) => !existingNavigation.has(ref)),
    ]);
    const missing = [...introduced].filter((ref) => {
      if (hosted.has(ref)) return false;
      const models = after.models;
      const boundary = ref.lastIndexOf(':');
      // Authored runtime lists already have dynamic REST and WebMCP definitions.
      return !(
        models?.packageName === ref.slice(0, boundary) &&
        Object.hasOwn(models.lists, ref.slice(boundary + 1))
      );
    });
    if (missing.length > 0)
      throw new CookbookToolError(
        'unavailable',
        `These models are not compiled into the starter: ${missing.sort().join(', ')}. Add them to hostedModels in smrt.application.json and rebuild before applying this recipe change.`,
      );
  };
}
