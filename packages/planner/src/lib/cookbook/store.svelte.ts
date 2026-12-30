import type { OverviewOverride } from '@happyvertical/smrt-svelte/overview/server';
import {
  isShellLayoutEmpty,
  type ShellLayout,
} from '@happyvertical/smrt-svelte/workspace/layout';
import { setSamplePricing, setSampleTaxRate } from '../data/packs.ts';
import { M } from '../i18n/strings.js';
import { english, type PlannerTranslate } from '../i18n/translate.js';
import { workspaceStorage } from '../planner/workspace-storage.ts';
import { recipeState } from '../recipes/state.svelte.ts';
import {
  type AppSettings,
  hasTaxRateRow,
  isSettingRow,
  readSettings,
  writeSettings,
} from '../settings/app-settings.ts';
import { compactTheme, type ThemeSetting } from '../theme/theme.ts';
import { assembleCookbook } from './assemble.ts';
import { cookbookFromLegacySearch, hasLegacyState } from './legacy.ts';
import {
  BACKUP_KEY,
  loadCookbook,
  PREVIOUS_STORAGE_KEY,
  removeKey,
  saveCookbook,
  writeKey,
} from './storage.ts';
import type { Cookbook, CookbookResult } from './types.ts';
import { parseCookbookText } from './validate.ts';

/** Where the planner's AppShell keeps its own settings (panel states, sizes). */
export const SHELL_STORAGE_KEY = 'smrt-planner:shell';

export const SAVE_DELAY_MS = 300;

/** `ok`: saved. `memory`: storage unavailable or refusing, working in memory. */
export type PersistState = 'unknown' | 'ok' | 'memory';

/**
 * Sample documents follow the app's money settings (tax rate, prices with or
 * without tax, rounding, currency) the next time sample rows are generated.
 */
export function followSettings(cookbook: Pick<Cookbook, 'policies'>): void {
  const settings = readSettings(cookbook);
  // Once the app states any setting (a cookbook or the Settings tab did), its
  // tax rate is what it says, 0 included, as an exported cookbook means; a
  // fresh app keeps the sample pack's rate.
  const stated = cookbook.policies.some(
    (row) => row.defaultValue !== undefined && isSettingRow(row),
  );
  setSampleTaxRate(
    hasTaxRateRow(cookbook) || stated ? settings.taxRate : undefined,
  );
  setSamplePricing({
    pricesIncludeTax: settings.pricesIncludeTax,
    taxRounding: settings.taxRounding,
    currency: settings.currency,
  });
}

/**
 * The single source of truth for what a visitor has built. Recipes and
 * options stay in `recipeState` (the one store views read); this adds the
 * `layout` field and the persistence around both. `snapshot()` is the
 * Cookbook, whether it is saved, exported or compared.
 */
export class CookbookStore {
  replacementGeneration = $state(0);
  /** The shell layout, owned here and passed to `AppShell`. */
  layout = $state<ShellLayout | undefined>();
  /** The app's name, description and specs (`set_name`); specs show in the Specs tab. */
  name = $state<string | undefined>();
  description = $state<string | undefined>();
  specs = $state<string | undefined>();
  /** The app's theme; undefined is the default. The shell applies it live. */
  theme = $state<ThemeSetting | undefined>();
  /**
   * Customised overview pages by overview id, canonical overrides only. Each
   * page's `createOverview` reads its entry and writes edits back here.
   */
  overviews = $state.raw<Record<string, OverviewOverride>>({});
  models = $state.raw<Cookbook['models']>(undefined);
  links = $state.raw<Cookbook['links']>(undefined);
  persist = $state<PersistState>('unknown');
  /** False until the saved cookbook has been read; nothing saves before. */
  loaded = $state(false);
  /** Host-backed preview writes through Kitchen instead of browser storage. */
  hostManaged = false;
  /** Why the saved cookbook was not used, if it was not. */
  loadNotice = $state('');

  /**
   * True when saving would destroy the only copy of something (an unreadable
   * value that could not be kept aside, or a saved cookbook a legacy link
   * replaced without a backup). Nothing is written until the visitor imports
   * or resets.
   */
  private saveBlocked = false;
  /** A migrated legacy link whose data is not safely stored: keep the URL. */
  keepLegacyUrl = $state(false);

