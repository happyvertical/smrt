import {
  type CookbookLink,
  type CookbookModels,
  validateCookbook,
  validateCookbookModels,
} from '@happyvertical/smrt-core/cookbook';
import type { ShellLayout } from '@happyvertical/smrt-svelte/workspace/layout';
import {
  english,
  type PlannerPresenter,
  type PlannerTranslate,
} from '../i18n/translate.js';
import type { ParsedOverviews } from '../overviews/validate.ts';
import { recipesById } from '../recipes/index.ts';
import type { FieldPolicyRow } from '../recipes/policy.ts';
import { withRequirements } from '../recipes/resolve.ts';
import type { ExposureSurface } from '../recipes/types.ts';
import { isSettingRow } from '../settings/app-settings.ts';
import { parseTheme } from '../theme/theme.ts';
import { migrateLegacySections, migrateNavItemIds } from './migrate.ts';
import {
  COOKBOOK_SCHEMA,
  COOKBOOK_VERSION,
  type Cookbook,
  type CookbookResult,
  PREVIOUS_HOST_SCHEMA,
  PREVIOUS_SCHEMA,
} from './types.ts';

/*
 * The cookbook check with no view layer: importable by plain Node. Page
 * customisations (`overviews`) are checked against smrt-svelte's widget
 * registry, whose core widgets import Svelte components, so that check is
 * injected (`overviews`); `validate.ts` supplies it for the browser. A host
 * without it drops the field, says so, and checks everything else the same.
 */

/** Check a cookbook's `overviews` value; null when it is not an object. */
export type OverviewParser = (
  input: unknown,
  layout: ShellLayout | undefined,
) => ParsedOverviews | null;

export interface ParseCookbookOptions {
  dropUnknownRecipes?: boolean;
  /** Display-only diagnostics; parsed document values never change. */
  translate?: PlannerTranslate;
  onDrop?: (present: PlannerPresenter) => void;
  /** The page-customisation check; absent: `overviews` are dropped and reported. */
  overviews?: OverviewParser;
}

const VISIBILITIES = new Set(['basic', 'advanced', 'hidden']);
const SURFACES = new Set<string>(['api', 'mcp', 'cli']);

const fail = (error: string): CookbookResult => ({ ok: false, error });

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const isStrings = (value: unknown): value is string[] =>
  Array.isArray(value) && value.every((v) => typeof v === 'string');

/** One policy row, or the reason it is not one. */
function parseRow(
  value: unknown,
  at: string,
  t: PlannerTranslate,
): FieldPolicyRow | string {
  if (!isObject(value))
    return t('planner.copy.value1_is_not_an_object_5c54a3', { value1: at });
  const { objectRef, fieldName } = value;
  if (typeof objectRef !== 'string' || !objectRef) {
    return t('planner.copy.value1_has_no_objectref_3782ea', { value1: at });
  }
  if (typeof fieldName !== 'string' || !fieldName) {
    return t('planner.copy.value1_has_no_fieldname_36ce54', { value1: at });
  }
  if (value.scopeType !== 'app')
    return t('planner.copy.value1_must_have_scopetype_app_46a23c', {
      value1: at,
    });
  const row: FieldPolicyRow = { objectRef, fieldName, scopeType: 'app' };
  for (const key of ['defaultValue', 'help', 'label'] as const) {
    const v = value[key];
    if (v === undefined) continue;
    if (typeof v !== 'string' && v !== null)
      return t('planner.copy.value1_value2_is_invalid_ba1a79', {
        value1: at,
        value2: key,
      });
    row[key] = v;
  }
  if (value.visibility !== undefined) {
    const v = value.visibility;
    if (v !== null && !(typeof v === 'string' && VISIBILITIES.has(v))) {
      return t('planner.copy.value1_visibility_is_invalid_e569af', {
        value1: at,
      });
    }
    row.visibility = v as FieldPolicyRow['visibility'];
  }
  if (value.displayOrder !== undefined) {
    const v = value.displayOrder;
    if (v !== null && !(typeof v === 'number' && Number.isFinite(v))) {
      return t('planner.copy.value1_displayorder_is_invalid_e3b930', {
        value1: at,
      });
    }
    row.displayOrder = v;
  }
  if (value.locked !== undefined) {
    if (value.locked !== null && typeof value.locked !== 'boolean') {
      return t('planner.copy.value1_locked_is_invalid_930e61', { value1: at });
    }
    row.locked = value.locked;
  }
  if (value.readOnly !== undefined) {
    if (value.readOnly !== null && typeof value.readOnly !== 'boolean') {
      return t('planner.copy.value1_value2_is_invalid_ba1a79', {
        value1: at,
        value2: 'readOnly',
      });
    }
    row.readOnly = value.readOnly;
  }
  return row;
}

