import { localizeRecipeDefinition } from '@happyvertical/smrt-core/cookbook/engine';
import type { Recipe } from '../recipes/types.ts';
import type { PlannerTranslate } from './translate.js';

/** Local form extensions use the same opt-in presentation keys as manifests. */
function label<
  T extends {
    label: string;
    labelKey?: string;
    help?: string;
    helpKey?: string;
  },
>(value: T, t: PlannerTranslate): T {
  const resolve = (key: string | undefined, fallback: string | undefined) => {
    if (!key) return fallback;
    const translated = t(key);
    return translated === key ? fallback : translated;
  };
  return {
    ...value,
    label: resolve(value.labelKey, value.label) ?? value.label,
    ...(value.help !== undefined
      ? { help: resolve(value.helpKey, value.help) }
      : {}),
  };
}

/** Clone display defaults; IDs, filters, defaults, custom names and stored plans stay unchanged. */
export function localizePlannerRecipe(
  recipe: Recipe,
  t: PlannerTranslate,
): Recipe {
  const presented = localizeRecipeDefinition(recipe, t);
  return {
    ...presented,
    ...(recipe.forms
      ? {
          forms: recipe.forms.map((form) => {
            const translatedKind = form.kindLabelKey
              ? t(form.kindLabelKey)
              : form.kindLabel;
            return {
              ...label(form, t),
              kindLabel:
                translatedKind === form.kindLabelKey
                  ? form.kindLabel
                  : translatedKind,
              fields: form.fields.map((field) => label(field, t)),
              ...(form.kind === 'variant-grid'
                ? { axes: form.axes.map((axis) => label(axis, t)) }
                : {}),
            };
          }),
        }
      : {}),
    ...(recipe.extends
      ? {
          extends: recipe.extends.map((extension) => ({
            ...extension,
            ...(extension.fields
              ? { fields: extension.fields.map((field) => label(field, t)) }
              : {}),
          })),
        }
      : {}),
  };
}