  /** A cookbook was chosen (cookbook, import) before the saved one was read. */
  private replacedBeforeLoad = false;

  /** The pre-rename key still holds a backup; the next good save removes it. */
  private previousKept = false;

  private storage: Storage | null = null;
  private timer: ReturnType<typeof setTimeout> | undefined;

  /**
   * Plain data only: the `$state` fields are unwrapped with `$state.snapshot`
   * because the document reaches smrt-core's cookbook engine, whose
   * `structuredClone` throws on a `$state` proxy (#53: a saved layout then
   * made the plan unreadable on reload).
   */
  snapshot(): Cookbook {
    return assembleCookbook($state.snapshot(recipeState.data), {
      layout: $state.snapshot(this.layout) as ShellLayout | undefined,
      theme: $state.snapshot(this.theme) as ThemeSetting | undefined,
      overviews: $state.snapshot(this.overviews) as Record<
        string,
        OverviewOverride
      >,
      name: this.name,
      description: this.description,
      specs: this.specs,
      models: $state.snapshot(this.models) as Cookbook['models'],
      links: $state.snapshot(this.links) as Cookbook['links'],
    });
  }

  /** A page's stored override, or `null` when it is on its defaults. */
  overview(id: string): OverviewOverride | null {
    return Object.hasOwn(this.overviews, id) ? this.overviews[id] : null;
  }

  /**
   * An edit from an overview page: the controller's canonical override, or
   * `null` (back to the defaults), which removes the page's key.
   */
  setOverview(id: string, override: OverviewOverride | null): void {
    const next = Object.fromEntries(
      Object.entries(this.overviews).filter(([key]) => key !== id),
    );
    if (override) next[id] = override;
    this.overviews = next;
  }

  /** An edit from the shell or its layout editor; an empty one clears it. */
  setLayout(next: ShellLayout): void {
    this.layout = isShellLayoutEmpty(next) ? undefined : next;
  }

  /** The product specs from a text box: ends trimmed, blank clears. Saved like any other change. */
  setSpecs(text: string): void {
    const clean = text.trimEnd();
    this.specs = clean.trim() ? clean : undefined;
  }

  /** Replace everything from a validated cookbook. */
  apply(cookbook: Cookbook): void {
    recipeState.load(cookbook);
    this.layout = cookbook.layout;
    this.theme = cookbook.theme;
    this.name = cookbook.name;
    this.description = cookbook.description;
    this.specs = cookbook.specs;
    this.overviews = { ...(cookbook.overviews ?? {}) };
    this.models = cookbook.models
      ? structuredClone(cookbook.models)
      : undefined;
    this.links = cookbook.links ? structuredClone(cookbook.links) : undefined;
    followSettings(cookbook);
  }

  /**
   * A sentence naming recipes and features the loaded cookbook has that this
   * version does not know (they are kept, not applied), or ''.
   */
  get unavailableNotice(): string {
    return this.presentUnavailableNotice(english, 'en');
  }

  presentUnavailableNotice(t: PlannerTranslate, locale: string): string {
    const ids = [
      ...recipeState.unavailableRecipes,
      ...recipeState.unavailableFeatures,
    ];
    if (!ids.length) return '';
    return t(
      ids.length === 1
        ? M['planner.cookbook.hydration.unavailable_one']
        : M['planner.cookbook.hydration.unavailable_many'],
      {
        count: new Intl.NumberFormat(locale).format(ids.length),
        ids: ids.join(', '),
      },
    );
  }

  /** Remove the unavailable ids from the cookbook, on the visitor's say. */
  removeUnavailable(): void {
    recipeState.removeUnavailable();
    this.scheduleSave();
  }

  /** Change the theme; the default (or an empty one) clears it. */
  setTheme(next: ThemeSetting | undefined): void {
    this.theme = compactTheme(next);
  }

  /** The app settings (currency, tax rate, payment terms), read from the policy rows. */
  settings(): AppSettings {
    return readSettings(this.snapshot());
  }

  /** Write the settings as policy rows. Existing records are untouched. */
  setSettings(settings: AppSettings): void {
    const next = writeSettings(this.snapshot(), settings);
    recipeState.rows = next.policies.map((row) => ({ ...row }));
    followSettings(next);
  }

