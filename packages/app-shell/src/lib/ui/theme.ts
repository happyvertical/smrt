import {
  availablePresets,
  isValidPalette,
  isValidPreset,
  type PaletteId,
  type ThemePreset,
} from '@happyvertical/smrt-ui/themes/presets';

// The shell's look: a registered theme preset plus a colour
// scheme. A product picks the default preset with `SMRT_APP_SHELL_THEME`
// (smrt-desktop sets it from `theme` in smrt-desktop.json); the owner's saved
// choice (the welcome step, Settings > Appearance) wins over it. The colour
// scheme defaults to following the computer. Pure functions: the server
// renders the result into the first HTML so there is no flash of another look.

export const THEME_PRESETS = availablePresets;
export type { ThemePreset };

export const COLOR_SCHEMES = ['system', 'light', 'dark'] as const;
export type ColorScheme = (typeof COLOR_SCHEMES)[number];

/** The preset when neither the product nor the owner chose one. */
export const FALLBACK_THEME: ThemePreset = 'smrt';

export function isThemePreset(value: unknown): value is ThemePreset {
  return typeof value === 'string' && isValidPreset(value);
}

export function isColorScheme(value: unknown): value is ColorScheme {
  return (COLOR_SCHEMES as readonly unknown[]).includes(value);
}

export const isPaletteId = isValidPalette;

export interface HostEnv {
  readonly [name: string]: string | undefined;
}

/**
 * The product's default preset from `SMRT_APP_SHELL_THEME`. Unset is the
 * `smrt` preset; an unknown name is the `smrt` preset too, with a warning.
 */
export function productTheme(
  env: HostEnv = typeof process === 'undefined' ? {} : process.env,
  warn: (message: string) => void = (message) => {
    if (typeof process !== 'undefined') process.stderr.write(`${message}\n`);
  },
): ThemePreset {
  const raw = env.SMRT_APP_SHELL_THEME?.trim();
  if (!raw) return FALLBACK_THEME;
  const name = raw.toLowerCase();
  if (isThemePreset(name)) return name;
  warn(
    `SMRT_APP_SHELL_THEME "${raw}" is not a theme preset (${THEME_PRESETS.join(', ')}); using "${FALLBACK_THEME}".`,
  );
  return FALLBACK_THEME;
}

export interface Appearance {
  preset: ThemePreset;
  colorScheme: ColorScheme;
  /** The owner's palette pick, or null (the app default palette). */
  palette: string | null;
  /** Configured product palette, independent of the owner's saved pick. */
  defaultPalette?: PaletteId;
  /** The owner has chosen (saved): their choice replaces what the browser remembers. */
  saved: boolean;
}

/** The look to render: the owner's saved choice over the product default. */
export function resolveAppearance(
  saved:
    | { theme?: unknown; colorScheme?: unknown; palette?: unknown }
    | null
    | undefined,
  env: HostEnv = typeof process === 'undefined' ? {} : process.env,
  warn: (message: string) => void = (message) => {
    if (typeof process !== 'undefined') process.stderr.write(`${message}\n`);
  },
): Appearance {
  const preset = isThemePreset(saved?.theme) ? saved.theme : undefined;
  const colorScheme = isColorScheme(saved?.colorScheme)
    ? saved.colorScheme
    : undefined;
  const palette = isPaletteId(saved?.palette) ? saved.palette : null;
  const productScheme = env.SMRT_APP_SHELL_THEME_SCHEME?.trim();
  const productPalette = env.SMRT_APP_SHELL_THEME_PALETTE?.trim();
  if (productScheme && !isColorScheme(productScheme)) {
    warn(
      `Unknown SMRT_APP_SHELL_THEME_SCHEME "${productScheme}"; using system.`,
    );
  }
  if (productPalette && !isValidPalette(productPalette)) {
    warn(`Unknown SMRT_APP_SHELL_THEME_PALETTE "${productPalette}"; ignoring.`);
  }
  return {
    preset: preset ?? productTheme(env, warn),
    colorScheme:
      colorScheme ?? (isColorScheme(productScheme) ? productScheme : 'system'),
    palette,
    ...(isValidPalette(productPalette)
      ? { defaultPalette: productPalette }
      : {}),
    saved:
      preset !== undefined || colorScheme !== undefined || palette !== null,
  };
}

/**
 * The inline script that runs before first paint. The theme provider reads
 * the browser's remembered choice (`smrt-theme`), so the server's look is
 * written there first: always when the owner has saved one, otherwise only
 * where the browser remembers none (the product default). The values are
 * validated names, never free text.
 */
export function appearanceScript(appearance: Appearance): string {
  const preset = isThemePreset(appearance.preset)
    ? appearance.preset
    : FALLBACK_THEME;
  const scheme = isColorScheme(appearance.colorScheme)
    ? appearance.colorScheme
    : 'system';
  const palette = isPaletteId(appearance.palette) ? appearance.palette : null;
  const inlineLiteral = (value: string) =>
    JSON.stringify(value)
      .replace(/</g, '\\u003c')
      .replace(/\u2028/g, '\\u2028')
      .replace(/\u2029/g, '\\u2029');
  // A saved palette pick is written as the browser's own pick, so the theme
  // script stamps data-palette and data-palette-picked before first paint.
  const pick = palette
    ? `c.palette=${inlineLiteral(palette)}`
    : 'delete c.palette';
  return `(function(){try{var k='smrt-theme',c;try{c=JSON.parse(localStorage.getItem(k)||'null')}catch(_){}if(!c||typeof c!=='object'||Array.isArray(c))c={};var f=${appearance.saved ? 'true' : 'false'};if(f||typeof c.preset!=='string')c.preset=${inlineLiteral(preset)};if(f||typeof c.colorScheme!=='string')c.colorScheme='${scheme}';if(f){${pick}}localStorage.setItem(k,JSON.stringify(c))}catch(e){}})();`;
}
