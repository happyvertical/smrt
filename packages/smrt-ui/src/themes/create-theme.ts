/**
 * Create Theme Utilities
 *
 * Helper functions for creating custom themes that match the SMRT theme system.
 */

import {
  generateTheme,
  getContrastRatio,
  hexToRgb,
  rgbToHex,
} from '../utils/theme/color.js';
import { baselineTokens, opaqueGlass } from './derive.js';
import {
  hasCustomTheme,
  registerCustomTheme,
  themes as registeredThemes,
} from './registry.js';
import {
  borderRadiusScale,
  durationScale,
  materialEasing,
  spacingScale,
} from './shared.js';
import type {
  ColorPalette,
  EasingScale,
  ElevationScale,
  GlassEffects,
  Theme,
  ThemePreset,
  TypographyScale,
} from './types.js';

/**
 * Options for creating a custom theme
 */
export interface CreateThemeOptions {
  /** Theme identifier (must be unique) */
  id: string;
  /** Display name */
  name: string;
  /** Light mode color palette */
  light: Partial<ColorPalette> & Pick<ColorPalette, 'primary' | 'background'>;
  /** Dark mode color palette (optional, will be auto-generated if not provided) */
  dark?: Partial<ColorPalette>;
  /** Typography scale (optional, defaults to Material) */
  typography?: Partial<TypographyScale>;
  /** Elevation shadows (optional) */
  elevation?: Partial<ElevationScale>;
  /** Custom easing curves (optional) */
  easing?: Partial<EasingScale>;
  /** Glass effects (optional; defaults to opaque) */
  glass?: GlassEffects;
  /** Optional overrides for the premium-baseline token families */
  surfaces?: Theme['surfaces'];
  hairlines?: Theme['hairlines'];
  states?: Theme['states'];
  shadowColor?: Theme['shadowColor'];
  controls?: Theme['controls'];
  focus?: Theme['focus'];
  native?: Theme['native'];
  schemeDuration?: string;
  fontFeatureSettings?: string;
  /** Regular-density nav item, table cell and card geometry */
  geometry?: Theme['geometry'];
  /** A brand theme whose colours a selected palette must never change */
  fixedPalette?: boolean;
  /** Render palette containers as translucent tints at this alpha per scheme (glass-style) */
  paletteContainerAlpha?: Theme['paletteContainerAlpha'];
  /** Optional web-font stylesheet; null declares none, absent preserves host policy. */
  fontStylesheet?: string | null;
  /** Font family */
  fontFamily?: string;
  /** Base theme to extend (copies all tokens as starting point) */
  extend?: ThemePreset;
}

/**
 * Default color palette structure with neutral grays
 */
const defaultColorStructure: Omit<ColorPalette, 'primary' | 'background'> = {
  // These will be generated from the primary color
  onPrimary: '#ffffff',
  primaryContainer: '',
  onPrimaryContainer: '',
  secondary: '#64748b',
  onSecondary: '#ffffff',
  secondaryContainer: '#f1f5f9',
  onSecondaryContainer: '#1e293b',
  tertiary: '#8b5cf6',
  onTertiary: '#ffffff',
  tertiaryContainer: '#ede9fe',
  onTertiaryContainer: '#3b0764',
  info: '#8b5cf6',
  onInfo: '#ffffff',
  infoContainer: '#ede9fe',
  onInfoContainer: '#3b0764',
  error: '#dc2626',
  onError: '#ffffff',
  errorContainer: '#fee2e2',
  onErrorContainer: '#7f1d1d',
  warning: '#f59e0b',
  onWarning: '#000000',
  warningContainer: '#fef3c7',
  onWarningContainer: '#78350f',
  success: '#22c55e',
  onSuccess: '#000000',
  successContainer: '#dcfce7',
  onSuccessContainer: '#14532d',
  surface: '#ffffff',
  onSurface: '#111827',
  surfaceVariant: '#f9fafb',
  onSurfaceVariant: '#6b7280',
  surfaceContainer: '#f3f4f6',
  surfaceContainerLow: '#f9fafb',
  surfaceContainerHigh: '#e5e7eb',
  surfaceContainerHighest: '#d1d5db',
  surfaceContainerLowest: '#ffffff',
  surfaceDim: '#e5e7eb',
  surfaceBright: '#ffffff',
  onBackground: '#111827',
  outline: '#d1d5db',
  outlineVariant: '#e5e7eb',
  inverseSurface: '#1f2937',
  inverseOnSurface: '#f9fafb',
  inversePrimary: '',
  shadow: '#000000',
  scrim: 'rgba(0, 0, 0, 0.5)',
};

