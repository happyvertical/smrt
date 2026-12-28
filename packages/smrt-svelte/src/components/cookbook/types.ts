/**
 * Inputs and outputs of the cookbook app shell (#3749).
 *
 * Everything here is plain data: the builder takes a cookbook plus a recipe
 * catalog and returns shell configuration; nothing imports Svelte or the DOM.
 */
import type {
  Cookbook,
  CookbookPolicyRow,
  RecipeDefinition,
  RecipeNavBadge,
  RecipeShellSlot,
  RecipeWidgetSurface,
} from '@happyvertical/smrt-types';
import type {
  OverviewDefinition,
  WidgetLoadContext,
} from '../overview/types.js';
import type { CoreWidgetLoaders } from '../overview/widgets/core.js';
import type { ShortcutEntry } from '../overview/widgets/data.js';
import type { ShellLayout } from '../workspace/admin-shell/layout.js';
import type { ShellNavGroup } from '../workspace/admin-shell/types.js';

/**
 * The part of a recipe the shell reads. A manifest `RecipeDefinition` fits;
 * hosts may drop `help`, `synonyms` and other bulk before serializing.
 */
export type CookbookRecipe = Pick<
  RecipeDefinition,
  'id' | 'label' | 'nav' | 'models'
> &
  Partial<
    Pick<
      RecipeDefinition,
      | 'group'
      | 'section'
      | 'surfaces'
      | 'options'
      | 'requires'
      | 'requiresAny'
      | 'labelKey'
    >
  >;

/** What the shell needs to know about one model. */
export interface CookbookModelInfo {
  /** Qualified name, `@scope/pkg:Class`. */
  id: string;
  /** Class name, e.g. `Order`. */
  name: string;
  /** Actual manifest collection identity, when supplied. */
  collection?: string;
  /** Package id used in item ids and routes: `commerce` for `@happyvertical/smrt-commerce`. */
  packageId: string;
  /** The model's own description, for an entry with no description of its own. */
  description?: string;
  /** Code-origin caption hints retained only by the qualified manifest factory. */
  labelKey?: string;
  descriptionKey?: string;
  /** Has an API, MCP or CLI surface; only exposed models get a feature entry. */
  exposed?: boolean;
}

/** Recipes plus the models they point at: the catalog a cookbook resolves against. */
export interface CookbookCatalog {
  recipes: readonly CookbookRecipe[];
  models: readonly CookbookModelInfo[];
}

/** One navigation entry: a layout item id and the model page it opens. */
export interface CookbookEntry {
  /** Layout item id: `item:<package>:<Model>` or `item:<package>:<Model>:<key>`. */
  id: string;
  label: string;
  /** Canonical source vocabulary, never a rendered translation. */
  sourceLabel?: string;
  sourceLabelKey?: string;
  icon: string;
  description: string;
  model: CookbookModelInfo;
  /** In-app path of the entry's page, without any host base. */
  path: string;
  /** Link the nav uses (`path` through `entryHref`). */
  href: string;
  /** Explicit noun for the New button. */
  noun?: string;
  /** Row filter of a keyed entry. */
  filter?: { field: string; value: string };
  /** Host-counted badge the recipe declares for the entry. */
  badge?: RecipeNavBadge;
  /** Recipe that contributed the entry; `null` for a feature model. */
  recipeId: string | null;
}

/** A suggested navigation section and what it holds. */
export interface CookbookSection {
  /** Layout id: `section:<id>`. */
  id: string;
  label: string;
  icon?: string;
  description?: string;
  /** Entry ids, in recipe order. */
  entryIds: string[];
  /** Ids of the recipes that suggest the section. */
  recipeIds: string[];
  /** In-app path of the section page. */
  path: string;
}

/** A recipe surface placed into a shell slot. */
export interface CookbookShellWidget {
  recipeId: string;
  slot: RecipeShellSlot;
  /** `'<module specifier>#<ExportName>'`; the host resolves it. */
  export: `${string}#${string}`;
  label: string;
  icon?: string;
}

export interface CookbookRouteSurface {
  recipeId: string;
  path: string;
  export: `${string}#${string}`;
  label: string;
}

export interface CookbookSettingsPanel {
  recipeId: string;
  export: `${string}#${string}`;
  label: string;
}

/** A recipe's own panel on one model's record page. */
export interface CookbookRecordPanel {
  recipeId: string;
  /** Qualified name of the model whose record page shows it. */
  model: string;
  export: `${string}#${string}`;
  label: string;
}

/** The theme as the shell applies it; a brand colour is registered by the component. */
export interface ResolvedCookbookTheme {
  /** Preset id: a built-in smrt-ui preset, or the brand theme's id. */
  preset: string;
  colorScheme: 'light' | 'dark' | 'system';
  /** Colour palette id (an app default for `ThemeProvider`); absent keeps the shell's own. */
  palette?: string;
  /** Corner radius scale; absent keeps the preset's own. */
  borderRadius?: 'none' | 'sm' | 'md' | 'lg' | 'xl' | 'full';
  /** Control target density; absent keeps the preset's own. */
  density?: 'comfortable' | 'touch';
  /** Contrast preference; absent means `auto`. */
  contrast?: 'auto' | 'standard' | 'more';
  /** Known font key applied without changing a built-in preset's palette. */
  fontFamily?: string;
  /** Present when the cookbook names a brand colour (it wins over `preset`). */
  brand?: { primary: string; fontFamily?: string };
}

