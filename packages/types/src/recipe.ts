/**
 * Recipe types (#3590).
 *
 * A recipe is a declared, user-facing unit of app functionality ("Sales",
 * "Customers") smaller than a package. These are the shapes the scanner emits
 * under the top-level `recipes` key of `manifest.json` and
 * `smrt-knowledge.json`; `SmrtRecipe` in smrt-core is the authoring base class.
 */

import type { RecipeWidgetSurface } from './recipe-widget.js';

/** Same visibility vocabulary as the smrt-fields policy rail. */
export type RecipeFieldVisibility = 'basic' | 'advanced' | 'hidden';

/**
 * Curation hints for one field of one recipe model.
 *
 * The vocabulary is the smrt-fields policy one (default, label, help, order,
 * visibility, locked), so applying a recipe's options yields field-policy
 * rows. It is never a second schema: it can only name a field the model
 * already declares, and every key refines how that field is presented.
 */
export interface RecipeFieldOptions {
  /** A different starting value for the field. */
  default?: unknown;
  label?: string;
  labelKey?: string;
  help?: string;
  helpKey?: string;
  order?: number;
  visibility?: RecipeFieldVisibility;
  locked?: boolean;
  /** The form refuses to save without a value, whatever the model says. */
  required?: boolean;
}

/**
 * Exposure narrowing for one transport. Narrow only: `false` withdraws the
 * transport, `{ exclude }` withdraws named operations. `true` and `include`
 * are rejected because they can widen what the model already declares.
 */
export type RecipeExposureNarrowing = false | { exclude: string[] };

/** Curation hints for one recipe model. */
export interface RecipeModelOptions {
  fields?: Record<string, RecipeFieldOptions>;
  exposure?: {
    api?: RecipeExposureNarrowing;
    mcp?: RecipeExposureNarrowing;
    cli?: RecipeExposureNarrowing;
  };
}

/**
 * A count drawn beside a navigation entry. The recipe only names the count; the
 * host's query supplies the number, and nothing is drawn without one.
 */
export interface RecipeNavBadge {
  /** Dotted lowercase count id the host answers (`projects.questions.waiting`). */
  count: string;
  /** What is counted, read out with the number ("Pending questions"). */
  label: string;
  labelKey?: string;
}

/** One navigation entry of a recipe. `model` is a qualified class name. */
export interface RecipeNavEntry {
  label: string;
  labelKey?: string;
  model: string;
  /** A shell icon name (`users`, `calendar`...) drawn on the entry's row. */
  icon?: string;
  /** One friendly line for a business owner, shown on the section card. */
  description?: string;
  descriptionKey?: string;
  /**
   * Fixed key making the entry's layout id `item:<pkg>:<Model>:<key>`. Needed
   * for a second entry over the same model, and for a `filter`. Never derived
   * from the label.
   */
  key?: string;
  /**
   * What "New" creates when the label is not a countable noun ("Stock levels"
   * -> "stock entry"). Without it a host singularises the label.
   */
  noun?: string;
  nounKey?: string;
  /**
   * Narrows the entry to rows whose `field` equals `value` (an Ingredients
   * entry over Products: `productType` = `material`). Needs a `key`. New rows
   * made from the view carry the value.
   */
  filter?: { field: string; value: string };
  /** A host-counted badge on the entry. */
  badge?: RecipeNavBadge;
}

/**
 * Recipes with the same `group.id` share one card in a host such as an app
 * shell: the card is on while any of its recipes is, each recipe being a
 * sub-switch in declaration order. `label` and `summary` are the card's, and
 * the first declaration of an id supplies them.
 */
export interface RecipeGroup {
  id: string;
  label: string;
  labelKey?: string;
  summary?: string;
  summaryKey?: string;
}

/**
 * The navigation section a recipe suggests its `nav` entries sit under. The
 * host owns sections and the user may rename or reorder them, so `id` must be
 * stable. Recipes naming the same `id` share a section.
 */
export interface RecipeSection {
  id: string;
  label: string;
  labelKey?: string;
  /** A shell icon name (`shoppingBag`, `receipt`...). */
  icon?: string;
  /** One line for the section's page, under its title. */
  description?: string;
  descriptionKey?: string;
}

/**
 * User-facing help for a recipe (#3591), embedded so a static host needs no
 * extra request. `markdown` is the authored prose; a step may name a field as
 * `{field:name}` or `{field:Model.name}`. `fieldRefs` is derived from the
 * Markdown at build time (distinct references as written, sorted) and is never
 * authored by hand.
 */
export interface RecipeHelp {
  markdown: string;
  fieldRefs: string[];
}

