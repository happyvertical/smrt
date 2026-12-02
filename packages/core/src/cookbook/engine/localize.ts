/** Open presentation projection; future slots/metadata remain transport data. */
export interface LocalizableRecipe {
  id: string;
  label: string;
  models: readonly string[];
  nav: readonly object[];
  group?: object;
  section?: object;
  surfaces?: readonly {
    kind?: string;
    options?: readonly { choices?: readonly object[] }[];
  }[];
  options?: Readonly<
    Record<string, { fields?: Readonly<Record<string, object>> }>
  >;
}

/**
 * Copy shipped recipe presentation for one request/locale. Never changes IDs,
 * model references, filters, defaults, dependencies, user labels or authority.
 * Unknown keys retain the author's plain English fallback. Call reactively;
 * persist the original cookbook and recipe definitions, not this projection.
 */
export function localizeRecipeDefinition<T extends LocalizableRecipe>(
  recipe: T,
  t: (key: string) => string,
): T {
  function presented<V extends object>(value: V): V {
    const copy = { ...value } as Record<string, unknown>;
    for (const field of ['label', 'summary', 'description', 'noun', 'help']) {
      const key = copy[`${field}Key`];
      if (typeof key !== 'string') continue;
      const translated = t(key);
      if (translated !== key) copy[field] = translated;
    }
    return copy as V;
  }
  return {
    ...presented(recipe),
    nav: recipe.nav.map(presented),
    ...(recipe.group ? { group: presented(recipe.group) } : {}),
    ...(recipe.section ? { section: presented(recipe.section) } : {}),
    ...(recipe.surfaces
      ? {
          surfaces: recipe.surfaces.map((surface) => ({
            ...presented(surface),
            ...(surface.kind === 'widget' && surface.options
              ? {
                  options: surface.options.map((option) => ({
                    ...presented(option),
                    ...(option.choices
                      ? { choices: option.choices.map(presented) }
                      : {}),
                  })),
                }
              : {}),
          })),
        }
      : {}),
    ...(recipe.options
      ? {
          options: Object.fromEntries(
            Object.entries(recipe.options).map(([model, options]) => [
              model,
              {
                ...options,
                ...(options.fields
                  ? {
                      fields: Object.fromEntries(
                        Object.entries(options.fields).map(([field, hints]) => [
                          field,
                          presented(hints),
                        ]),
                      ),
                    }
                  : {}),
              },
            ]),
          ),
        }
      : {}),
  };
}

/** Render engine-authored receipt hints without rewriting canonical history.
 * Unknown/invalid hints retain the complete canonical summary. User/AI copy
 * never acquires hints by matching its text to an English template.
 */
export function formatCommandReceipt(
  receipt: { summary: string; summaryPresentation?: unknown },
  t: (key: string, variables?: Record<string, string | number>) => string,
): string {
  const hint = receipt.summaryPresentation;
  if (
    !hint ||
    typeof hint !== 'object' ||
    !('parts' in hint) ||
    !Array.isArray(hint.parts) ||
    hint.parts.length === 0
  )
    return receipt.summary;
  const result: string[] = [];
  for (const part of hint.parts) {
    if (
      !part ||
      typeof part !== 'object' ||
      typeof part.key !== 'string' ||
      !part.key.startsWith('cookbook.receipts.') ||
      typeof part.fallback !== 'string' ||
      (part.variables !== undefined &&
        (!part.variables ||
          typeof part.variables !== 'object' ||
          Array.isArray(part.variables) ||
          Object.values(part.variables).some(
            (v) =>
              typeof v !== 'string' &&
              (typeof v !== 'number' || !Number.isFinite(v)),
          )))
    )
      return receipt.summary;
    const translated = t(part.key, part.variables);
    if (translated === part.key) return receipt.summary;
    result.push(translated);
  }
  return result.join(' ');
}
