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
  palette: PaletteId | null;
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
