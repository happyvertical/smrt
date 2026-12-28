/**
 * `buildCookbookShell` (#3749): turn a cookbook plus a recipe catalog into the
 * configuration of `AppShell` and its section pages. Pure data in, plain data
 * out: no DOM, no Svelte, so a server load, a test and the browser all derive
 * the same navigation from the same cookbook.
 *
 * The logic is smrt-planner's (`+layout.svelte`, `recipes/*`, `sections/*`,
 * `overviews/*`) with the planner-only pieces left out: option and help pages,
 * the package browser and the sample data source.
 */
import {
  modelLabelMessageKey,
  modelPluralLabelMessageKey,
} from '@happyvertical/smrt-core/ui-metadata';
import type { Cookbook, RecipeWidgetSurface } from '@happyvertical/smrt-types';
import {
  defineOverview,
  isEmptyOverride,
  parseOverviewOverride,
} from '../overview/model.js';
import { sectionDefaultWidget } from '../overview/recipe-widgets.js';
import { sectionOverviewDefaults } from '../overview/section-defaults.js';
import {
  OVERVIEW_PAGE_ID_PATTERN,
  type OverviewDefinition,
  type OverviewWidget,
} from '../overview/types.js';
import {
  humanizeLabel,
  registerStockScreenTitles,
  singularScreenLabel,
} from '../screens/fields.js';
import type { ScreenCollectionDefinition } from '../screens/types.js';
import type { ShellLayout } from '../workspace/admin-shell/layout.js';
import type {
  ShellNavGroup,
  ShellNavItem,
} from '../workspace/admin-shell/types.js';
import {
  buildNavSections,
  DEFAULT_ENTRY_ICON,
  defaultEntryPath,
  defaultSectionPath,
  entryDescription,
  FEATURE_SECTION,
  navItemId,
  sectionLayoutId,
} from './sections.js';
import { resolveCookbookTheme } from './theme.js';
import type {
  BuildCookbookShellOptions,
  CookbookEntry,
  CookbookModelInfo,
  CookbookOverviewPage,
  CookbookRecipe,
  CookbookRecordPanel,
  CookbookRouteSurface,
  CookbookSection,
  CookbookSettingsPanel,
  CookbookShell,
  CookbookShellWidget,
} from './types.js';

/** `PurchaseOrder` -> `Purchase Order`. */
export function humanize(name: string): string {
  return name.replace(/([a-z0-9])([A-Z])/g, '$1 $2');
}

/**
 * `Customer` -> `Customers`, `Category` -> `Categories`. A noun that is its
 * own plural stays as it is: `Event Series` -> `Event Series`.
 */
export function pluralize(noun: string): string {
  if (/(series|species)$/i.test(noun)) return noun;
  if (/[^aeiou]y$/i.test(noun)) return `${noun.slice(0, -1)}ies`;
  if (/(s|x|z|ch|sh)$/i.test(noun)) return `${noun}es`;
  return `${noun}s`;
}

/** The recipes the cookbook selects, in catalog order; unknown ids are reported. */
function selectRecipes(
  options: BuildCookbookShellOptions,
  issues: string[],
): CookbookRecipe[] {
  const { cookbook, catalog, recipeOrder } = options;
  const byId = new Map(catalog.recipes.map((r) => [r.id, r]));
  const wanted = new Set(cookbook.recipes);
  const order = [...(recipeOrder ?? []), ...catalog.recipes.map((r) => r.id)];
  const picked: CookbookRecipe[] = [];
  const done = new Set<string>();
  for (const id of order) {
    const recipe = byId.get(id);
    if (!recipe || !wanted.has(id) || done.has(id)) continue;
    done.add(id);
    picked.push(recipe);
  }
  for (const id of cookbook.recipes) {
    if (!done.has(id)) issues.push(`Unknown recipe "${id}".`);
  }
  return picked;
}

/**
 * The section's lead model: the first nav entry of the first recipe that
 * suggests the section. Its count and records go on the section page.
 */
function leadModel(
  recipes: readonly CookbookRecipe[],
  models: ReadonlyMap<string, CookbookModelInfo>,
): CookbookModelInfo | undefined {
  for (const recipe of recipes) {
    for (const entry of recipe.nav) {
      const model = models.get(entry.model);
      if (model) return model;
    }
  }
  return undefined;
}

/** The cookbook layout as the shell takes it: `null` when it has none. */
function layoutOf(cookbook: Cookbook): ShellLayout | null {
  return cookbook.layout ? (cookbook.layout as ShellLayout) : null;
}

