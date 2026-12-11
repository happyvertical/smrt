import {
  availablePalettes,
  availablePresets,
} from '@happyvertical/smrt-ui/themes/presets';
import { english, type PlannerTranslate } from '../i18n/translate.js';

/**
 * The app's look, kept in the app document (smrt#3604): a built-in smrt-ui
 * preset, a light/dark/system choice and optionally a brand colour that
 * `createThemeFromColor` expands into a full theme (it replaces the preset;
 * smrt-ui's `primaryColor`, which only tints a preset, is never used), plus
 * corner radius, density and contrast. Custom CSS is saved
 * with the cookbook and applied live by the Planner.
 * Absent means the default (the `glass` preset, following the system scheme).
 */
export type ColorSchemeSetting = 'light' | 'dark' | 'system';

export interface CustomTheme {
  /** `#rrggbb`, lowercase. */
  primary: string;
  /** A key of `THEME_FONTS`. */
  fontFamily?: string;
}

/** Corner radius scale (`ThemeProvider` `borderRadius`); `md` is the preset's own. */
export type BorderRadiusSetting = 'none' | 'sm' | 'md' | 'lg' | 'xl' | 'full';
/** Control size: comfortable, compact desktop, or larger touch targets. */
export type DensitySetting = 'comfortable' | 'compact' | 'touch';
/** `auto` follows the device's contrast preference. */
export type ContrastSetting = 'auto' | 'standard' | 'more';

export interface ThemeSetting {
  /** A built-in smrt-ui preset; the default when absent. */
  preset?: string;
  /** A smrt-ui colour palette id, independent of the preset; absent keeps the app default. */
  palette?: string;
  colorScheme?: ColorSchemeSetting;
  /** Corner radius; absent keeps the preset's own. */
  borderRadius?: BorderRadiusSetting;
  /** Control density; absent is comfortable. */
  density?: DensitySetting;
  /** Contrast; absent follows the device. */
  contrast?: ContrastSetting;
  /** A font override that preserves the selected preset's palette. */
  fontFamily?: string;
  /** A brand colour theme; wins over `preset` while present. */
  custom?: CustomTheme;
  /** User-authored CSS carried with the cookbook and applied at runtime. */
  customCss?: string;
}

/** smrt-ui's built-in presets (its Node-safe `themes/presets` subpath). */
export const THEME_PRESETS: readonly string[] = availablePresets;
/** smrt-ui's shipped palettes (its Node-safe `themes/presets` subpath). */
export const THEME_PALETTES: readonly string[] = availablePalettes;
export const DEFAULT_PRESET = 'glass';
export const DEFAULT_COLOR_SCHEME: ColorSchemeSetting = 'system';
export const COLOR_SCHEMES: readonly ColorSchemeSetting[] = [
  'light',
  'dark',
  'system',
];

/** The cookbook's `theme.borderRadius` values (smrt-core's cookbook schema). */
export const BORDER_RADII: readonly BorderRadiusSetting[] = [
  'none',
  'sm',
  'md',
  'lg',
  'xl',
  'full',
];
export const DENSITIES: readonly DensitySetting[] = [
  'comfortable',
  'compact',
  'touch',
];
export const CONTRASTS: readonly ContrastSetting[] = [
  'auto',
  'standard',
  'more',
];

/** The fonts a theme may name, each with its CSS stack. A fixed list, never free text. */
export const THEME_FONTS: Readonly<Record<string, string>> = {
  'system-ui': 'system-ui, -apple-system, "Segoe UI", sans-serif',
  Inter: 'Inter, system-ui, sans-serif',
  Georgia: 'Georgia, "Times New Roman", serif',
  'ui-rounded': 'ui-rounded, "SF Pro Rounded", system-ui, sans-serif',
  'ui-monospace': 'ui-monospace, "SF Mono", Menlo, monospace',
};

const HEX = /^#?([0-9a-f]{3}|[0-9a-f]{6})$/i;

/** `#rgb` or `#rrggbb` (with or without `#`) as lowercase `#rrggbb`; else null. */
export function normalizeHex(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const match = HEX.exec(value.trim());
  if (!match) return null;
  let digits = match[1].toLowerCase();
  if (digits.length === 3) {
    digits = [...digits].map((d) => d + d).join('');
  }
  return `#${digits}`;
}

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

export type ThemeParse =
  | { ok: true; theme: ThemeSetting | undefined }
  | { ok: false; error: string };

/**
 * Check a `theme` value from a file. Strict: a bad preset, colour, font or
 * scheme is an error, not silently dropped. An empty object reads as absent.
 */
