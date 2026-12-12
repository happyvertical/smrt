import type { ShellLayout } from '@happyvertical/smrt-svelte/workspace/layout';
import {
  getPaletteName,
  getThemeName,
  isValidPalette,
  isValidPreset,
} from '@happyvertical/smrt-ui/themes/presets';
import { getModelByQualifiedName } from '../catalog/index.ts';
import { humanize } from '../data/format.ts';
import {
  type PlannerFieldTranslator,
  presentFieldLabel,
} from '../i18n/fields.js';
import { presentModelLabel } from '../i18n/models.js';
import { localizePlannerRecipe } from '../i18n/recipes.js';
import { english, type PlannerTranslate } from '../i18n/translate.js';
import { detailOverviewModel } from '../overviews/definitions.ts';
import { FEATURE_SECTION } from '../recipes/features.ts';
import { buildNavSections, recipes, recipesById } from '../recipes/index.ts';
import type { FieldPolicyRow } from '../recipes/policy.ts';
import { DEFAULT_PRESET, type ThemeSetting } from '../theme/theme.ts';
import type { Cookbook } from './types.ts';

/**
 * The Export page's summary of a cookbook: one line per dimension that has
 * content, so a person sees what a download carries and what Import or Reset
 * would replace. Pure; the page renders `chips` as chips and `text` as prose.
 */
export interface SummaryLine {
  id:
    | 'recipes'
    | 'features'
    | 'options'
    | 'exposure'
    | 'theme'
    | 'layout'
    | 'pages';
  label: string;
  chips?: string[];
  text?: string;
}

const pluralKeys = {
  recipe: [
    'planner.copy.count_recipe_367fc7',
    'planner.copy.count_recipes_e776cf',
  ],
  feature: [
    'planner.copy.count_feature_1f60f8',
    'planner.copy.count_features_393c40',
  ],
  'saved option': [
    'planner.copy.count_saved_option_eb0cb5',
    'planner.copy.count_saved_options_b279ac',
  ],
  'customised page': [
    'planner.copy.count_customised_page_40d8a4',
    'planner.copy.count_customised_pages_1a4527',
  ],
  'custom section': [
    'planner.copy.count_custom_section_78ae4f',
    'planner.copy.count_custom_sections_2c702c',
  ],
  'shell item': [
    'planner.copy.count_shell_item_0b3952',
    'planner.copy.count_shell_items_1e3930',
  ],
};
const plural = (
  n: number,
  noun: keyof typeof pluralKeys,
  t: PlannerTranslate,
  locale?: string,
) =>
  t(
    pluralKeys[noun][
      new Intl.PluralRules(locale ?? 'en').select(n) === 'one' ? 0 : 1
    ],
    { count: locale ? new Intl.NumberFormat(locale).format(n) : n },
  );

/** The last segment of a qualified model name, humanized: `@scope/pkg:StockLevel` -> `Stock level`. */
export function modelLabel(
  qualified: string,
  presentation?: PlannerFieldTranslator,
): string {
  const model = getModelByQualifiedName(qualified)?.model;
  if (model) return presentModelLabel(model, presentation);
  return humanize(qualified.slice(qualified.lastIndexOf(':') + 1));
}

/** Saved options grouped by model: `Customer: payment terms, currency`. */
export function describeOptions(
  policies: readonly FieldPolicyRow[],
  presentation?: PlannerFieldTranslator,
): string[] {
  const byModel = new Map<string, string[]>();
  for (const row of policies) {
    const model = modelLabel(row.objectRef, presentation);
    const fields = byModel.get(model) ?? [];
    const schema = getModelByQualifiedName(row.objectRef)?.model.fields.find(
      (field) => field.name === row.fieldName,
    );
    const field =
      row.label ??
      (schema && presentation
        ? presentFieldLabel(schema, row.objectRef, presentation)
        : humanize(row.fieldName)
      ).toLowerCase();
    if (!fields.includes(field)) fields.push(field);
    byModel.set(model, fields);
  }
  return [...byModel].map(
    ([model, fields]) => `${model}: ${fields.join(', ')}`,
  );
}