/** Derive the shell configuration from a cookbook (see {@link CookbookShell}). */
export function buildCookbookShell(
  options: BuildCookbookShellOptions,
): CookbookShell {
  const { cookbook, catalog } = options;
  const translateFallback = (
    key: string,
    fallback: string,
    variables?: Record<string, unknown>,
  ) => {
    const translated = options.translate?.(key, variables);
    return !translated || translated === key ? fallback : translated;
  };
  const issues: string[] = [];
  const href = options.href ?? ((path: string) => path);
  const entryPath = options.entryPath ?? defaultEntryPath;
  const sectionPath = options.sectionPath ?? defaultSectionPath;
  const models = new Map(catalog.models.map((m) => [m.id, m]));
  const modelCaption = (model: CookbookModelInfo, plural = false) => {
    const key = plural
      ? modelPluralLabelMessageKey(model.id)
      : modelLabelMessageKey(model.id);
    return model.labelKey === modelLabelMessageKey(model.id) &&
      key &&
      options.translate &&
      options.hasMessage?.(key)
      ? options.translate(key)
      : plural
        ? pluralize(humanize(model.name))
        : humanize(model.name);
  };
  const recipes = selectRecipes(options, issues);

  const entries = new Map<string, CookbookEntry>();
  const defaultLabels = new Map<string, string>();
  const sections: CookbookSection[] = [];
  const navGroups: ShellNavGroup[] = [];

  const addEntry = (
    recipe: CookbookRecipe | null,
    spec: {
      model: CookbookModelInfo;
      label: string;
      icon?: string;
      description?: string | null;
      key?: string;
      noun?: string;
      filter?: { field: string; value: string };
      badge?: CookbookEntry['badge'];
    },
  ): CookbookEntry | undefined => {
    const id = navItemId(spec.model.packageId, spec.model.name, spec.key);
    if (entries.has(id)) return undefined;
    const path = entryPath({
      packageId: spec.model.packageId,
      modelName: spec.model.name,
      ...(spec.key ? { key: spec.key } : {}),
    });
    const sourceNav =
      recipe &&
      (options.sourceCatalog ?? catalog).recipes
        .find((r) => r.id === recipe.id)
        ?.nav.find(
          (nav) => nav.model === spec.model.id && nav.key === spec.key,
        );
    const sourceLabel =
      sourceNav?.label ?? (recipe ? spec.label : humanize(spec.model.name));
    const entry: CookbookEntry = {
      id,
      sourceLabel,
      ...(sourceNav?.labelKey ? { sourceLabelKey: sourceNav.labelKey } : {}),
      label: cookbook.layout?.items?.[id]?.label ?? spec.label,
      icon:
        cookbook.layout?.items?.[id]?.icon ?? spec.icon ?? DEFAULT_ENTRY_ICON,
      description: entryDescription(
        spec.description,
        spec.model,
        options.translate,
        options.hasMessage,
        cookbook.layout?.items?.[id]?.label ??
          spec.noun ??
          (recipe ? spec.label : undefined),
      ),
      model: spec.model,
      path,
      href: href(path),
      recipeId: recipe?.id ?? null,
      ...(spec.noun ? { noun: spec.noun } : {}),
      ...(spec.filter ? { filter: spec.filter } : {}),
      ...(spec.badge ? { badge: spec.badge } : {}),
    };
    entries.set(id, entry);
    defaultLabels.set(id, spec.label);
    return entry;
  };

  const toItem = (entry: CookbookEntry): ShellNavItem => ({
    id: entry.id,
    href: entry.href,
    // AppShell applies layout overrides and needs the original for Reset.
    label: defaultLabels.get(entry.id) ?? entry.label,
    icon: entry.icon,
    description: entry.description,
  });

  const pushSection = (
    id: string,
    label: string,
    icon: string | undefined,
    description: string | undefined,
    recipeIds: string[],
    items: CookbookEntry[],
  ) => {
    const layoutId = sectionLayoutId(id);
    const path = sectionPath(layoutId);
    sections.push({
      id: layoutId,
      label,
      ...(icon ? { icon } : {}),
      ...(description ? { description } : {}),
      entryIds: items.map((e) => e.id),
      recipeIds,
      path,
    });
    navGroups.push({
      id: layoutId,
      heading: label,
      ...(icon ? { icon } : {}),
      href: href(path),
      items: items.map(toItem),
    });
  };

  // Recipe sections: a section none of whose recipes has a menu entry (an
  // assistant, a settings panel) is left out rather than shown empty.
  const leads = new Map<string, CookbookModelInfo | undefined>();
  // A section led by a recipe that declares its own page (`sectionDefault`).
  const pages = new Map<string, OverviewWidget>();
  for (const section of buildNavSections(recipes)) {
    const items: CookbookEntry[] = [];
    for (const recipe of section.recipes) {
      for (const nav of recipe.nav) {
        const model = models.get(nav.model);
        if (!model) {
          issues.push(`Recipe ${recipe.id} lists unknown model ${nav.model}.`);
          continue;
        }
        const entry = addEntry(recipe, {
          model,
          label: nav.label,
          icon: nav.icon,
          description: nav.description,
          key: nav.key,
          noun: nav.noun,
          filter: nav.filter,
          badge: nav.badge,
        });
        if (entry) items.push(entry);
      }
    }
    if (items.length === 0) continue;
    leads.set(sectionLayoutId(section.id), leadModel(section.recipes, models));
    const page = sectionDefaultWidget(section.recipes[0]);
    if (page) pages.set(sectionLayoutId(section.id), page);
    pushSection(
      section.id,
      section.label,
      section.icon,
      section.description ??
        section.recipes.find((r) => r.group?.summary)?.group?.summary,
      section.recipes.map((r) => r.id),
      items,
    );
  }

  // Features: exposed models no recipe covers, in one section after the recipes'.
  const featureItems: CookbookEntry[] = [];
  for (const id of cookbook.features ?? []) {
    const model = models.get(id);
    if (!model?.exposed) {
      issues.push(`Feature ${id} is not an exposed model.`);
      continue;
    }
    const canonicalLabel = humanize(model.name);
    const label =
      model.labelKey &&
      model.labelKey === modelLabelMessageKey(model.id) &&
      options.hasMessage?.(model.labelKey)
        ? (options.translate?.(model.labelKey) ?? canonicalLabel)
        : canonicalLabel;
    const entry = addEntry(null, { model, label, noun: modelCaption(model) });
    if (entry) featureItems.push(entry);
  }
  if (featureItems.length > 0) {
    leads.set(sectionLayoutId(FEATURE_SECTION.id), featureItems[0]?.model);
    pushSection(
      FEATURE_SECTION.id,
      translateFallback('ui.cookbook.features_label', FEATURE_SECTION.label),
      FEATURE_SECTION.icon,
      translateFallback(
        'ui.cookbook.features_description',
        FEATURE_SECTION.description ?? '',
      ),
      [],
      featureItems,
    );
  }

  // Links out of the app: a group of their own, without a section page.
  const links = cookbook.links ?? [];
  if (links.length > 0) {
    navGroups.push({
      id: 'links:external',
      heading: translateFallback('ui.cookbook.links_label', 'Links'),
      icon: 'chevronRight',
      items: links.map((link) => ({
        id: `link:${link.id}`,
        href: link.href,
        label: link.label,
        icon: link.icon ?? 'chevronRight',
      })),
    });
  }

  // Section page overviews: one per suggested section and per custom section
  // of the layout, so a cookbook's `overviews` key names the page it
  // customises and stays valid when the section is renamed.
  const layout = layoutOf(cookbook);
  const modelIds = catalog.models.map((m) => m.id);
  const overviews: Record<string, CookbookOverviewPage> = {};
  const overviewIds = [
    ...sections.map((s) => s.id),
    ...(layout?.customSections ?? []).map((s) => s.id),
  ];
  for (const id of new Set(overviewIds)) {
    // A hand-edited custom id outside the pattern has no overview: its page
    // shows the menu.
    if (!OVERVIEW_PAGE_ID_PATTERN.test(id)) continue;
    const lead = leads.get(id);
    const leadEntry =
      lead && [...entries.values()].find((e) => e.model.id === lead.id);
    const definition: OverviewDefinition = defineOverview({
      id,
      ...(modelIds.length > 0 ? { models: modelIds } : {}),
      defaults: sectionOverviewDefaults({
        lead: lead
          ? {
              id: lead.id,
              name:
                cookbook.layout?.items?.[leadEntry?.id ?? '']?.label ??
                leadEntry?.sourceLabel ??
                humanize(lead.name),
              plural:
                cookbook.layout?.items?.[leadEntry?.id ?? '']?.label ??
                leadEntry?.sourceLabel ??
                pluralize(humanize(lead.name)),
              ...(typeof cookbook.layout?.items?.[leadEntry?.id ?? '']
                ?.label !== 'string' && leadEntry
                ? {
                    nameKey: leadEntry.recipeId
                      ? leadEntry.sourceLabelKey
                      : lead.labelKey === modelLabelMessageKey(lead.id)
                        ? modelLabelMessageKey(lead.id)
                        : undefined,
                  }
                : {}),
            }
          : undefined,
        dataWidgets: options.dataWidgets === true,
        page: pages.get(id),
        override: cookbook.overviews?.[id],
      }),
    });
    const stored = cookbook.overviews?.[id];
    const parsed = parseOverviewOverride(stored);
    for (const issue of parsed.issues) {
      issues.push(`Overview ${id}: ${issue.message}`);
    }
    overviews[id] = {
      definition,
      override: isEmptyOverride(parsed.override) ? null : stored,
    };
  }
  for (const id of Object.keys(cookbook.overviews ?? {})) {
    if (!overviews[id]) {
      issues.push(
        `Overview "${id}" names no section; its override is ignored.`,
      );
    }
  }

  // Recipe surfaces placed into shell slots and routes.
  const shellWidgets: CookbookShellWidget[] = [];
  const routes: CookbookRouteSurface[] = [];
  const settingsPanels: CookbookSettingsPanel[] = [];
  const recordPanels: CookbookRecordPanel[] = [];
  const widgets: CookbookShell['widgets'] = [];
  for (const recipe of recipes) {
    const found: RecipeWidgetSurface[] = [];
    for (const surface of recipe.surfaces ?? []) {
      if (surface.kind === 'shell-widget') {
        shellWidgets.push({
          recipeId: recipe.id,
          slot: surface.slot,
          export: surface.export,
          label: surface.label,
          ...(surface.icon ? { icon: surface.icon } : {}),
        });
      } else if (surface.kind === 'route') {
        routes.push({
          recipeId: recipe.id,
          path: surface.path,
          export: surface.export,
          label: surface.label,
        });
      } else if (surface.kind === 'settings-panel') {
        settingsPanels.push({
          recipeId: recipe.id,
          export: surface.export,
          label: surface.label,
        });
      } else if (surface.kind === 'record-panel') {
        const model = recipe.models.find(
          (id) => id.slice(id.lastIndexOf(':') + 1) === surface.model,
        );
        if (!model)
          issues.push(
            `Recipe "${recipe.id}" has a panel for ${surface.model}, which is not one of its models.`,
          );
        // Recipes that share a model may both offer its panel.
        else if (
          !recordPanels.some(
            (panel) => panel.model === model && panel.export === surface.export,
          )
        )
          recordPanels.push({
            recipeId: recipe.id,
            model,
            export: surface.export,
            label: surface.label,
          });
      } else if (surface.kind === 'widget') found.push(surface);
    }
    if (found.length > 0) widgets.push({ id: recipe.id, surfaces: found });
  }

  return {
    title: options.title ?? cookbook.name ?? 'SMRT',
    navMode: 'sections-with-items',
    navGroups,
    layout,
    sections,
    entries,
    theme: resolveCookbookTheme(cookbook.theme),
    overviews,
    shellWidgets,
    routes,
    settingsPanels,
    recordPanels,
    widgets,
    policies: cookbook.policies ?? [],
    ...(options.settingsHref ? { settingsHref: options.settingsHref } : {}),
    sectionPath: (id) => href(sectionPath(id)),
    issues,
  };
}