/**
 * Shell slots a `shell-widget` surface may name. A literal copy of smrt-svelte's
 * `ShellSlot` (types cannot depend on it); smrt-svelte asserts the two unions
 * are identical at type level, and the scanner owns the runtime list and checks
 * it against the smrt-svelte source.
 */
export type RecipeShellSlot =
  | 'header.start'
  | 'header.center'
  | 'header.end'
  | 'footer.start'
  | 'footer.center'
  | 'footer.end'
  | 'leftSidebar.header'
  | 'leftSidebar.footer'
  | 'rightSidebar.header'
  | 'rightSidebar.footer';

/**
 * A component or fixture export as `'<module specifier>#<ExportName>'`, e.g.
 * `@happyvertical/smrt-chat/svelte#AssistantDockToggle`. Never imported at
 * scan time; the host resolves it.
 */
export type RecipeExportRef = `${string}#${string}`;

/** A non-model piece of UI a recipe contributes (#3708). */
export type RecipeSurface =
  | {
      kind: 'shell-widget';
      slot: RecipeShellSlot;
      export: RecipeExportRef;
      label: string;
      labelKey?: string;
      icon?: string;
    }
  | {
      kind: 'route';
      path: string;
      export: RecipeExportRef;
      label: string;
      labelKey?: string;
    }
  | {
      kind: 'settings-panel';
      export: RecipeExportRef;
      label: string;
      labelKey?: string;
    }
  | {
      /** Shown on one model's record page, under its fields (#6497). */
      kind: 'record-panel';
      /** Class name of one of the recipe's `models`. */
      model: string;
      export: RecipeExportRef;
      label: string;
      labelKey?: string;
    }
  | {
      kind: 'playground';
      export: RecipeExportRef;
      label?: string;
      labelKey?: string;
    }
  | RecipeWidgetSurface;

/** A provider the recipe needs or can use (email, oauth, storage, llm...). */
export interface RecipeProvider {
  /** Slug, unique within the recipe. */
  id: string;
  /** Open slug: `email`, `oauth`, `storage`, `llm`... */
  kind: string;
  /** Supported implementations (`imap`, `smtp`; `google`, `github`). */
  options: readonly string[];
  required: boolean;
  /** Names (never values) of the secrets the provider needs, `UPPER_SNAKE`. */
  secrets?: readonly string[];
  /**
   * The `options` that run inside a browser with no server and none of the
   * `secrets` (an in-browser model, local storage). A provider with one is
   * satisfied in a browser demo (#3709). Entries of `options`, non-empty and
   * distinct; omitted when no option runs in a browser.
   */
  browserOptions?: readonly string[];
}

/**
 * Who may reach a recipe's records. `ui-only` marks a recipe whose models are
 * closed to the generated API, MCP and CLI on purpose (employment records):
 * a host still offers it, builds its screens, and tells the user agents cannot
 * read it. Omitted means the recipe's models decide for themselves.
 */
export type RecipeExposure = 'ui-only';

/** Where a recipe's runtime pieces can run. Omitted means `both`. */
export type RecipeRuntime = 'browser' | 'server' | 'both';

/** Demo fixture data: a fixture export, or small inline JSON. */
export type RecipeDemoSeed = { export: RecipeExportRef } | { data: unknown };

/**
 * How far a feature runs in a browser-only demo (#3709):
 * - `live`: the real browser data layer (PGlite), nothing faked.
 * - `mock`: runs in the browser, but a provider (sending mail, OAuth) is faked.
 * - `sample`: runs in the browser on fixture data (`demoSeed`) only, because
 *   what it needs from outside cannot be reached from a browser.
 * - `server`: needs a server; a browser-only host cannot offer it.
 */
export type RecipeDemoMode = 'live' | 'mock' | 'sample' | 'server';

/** Derived demo classification of one recipe (#3709). Never authored. */
export interface RecipeDemo {
  mode: RecipeDemoMode;
  /** Why, one plain sentence each, in the order the rules fired. */
  reasons: string[];
  /** Ids of the recipe's providers a demo fakes; omitted when none. */
  mocked?: string[];
}

/**
 * Whether a package's root entry builds for a browser, derived from the
 * bundle-gate ratchet (#3621) and emitted into the manifest and knowledge
 * artifact (#3709).
 */
export interface PackageBrowserCapability {
  status: 'browser-safe' | 'server-only';
  /** Tracking issues (`#3624`) that make it server-only; omitted when safe. */
  issues?: string[];
  /** What in the package itself blocks the browser; omitted when it is only inherited. */
  reason?: string;
  /** Workspace packages this one inherits `server-only` from; omitted when none. */
  via?: string[];
}