export function parseTheme(
  value: unknown,
  t: PlannerTranslate = english,
): ThemeParse {
  if (value === undefined) return { ok: true, theme: undefined };
  if (!isObject(value)) {
    return {
      ok: false,
      error: t('planner.copy.the_cookbook_theme_must_be_an_object_c682c6'),
    };
  }
  const theme: ThemeSetting = {};
  if (value.preset !== undefined) {
    if (
      typeof value.preset !== 'string' ||
      !THEME_PRESETS.includes(value.preset)
    ) {
      return {
        ok: false,
        error: t('planner.copy.the_theme_preset_must_be_one_of_value1_35f184', {
          value1: THEME_PRESETS.join(', '),
        }),
      };
    }
    theme.preset = value.preset;
  }
  if (value.palette !== undefined) {
    if (
      typeof value.palette !== 'string' ||
      !THEME_PALETTES.includes(value.palette)
    ) {
      return {
        ok: false,
        error: t('planner.copy.the_theme_value1_must_be_one_of_value2_4f00bb', {
          value1: 'palette',
          value2: THEME_PALETTES.join(', '),
        }),
      };
    }
    theme.palette = value.palette;
  }
  if (value.colorScheme !== undefined) {
    if (!COLOR_SCHEMES.includes(value.colorScheme as ColorSchemeSetting)) {
      return {
        ok: false,
        error: t(
          'planner.copy.the_theme_colorscheme_must_be_light_dark_or_system_76ef5f',
        ),
      };
    }
    theme.colorScheme = value.colorScheme as ColorSchemeSetting;
  }
  for (const [key, allowed] of [
    ['borderRadius', BORDER_RADII],
    ['density', DENSITIES],
    ['contrast', CONTRASTS],
  ] as const) {
    const given = value[key];
    if (given === undefined) continue;
    if (!(allowed as readonly unknown[]).includes(given)) {
      return {
        ok: false,
        error: t('planner.copy.the_theme_value1_must_be_one_of_value2_4f00bb', {
          value1: key,
          value2: allowed.join(', '),
        }),
      };
    }
    (theme as Record<string, unknown>)[key] = given;
  }
  if (value.fontFamily !== undefined) {
    if (
      typeof value.fontFamily !== 'string' ||
      !Object.hasOwn(THEME_FONTS, value.fontFamily)
    ) {
      return {
        ok: false,
        error: t('planner.copy.the_theme_font_must_be_one_of_value1_42ba5e', {
          value1: Object.keys(THEME_FONTS).join(', '),
        }),
      };
    }
    theme.fontFamily = value.fontFamily;
  }
  if (value.custom !== undefined) {
    if (!isObject(value.custom)) {
      return {
        ok: false,
        error: t('planner.copy.the_theme_custom_must_be_an_object_c6fd09'),
      };
    }
    const primary = normalizeHex(value.custom.primary);
    if (!primary) {
      return {
        ok: false,
        error: t(
          'planner.copy.the_theme_custom_primary_must_be_a_hex_colour_like_c241_edcd07',
        ),
      };
    }
    const custom: CustomTheme = { primary };
    if (value.custom.fontFamily !== undefined) {
      const font = value.custom.fontFamily;
      if (typeof font !== 'string' || !Object.hasOwn(THEME_FONTS, font)) {
        return {
          ok: false,
          error: t('planner.copy.the_theme_font_must_be_one_of_value1_42ba5e', {
            value1: Object.keys(THEME_FONTS).join(', '),
          }),
        };
      }
      custom.fontFamily = font;
    }
    theme.custom = custom;
  }
  if (value.customCss !== undefined) {
    if (typeof value.customCss !== 'string') {
      return {
        ok: false,
        error: t('planner.copy.the_theme_customcss_must_be_a_string_c48d94'),
      };
    }
    if (Array.from(value.customCss).length > 65536) {
      return {
        ok: false,
        error: t(
          'planner.copy.the_theme_customcss_is_too_long_65_536_characters_maxim_f2e4b7',
        ),
      };
    }
    if (value.customCss) theme.customCss = value.customCss;
  }
  return { ok: true, theme: Object.keys(theme).length ? theme : undefined };
}

/** Same theme? Absent and `{}` are the same (the default). */
export function themeEquals(
  a: ThemeSetting | undefined,
  b: ThemeSetting | undefined,
): boolean {
  return JSON.stringify(canonical(a)) === JSON.stringify(canonical(b));
}

function canonical(theme: ThemeSetting | undefined) {
  return {
    preset: theme?.preset ?? DEFAULT_PRESET,
    palette: theme?.palette ?? null,
    colorScheme: theme?.colorScheme ?? DEFAULT_COLOR_SCHEME,
    borderRadius: theme?.borderRadius ?? null,
    density: theme?.density ?? null,
    contrast: theme?.contrast ?? null,
    primary: theme?.custom?.primary ?? null,
    font: theme?.fontFamily ?? theme?.custom?.fontFamily ?? null,
    customCss: theme?.customCss ?? null,
  };
}

/** Drop defaults so an unchanged theme stays absent from the document. */
export function compactTheme(
  theme: ThemeSetting | undefined,
): ThemeSetting | undefined {
  if (!theme) return undefined;
  const out: ThemeSetting = {};
  if (theme.preset) out.preset = theme.preset;
  if (theme.palette) out.palette = theme.palette;
  if (theme.colorScheme) out.colorScheme = theme.colorScheme;
  if (theme.borderRadius) out.borderRadius = theme.borderRadius;
  if (theme.density) out.density = theme.density;
  if (theme.contrast) out.contrast = theme.contrast;
  if (theme.fontFamily) out.fontFamily = theme.fontFamily;
  if (theme.custom) out.custom = { ...theme.custom };
  if (theme.customCss) out.customCss = theme.customCss;
  return Object.keys(out).length ? out : undefined;
}

/** A short phrase for the chat and the Settings tab, e.g. "Glass, dark". */
export function describeTheme(theme: ThemeSetting | undefined): string {
  const scheme = theme?.colorScheme ?? DEFAULT_COLOR_SCHEME;
  const base = theme?.custom
    ? `brand colour ${theme.custom.primary}`
    : (theme?.preset ?? DEFAULT_PRESET);
  const look = theme?.palette ? `${base}, ${theme.palette} palette` : base;
  return scheme === 'system' ? look : `${look}, ${scheme}`;
}