/** Strictly checked here; the shell's `normalizeShellLayout` is lenient. */
function parseLayout(
  value: unknown,
  t: PlannerTranslate,
): ShellLayout | string {
  if (!isObject(value) || value.version !== 1) {
    return t('planner.copy.layout_must_be_an_object_with_version_1_515c72');
  }
  for (const key of ['sectionOrder', 'hidden'] as const) {
    if (value[key] !== undefined && !isStrings(value[key])) {
      return t('planner.copy.layout_value1_must_be_a_list_of_strings_30632c', {
        value1: key,
      });
    }
  }
  for (const key of ['itemOrder', 'moved', 'panels'] as const) {
    if (value[key] !== undefined && !isObject(value[key])) {
      return t('planner.copy.layout_value1_must_be_an_object_c59f7b', {
        value1: key,
      });
    }
  }
  const itemOrder = value.itemOrder;
  if (isObject(itemOrder)) {
    for (const [key, ids] of Object.entries(itemOrder)) {
      if (key === '__proto__' || !isStrings(ids))
        return t(
          'planner.copy.layout_itemorder_value1_must_be_a_list_of_strings_8b1ab6',
          { value1: key },
        );
    }
  }
  const moved = value.moved;
  if (isObject(moved)) {
    for (const [key, to] of Object.entries(moved)) {
      if (key === '__proto__' || typeof to !== 'string')
        return t('planner.copy.layout_moved_value1_must_be_a_string_00ffa9', {
          value1: key,
        });
    }
  }
  return value as unknown as ShellLayout;
}

/**
 * Check an unknown value (a parsed file or stored JSON) and return a
 * normalised cookbook, or one clear sentence saying why not. Strict on
 * purpose: nothing is silently dropped, so a bad file never half-applies.
 */