/** One section page: its overview definition and the cookbook's saved override. */
export interface CookbookOverviewPage {
  definition: OverviewDefinition;
  /** The cookbook's stored override for this page, if any (untrusted JSON). */
  override: unknown;
}

export interface BuildCookbookShellOptions {
  /** Request-local plain-text translator; omitted for English fallback labels. */
  translate?: (key: string, variables?: Record<string, unknown>) => string;
  /** Exact active dictionary membership for optional code-origin model hints. */
  hasMessage?: (key: string) => boolean;
  cookbook: Cookbook;
  /** Recipes and models, usually from {@link catalogFromManifests}. */
  catalog: CookbookCatalog;
  /** Original source catalog when the presentation catalog has been localized. */
  sourceCatalog?: CookbookCatalog;
  /** The app name shown in the shell brand. */
  title?: string;
  /**
   * Recipe order, when it differs from the cookbook's (the cookbook lists ids
   * sorted). Recipes it does not list follow in cookbook order. Section order
   * follows the first recipe of each section, then the cookbook layout.
   */
  recipeOrder?: readonly string[];
  /** In-app path of a model entry; default `/m/<package>/<Model>/[key/]`. */
  entryPath?: (entry: {
    packageId: string;
    modelName: string;
    key?: string;
  }) => string;
  /** In-app path of a section page; default `/s/<slug>/`. */
  sectionPath?: (sectionId: string) => string;
  /** Prefix for every generated href (`/app` or an app query helper). */
  href?: (path: string) => string;
  /**
   * Put a record count and the latest records on every section page. They need
   * `metric` and `records` loaders on the host; without them leave this off
   * and the page shows the entries as shortcut cards only.
   */
  dataWidgets?: boolean;
  /** Where the app's settings page lives; passed through to the shell. */
  settingsHref?: string;
}

/** Everything `AppShell` and the section pages need, derived from a cookbook. */
export interface CookbookShell {
  title: string;
  navMode: 'sections-with-items';
  /** Sections as the shell takes them (layout is applied by the shell). */
  navGroups: ShellNavGroup[];
  /** The cookbook's layout, or `null` when it has none. */
  layout: ShellLayout | null;
  /** Suggested sections in order, whether or not the layout hides them. */
  sections: CookbookSection[];
  /** Every entry by layout item id. */
  entries: ReadonlyMap<string, CookbookEntry>;
  theme: ResolvedCookbookTheme;
  /** Section page overviews by section id (`section:sales`, `custom:shop`). */
  overviews: Record<string, CookbookOverviewPage>;
  /** Recipe `shell-widget` surfaces, for the host to resolve into `slotItems`. */
  shellWidgets: CookbookShellWidget[];
  routes: CookbookRouteSurface[];
  settingsPanels: CookbookSettingsPanel[];
  /** Recipe `record-panel` surfaces, drawn by `RecipeScreens`. */
  recordPanels: CookbookRecordPanel[];
  /** Recipe `widget` surfaces, for `registerRecipeWidgets`. */
  widgets: Array<
    Pick<RecipeDefinition, 'id'> & { surfaces: RecipeWidgetSurface[] }
  >;
  /** The cookbook's app-scope field policy rows, applied by the runtime. */
  policies: CookbookPolicyRow[];
  settingsHref?: string;
  /** Layout id to section page path (the shell's `sectionHref`). */
  sectionPath: (sectionId: string) => string;
  /** Problems that did not stop the build (unknown recipes, models, ...). */
  issues: string[];
}

/** The section a heading snippet draws (#3888). */
export interface CookbookSectionHeadingInfo {
  /** The layout id (`section:sales`, `custom:shop`). */
  id: string;
  /** The section's title as the layout names it. */
  title: string;
  description?: string;
  /** Shell icon name. */
  icon: string;
}

/** Props of `CookbookSectionOverview` (the presentation half is shared with the page). */
export interface CookbookSectionPresentationProps {
  /**
   * How the overview's tiles are drawn outside edit mode: `'card'` (default)
   * uses the current theme's framed styles. Explicit `'plain'` lists entries
   * as unframed rows or tiles. Editing always keeps its frame.
   */
  presentation?: 'plain' | 'card';
  /** Replaces the section heading with host content. */
  heading?: import('svelte').Snippet<[{ section: CookbookSectionHeadingInfo }]>;
}

/** Props of `CookbookSectionPage`. */
export interface CookbookSectionPageProps
  extends CookbookSectionPresentationProps {
  /** The layout id (`section:sales`, `custom:shop`). */
  sectionId?: string;
  /** The route slug (`section-sales`); used when `sectionId` is absent. */
  slug?: string;
  /** Extra content under the overview. */
  children?: import('svelte').Snippet;
}

/**
 * A host's shortcuts loader (#3888). Receives the entries the registry derived
 * from the shell's sections and returns the entries to show: add `count`,
 * reorder, or replace them. A throw falls back to the defaults for that load.
 */
export type CookbookShortcutsLoader = (
  ctx: WidgetLoadContext,
  defaults: ShortcutEntry[],
) => Promise<ShortcutEntry[]> | ShortcutEntry[];

/** The data loaders a cookbook app accepts. */
export type CookbookLoaders = Omit<CoreWidgetLoaders, 'shortcuts'> & {
  shortcuts?: CookbookShortcutsLoader;
};