/**
 * Normalize any supported CSS color string to a canonical 6-digit hex.
 *
 * Accepts 6-digit hex, 3-digit shorthand hex, and `rgb()`/`rgba()` (via the
 * shared `hexToRgb`). Throws on input that can't be parsed (e.g. a named color
 * like `tomato`) so an unsupported value fails loudly instead of silently
 * producing invalid CSS like `#NaNNaNNaN` or `rgb(...)20` (#1586).
 */
function normalizeHex(color: string): string {
  const { r, g, b } = hexToRgb(color);
  if (Number.isNaN(r) || Number.isNaN(g) || Number.isNaN(b)) {
    throw new Error(
      `createTheme: unsupported color "${color}". Use 6-digit hex (#rrggbb), ` +
        '3-digit hex (#rgb), or rgb()/rgba() notation.',
    );
  }
  return rgbToHex(r, g, b);
}

/**
 * Generate dark mode colors from light mode colors: tonal pairs for primary
 * and secondary, fixed dark neutrals for the surfaces. For production use,
 * define dark colors by hand.
 */
function generateDarkColors(light: ColorPalette): ColorPalette {
  // Multiplying a very dark brand seed stays dark. Use tonal primary pairs so
  // icons and labels keep contrast against their containers in dark mode.
  const primary = generateTheme(light.primary, 'dark');
  // The same for the secondary pair: scaling a light container down and its
  // dark label up left both dark (an active nav item read about 1.6:1).
  const secondary = generateTheme(normalizeHex(light.secondary), 'dark');

  return {
    ...light,
    primary: primary.primary,
    onPrimary: primary.onPrimary,
    primaryContainer: primary.primaryContainer,
    onPrimaryContainer: primary.onPrimaryContainer,
    secondary: secondary.secondary,
    onSecondary: secondary.onSecondary,
    secondaryContainer: secondary.secondaryContainer,
    onSecondaryContainer: secondary.onSecondaryContainer,
    surface: '#111827',
    onSurface: '#f9fafb',
    surfaceVariant: '#1f2937',
    onSurfaceVariant: '#9ca3af',
    surfaceContainer: '#1f2937',
    surfaceContainerLow: '#111827',
    surfaceContainerHigh: '#374151',
    surfaceContainerHighest: '#4b5563',
    surfaceContainerLowest: '#030712',
    surfaceDim: '#1f2937',
    surfaceBright: '#374151',
    background: '#030712',
    onBackground: '#f9fafb',
    outline: '#4b5563',
    outlineVariant: '#374151',
    inverseSurface: '#f9fafb',
    inverseOnSurface: '#1f2937',
    inversePrimary: light.primary,
    shadow: light.shadow,
    scrim: 'rgba(0, 0, 0, 0.7)',
  };
}

/**
 * Merge typography with defaults
 */