/** Apply the selected cookbook entry's vocabulary without changing model identity. */
export function cookbookScreenDefinition(
  shell: CookbookShell,
  definition: ScreenCollectionDefinition,
  entryId?: string,
  translate?: (key: string, variables?: Record<string, unknown>) => string,
  hasMessage?: (key: string) => boolean,
): ScreenCollectionDefinition {
  if (typeof definition.label === 'string') return definition;
  const entry = entryId
    ? shell.entries.get(entryId)
    : [...shell.entries.values()].find(
        (e) =>
          e.model.id === definition.objectRef ||
          definition.replacedQualifiedNames?.includes(e.model.id),
      );
  if (
    !entry ||
    (entry.model.id !== definition.objectRef &&
      !definition.replacedQualifiedNames?.includes(entry.model.id))
  )
    return definition;
  const override = shell.layout?.items?.[entry.id];
  const stockTitles = {
    plural: entry.recipeId === null && typeof override?.label !== 'string',
    singular:
      entry.recipeId === null &&
      typeof definition.singularLabel !== 'string' &&
      typeof override?.label !== 'string' &&
      typeof override?.singularLabel !== 'string',
  };
  if (translate && hasMessage) {
    const nounOf = (candidate: CookbookEntry): string => {
      const override = shell.layout?.items?.[candidate.id];
      if (typeof override?.singularLabel === 'string')
        return override.singularLabel;
      if (typeof override?.label === 'string')
        return singularScreenLabel(override.label);
      if (candidate.noun !== undefined) return candidate.noun;
      if (candidate.recipeId)
        return singularScreenLabel(candidate.sourceLabel ?? candidate.label);
      const key = modelLabelMessageKey(candidate.model.id);
      return key && candidate.model.labelKey === key && hasMessage(key)
        ? translate(key)
        : singularScreenLabel(candidate.sourceLabel ?? candidate.label);
    };
    const singular =
      typeof definition.singularLabel === 'string'
        ? definition.singularLabel
        : nounOf(entry);
    const pluralKey = modelPluralLabelMessageKey(entry.model.id);
    const plural =
      typeof shell.layout?.items?.[entry.id]?.label === 'string'
        ? entry.label
        : entry.recipeId
          ? entry.label
          : pluralKey &&
              entry.model.labelKey === modelLabelMessageKey(entry.model.id) &&
              hasMessage(pluralKey)
            ? translate(pluralKey)
            : entry.label;
    // Qualified model vocabulary authorizes substitutions only in schema presentation,
    // never record data. Match literal whole phrases, including known localized nouns;
    // no English inflection or regex is applied to translated field text.
    const phrases = new Map<string, string>();
    for (const candidate of shell.entries.values()) {
      const configured = shell.layout?.items?.[candidate.id];
      if (!configured && !candidate.recipeId) continue;
      const singularTarget =
        candidate.id === entry.id ? singular : nounOf(candidate);
      const source = humanize(candidate.model.name);
      phrases.set(source.toLowerCase(), singularTarget.toLowerCase());
      phrases.set(
        pluralize(source).toLowerCase(),
        candidate.label.toLowerCase(),
      );
      const key = modelLabelMessageKey(candidate.model.id),
        pluralKey = modelPluralLabelMessageKey(candidate.model.id);
      if (key && candidate.model.labelKey === key && hasMessage(key))
        phrases.set(translate(key).toLowerCase(), singularTarget.toLowerCase());
      if (
        pluralKey &&
        candidate.model.labelKey === key &&
        hasMessage(pluralKey)
      )
        phrases.set(
          translate(pluralKey).toLowerCase(),
          candidate.label.toLowerCase(),
        );
    }
    const ordered = [...phrases].sort(([a], [b]) => b.length - a.length);
    const word = (char: string | undefined) =>
      char !== undefined && /[\p{L}\p{N}_]/u.test(char);
    const reword = (text: string) => {
      const lower = text.toLowerCase();
      let out = '';
      for (let index = 0; index < text.length; ) {
        const pair = ordered.find(
          ([from]) =>
            from &&
            lower.startsWith(from, index) &&
            !word(text[index - 1]) &&
            !word(text[index + from.length]),
        );
        if (!pair) {
          out += text[index++];
          continue;
        }
        const [from, replacement] = pair;
        const first = text[index];
        out +=
          first !== first.toLowerCase()
            ? replacement.charAt(0).toUpperCase() + replacement.slice(1)
            : replacement;
        index += from.length;
      }
      return out;
    };
    const fields = Object.fromEntries(
      Object.entries(definition.fields).map(([name, field]) => {
        let next = field;
        const labelKey = field.labelKey;
        const label =
          typeof field.label === 'string'
            ? field.label
            : typeof labelKey === 'string' && hasMessage(labelKey)
              ? translate(labelKey)
              : humanizeLabel(name, field);
        const rewritten =
          typeof field.label === 'string' ? label : reword(label);
        if (rewritten !== label)
          next = { ...next, label: rewritten, labelKey: null };
        const relation = definition.relationships?.find(
          (edge) =>
            edge.field === name &&
            (edge.kind === 'foreignKey' || edge.kind === 'crossPackageRef'),
        );
        const target =
          relation &&
          [...shell.entries.values()].find(
            (candidate) =>
              candidate.model.id === relation.relatedCollection ||
              candidate.model.collection === relation.relatedCollection,
          );
        // A target noun is only a fallback for an unsourced, generic FK.
        // Contextual owning captions (parent, billing, shipping, ...) retain
        // their role while reword() applies deliberate model vocabulary.
        if (
          target &&
          typeof field.label !== 'string' &&
          !(typeof labelKey === 'string' && hasMessage(labelKey)) &&
          humanizeLabel(name, field).toLowerCase() ===
            humanize(target.model.name).toLowerCase()
        ) {
          const label = nounOf(target);
          if (label !== rewritten) next = { ...next, label, labelKey: null };
        }
        if (
          Object.values(definition.fields).some(
            (input) => input.writeThrough === name,
          ) &&
          typeof field.label !== 'string'
        )
          next = {
            ...next,
            label: translate('ui.cookbook.existing_records', {
              model: singular.toLowerCase(),
            }),
            labelKey: null,
          };
        const descriptionKey = field.descriptionKey;
        const description =
          typeof descriptionKey === 'string' && hasMessage(descriptionKey)
            ? translate(descriptionKey)
            : undefined;
        if (description !== undefined) {
          const changed = reword(description);
          if (changed !== description)
            next = { ...next, description: changed, descriptionKey: null };
        }
        return [name, next];
      }),
    );
    return registerStockScreenTitles(
      { ...definition, fields, label: plural, singularLabel: singular },
      stockTitles,
    );
  }
  const singular =
    definition.singularLabel ??
    shell.layout?.items?.[entry.id]?.singularLabel ??
    (shell.layout?.items?.[entry.id]?.label
      ? singularScreenLabel(entry.label)
      : (entry.noun ?? singularScreenLabel(entry.label)));
  const vocabularyLabels = new Map<string, string>();
  for (const candidate of shell.entries.values()) {
    const noun = humanize(candidate.model.name);
    const targetSingular =
      shell.layout?.items?.[candidate.id]?.singularLabel ??
      singularScreenLabel(candidate.label);
    // Match the first available target used by reference-field labels below.
    if (!vocabularyLabels.has(noun.toLowerCase())) {
      vocabularyLabels.set(noun.toLowerCase(), targetSingular.toLowerCase());
      vocabularyLabels.set(
        pluralize(noun).toLowerCase(),
        candidate.label.toLowerCase(),
      );
    }
  }
  const noun = humanize(definition.className);
  vocabularyLabels.set(noun.toLowerCase(), singular.toLowerCase());
  vocabularyLabels.set(
    pluralize(noun).toLowerCase(),
    entry.label.toLowerCase(),
  );
  const vocabulary = new RegExp(
    `\\b(${[...vocabularyLabels.keys()].sort((a, b) => b.length - a.length).join('|')})\\b`,
    'gi',
  );
  const reword = (text: string) =>
    text.replace(vocabulary, (word) => {
      const replacement = vocabularyLabels.get(word.toLowerCase()) ?? word;
      return /^[A-Z]/.test(word)
        ? replacement.charAt(0).toUpperCase() + replacement.slice(1)
        : replacement;
    });
  const fields = Object.fromEntries(
    Object.entries(definition.fields).map(([name, field]) => [
      name,
      {
        ...field,
        ...(typeof field.label !== 'string' &&
        reword(humanizeLabel(name, field)) !== humanizeLabel(name, field)
          ? { label: reword(humanizeLabel(name, field)), labelKey: undefined }
          : {}),
        ...(typeof field.label !== 'string' &&
        typeof field.labelKey !== 'string' &&
        (field.type === 'foreignKey' || field.type === 'crossPackageRef') &&
        /Id$/.test(name)
          ? (() => {
              const target = [...shell.entries.values()].find(
                (e) =>
                  e.model.name.toLowerCase() ===
                  name.slice(0, -2).toLowerCase(),
              );
              if (!target) return {};
              return {
                label:
                  shell.layout?.items?.[target.id]?.singularLabel ??
                  singularScreenLabel(target.label),
              };
            })()
          : {}),
        ...(Object.values(definition.fields).some(
          (input) => input.writeThrough === name,
        ) && typeof field.label !== 'string'
          ? {
              label:
                translate?.('ui.cookbook.existing_records', {
                  model: singular.toLowerCase(),
                }) ?? `Existing ${singular.toLowerCase()}`,
            }
          : {}),
      },
    ]),
  );
  return registerStockScreenTitles(
    {
      ...definition,
      fields,
      label: entry.label,
      singularLabel: singular,
    },
    stockTitles,
  );
}
