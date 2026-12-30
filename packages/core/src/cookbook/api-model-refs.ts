import type { Cookbook } from '@happyvertical/smrt-types';

/** Selected provider models, after recipe and document API withdrawals. */
export function cookbookApiModelRefs(
  cookbook: Cookbook,
  recipes: ReadonlyMap<string, { models?: unknown; options?: unknown }>,
): string[] {
  const hosted = new Set<string>();
  const withdrawn = new Set<string>();
  for (const id of cookbook.recipes) {
    const recipe = recipes.get(id);
    if (!recipe || !Array.isArray(recipe.models)) continue;
    const options = (recipe.options ?? {}) as Record<
      string,
      { exposure?: { api?: unknown } } | undefined
    >;
    for (const model of recipe.models) {
      if (typeof model !== 'string') continue;
      hosted.add(model);
      if (options[model]?.exposure?.api === false) withdrawn.add(model);
    }
  }
  const customLists = new Set(
    cookbook.models
      ? Object.keys(cookbook.models.lists).map(
          (name) => `${cookbook.models!.packageName}:${name}`,
        )
      : [],
  );
  for (const feature of cookbook.features ?? []) {
    if (!customLists.has(feature)) hosted.add(feature);
  }
  for (const [model, surfaces] of Object.entries(cookbook.exposure ?? {})) {
    if (surfaces.includes('api')) withdrawn.add(model);
  }

  return [...hosted]
    .filter((ref) => !withdrawn.has(ref) && !customLists.has(ref))
    .sort();
}