function mergeTypography(custom?: Partial<TypographyScale>): TypographyScale {
  const defaults: TypographyScale = {
    displayLarge: {
      size: '3.5rem',
      lineHeight: '1.1',
      weight: '400',
      tracking: '-0.02em',
    },
    displayMedium: {
      size: '2.75rem',
      lineHeight: '1.15',
      weight: '400',
      tracking: '-0.01em',
    },
    displaySmall: {
      size: '2.25rem',
      lineHeight: '1.2',
      weight: '400',
      tracking: '0',
    },
    headlineLarge: {
      size: '2rem',
      lineHeight: '1.25',
      weight: '400',
      tracking: '0',
    },
    headlineMedium: {
      size: '1.75rem',
      lineHeight: '1.3',
      weight: '400',
      tracking: '0',
    },
    headlineSmall: {
      size: '1.5rem',
      lineHeight: '1.35',
      weight: '400',
      tracking: '0',
    },
    titleLarge: {
      size: '1.375rem',
      lineHeight: '1.4',
      weight: '500',
      tracking: '0',
    },
    titleMedium: {
      size: '1rem',
      lineHeight: '1.5',
      weight: '500',
      tracking: '0.01em',
    },
    titleSmall: {
      size: '0.875rem',
      lineHeight: '1.5',
      weight: '500',
      tracking: '0.01em',
    },
    bodyLarge: {
      size: '1rem',
      lineHeight: '1.5',
      weight: '400',
      tracking: '0.03em',
    },
    bodyMedium: {
      size: '0.875rem',
      lineHeight: '1.5',
      weight: '400',
      tracking: '0.02em',
    },
    bodySmall: {
      size: '0.75rem',
      lineHeight: '1.4',
      weight: '400',
      tracking: '0.03em',
    },
    labelLarge: {
      size: '0.875rem',
      lineHeight: '1.4',
      weight: '500',
      tracking: '0.01em',
    },
    labelMedium: {
      size: '0.75rem',
      lineHeight: '1.4',
      weight: '500',
      tracking: '0.05em',
    },
    labelSmall: {
      size: '0.6875rem',
      lineHeight: '1.4',
      weight: '500',
      tracking: '0.05em',
    },
  };

  if (!custom) return defaults;

  return {
    displayLarge: { ...defaults.displayLarge, ...custom.displayLarge },
    displayMedium: { ...defaults.displayMedium, ...custom.displayMedium },
    displaySmall: { ...defaults.displaySmall, ...custom.displaySmall },
    headlineLarge: { ...defaults.headlineLarge, ...custom.headlineLarge },
    headlineMedium: { ...defaults.headlineMedium, ...custom.headlineMedium },
    headlineSmall: { ...defaults.headlineSmall, ...custom.headlineSmall },
    titleLarge: { ...defaults.titleLarge, ...custom.titleLarge },
    titleMedium: { ...defaults.titleMedium, ...custom.titleMedium },
    titleSmall: { ...defaults.titleSmall, ...custom.titleSmall },
    bodyLarge: { ...defaults.bodyLarge, ...custom.bodyLarge },
    bodyMedium: { ...defaults.bodyMedium, ...custom.bodyMedium },
    bodySmall: { ...defaults.bodySmall, ...custom.bodySmall },
    labelLarge: { ...defaults.labelLarge, ...custom.labelLarge },
    labelMedium: { ...defaults.labelMedium, ...custom.labelMedium },
    labelSmall: { ...defaults.labelSmall, ...custom.labelSmall },
  };
}

/**
 * The info family follows an explicitly supplied tertiary unless the caller
 * also supplied a distinct info hue; otherwise it keeps the extended preset's
 * (or the default) info. Presets without a distinct info hue define it as their
 * tertiary, so a custom tertiary carries the Information status with it.
 */
function withInfoFromTertiary(
  palette: ColorPalette,
  partial: Partial<ColorPalette> | undefined,
): ColorPalette {
  if (partial?.tertiary === undefined) return palette;
  return {
    ...palette,
    info: partial.info ?? palette.tertiary,
    onInfo: partial.onInfo ?? palette.onTertiary,
    infoContainer: partial.infoContainer ?? palette.tertiaryContainer,
    onInfoContainer: partial.onInfoContainer ?? palette.onTertiaryContainer,
  };
}

/** Drop undefined entries so they cannot clobber derived defaults. */
function definedOnly<T extends object>(value: T): Partial<T> {
  return Object.fromEntries(
    Object.entries(value).filter(([, v]) => v !== undefined),
  ) as Partial<T>;
}

/**
 * Create a custom theme
 *
 * @example
 * ```typescript
 * import { createTheme, registerTheme } from '@happyvertical/smrt-ui/themes';
 *
 * const myTheme = createTheme({
 *   id: 'brand',
 *   name: 'Brand Theme',
 *   light: {
 *     primary: '#ff6b35',
 *     background: '#fafafa',
 *     surface: '#ffffff',
 *   },
 *   dark: {
 *     primary: '#ff8c5a',
 *     background: '#0a0a0a',
 *     surface: '#1a1a1a',
 *   },
 *   fontFamily: 'Inter, sans-serif',
 * });
 *
 * registerTheme(myTheme);
 * ```
 */
