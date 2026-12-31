import type { InstalledRecipeRelationships } from '@happyvertical/smrt-core/cookbook/engine';
import type { RecipeSurfaceDefinition } from '@happyvertical/smrt-core/operation-surface';

export function exactlyOne<T>(items: readonly T[], description: string): T {
  if (items.length !== 1)
    throw new Error(`Expected one installed ${description}`);
  return items[0];
}

export function recipeIn(
  manifest: InstalledRecipeRelationships,
  recipeId: string,
) {
  const recipe = manifest.recipes.find(({ id }) => id === recipeId);
  if (!recipe)
    throw new Error(`Missing recipe ${recipeId} in ${manifest.packageName}`);
  return recipe;
}

/** Reconcile a package's actual operation definitions with an exact installed offer. */
export function declaredSurfaceOffer(
  manifest: InstalledRecipeRelationships,
  surface: Pick<RecipeSurfaceDefinition, 'recipeId' | 'operations'>,
) {
  const recipe = recipeIn(manifest, surface.recipeId);
  const names = new Set(surface.operations.map(({ name }) => name));
  const declared = recipe.relationships?.offers ?? [];
  return exactlyOne(
    declared.filter(({ operations }) => {
      const implementations = Object.values(operations);
      return (
        implementations.length > 0 &&
        implementations.every((name) => names.has(name))
      );
    }),
    `offer implemented by ${recipe.id}`,
  );
}
