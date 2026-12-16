import { cookbookApiModelRefs } from '@happyvertical/smrt-core/cookbook';
import { adopt } from '@happyvertical/smrt-core/cookbook/engine';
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
    const exposed = new Set(
      catalog.models.filter((model) => model.exposed).map((model) => model.id),
    );
    return [
      ...doc.recipes.flatMap(
        (id) => recipes.get(id)?.nav.map(({ model }) => model) ?? [],
      ),
      ...doc.features.filter((ref) => exposed.has(ref)),
    ];
  }

  return (before: Cookbook, after: Cookbook) => {
    // Host publication also adopts the document and expands its dependencies.
    const current = adopt(catalog, before);
    const staged = adopt(catalog, after);
    const existingApi = new Set(cookbookApiModelRefs(current, recipes));
    const existingNavigation = new Set(navigationRefs(current));
    const introduced = new Set([
      ...cookbookApiModelRefs(staged, recipes).filter(
        (ref) => !existingApi.has(ref),
      ),
      ...navigationRefs(staged).filter((ref) => !existingNavigation.has(ref)),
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