export function parseCookbookWith(
  input: unknown,
  options: ParseCookbookOptions = {},
): CookbookResult {
  const t = options.translate ?? english;
  if (!isObject(input))
    return fail(
      t('planner.copy.this_is_not_a_cookbook_expected_a_json_object_f77d66'),
    );

  if (
    input.$schema !== undefined &&
    input.$schema !== COOKBOOK_SCHEMA &&
    input.$schema !== PREVIOUS_SCHEMA &&
    input.$schema !== PREVIOUS_HOST_SCHEMA
  ) {
    return fail(
      t(
        'planner.copy.this_is_not_a_cookbook_its_schema_is_not_a_cookbook_sch_a8d35e',
      ),
    );
  }

  const { version } = input;
  if (version === undefined) {
    return fail(
      t('planner.copy.this_is_not_a_cookbook_it_has_no_version_091585'),
    );
  }
  if (typeof version !== 'number' || !Number.isInteger(version)) {
    return fail(
      t('planner.copy.the_cookbook_version_must_be_a_whole_number_14819a'),
    );
  }
  if (version > COOKBOOK_VERSION) {
    return fail(
      t(
        'planner.copy.this_cookbook_is_version_value1_newer_than_this_planner_7ed688',
        { value1: version, value2: COOKBOOK_VERSION },
      ),
    );
  }
  if (version !== COOKBOOK_VERSION) {
    return fail(
      t(
        'planner.copy.cookbook_version_value1_is_not_supported_this_planner_r_40dfbc',
        { value1: version, value2: COOKBOOK_VERSION },
      ),
    );
  }

  if (!isStrings(input.recipes)) {
    return fail(
      t(
        'planner.copy.the_cookbook_recipes_must_be_a_list_of_recipe_ids_db26c2',
      ),
    );
  }
  // Ids this version does not know (renamed, removed, or from a newer
  // catalog) are kept in the document, not applied: dropping them here would
  // make the loss permanent on the next save. The store surfaces them.
  const unknown = input.recipes.filter((id) => !recipesById.has(id));
  const recipes = [
    ...new Set([
      ...withRequirements(
        input.recipes.filter((id) => recipesById.has(id)),
        recipesById,
      ),
      ...unknown,
    ]),
  ].sort();
  // Absent in files from before features: read as none.
  let features: string[] = [];
  if (input.features !== undefined) {
    if (!isStrings(input.features)) {
      return fail(
        t(
          'planner.copy.the_cookbook_features_must_be_a_list_of_model_names_a7b7b0',
        ),
      );
    }
    const seen = new Set<string>();
    for (const name of input.features) {
      if (seen.has(name)) {
        return fail(
          t(
            'planner.copy.the_cookbook_lists_the_feature_value1_more_than_once_7187ac',
            { value1: name },
          ),
        );
      }
      seen.add(name);
    }
    // Features this catalog lacks are kept like unknown recipes.
    features = [...input.features].sort();
  }
  let models: CookbookModels | undefined;
  if (input.models !== undefined) {
    const problems = validateCookbookModels(input.models);
    if (problems.length > 0) {
      return fail(
        t('planner.copy.invalid_cookbook_value1_046efc', {
          value1: `${problems[0].path}: ${problems[0].message}`,
        }),
      );
    }
    models = structuredClone(input.models as CookbookModels);
  }

  let links: CookbookLink[] | undefined;
  if (input.links !== undefined) {
    const linkCheck = validateCookbook({
      version: COOKBOOK_VERSION,
      recipes: [],
      policies: [],
      links: input.links,
    });
    if (!linkCheck.ok) {
      return fail(
        t('planner.copy.invalid_cookbook_value1_046efc', {
          value1: linkCheck.errors[0] ?? 'links',
        }),
      );
    }
    const validatedLinks = linkCheck.cookbook.links;
    if (validatedLinks?.length) links = structuredClone(validatedLinks);
  }

  // Options only mean something for models an added recipe, feature or custom
  // app model declaration covers, as in the app itself; dropping the rest keeps
  // export then import an exact round trip.
  const customModelRefs = models
    ? [
        ...Object.keys(models.lists).map(
          (name) => `${models.packageName}:${name}`,
        ),
        ...Object.keys(models.fields),
      ]
    : [];
  const covered = new Set([
    ...recipes.flatMap((id) => recipesById.get(id)?.models ?? []),
    ...features,
    ...customModelRefs,
  ]);

  if (!Array.isArray(input.policies)) {
    return fail(t('planner.copy.the_cookbook_policies_must_be_a_list_691fc8'));
  }
  const policies: FieldPolicyRow[] = [];
  for (const [index, value] of input.policies.entries()) {
    const row = parseRow(value, `policies[${index}]`, t);
    if (typeof row === 'string')
      return fail(
        t('planner.copy.invalid_cookbook_value1_046efc', { value1: row }),
      );
    if (covered.has(row.objectRef) || isSettingRow(row)) policies.push(row);
  }

  let exposure: Record<string, ExposureSurface[]> | undefined;
  if (input.exposure !== undefined) {
    if (!isObject(input.exposure)) {
      return fail(
        t('planner.copy.the_cookbook_exposure_must_be_an_object_2418be'),
      );
    }
    const entries: [string, ExposureSurface[]][] = [];
    for (const [ref, surfaces] of Object.entries(input.exposure)) {
      if (!isStrings(surfaces) || !surfaces.every((s) => SURFACES.has(s))) {
        return fail(
          t(
            'planner.copy.invalid_cookbook_exposure_for_value1_must_list_api_mcp__439922',
            { value1: ref },
          ),
        );
      }
      if (surfaces.length && covered.has(ref)) {
        entries.push([ref, [...surfaces] as ExposureSurface[]]);
      }
    }
    // fromEntries defines own keys, so a "__proto__" ref cannot rewrite the prototype.
    exposure = Object.fromEntries(entries);
  }

  let layout: ShellLayout | undefined;
  if (input.layout !== undefined) {
    const parsed = parseLayout(input.layout, t);
    if (typeof parsed === 'string')
      return fail(
        t('planner.copy.invalid_cookbook_value1_046efc', { value1: parsed }),
      );
    layout = migrateNavItemIds(migrateLegacySections(parsed));
  }

  let theme: Cookbook['theme'];
  if (input.theme !== undefined) {
    const parsed = parseTheme(input.theme, t);
    if (parsed.ok) theme = parsed.theme;
    // A saved value from an older build may name a preset this one lacks:
    // keep the rest rather than discarding the visitor's work.
    else if (!options.dropUnknownRecipes) return fail(parsed.error);
  }

  // Untrusted: every override is checked against its page's definition; bad
  // widgets and unknown pages are dropped and reported, never rendered.
  let overviews: Cookbook['overviews'];
  let dropped: string[] = [];
  if (input.overviews !== undefined) {
    if (!options.overviews) {
      if (!isObject(input.overviews)) {
        return fail(
          t('planner.copy.the_cookbook_overviews_must_be_an_object_659c32'),
        );
      }
      if (Object.keys(input.overviews).length) {
        dropped = [
          t(
            'planner.copy.page_customisations_overviews_are_not_kept_by_this_host_e7941c',
          ),
        ];
        options.onDrop?.((t) =>
          t(
            'planner.copy.page_customisations_overviews_are_not_kept_by_this_host_e7941c',
          ),
        );
      }
    } else {
      const parsed = options.overviews(input.overviews, layout);
      if (!parsed) {
        return fail(
          t('planner.copy.the_cookbook_overviews_must_be_an_object_659c32'),
        );
      }
      overviews = parsed.overviews;
      dropped = parsed.dropped;
    }
  }

  const cookbook: Cookbook = {
    $schema: COOKBOOK_SCHEMA,
    version: COOKBOOK_VERSION,
    recipes,
    features,
    policies,
  };
  for (const key of ['name', 'description'] as const) {
    const value = input[key];
    if (value === undefined) continue;
    if (typeof value !== 'string') {
      return fail(
        t('planner.copy.the_cookbook_value1_must_be_a_string_f5e59f', {
          value1: key,
        }),
      );
    }
    if (value.trim()) cookbook[key] = value.trim();
  }
  if (input.specs !== undefined) {
    if (typeof input.specs !== 'string') {
      return fail(t('planner.copy.the_cookbook_specs_must_be_a_string_abb567'));
    }
    // Keep internal newlines: specs are free text, not a one-line label.
    if (input.specs.trim()) cookbook.specs = input.specs.trim();
  }
  if (exposure && Object.keys(exposure).length) cookbook.exposure = exposure;
  if (layout) cookbook.layout = layout;
  if (theme) cookbook.theme = theme;
  if (overviews && Object.keys(overviews).length) {
    cookbook.overviews = overviews;
  }
  if (models) cookbook.models = models;
  if (links?.length) cookbook.links = links;
  return dropped.length
    ? { ok: true, cookbook, dropped }
    : { ok: true, cookbook };
}
