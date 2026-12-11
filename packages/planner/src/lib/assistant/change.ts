import {
  parseSampleContext,
  type SampleContext,
} from '../data/sample-context.ts';
import { english, type PlannerTranslate } from '../i18n/translate.js';
import type { Recipe } from '../recipes/types.ts';
import {
  parseReportIntent,
  type ReportIntent,
  reportIntentSchema,
} from '../reports/intent.ts';
import type { AppSettings } from '../settings/app-settings.ts';
import { CURRENCY_CODES } from '../settings/currencies.ts';
import {
  BORDER_RADII,
  CONTRASTS,
  type ColorSchemeSetting,
  DENSITIES,
  normalizeHex,
  THEME_PALETTES,
  THEME_PRESETS,
  type ThemeSetting,
} from '../theme/theme.ts';

/** Settings as the model states them: tax in percent. All optional. */
export interface SettingsPatch {
  currency?: string;
  /** Percent, 0 to 100. */
  taxRate?: number;
  paymentTerms?: string;
  /** New documents' prices include tax. */
  pricesIncludeTax?: boolean;
  /** Tax rounds per line or once per document. */
  taxRounding?: 'line' | 'document';
}

/**
 * A look as the model states it: a preset, or a brand colour (hex), and
 * optionally light or dark, corner radius, density and contrast. Tokens only;
 * there is no way to ask for CSS. The names are `set_theme`'s.
 */
export interface ThemePatch {
  preset?: string;
  /** A shipped palette id; kept across presets. */
  palette?: string;
  /** `#rrggbb`. */
  primary?: string;
  colorScheme?: ColorSchemeSetting;
  borderRadius?: ThemeSetting['borderRadius'];
  density?: ThemeSetting['density'];
  contrast?: ThemeSetting['contrast'];
}

/** Longest payment terms the assistant will write. */
export const MAX_TERMS_LENGTH = 40;

/** Longest reply the schema allows; bounds a model that starts to loop. */
export const MAX_REPLY_LENGTH = 200;

/** Shown when the model's answer cannot be read; never the raw output. */
export const FALLBACK_REPLY = 'Sorry, say that again?';

/**
 * What the model returns each turn: a reply, recipe ids to add or remove, an
 * optional cookbook to offer (never applied without a click) and optional
 * settings to change.
 */
export interface AssistantChange {
  sampleContext?: SampleContext;
  reply: string;
  /** Only parser-authored fallback text carries presentation provenance. */
  replyKey?: string;
  add: string[];
  remove: string[];
  cookbook: string | null;
  settings: SettingsPatch;
  theme: ThemePatch;
  /**
   * Command calls a trusted host server asked for (`parseChange` with
   * `commands: true`); the controller validates each one. Absent otherwise.
   */
  commands?: { name: string; input: unknown }[];
  /**
   * A menu section to open (`parseChange` with `sections`): only ids the
   * running app can navigate to. Absent otherwise.
   */
  open?: string;
  /**
   * A runtime report the person asked for (`parseChange` with `reports`):
   * the intent the planner's code builds, validates and previews as a spec.
   * Absent otherwise.
   */
  report?: ReportIntent;
}

/** Most command calls one reply may carry. */
export const MAX_COMMANDS = 8;

/** The slice of the cookbook store that holds the app theme. */
export interface ThemeStore {
  read(): ThemeSetting | undefined;
  write(theme: ThemeSetting | undefined): void;
}

/** The slice of the cookbook store that holds the app settings. */
export interface SettingsStore {
  read(): AppSettings;
  write(settings: AppSettings): void;
}

/** The slice of the recipe store the assistant drives (the Planner cards use the same). */
export interface RecipeStore {
  readonly ids: readonly string[];
  add(...ids: string[]): void;
  remove(...ids: string[]): void;
}

/** The result of applying a change, after `requires` and `requiresAny` ran. */
export interface AppliedChange {
  /** Newly on, including recipes pulled in because another needs them. */
  added: string[];
  /** Newly off. */
  removed: string[];
  /** Asked to remove, but another added recipe needs them. */
  kept: string[];
}

/**
 * The JSON Schema for one turn. `add` and `remove` are enums of recipe ids,
 * so grammar-constrained decoding cannot produce an id that does not exist.
 */