/** The theme as a few words: preset or brand colour, then what differs from the defaults. */
export function describeTheme(
  theme: ThemeSetting,
  t: PlannerTranslate = english,
  locale?: string,
): string[] {
  const parts: string[] = [];
  const label = (value: string, keys: Record<string, string>) =>
    locale && keys[value] ? t(keys[value]) : value;
  if (theme.custom)
    parts.push(
      t('planner.copy.brand_colour_color_3f9fe8', {
        color: theme.custom.primary,
      }),
    );
  else if (theme.preset && theme.preset !== DEFAULT_PRESET) {
    parts.push(
      t('planner.copy.preset_preset_3e735a', {
        preset: isValidPreset(theme.preset)
          ? getThemeName(theme.preset)
          : theme.preset,
      }),
    );
  }
  if (theme.palette) {
    parts.push(
      t('planner.theme.palette_named', {
        palette: isValidPalette(theme.palette)
          ? getPaletteName(theme.palette)
          : theme.palette,
      }),
    );
  }
  if (theme.colorScheme && theme.colorScheme !== 'system') {
    parts.push(
      t('planner.copy.scheme_scheme_c6ede0', {
        scheme: label(theme.colorScheme, {
          light: 'planner.copy.light_dbcd5e',
          dark: 'planner.copy.dark_60acc5',
        }),
      }),
    );
  }
  const font = theme.fontFamily ?? theme.custom?.fontFamily;
  if (font) parts.push(t('planner.copy.font_font_ec2f67', { font }));
  if (theme.borderRadius)
    parts.push(
      t('planner.copy.radius_corners_401bb1', {
        radius: label(theme.borderRadius, {
          none: 'planner.copy.none_dc937b',
          sm: 'planner.copy.small_526329',
          md: 'planner.copy.medium_8e588c',
          lg: 'planner.copy.large_ab8054',
          xl: 'planner.copy.extra_large_cc1691',
          full: 'planner.copy.full_008dac',
        }),
      }),
    );
  if (theme.density === 'touch')
    parts.push(t('planner.copy.touch_density_0cab85'));
  if (theme.contrast && theme.contrast !== 'auto') {
    parts.push(
      t('planner.copy.contrast_contrast_c46f01', {
        contrast: label(theme.contrast, {
          standard: 'planner.copy.standard_ef6691',
          more: 'planner.copy.more_d47d7c',
        }),
      }),
    );
  }
  if (theme.customCss?.trim()) parts.push(t('planner.copy.custom_css_236084'));
  return parts;
}

/** The layout delta in counts: custom sections by name, then hidden, renamed, moved, reordered. */
export function describeLayout(
  layout: ShellLayout,
  t: PlannerTranslate = english,
  locale?: string,
): string[] {
  const parts: string[] = [];
  const custom = layout.customSections ?? [];
  if (custom.length) {
    const names = custom.map((section) => section.label).filter(Boolean);
    parts.push(
      `${plural(custom.length, 'custom section', t, locale)}${names.length && names.length <= 4 ? ` (${names.join(', ')})` : ''}`,
    );
  }
  const hidden = layout.hidden?.length ?? 0;
  if (hidden)
    parts.push(
      t('planner.copy.count_hidden_1fa9e2', {
        count: locale ? new Intl.NumberFormat(locale).format(hidden) : hidden,
      }),
    );
  const renamed =
    Object.values(layout.items ?? {}).filter((item) => item.label).length +
    Object.values(layout.sections ?? {}).filter(
      (section) => section.label || section.icon || section.showTitle === false,
    ).length;
  if (renamed)
    parts.push(
      t('planner.copy.count_renamed_or_restyled_f8aab4', {
        count: locale ? new Intl.NumberFormat(locale).format(renamed) : renamed,
      }),
    );
  const moved = Object.keys(layout.moved ?? {}).length;
  if (moved)
    parts.push(
      t('planner.copy.count_moved_b109ac', {
        count: locale ? new Intl.NumberFormat(locale).format(moved) : moved,
      }),
    );
  if (
    layout.sectionOrder?.length ||
    Object.keys(layout.itemOrder ?? {}).length
  ) {
    parts.push(t('planner.copy.reordered_d06fe8'));
  }
  const placed = Object.keys(layout.placements ?? {}).length;
  if (placed)
    parts.push(
      t('planner.copy.items_placed_cfcd31', {
        items: plural(placed, 'shell item', t, locale),
      }),
    );
  if (Object.keys(layout.panels ?? {}).length)
    parts.push(t('planner.copy.panel_settings_a4b6a8'));
  return parts;
}

