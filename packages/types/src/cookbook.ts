/**
 * Cookbook v1: the portable document that says what an app is made of
 * (recipes, features, field policies, surface exposure, shell layout, theme,
 * overview pages). Type-only; the parser/validator is
 * `@happyvertical/smrt-core/cookbook` and the JSON Schema ships as
 * `@happyvertical/smrt-core/cookbook/v1.schema.json`. The `$schema`
 * URL constants live there too (this package holds no runtime code).
 *
 * Layout, theme and overview values are typed structurally so this package
 * never depends on smrt-svelte or smrt-ui. smrt-svelte's `ShellLayout` and
 * `OverviewOverride` are identical to {@link CookbookLayout} and
 * {@link CookbookOverviewOverride} (a type test in smrt-svelte enforces it);
 * those packages own deep validation.
 *
 * Versioning: new optional fields are added within `version: 1`; readers
 * ignore keys they do not know. A breaking change means `version: 2`.
 */

import type { RecipeShellSlot } from './recipe.js';

export type CookbookExposureSurface = 'api' | 'mcp' | 'cli';

export type CookbookFieldVisibility = 'basic' | 'advanced' | 'hidden';

/** One app-scope smrt-fields policy row. Only changed keys are present. */
export interface CookbookPolicyRow {
  /** Qualified class name, `@scope/pkg:Class`. */
  objectRef: string;
  fieldName: string;
  scopeType: 'app';
  /** Encoded channel: JSON text as the column stores it (`'"Net 30"'`). */
  defaultValue?: string | null;
  visibility?: CookbookFieldVisibility | null;
  help?: string | null;
  label?: string | null;
  displayOrder?: number | null;
  locked?: boolean | null;
  /** Read-only record value; independent of locking policy customization. */
  readOnly?: boolean | null;
}

/** Structural copy of smrt-svelte's `ShellLayoutSection`. */
export interface CookbookLayoutSection {
  label?: string;
  showTitle?: boolean;
  icon?: string;
}

/** Structural copy of smrt-svelte's `ShellLayoutItem`. */
export interface CookbookLayoutItem {
  /** Singular name used by create and edit screens. */
  singularLabel?: string;
  label?: string;
  /** Shell icon name: 1–64 ASCII letters, digits, `_` or `-`, starting with a letter. */
  icon?: string;
  description?: string;
}

/** Structural copy of smrt-svelte's `ShellLayoutPanel`. */
export interface CookbookLayoutPanel {
  visible?: boolean;
  initial?: 'collapsed' | 'expanded';
}

/**
 * Structural copy of smrt-svelte's `ShellLayout` (version 1). A type-level test
 * in smrt-svelte (`cookbook/__tests__/contract-types.test.ts`) requires the two
 * to be identical, so a field added on either side fails typecheck.
 */
export interface CookbookLayout {
  version: 1;
  sectionOrder?: string[];
  itemOrder?: Record<string, string[]>;
  hidden?: string[];
  moved?: Record<string, string>;
  sections?: Record<string, CookbookLayoutSection>;
  items?: Record<string, CookbookLayoutItem>;
  customSections?: Array<{ id: string; label: string }>;
  panels?: Partial<
    Record<'top' | 'left' | 'right' | 'bottom', CookbookLayoutPanel>
  >;
  /** Shell item id to the slot it was moved to. */
  placements?: Record<string, RecipeShellSlot>;
  /** Sidebar presentation override (`'contextual-tree'` vs `'palette'`). */
  navPresentation?: 'contextual-tree' | 'palette';
  /** Render the top header band (`true` by default; `false` removes it on tablet/desktop). */
  header?: boolean;
}

/** A widget on an overview page (structural copy of smrt-svelte's `OverviewWidget`). */
export interface CookbookOverviewWidget {
  /** Shipped generated title; explicit title overrides clear these hints. */
  titleKey?: string;
  titleVariables?: Record<string, string | number>;
  id: string;
  type: string;
  span: number;
  options: Record<string, string | number | boolean | null>;
  version?: number;
}