  /** Replace on the visitor's say-so (an import): saving is allowed again. */
  replace(cookbook: Cookbook): void {
    this.replacementGeneration++;
    this.apply(cookbook);
    if (!this.loaded) this.replacedBeforeLoad = true;
    this.saveBlocked = false;
    this.keepLegacyUrl = false;
  }

  /** Back to an empty cookbook, and the shell's own settings to defaults. */
  reset(options: { preserveTheme?: boolean } = {}): void {
    this.replacementGeneration++;
    recipeState.clear();
    followSettings({ policies: [] });
    this.layout = undefined;
    if (!options.preserveTheme) this.theme = undefined;
    this.name = undefined;
    this.description = undefined;
    this.specs = undefined;
    this.overviews = {};
    this.models = undefined;
    this.links = undefined;
    this.saveBlocked = false;
    this.keepLegacyUrl = false;
  }

  /** Validate and apply JSON text, e.g. a chosen file. Applies nothing on failure. */
  importText(text: string): CookbookResult {
    const result = parseCookbookText(text);
    if (result.ok) this.replace(result.cookbook);
    return result;
  }

  /**
   * Read the saved cookbook, then migrate a legacy `?r=` / `?o=` link into it.
   * Call once in the browser, before `loaded` lets saving start. Returns true
   * when a legacy link was imported, so the caller can clean the URL.
   */
  hydrate(
    search: string,
    storage: Storage | null = workspaceStorage(),
    t: PlannerTranslate = english,
  ): boolean {
    this.storage = storage;
    const outcome = loadCookbook(storage, t);
    if (outcome.status === 'loaded') this.previousKept = outcome.previousKept;
    // What the visitor chose a moment ago (before the first navigation settled)
    // wins over what was saved; the next save keeps it.
    if (outcome.status === 'loaded' && !this.replacedBeforeLoad) {
      this.apply(outcome.cookbook);
      if (outcome.dropped?.length) {
        this.loadNotice = t(M['planner.cookbook.hydration.dropped'], {
          details: outcome.dropped.join(' '),
        });
      }
    } else if (outcome.status === 'unreadable') {
      this.saveBlocked = !outcome.keptAside;
      this.loadNotice = t(
        outcome.keptAside
          ? M['planner.cookbook.hydration.backed_up']
          : M['planner.cookbook.hydration.backup_refused'],
        { reason: outcome.reason },
      );
    }

    let migrated = false;
    if (hasLegacyState(search)) {
      // An explicit link wins, but what it replaces is backed up first.
      if (
        outcome.status === 'loaded' &&
        !writeKey(storage, BACKUP_KEY, JSON.stringify(outcome.cookbook))
      ) {
        this.saveBlocked = true;
      }
      this.apply(cookbookFromLegacySearch(search));
      migrated = true;
    }

    this.persist = outcome.status === 'unavailable' ? 'memory' : 'unknown';
    this.loaded = true;
    // Persist a migration at once: the URL is about to lose its copy.
    if (migrated) {
      const saved = this.save();
      // The URL held the only copy unless it is now safely stored.
      this.keepLegacyUrl = !saved;
    }
    return migrated;
  }

  /** Save now. Falls back to memory-only (and says so) if storage refuses. */
  save(): boolean {
    clearTimeout(this.timer);
    this.timer = undefined;
    if (!this.loaded) return false;
    if (this.hostManaged) return true;
    if (this.saveBlocked) {
      this.persist = 'memory';
      return false;
    }
    const saved = saveCookbook(this.storage, this.snapshot());
    this.persist = saved ? 'ok' : 'memory';
    if (saved && this.previousKept) {
      this.previousKept = !removeKey(this.storage, PREVIOUS_STORAGE_KEY);
    }
    // Once stored, the legacy parameters are redundant and may be cleaned.
    if (saved) this.keepLegacyUrl = false;
    return saved;
  }

  /** Save soon; many quick edits make one write. */
  scheduleSave(): void {
    if (!this.loaded || this.hostManaged) return;
    clearTimeout(this.timer);
    this.timer = setTimeout(() => this.save(), SAVE_DELAY_MS);
  }

  /** Save any pending change now (page hide). */
  flush(): void {
    if (this.timer !== undefined) this.save();
  }
}

export const cookbookStore = new CookbookStore();
