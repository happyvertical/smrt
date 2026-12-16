import { cookbookModelCatalog } from '@happyvertical/smrt-core/app-models';
import { cookbookApiModelRefs } from '@happyvertical/smrt-core/cookbook';
import { adopt } from '@happyvertical/smrt-core/cookbook/engine';
import {
  CookbookToolError,
  type CookbookToolOptions,
} from '@happyvertical/smrt-core/cookbook/tools';
import { buildCookbookShell } from '@happyvertical/smrt-svelte/cookbook/server';
import { applyShellLayout } from '@happyvertical/smrt-svelte/workspace/layout';
import type { Cookbook } from '@happyvertical/smrt-types';

/** One compiled-coverage check for tool drafts and the durable editor. */
export function createCompositionAdmission(
  catalog: CookbookToolOptions['catalog'],
  hostedModels: readonly string[] | undefined,
) {
  if (hostedModels === undefined) return undefined;
  const hosted = new Set(hostedModels);
  const recipes = new Map(catalog.recipes.map((recipe) => [recipe.id, recipe]));

  function collectionNavigation(cookbook: Cookbook) {
    const shell = buildCookbookShell({
      cookbook,
      catalog: cookbookModelCatalog(catalog, cookbook.models),
    });
    const routes = new Map(
      [...shell.entries].map(([id, entry]) => [id, entry.model.id]),
    );
    const nav = applyShellLayout([], shell.navGroups, undefined, shell.layout);
    const visible = new Map<string, string>();
    for (const item of [
      ...nav.nav,
      ...nav.groups.flatMap(({ items }) => items),
    ]) {
      if (!item.id) continue;
      const ref = routes.get(item.id);
      if (ref) visible.set(item.id, ref);
    }
    return { routes, visible };
  }

  function introducedNavigation(
    before: ReadonlyMap<string, string>,
    after: ReadonlyMap<string, string>,
  ) {
    return [...after]
      .filter(([id, ref]) => before.get(id) !== ref)
      .map(([, ref]) => ref);
  }

  return (before: Cookbook, after: Cookbook) => {
    // Host publication also adopts the document and expands its dependencies.
    const current = adopt(catalog, before);
    const staged = adopt(catalog, after);
    const existingApi = new Set(cookbookApiModelRefs(current, recipes));
    const previousNavigation = collectionNavigation(current);
    const nextNavigation = collectionNavigation(staged);
    const introduced = new Set([
      ...cookbookApiModelRefs(staged, recipes).filter(
        (ref) => !existingApi.has(ref),
      ),
      // Hidden items still have addressable routes, and an existing hidden
      // item becoming visible must also satisfy the compiled surface.
      ...introducedNavigation(previousNavigation.routes, nextNavigation.routes),
      ...introducedNavigation(
        previousNavigation.visible,
        nextNavigation.visible,
      ),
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
