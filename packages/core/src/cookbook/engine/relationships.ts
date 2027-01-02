import type { Cookbook } from '@happyvertical/smrt-types';
import {
  type RecipeRelationshipInput,
  type RecipeRelationshipResult,
  resolveActiveRecipeRelationships,
} from '../../recipe-relationships.js';
import { diagnose } from './document.js';
import type { EngineCatalog } from './types.js';

export * from '../../recipe-relationships.js';

/** Validate the plan document before resolving its selected recipes. */
export function resolveRecipeRelationships(
  input: Omit<RecipeRelationshipInput, 'activeRecipes'> & {
    catalog: EngineCatalog;
    cookbook: Cookbook;
  },
): RecipeRelationshipResult {
  const diagnostics = diagnose(input.catalog, input.cookbook).filter(
    (diagnostic) => diagnostic.severity === 'error',
  );
  if (diagnostics.length) return { ok: false, diagnostics };
  const ids = new Set(input.cookbook.recipes);
  return resolveActiveRecipeRelationships({
    ...input,
    activeRecipes: input.catalog.recipes.filter((recipe) => ids.has(recipe.id)),
  });
}
