/** Private coordination between the two manifest writers; never serialized. */
import { isDeepStrictEqual } from 'node:util';
import type {
  DomainKnowledgeManifest,
  RecipeDefinition,
} from '@happyvertical/smrt-types';
import type { SmartObjectManifest } from '../scanner/types.js';

type LocalReader = () => Promise<SmartObjectManifest | null>;
const producers = new WeakMap<
  object,
  { read: LocalReader; consumed: RecipeDefinition[] }
>();

export function registerRecipeProducer(api: object, read: LocalReader): void {
  producers.set(api, { read, consumed: [] });
}

export function setConsumedRecipes(
  api: object | undefined,
  recipes: RecipeDefinition[],
): void {
  const state = api && producers.get(api);
  if (state) state.consumed = structuredClone(recipes);
}

export async function readLocalRecipeManifest(
  api: object | undefined,
): Promise<SmartObjectManifest | null> {
  const state = api && producers.get(api);
  return state ? state.read() : null;
}

export function consumedRecipes(api: object): RecipeDefinition[] {
  return producers.get(api)?.consumed ?? [];
}

export function mergeManifestRecipes(
  ...groups: (RecipeDefinition[] | undefined)[]
): RecipeDefinition[] {
  const recipes = new Map<string, RecipeDefinition>();
  for (const group of groups)
    for (const recipe of group ?? []) {
      const prior = recipes.get(recipe.id);
      if (prior && !isDeepStrictEqual(prior, recipe))
        throw new Error(`[smrt] Conflicting recipe ${recipe.id}`);
      recipes.set(recipe.id, recipe);
    }
  return [...recipes.values()];
}

export function canonicalManifestObjects<T>(
  objects: Record<string, T>,
): Record<string, T> {
  return Object.fromEntries(
    Object.entries(objects).sort(([a], [b]) => a.localeCompare(b)),
  );
}

/** Hash provenance remains the actual merged runtime manifest, while declarations remain local. */
export function localKnowledgeRecipes(
  knowledge: DomainKnowledgeManifest,
  local: SmartObjectManifest | null,
  previous?: Partial<DomainKnowledgeManifest>,
): DomainKnowledgeManifest {
  const { recipes: _recipes, ...rest } = knowledge;
  const recipes = local
    ? local.recipes
    : previous && previous.packageName === knowledge.packageName
      ? previous.recipes
      : undefined;
  return recipes?.length ? { ...rest, recipes } : rest;
}

export function stableKnowledgeTimestamp(
  next: DomainKnowledgeManifest,
  previous: Partial<DomainKnowledgeManifest> | undefined,
): DomainKnowledgeManifest {
  const normalize = (value: unknown): unknown => {
    if (Array.isArray(value)) return value.map(normalize);
    if (value && typeof value === 'object')
      return Object.fromEntries(
        Object.entries(value)
          .sort(([a], [b]) => a.localeCompare(b))
          .map(([key, entry]) => [key, normalize(entry)]),
      );
    return value;
  };
  const { generatedAt: _nextTime, ...nextContent } = next;
  const { generatedAt: _previousTime, ...previousContent } = previous ?? {};
  return previous?.generatedAt &&
    JSON.stringify(normalize(previousContent)) ===
      JSON.stringify(normalize(nextContent))
    ? { ...next, generatedAt: previous.generatedAt }
    : next;
}
