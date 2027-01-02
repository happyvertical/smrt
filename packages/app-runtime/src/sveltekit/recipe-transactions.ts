import type { RecipeRelationshipRecipe } from '@happyvertical/smrt-core/operation-surface';
import type { DatabaseInterface } from '@happyvertical/sql';
import type {
  RecipeSurfaceComposition as ActiveComposition,
  RecipeSurfaceCompositionFor as ActiveCompositionFor,
} from '../recipe-transactions.js';

export {
  type RecipeSurfaceDelegation,
  recipeTransactionDelegations,
} from '../recipe-transactions.js';

type LegacyRelationships = Omit<
  ActiveComposition['relationships'],
  'activeRecipes'
> & {
  catalog: { recipes: readonly RecipeRelationshipRecipe[] };
  cookbook: { recipes: readonly string[] };
};

/** The SvelteKit mount also accepts the original catalog and selected recipe ids. */
export interface RecipeSurfaceComposition {
  relationships: ActiveComposition['relationships'] | LegacyRelationships;
  delegations: ActiveComposition['delegations'];
}

export type RecipeSurfaceCompositionFor = (
  tenantId: string,
  transaction: DatabaseInterface,
) => RecipeSurfaceComposition | null | Promise<RecipeSurfaceComposition | null>;

export function activeCompositionFor(
  read: RecipeSurfaceCompositionFor,
): ActiveCompositionFor {
  return async (tenantId, transaction) => {
    const composition = await read(tenantId, transaction);
    if (!composition) return null;
    const { relationships, delegations } = composition;
    if ('activeRecipes' in relationships) return { relationships, delegations };
    const { catalog, cookbook, ...rest } = relationships;
    const ids = new Set(cookbook.recipes);
    const activeRecipes = catalog.recipes.filter(({ id }) => ids.has(id));
    if (
      ids.size !== cookbook.recipes.length ||
      activeRecipes.length !== ids.size
    )
      return null;
    return { relationships: { ...rest, activeRecipes }, delegations };
  };
}