/** A stable package-qualified interface, for example `@scope/pkg:service`. */
export interface RecipeInterfaceOffer {
  /** Stable offer id within this recipe. */
  id: string;
  interface: string;
  /** Semantic contract revision, independent of the npm artifact version. */
  version: number;
  /** Interface operation name to package-owned OperationSurface name. */
  operations: Readonly<Record<string, string>>;
}

export interface RecipeBindingSlot {
  id: string;
  interface: string;
  /** Exact accepted semantic revisions, in any order. */
  versions: readonly number[];
  required: boolean;
  operations: readonly string[];
}

/** A package-owned source event and the phase in which it can be handled. */
export interface RecipeRelationshipEvent {
  event: string;
  phase: 'transaction' | 'after-commit';
}

export interface RecipeRelationshipTrigger {
  /** Registered package-qualified event and effect identities. */
  event: string;
  effect: string;
  phase: RecipeRelationshipEvent['phase'];
  binding: string;
  operation: string;
  /** Stable package-local implementation registration id. */
  implementation: string;
}

export interface RecipeRelationships {
  offers?: readonly RecipeInterfaceOffer[];
  bindings?: readonly RecipeBindingSlot[];
  emits?: readonly RecipeRelationshipEvent[];
  triggers?: readonly RecipeRelationshipTrigger[];
}

/** A recipe as emitted into the manifest and the knowledge artifact. */
export interface RecipeDefinition {
  /** Stable, dotted, lowercase id, e.g. `commerce.sales`. */
  id: string;
  /** The recipe's class name, for traceability. */
  className: string;
  label: string;
  labelKey?: string;
  summary: string;
  summaryKey?: string;
  synonyms: string[];
  /** Qualified class names (`@scope/pkg:Class`) of the models it brings. */
  models: string[];
  nav: RecipeNavEntry[];
  /**
   * Qualified class names of the lists this recipe keeps to its package's
   * operations while it is on (they may be another recipe's models): a host
   * takes no generic create, update or delete on them. Omitted when none.
   */
  keeps?: string[];
  /** Ids of recipes this one needs; they may live in other packages. */
  requires: string[];
  /**
   * Alternatives: at least one id of each inner list must be on. Adding the
   * recipe with none on adds the first. Omitted when none.
   */
  requiresAny?: string[][];
  /** Optional executable intent and scanner-derived declaring package identity. */
  relationships?: RecipeRelationships;
  relationshipPackage?: string;
  /** Shared card in a host; omitted when the recipe stands alone. */
  group?: RecipeGroup;
  /** Suggested navigation section; omitted when the host chooses. */
  section?: RecipeSection;
  /** Curation hints keyed by qualified model name; omitted when none. */
  options?: Record<string, RecipeModelOptions>;
  /** User-facing help read from the recipe's `static help` file; omitted when none. */
  help?: RecipeHelp;
  /** Non-model surfaces (#3708); omitted when none. */
  surfaces?: RecipeSurface[];
  /** Providers and secrets (#3708); omitted when none. */
  providers?: RecipeProvider[];
  /** Omitted means `both`. */
  runtime?: RecipeRuntime;
  /**
   * `ui-only` when every model is closed to API, MCP and CLI by design; the
   * scanner rejects it on a recipe with an exposed model. Omitted otherwise.
   */
  exposure?: RecipeExposure;
  /** Demo fixture reference or inline data; omitted when none. */
  demoSeed?: RecipeDemoSeed;
  /**
   * The recipe's operations factory as `'<module specifier>#<ExportName>'`: a
   * server export of type `RecipeSurfaceFactory`
   * (`@happyvertical/smrt-core/operation-surface`). A host imports it to run
   * the recipe's operations without knowing the package. Omitted when the
   * recipe publishes none.
   */
  operationSurface?: RecipeExportRef;
  /**
   * Derived browser-demo classification (#3709), from the package's
   * bundle-gate capability and the recipe's own `runtime`, `providers` and
   * `demoSeed`. Omitted when nothing is known about the package and the recipe
   * declares none of those.
   */
  demo?: RecipeDemo;
}

/** Live host projection for lazy surfaces; recipe ids are published after activation. */
export interface RecipeSurfaceLoadContext {
  /** Current screen-visible recipe ids, never the installed AOT catalog. */
  recipes?: readonly string[];
  /** Trusted tenant for the server's readiness/exposure gate. */
  tenantId?: string | null;
  /** A generated per-surface loader binds this to its owning recipe. */
  recipeId?: string;
}