export function createTheme(options: CreateThemeOptions): Theme {
  const {
    id,
    name,
    light: lightPartial,
    dark: darkPartial,
    extend = 'material',
  } = options;

  // Get base theme if extending (lazy import to avoid circular deps)
  const baseTheme = extend ? getBaseThemeSync(extend) : null;

  // Build light colors
  const lightColors: ColorPalette = withInfoFromTertiary(
    {
      ...defaultColorStructure,
      ...baseTheme?.light,
      ...lightPartial,
      // Generate derived colors. The container is the primary at ~12.5% alpha,
      // expressed as 8-digit hex. Normalize the primary to canonical 6-hex first
      // so a 3-digit hex or rgb()/rgba() primary can't yield invalid CSS like
      // `rgb(0,122,255)20` or `#f6320` (#1586).
      primaryContainer:
        lightPartial.primaryContainer ||
        `${normalizeHex(lightPartial.primary)}20`,
      onPrimaryContainer:
        lightPartial.onPrimaryContainer || lightPartial.primary,
      inversePrimary: lightPartial.inversePrimary || lightPartial.primary,
    } as ColorPalette,
    lightPartial,
  );

  // Build dark colors
  const darkColors: ColorPalette = darkPartial
    ? withInfoFromTertiary(
        { ...lightColors, ...darkPartial } as ColorPalette,
        darkPartial,
      )
    : generateDarkColors(lightColors);

  const baseline = baselineTokens(lightColors, darkColors);

  return {
    id: id as ThemePreset,
    name,
    light: lightColors,
    dark: darkColors,
    typography: mergeTypography(options.typography),
    elevation: {
      ...(baseTheme?.elevation || materialElevation()),
      ...options.elevation,
    } as ElevationScale,
    spacing: spacingScale,
    borderRadius: borderRadiusScale,
    duration: durationScale,
    easing: {
      ...(baseTheme?.easing || materialEasing),
      ...options.easing,
    } as EasingScale,
    glass: options.glass ?? baseTheme?.glass ?? { ...opaqueGlass },
    ...baseline,
    ...definedOnly({
      surfaces: options.surfaces,
      hairlines: options.hairlines,
      states: options.states && { ...baseline.states, ...options.states },
      shadowColor: options.shadowColor,
      controls: options.controls && {
        ...baseline.controls,
        ...options.controls,
      },
      focus: options.focus && { ...baseline.focus, ...options.focus },
      native: options.native,
      schemeDuration: options.schemeDuration,
      fontFeatureSettings: options.fontFeatureSettings,
      geometry:
        baseTheme?.geometry || options.geometry
          ? { ...baseTheme?.geometry, ...options.geometry }
          : undefined,
      fixedPalette: options.fixedPalette,
      fontStylesheet: options.fontStylesheet,
      paletteContainerAlpha: options.paletteContainerAlpha,
    }),
    fontFamily:
      options.fontFamily || baseTheme?.fontFamily || 'system-ui, sans-serif',
  };
}

// Cache for base themes to avoid repeated dynamic imports
let themeRegistryCache: Record<string, Theme> | null = null;

/**
 * Get a base theme for extension - synchronous version using cache
 * Falls back to null if registry not loaded
 */
function getBaseThemeSync(preset: ThemePreset): Theme | null {
  if (themeRegistryCache && preset in themeRegistryCache) {
    return themeRegistryCache[preset] || null;
  }
  // Return null if not in cache - will use defaults
  // User should ensure themes are loaded before extending
  return null;
}

/**
 * Preload the theme registry for extension support
 * Call this before createTheme if using the extend option
 */
export async function preloadThemeRegistry(): Promise<void> {
  if (themeRegistryCache) return;
  themeRegistryCache = registeredThemes;
}

/**
 * Material elevation defaults
 */