export function buildResponseSchema(
  recipes: readonly Pick<Recipe, 'id'>[],
  cookbooks: readonly { id: string }[] = [],
  withSettings = false,
  withTheme = false,
  sections: readonly string[] = [],
  reportSources: readonly string[] = [],
): Record<string, unknown> {
  const ids = recipes.map((recipe) => recipe.id);
  const list = { type: 'array', items: { enum: ids }, maxItems: ids.length };
  const properties: Record<string, unknown> = {
    reply: { type: 'string', maxLength: MAX_REPLY_LENGTH },
    add: list,
    remove: list,
  };
  if (cookbooks.length) {
    properties.cookbook = { enum: [...cookbooks.map((c) => c.id), null] };
  }
  if (withSettings) {
    properties.settings = {
      type: 'object',
      properties: {
        currency: { type: 'string', pattern: '^[A-Z]{3}$' },
        taxRate: { type: 'number', minimum: 0, maximum: 100 },
        paymentTerms: { type: 'string', maxLength: MAX_TERMS_LENGTH },
        pricesIncludeTax: { type: 'boolean' },
        taxRounding: { enum: ['line', 'document'] },
      },
      additionalProperties: false,
    };
  }
  if (withTheme) {
    properties.theme = {
      type: 'object',
      properties: {
        preset: { enum: [...THEME_PRESETS] },
        palette: { enum: [...THEME_PALETTES] },
        primary: { type: 'string', pattern: '^#[0-9a-fA-F]{6}$' },
        colorScheme: { enum: ['light', 'dark'] },
        borderRadius: { enum: [...BORDER_RADII] },
        density: { enum: [...DENSITIES] },
        contrast: { enum: [...CONTRASTS] },
      },
      additionalProperties: false,
    };
  }
  if (sections.length) properties.open = { enum: [...sections, null] };
  if (reportSources.length)
    properties.report = reportIntentSchema(reportSources);
  return {
    type: 'object',
    properties,
    required: ['reply', 'add', 'remove'],
    additionalProperties: false,
  };
}

/**
 * Keep only valid settings: circulating currency, tax 0-100, short terms, a
 * yes/no on prices including tax and line or document rounding.
 */
export function parseSettings(value: unknown): SettingsPatch {
  const out: SettingsPatch = {};
  if (!value || typeof value !== 'object' || Array.isArray(value)) return out;
  const object = value as Record<string, unknown>;
  if (typeof object.currency === 'string') {
    const code = object.currency.trim().toUpperCase();
    if (CURRENCY_CODES.has(code)) out.currency = code;
  }
  const tax = object.taxRate;
  if (
    typeof tax === 'number' &&
    Number.isFinite(tax) &&
    tax >= 0 &&
    tax <= 100
  ) {
    out.taxRate = tax;
  }
  if (typeof object.paymentTerms === 'string') {
    const terms = [...object.paymentTerms]
      .map((ch) =>
        ch.charCodeAt(0) < 32 || ch.charCodeAt(0) === 127 ? ' ' : ch,
      )
      .join('')
      .trim();
    if (terms && terms.length <= MAX_TERMS_LENGTH) out.paymentTerms = terms;
  }
  if (typeof object.pricesIncludeTax === 'boolean') {
    out.pricesIncludeTax = object.pricesIncludeTax;
  }
  if (object.taxRounding === 'line' || object.taxRounding === 'document') {
    out.taxRounding = object.taxRounding;
  }
  return out;
}

/** Keep only a known preset, a known palette, a hex colour, light or dark and known radius, density and contrast values. */
export function parseThemePatch(value: unknown): ThemePatch {
  const out: ThemePatch = {};
  if (!value || typeof value !== 'object' || Array.isArray(value)) return out;
  const object = value as Record<string, unknown>;
  if (
    typeof object.preset === 'string' &&
    THEME_PRESETS.includes(object.preset)
  ) {
    out.preset = object.preset;
  }
  if (
    typeof object.palette === 'string' &&
    THEME_PALETTES.includes(object.palette)
  ) {
    out.palette = object.palette;
  }
  const primary = normalizeHex(object.primary);
  if (primary) out.primary = primary;
  if (
    object.colorScheme === 'light' ||
    object.colorScheme === 'dark' ||
    object.colorScheme === 'system'
  ) {
    out.colorScheme = object.colorScheme;
  }
  if ((BORDER_RADII as readonly unknown[]).includes(object.borderRadius)) {
    out.borderRadius = object.borderRadius as ThemePatch['borderRadius'];
  }
  if ((DENSITIES as readonly unknown[]).includes(object.density)) {
    out.density = object.density as ThemePatch['density'];
  }
  if ((CONTRASTS as readonly unknown[]).includes(object.contrast)) {
    out.contrast = object.contrast as ThemePatch['contrast'];
  }
  return out;
}

/** Remove Qwen3-style thinking, including a block cut off before it closed. */
export function stripThinking(raw: string): string {
  return raw
    .replace(/<think>[\s\S]*?<\/think>/gi, '')
    .replace(/<think>[\s\S]*$/i, '')
    .trim();
}

/** Pull a `reply` string out of JSON that does not parse (e.g. cut short). */
function lenientReply(raw: string): string | null {
  const match = /"reply"\s*:\s*"((?:[^"\\]|\\.)*)/.exec(raw);
  if (!match) return null;
  let text = match[1];
  // A cut-off escape at the very end would make JSON.parse throw.
  text = text.replace(/\\$/, '');
  try {
    text = JSON.parse(`"${text}"`) as string;
  } catch {
    text = text.replace(/\\n/g, ' ').replace(/\\"/g, '"');
  }
  return text.trim() || null;
}

/**
 * Read a model reply. Thinking tags are dropped. Malformed JSON still yields
 * its `reply` text when one can be found, otherwise a short fallback: raw model
 * output is never shown. Prose with no JSON in it is kept as the reply.
 * Unknown ids are dropped, an id that is both added and removed is ignored,
 * and repeats collapse.
 */
