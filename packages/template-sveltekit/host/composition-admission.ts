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
import {
  type CookbookCollectionDefinition,
  findCookbookCollection,
} from './collection-definitions.js';

export type { CookbookCollectionDefinition } from './collection-definitions.js';

/** One compiled-coverage check for tool drafts and the durable editor. */
export function createCompositionAdmission(
  catalog: CookbookToolOptions['catalog'],
  hostedModels: readonly string[] | undefined,
  compiledCollections?: () => ReadonlySet<string> | undefined,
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
    const compiled = compiledCollections?.() ?? hosted;
    const missing = new Set([
      ...cookbookApiModelRefs(staged, recipes).filter(
        (ref) => !existingApi.has(ref) && !hosted.has(ref),
      ),
      ...[...nextRoutes]
        .filter(
          ([binding, ref]) =>
            !previousRoutes.has(binding) && !compiled.has(ref),
        )
        .map(([, ref]) => ref),
    ]);
    const models = after.models;
    // Authored runtime lists already have dynamic REST and WebMCP definitions.
    if (models)
      for (const name of Object.keys(models.lists))
        missing.delete(`${models.packageName}:${name}`);
    if (missing.size > 0)
      throw new CookbookToolError(
        'unavailable',
        `These models are not compiled into the starter: ${[...missing].sort().join(', ')}. Check hostedModels in smrt.application.json and the generated collection definitions before applying this recipe change.`,
      );
  };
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
  definitions: readonly CookbookCollectionDefinition[] | undefined,
  collectionFor?: (ref: string) => string | undefined,
) {
  if (hostedModels === undefined || definitions === undefined) return undefined;
  return new Set(
    hostedModels.filter((ref) =>
      findCookbookCollection(definitions, ref, collectionFor?.(ref)),
    ),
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