function materialElevation(): ElevationScale {
  return {
    0: 'none',
    1: '0 1px 2px 0 rgb(0 0 0 / 0.05), 0 1px 3px 0 rgb(0 0 0 / 0.02)',
    2: '0 1px 2px 0 rgb(0 0 0 / 0.06), 0 2px 4px 0 rgb(0 0 0 / 0.04)',
    3: '0 2px 4px 0 rgb(0 0 0 / 0.06), 0 4px 8px 0 rgb(0 0 0 / 0.04)',
    4: '0 4px 8px 0 rgb(0 0 0 / 0.08), 0 8px 16px 0 rgb(0 0 0 / 0.04)',
    5: '0 8px 16px 0 rgb(0 0 0 / 0.1), 0 16px 32px 0 rgb(0 0 0 / 0.04)',
  };
}

/**
 * Register a custom theme for use with ThemeProvider
 *
 * @example
 * ```typescript
 * import { createTheme, registerTheme } from '@happyvertical/smrt-ui/themes';
 *
 * const customTheme = createTheme({ id: 'brand', name: 'Brand', ... });
 * registerTheme(customTheme);
 *
 * // Now use in your app
 * <ThemeProvider preset="brand" />
 * ```
 */
export function registerTheme(theme: Theme): void {
  registerCustomTheme(theme);
}

/**
 * Get a registered custom theme
 */
export function getRegisteredTheme(_id: string): Theme | undefined {
  // Dynamic import to avoid circular deps
  // Return undefined synchronously - use isThemeRegistered for checks
  return undefined;
}

/**
 * Check if a theme is registered
 * Note: This is async due to ESM dynamic import requirements
 */
export async function isThemeRegistered(id: string): Promise<boolean> {
  return hasCustomTheme(id);
}

/**
 * Create a simple theme from just a primary color
 * Auto-generates all other colors
 *
 * @example
 * ```typescript
 * const brandTheme = createThemeFromColor('#ff6b35', 'brand', 'Brand Theme');
 * registerTheme(brandTheme);
 * ```
 */
export function createThemeFromColor(
  primaryColor: string,
  id: string,
  name: string,
  options?: Omit<CreateThemeOptions, 'id' | 'name' | 'light'>,
): Theme {
  return createTheme({
    id,
    name,
    light: {
      primary: primaryColor,
      background: '#ffffff',
      surface: '#ffffff',
    },
    ...options,
  });
}

// Types are exported from index.ts

/**
 * Derive the primary-dependent token overrides for a user-chosen primary colour
 * in one resolved scheme, using the same derivation as `createThemeFromColor`
 * (light: the colour itself with a ~12.5% container; dark: the tonal primary
 * pair from `generateTheme`). `on-primary` is the higher-contrast of white and
 * black on the final primary so an override never leaves it mismatched. Focus,
 * accent, caret and selection tokens follow the primary via `var()`.
 *
 * Returns `--smrt-*` declarations; throws on an unparseable colour.
 */
export function derivePrimaryOverrides(
  color: string,
  scheme: 'light' | 'dark',
): Record<string, string> {
  const seed = normalizeHex(color);
  let primary = seed;
  let onPrimary: string;
  let container = `${seed}20`;
  let onContainer = seed;
  if (scheme === 'dark') {
    const tonal = generateTheme(seed, 'dark');
    primary = tonal.primary;
    onPrimary = tonal.onPrimary;
    container = tonal.primaryContainer;
    onContainer = tonal.onPrimaryContainer;
  } else {
    onPrimary = '#ffffff';
  }
  const bg = hexToRgb(primary);
  const white = getContrastRatio(hexToRgb('#ffffff'), bg);
  const black = getContrastRatio(hexToRgb('#000000'), bg);
  const tonalOn = hexToRgb(onPrimary);
  if (getContrastRatio(tonalOn, bg) < 4.5) {
    onPrimary = white >= black ? '#ffffff' : '#000000';
  }
  return {
    '--smrt-color-primary': primary,
    '--smrt-color-on-primary': onPrimary,
    '--smrt-color-primary-container': container,
    '--smrt-color-on-primary-container': onContainer,
    '--smrt-color-inverse-primary': seed,
    '--smrt-focus-ring-color': 'var(--smrt-color-primary)',
    '--smrt-accent-color': 'var(--smrt-color-primary)',
    '--smrt-caret-color': 'var(--smrt-color-primary)',
    '--smrt-selection-background': 'var(--smrt-color-primary-container)',
    '--smrt-selection-color': 'var(--smrt-color-on-primary-container)',
  };
}
