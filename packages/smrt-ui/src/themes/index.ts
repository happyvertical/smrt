/**
 * SMRT Svelte Themes
 *
 * Unified theme system with Material, Glass, Studio, SMRT, and HappyVertical
 * ("Day Shift") presets.
 * Supports runtime theme switching, dark/light modes, and CSS custom properties.
 *
 * @example
 * ```svelte
 * <script>
 *   import { ThemeProvider } from '@happyvertical/smrt-ui/themes';
 * </script>
 *
 * <ThemeProvider preset="glass" colorScheme="system">
 *   <YourApp />
 * </ThemeProvider>
 * ```
 */

// Theme UI components
export {
  ColorSchemeToggle,
  ThemeSwitcher,
  ThemeThumbnail,
} from './components/index.js';
// Context
export {
  getThemeContext,
  hasThemeContext,
  setThemeContext,
  tryGetThemeContext,
} from './context.svelte.js';
export type { CreatePaletteOptions } from './create-palette.js';
// Custom palette creation
export {
  createPalette,
  getRegisteredPalette,
  isPaletteRegistered,
  registerPalette,
} from './create-palette.js';
export type { CreateThemeOptions } from './create-theme.js';
// Custom theme creation
export {
  createTheme,
  createThemeFromColor,
  derivePrimaryOverrides,
  getRegisteredTheme,
  isThemeRegistered,
  preloadThemeRegistry,
  registerTheme,
} from './create-theme.js';
// CSS generation
export {
  generateAllThemesCSS,
  generateCompactDensityCSS,
  generateThemeCSS,
  generateThemeVariables,
  variablesToStyleString,
} from './css-generator.js';
export { generateDensityVariables } from './derive.js';
// Palette delivery: attributes, CSS and variables from one generator
export {
  generatePaletteCSS,
  generatePalettesStylesheet,
  paletteAttribute,
  palettePickedAttribute,
} from './palette-css.js';
export {
  generatePaletteVariables,
  generateThemePaletteVariables,
  type PaletteVariableOptions,
} from './palette-tokens.js';
// Preset data and registry (single source: ./presets.ts, Node-safe)
export {
  availablePalettes,
  availablePresets,
  defaultPaletteId,
  getAllPalettes,
  getAllThemes,
  getPalette,
  getPaletteName,
  getPaletteOptions,
  getTheme,
  getThemeName,
  getThemeOptions,
  glassTheme,
  happyverticalTheme,
  isValidPalette,
  isValidPreset,
  materialTheme,
  nativeTheme,
  type Palette,
  type PaletteId,
  palettes,
  type RoleColorKey,
  type RoleColors,
  resolvePalette,
  type ShippedPaletteId,
  shippedPalettes,
  smrtTheme,
  studioTheme,
  type ThemePresetSummary,
  themePresets,
  themes,
} from './presets.js';
// Shared tokens (if needed for custom themes)
export {
  appleEasing,
  borderRadiusScale,
  durationScale,
  materialEasing,
  spacingScale,
  studioEasing,
} from './shared.js';
// Main components
export { default as ThemeProvider } from './ThemeProvider.svelte';
// Pre-paint bootstrap script
export { type ThemeScriptOptions, themeScript } from './theme-script.js';
// Types
export type {
  BorderRadius,
  BorderRadiusScale,
  ColorPalette,
  ColorScheme,
  ComfortableControlStyle,
  ContrastPreference,
  CSSVariableOptions,
  DurationScale,
  EasingScale,
  ElevationScale,
  GlassEffects,
  ResolvedContrast,
  ResolvedScheme,
  SpacingScale,
  Theme,
  ThemeAppearance,
  ThemeConfig,
  ThemeContext,
  ThemeDensity,
  ThemeGeometry,
  ThemePreset,
  ThemeState,
  TypographyScale,
  TypographyToken,
} from './types.js';
// Constants
export { defaultThemeConfig } from './types.js';