/** A customised page's name from its overview id. */
export function pageLabel(
  id: string,
  layout?: ShellLayout,
  t: PlannerTranslate = english,
  hasMessage?: (key: string) => boolean,
): string {
  if (id === `section:${FEATURE_SECTION.id}`)
    return layout?.sections?.[id]?.label ?? t('planner.copy.more_d47d7c');
  if (id.startsWith('section:')) {
    const key = id.slice('section:'.length);
    return (
      layout?.sections?.[id]?.label ??
      buildNavSections(recipes.map((r) => localizePlannerRecipe(r, t))).find(
        (section) => section.id === key,
      )?.label ??
      humanize(key)
    );
  }
  if (id.startsWith('custom:')) {
    return (
      layout?.customSections?.find((section) => section.id === id)?.label ??
      humanize(id.slice('custom:'.length))
    );
  }
  if (id.startsWith('detail:')) {
    const found = detailOverviewModel(id);
    const model = found
      ? presentModelLabel(
          found.model,
          hasMessage ? { t, hasMessage } : undefined,
        )
      : humanize(id.slice(id.lastIndexOf('.') + 1));
    return t('planner.copy.model_record_854ef3', { model });
  }
  return humanize(id);
}

/** Every line with content, in display order; empty for an empty cookbook. */
export function describeCookbook(
  cookbook: Cookbook,
  t: PlannerTranslate = english,
  locale?: string,
  hasMessage?: (key: string) => boolean,
): SummaryLine[] {
  const presentation = hasMessage ? { t, hasMessage } : undefined;
  const lines: SummaryLine[] = [];
  if (cookbook.recipes.length) {
    lines.push({
      id: 'recipes',
      label: plural(cookbook.recipes.length, 'recipe', t, locale),
      chips: cookbook.recipes.map((id) =>
        (() => {
          const recipe = recipesById.get(id);
          return recipe ? localizePlannerRecipe(recipe, t).label : id;
        })(),
      ),
    });
  }
  if (cookbook.features.length) {
    lines.push({
      id: 'features',
      label: plural(cookbook.features.length, 'feature', t, locale),
      chips: cookbook.features.map((id) => modelLabel(id, presentation)),
    });
  }
  if (cookbook.policies.length) {
    lines.push({
      id: 'options',
      label: plural(cookbook.policies.length, 'saved option', t, locale),
      chips: describeOptions(cookbook.policies, presentation),
    });
  }
  const narrowed = Object.entries(cookbook.exposure ?? {}).filter(
    ([, surfaces]) => surfaces.length,
  );
  if (narrowed.length) {
    lines.push({
      id: 'exposure',
      label: t('planner.copy.surfaces_switched_off_10b7be'),
      chips: narrowed.map(
        ([model, surfaces]) =>
          `${modelLabel(model, presentation)}: ${surfaces.join(', ')}`,
      ),
    });
  }
  const theme = cookbook.theme ? describeTheme(cookbook.theme, t, locale) : [];
  if (theme.length) {
    lines.push({
      id: 'theme',
      label: t('planner.copy.theme_efb52e'),
      text: theme.join(', '),
    });
  }
  const layout = cookbook.layout
    ? describeLayout(cookbook.layout, t, locale)
    : [];
  if (layout.length) {
    lines.push({
      id: 'layout',
      label: t('planner.copy.layout_a51190'),
      text: layout.join(', '),
    });
  }
  const pages = Object.keys(cookbook.overviews ?? {});
  if (pages.length) {
    lines.push({
      id: 'pages',
      label: plural(pages.length, 'customised page', t, locale),
      chips: pages.map((id) => pageLabel(id, cookbook.layout, t, hasMessage)),
    });
  }
  return lines;
}

/** One sentence for confirm dialogs: "3 recipes, 2 saved options, a theme and a layout". */
export function summarizeCookbook(
  cookbook: Cookbook,
  t: PlannerTranslate = english,
  locale?: string,
): string {
  const lines = describeCookbook(cookbook, t, locale);
  if (!lines.length) return t('planner.copy.an_empty_cookbook_8d02d3');
  const words = lines.map((line) =>
    line.id === 'theme'
      ? t('planner.copy.a_theme_5e4548')
      : line.id === 'layout'
        ? t('planner.copy.a_layout_dbf9c5')
        : line.id === 'exposure'
          ? t('planner.copy.narrowed_surfaces_265b18')
          : line.label,
  );
  if (locale)
    return new Intl.ListFormat(locale, { type: 'conjunction' }).format(words);
  return words.length === 1
    ? words[0]
    : `${words.slice(0, -1).join(', ')} and ${words.at(-1)}`;
}
