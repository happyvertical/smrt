import { cookbookModelCatalog } from '@happyvertical/smrt-core/app-models';
import { cookbookApiModelRefs } from '@happyvertical/smrt-core/cookbook';
import { adopt } from '@happyvertical/smrt-core/cookbook/engine';
import {
  CookbookToolError,
  type CookbookToolOptions,
} from '@happyvertical/smrt-core/cookbook/tools';
import {
  buildCookbookShell,
  type CookbookAppData,
} from '@happyvertical/smrt-svelte/cookbook/server';
import type { Cookbook } from '@happyvertical/smrt-types';

/** One compiled-coverage check for tool drafts and the durable editor. */
export function createCompositionAdmission(
  catalog: CookbookToolOptions['catalog'],
  hostedModels: readonly string[] | undefined,
) {
  if (hostedModels === undefined) return undefined;
  const hosted = new Set(hostedModels);
  const recipes = new Map(catalog.recipes.map((recipe) => [recipe.id, recipe]));

  function collectionRoutes(cookbook: Cookbook) {
    const shell = buildCookbookShell({
      cookbook,
      catalog: cookbookModelCatalog(catalog, cookbook.models),
    });
    return new Map(
      [...shell.entries.values()].map(({ id, recipeId, model }) => [
        JSON.stringify([id, recipeId, model.id]),
        model.id,
      ]),
    );
  }

  return (before: Cookbook, after: Cookbook) => {
    // Host publication also adopts the document and expands its dependencies.
    const current = adopt(catalog, before);
    const staged = adopt(catalog, after);
    const existingApi = new Set(cookbookApiModelRefs(current, recipes));
    const previousRoutes = collectionRoutes(current);
    const nextRoutes = collectionRoutes(staged);
    const introduced = new Set([
      ...cookbookApiModelRefs(staged, recipes).filter(
        (ref) => !existingApi.has(ref),
      ),
      ...[...nextRoutes]
        .filter(([binding]) => !previousRoutes.has(binding))
        .map(([, ref]) => ref),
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

export interface CookbookCollectionDefinition {
  name?: string;
  objectRef: string;
  replacedQualifiedNames?: readonly string[];
}

function collectionModelRefs(
  definitions: readonly CookbookCollectionDefinition[],
) {
  return definitions.flatMap(({ objectRef, replacedQualifiedNames }) => [
    objectRef,
    ...(replacedQualifiedNames ?? []),
  ]);
}

/** Use the stock model page's generated definitions and the app's authored scope. */
export function compiledCookbookCollectionModels(
  hostedModels: readonly string[] | undefined,
  definitions: readonly CookbookCollectionDefinition[],
  collectionFor?: (ref: string) => string | undefined,
) {
  if (hostedModels === undefined) return undefined;
  const generated = new Set(collectionModelRefs(definitions));
  const collections = new Set(
    definitions.flatMap(({ name }) => (name ? [name] : [])),
  );
  return new Set(
    hostedModels.filter((ref) => {
      if (generated.has(ref)) return true;
      // An STI subtype can own the web definition shared with this hosted ref.
      const collection = collectionFor?.(ref);
      return collection !== undefined && collections.has(collection);
    }),
  );
}

/** Project generated collection screens before a tenant or person lays them out. */
export function projectCookbookCollections(
  app: CookbookAppData,
  compiled: ReadonlySet<string> | undefined,
  dynamic: readonly CookbookCollectionDefinition[],
): CookbookAppData {
  if (compiled === undefined) return app;
  const supported = new Set([...compiled, ...collectionModelRefs(dynamic)]);
  return {
    ...app,
    cookbook: {
      ...app.cookbook,
      features: app.cookbook.features.filter((ref) => supported.has(ref)),
    },
    catalog: {
      ...app.catalog,
      recipes: app.catalog.recipes.map((recipe) => ({
        ...recipe,
        nav: recipe.nav.filter(({ model }) => supported.has(model)),
      })),
    },
  };
}