export function parseChange(
  input: string,
  recipes: readonly Pick<Recipe, 'id'>[],
  cookbooks: readonly { id: string }[] = [],
  options: {
    commands?: boolean;
    sections?: readonly string[];
    /** Read a `report` intent (the app offers runtime reports). */
    reports?: boolean;
  } = {},
): AssistantChange {
  const known = new Set(recipes.map((recipe) => recipe.id));
  const raw = stripThinking(input);
  const plain = (reply: string, replyKey?: string): AssistantChange => ({
    reply,
    ...(replyKey ? { replyKey } : {}),
    add: [],
    remove: [],
    cookbook: null,
    settings: {},
    theme: {},
  });
  const looksLikeJson = /^[\s`]*[{[]/.test(raw) || /"reply"\s*:/.test(raw);
  const unreadable = () => {
    const recovered = looksLikeJson ? lenientReply(raw) : raw;
    return looksLikeJson && recovered === null
      ? plain(FALLBACK_REPLY, 'planner.copy.sorry_say_that_again_43df06')
      : plain(recovered ?? raw);
  };
  let value: unknown;
  try {
    value = JSON.parse(raw);
  } catch {
    return unreadable();
  }
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    return unreadable();
  }
  const object = value as Record<string, unknown>;
  const pick = (field: unknown): string[] =>
    Array.isArray(field)
      ? [
          ...new Set(
            field.filter(
              (id): id is string => typeof id === 'string' && known.has(id),
            ),
          ),
        ]
      : [];
  const add = pick(object.add);
  const remove = pick(object.remove);
  const both = new Set(add.filter((id) => remove.includes(id)));
  const sampleContext = options.commands
    ? parseSampleContext(object.sampleContext)
    : undefined;
  const commands = options.commands ? pickCommands(object.commands) : [];
  const report = options.reports ? parseReportIntent(object.report) : null;
  return {
    reply: typeof object.reply === 'string' ? object.reply.trim() : '',
    add: add.filter((id) => !both.has(id)),
    remove: remove.filter((id) => !both.has(id)),
    cookbook:
      typeof object.cookbook === 'string' &&
      cookbooks.some((c) => c.id === object.cookbook)
        ? object.cookbook
        : null,
    settings: parseSettings(object.settings),
    theme: parseThemePatch(object.theme),
    ...(commands.length ? { commands } : {}),
    ...(sampleContext ? { sampleContext } : {}),
    ...(typeof object.open === 'string' &&
    options.sections?.includes(object.open)
      ? { open: object.open }
      : {}),
    ...(report ? { report } : {}),
  };
}

/** `{ name, input }` entries; the controller rejects unknown names and bad input. */
function pickCommands(value: unknown): { name: string; input: unknown }[] {
  if (!Array.isArray(value)) return [];
  const out: { name: string; input: unknown }[] = [];
  for (const entry of value) {
    if (out.length >= MAX_COMMANDS) break;
    if (!entry || typeof entry !== 'object') continue;
    const { name, input } = entry as { name?: unknown; input?: unknown };
    if (typeof name !== 'string') continue;
    out.push({ name, input: input ?? {} });
  }
  return out;
}

/**
 * A sentence for the chat saying what changed, by recipe label. A recipe that
 * puts nothing in the menu says so, so an "Added" the visitor cannot see is
 * not taken for one that failed.
 */
export function describeChange(
  applied: AppliedChange,
  recipes: readonly (Pick<Recipe, 'id' | 'label'> &
    Partial<Pick<Recipe, 'nav' | 'labelKey'>>)[],
  t: PlannerTranslate = english,
  locale?: string,
): string {
  const recipe = (id: string) => recipes.find((r) => r.id === id);
  const label = (id: string) => {
    const found = recipe(id);
    const translated = found?.labelKey ? t(found.labelKey) : undefined;
    return translated && translated !== found?.labelKey
      ? translated
      : (found?.label ?? id);
  };
  const names = (ids: string[]) =>
    locale
      ? new Intl.ListFormat(locale, { type: 'conjunction' }).format(
          ids.map(label),
        )
      : ids.map(label).join(', ');
  const parts: string[] = [];
  if (applied.added.length)
    parts.push(
      t('planner.copy.added_names_71d4d5', { names: names(applied.added) }),
    );
  const unseen = applied.added.filter((id) => recipe(id)?.nav?.length === 0);
  if (unseen.length) {
    parts.push(
      t(
        unseen.length === 1
          ? 'planner.copy.names_adds_nothing_to_the_menu_14430d'
          : 'planner.copy.names_add_nothing_to_the_menu_1d8c76',
        { names: names(unseen) },
      ),
    );
  }
  if (applied.removed.length)
    parts.push(
      t('planner.copy.removed_names_03bb02', { names: names(applied.removed) }),
    );
  if (applied.kept.length) {
    parts.push(
      t('planner.copy.kept_names_needed_ed09e8', {
        names: names(applied.kept),
      }),
    );
  }
  return parts.join(' ');
}