/** Structural copy of smrt-svelte's `OverviewOverride` (version 1), checked the same way. */
export interface CookbookOverviewOverride {
  version: 1;
  order?: string[];
  removed?: string[];
  added?: CookbookOverviewWidget[];
  changed?: Record<
    string,
    {
      span?: number;
      titleKey?: string | null;
      titleVariables?: Record<string, string | number> | null;
      options?: Record<string, string | number | boolean | null>;
      version?: number;
    }
  >;
}

export interface CookbookTheme {
  /** A built-in smrt-ui preset name. */
  preset?: string;
  /**
   * A colour palette id (smrt-ui `ThemeProvider` `palette`: a shipped id such as
   * `teal`, or one the host registered), independent of `preset` and
   * `colorScheme`. Absent means the app's default palette; an unknown id renders
   * as the default.
   */
  palette?: string;
  colorScheme?: 'light' | 'dark' | 'system';
  /** Corner radius scale (`ThemeProvider` `borderRadius`); absent keeps the preset's own. */
  borderRadius?: 'none' | 'sm' | 'md' | 'lg' | 'xl' | 'full';
  /** Control target density (`ThemeProvider` `density`); absent keeps the preset's own. */
  density?: 'comfortable' | 'compact' | 'touch';
  /** Contrast preference (`ThemeProvider` `contrast`); `auto` follows the OS. */
  contrast?: 'auto' | 'standard' | 'more';
  /** Font key applied independently of the selected preset or brand colour. */
  fontFamily?: string;
  /** A brand colour theme; wins over `preset` while present. */
  custom?: { primary: string; fontFamily?: string };
  /** Stored source text for host-defined styles; consumers do not execute it. */
  customCss?: string;
}

/** Portable, versioned app model declarations. Labels/visibility of fields stay in policies. */
export interface CookbookModels {
  version: 1;
  /** Identity of the app that owns the generated/runtime classes. */
  packageName: string;
  lists: Record<string, CookbookCustomList>;
  /** Upstream qualified model identity -> additional app-subclass fields. */
  fields: Record<string, Record<string, CookbookModelField>>;
}

export interface CookbookModelField {
  type:
    | 'text'
    | 'longText'
    | 'integer'
    | 'decimal'
    | 'money'
    | 'date'
    | 'datetime'
    | 'boolean'
    | 'choice'
    | 'reference';
  /** Money's ISO currency code; stored in a companion <field>Currency column. */
  currency?: string;
  choices?: string[];
  /** Qualified installed model or the name of another list in this section. */
  target?: string;
}

export interface CookbookCustomList {
  label: string;
  icon: string;
  displayField: string;
  fields: Record<string, CookbookModelField>;
}

/** A link out of the app, drawn after the recipes' navigation. */
export interface CookbookLink {
  /** Stable lowercase slug; the layout id is `link:<id>`. */
  id: string;
  label: string;
  /** An `http(s)` URL without credentials, or an in-app path. */
  href: string;
  /** Shell icon name. */
  icon?: string;
}

export interface Cookbook {
  $schema: string;
  version: 1;
  /** Optional human name (e.g. for the project `apply` creates). */
  name?: string;
  description?: string;
  /** Product requirements beyond recipes and features (`set_name`); agents treat it as requirements to build. */
  specs?: string;
  /** Recipe ids; requirements already included, sorted. */
  recipes: string[];
  /** Extra models (qualified names) no recipe covers. Absent reads as `[]`. */
  features: string[];
  policies: CookbookPolicyRow[];
  /** App-owned custom lists and fields; absent preserves existing applications. */
  models?: CookbookModels;
  /** Surfaces switched off per qualified model name. */
  exposure?: Record<string, CookbookExposureSurface[]>;
  layout?: CookbookLayout;
  theme?: CookbookTheme;
  /** Customised overview pages keyed by overview id. */
  overviews?: Record<string, CookbookOverviewOverride>;
  /** Links to other places, such as an app this one is replacing. */
  links?: CookbookLink[];
}
