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
    nav: recipe.nav.map((entry) => {
      const copy = presented(entry);
      const { badge } = copy as { badge?: object };
      return badge ? { ...copy, badge: presented(badge) } : copy;
    }),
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

/** Variable contract owned by the deterministic receipt producers in commands.ts
 * and engine.ts. Future keys remain canonical until their contract is known.
 */
const RECEIPT_VARIABLES: Readonly<
  Record<string, Readonly<Record<string, 'string' | 'number'>>>
> = {
  'cookbook.receipts.named': { name: 'string' },
  'cookbook.receipts.set_policy': { model: 'string', field: 'string' },
  'cookbook.receipts.rename_section': { label: 'string' },
  'cookbook.receipts.rename_item': { label: 'string' },
  'cookbook.receipts.apply_cookbook': { name: 'string' },
  'cookbook.receipts.add_cookbook': { name: 'string' },
  'cookbook.receipts.import_recipe': { count: 'number' },
  'cookbook.receipts.import_cookbook': { count: 'number' },
  'cookbook.receipts.added': { names: 'string' },
  'cookbook.receipts.removed': { names: 'string' },
  'cookbook.receipts.kept': { names: 'string' },
  'cookbook.receipts.theme.brand': { color: 'string' },
  'cookbook.receipts.theme.preset': { name: 'string' },
  'cookbook.receipts.theme.palette': { name: 'string' },
  'cookbook.receipts.theme.palette_default': {},
  'cookbook.receipts.settings.currency': { value: 'string' },
  'cookbook.receipts.settings.taxRate': { value: 'string' },
  'cookbook.receipts.settings.paymentTerms': { value: 'string' },
  'cookbook.receipts.specs': {},
  'cookbook.receipts.details': {},
  'cookbook.receipts.entry_restored': {},
  'cookbook.receipts.hide': {},
  'cookbook.receipts.show': {},
  'cookbook.receipts.reset_theme': {},
  'cookbook.receipts.undo': {},
  'cookbook.receipts.theme.scheme.light': {},
  'cookbook.receipts.theme.scheme.dark': {},
  'cookbook.receipts.settings.taxRounding.line': {},
  'cookbook.receipts.settings.taxRounding.document': {},
  'cookbook.receipts.settings.pricesIncludeTax.included': {},
  'cookbook.receipts.settings.pricesIncludeTax.excluded': {},
};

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
  const parts: { key: string; variables?: Record<string, string | number> }[] =
    [];
  for (const part of hint.parts) {
    if (
      !part ||
      typeof part !== 'object' ||
      typeof part.key !== 'string' ||
      !Object.hasOwn(RECEIPT_VARIABLES, part.key) ||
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
    for (const [name, type] of Object.entries(RECEIPT_VARIABLES[part.key])) {
      if (
        !part.variables ||
        !Object.hasOwn(part.variables, name) ||
        typeof part.variables[name] !== type
      )
        return receipt.summary;
    }
    parts.push({ key: part.key, variables: part.variables });
  }
  const result: string[] = [];
  try {
    for (const part of parts) {
      const translated = t(part.key, part.variables);
      if (typeof translated !== 'string' || translated === part.key)
        return receipt.summary;
      result.push(translated);
    }
  } catch {
    return receipt.summary;
  }
  return result.join(' ');
}
