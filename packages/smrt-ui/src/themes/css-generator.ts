/**
 * CSS Variable Generator
 *
 * Converts theme definitions into CSS custom properties for runtime theming.
 * Generates CSS variables for colors, typography, spacing, elevation, etc.
 */

import { SMRT_CASCADE_LAYERS_CSS } from '../styles/layers.js';
import {
  generateBaselineVariables,
  generateDensityVariables,
  generateGeometryResetVariables,
} from './derive.js';
import { generateThemePaletteVariables } from './palette-tokens.js';
import type { Palette } from './palettes.js';
import { themes } from './registry.js';
import {
  borderRadiusAliases,
  colorTokenName,
  durationAliases,
  fontFamilyAliases,
  fontWeightTokens,
  spacingAliases,
  zIndexTokens,
} from './shared.js';
import type {
  BorderRadiusScale,
  ColorPalette,
  DurationScale,
  EasingScale,
  ElevationScale,
  SpacingScale,
  Theme,
  ThemeDensity,
  TypographyScale,
} from './types.js';

/**
 * CSS variable generation options
 */
export interface GenerateCSSOptions {
  /** CSS variable prefix (default: --smrt) */
  prefix?: string;
  /** Include theme ID as data attribute selector */
  includeDataAttr?: boolean;
  /**
   * Render the role colours from this palette instead of the theme's own.
   * Ignored for a theme with `fixedPalette`. Absent = the theme's own colours
   * (the default, byte-identical to the output before palettes existed).
   */
  palette?: Palette;
  /** Optional density override, applied after the preset geometry. */
  density?: ThemeDensity;
}

/**
 * Generate CSS custom properties from a color palette
 */
function generateColorVariables(
  colors: ColorPalette,
  prefix: string,
): Record<string, string> {
  const vars: Record<string, string> = {};

  const withInfo: ColorPalette = {
    ...colors,
    info: colors.info ?? colors.tertiary,
    onInfo: colors.onInfo ?? colors.onTertiary,
    infoContainer: colors.infoContainer ?? colors.tertiaryContainer,
    onInfoContainer: colors.onInfoContainer ?? colors.onTertiaryContainer,
  };
  for (const [key, value] of Object.entries(withInfo)) {
    if (value === undefined) continue;
    // Convert camelCase to kebab-case: primaryContainer -> primary-container
    vars[colorTokenName(key, prefix)] = value;
  }

  return vars;
}

/**
 * Generate CSS custom properties from typography scale
 */
function generateTypographyVariables(
  typography: TypographyScale,
  prefix: string,
): Record<string, string> {
  const vars: Record<string, string> = {};

  for (const [key, token] of Object.entries(typography)) {
    const cssKey = key.replace(/([A-Z])/g, '-$1').toLowerCase();
    vars[`${prefix}-typography-${cssKey}-size`] = token.size;
    vars[`${prefix}-typography-${cssKey}-line-height`] = token.lineHeight;
    vars[`${prefix}-typography-${cssKey}-weight`] = String(token.weight);
    vars[`${prefix}-typography-${cssKey}-tracking`] = token.tracking;
    // Always emit the longhand (issue #3826): a token without its own family
    // inherits the theme body font, so the longhand is defined for every theme
    // and components never depend on an unset custom property.
    const family = token.fontFamily ?? `var(${prefix}-font-family)`;
    vars[`${prefix}-typography-${cssKey}-font-family`] = family;
    // Additive `font` shorthand alias (issue #1431): components use
    // `font: var(--smrt-typography-body-medium-font)`, expecting the CSS
    // `font` shorthand order (style variant size/line-height family). Built
    // from the emitted longhands so it stays in sync.
    vars[`${prefix}-typography-${cssKey}-font`] =
      `${token.weight} ${token.size}/${token.lineHeight} ${family}`;
  }

  return vars;
}

/**
 * Generate CSS custom properties from spacing scale
 */
function generateSpacingVariables(
  spacing: SpacingScale,
  prefix: string,
): Record<string, string> {
  const vars: Record<string, string> = {};

  for (const [key, value] of Object.entries(spacing)) {
    // Handle decimal keys like "0.5" - replace ALL dots with underscores
    const cssKey = key.replace(/\./g, '_');
    vars[`${prefix}-spacing-${cssKey}`] = value;
  }

  // Additive Material-3 named aliases (issue #1431), mapped to numeric values.
  for (const [alias, numericKey] of Object.entries(spacingAliases)) {
    const value = spacing[numericKey];
    if (value !== undefined) vars[`${prefix}-spacing-${alias}`] = value;
  }

  return vars;
}

/**
 * Generate CSS custom properties from border radius scale
 */
function generateBorderRadiusVariables(
  borderRadius: BorderRadiusScale,
  prefix: string,
): Record<string, string> {
  const vars: Record<string, string> = {};

  for (const [key, value] of Object.entries(borderRadius)) {
    const cssKey = key.replace(/([A-Z])/g, '-$1').toLowerCase();
    vars[`${prefix}-radius-${cssKey}`] = value;
  }

  // Additive Material-3 named aliases (issue #1431), mapped to t-shirt values.
  for (const [alias, scaleKey] of Object.entries(borderRadiusAliases)) {
    const value = borderRadius[scaleKey];
    if (value !== undefined) vars[`${prefix}-radius-${alias}`] = value;
  }

  return vars;
}

/**
 * Generate CSS custom properties from elevation scale
 */
function generateElevationVariables(
  elevation: ElevationScale,
  prefix: string,
): Record<string, string> {
  const vars: Record<string, string> = {};

  for (const [key, value] of Object.entries(elevation)) {
    vars[`${prefix}-elevation-${key}`] = value;
  }

  return vars;
}

/**
 * Generate CSS custom properties from duration scale
 */
function generateDurationVariables(
  duration: DurationScale,
  prefix: string,
): Record<string, string> {
  const vars: Record<string, string> = {};

  for (const [key, value] of Object.entries(duration)) {
    const cssKey = key.replace(/([A-Z])/g, '-$1').toLowerCase();
    vars[`${prefix}-duration-${cssKey}`] = value;
  }

  // Additive Material-3 motion aliases (issue #1431): short1…long4.
  for (const [alias, value] of Object.entries(durationAliases)) {
    vars[`${prefix}-duration-${alias}`] = value;
  }

  return vars;
}

/**
 * Generate CSS custom properties from easing scale
 */
function generateEasingVariables(
  easing: EasingScale,
  prefix: string,
): Record<string, string> {
  const vars: Record<string, string> = {};

  for (const [key, value] of Object.entries(easing)) {
    const cssKey = key.replace(/([A-Z])/g, '-$1').toLowerCase();
    vars[`${prefix}-easing-${cssKey}`] = value;
  }

  return vars;
}

/**
 * Generate helper tokens that do not vary by color scheme (issue #1431).
 *
 * Named font weights and z-index stacking levels are identical across every
 * preset and scheme. The monospace family defaults to the same shared stack,
 * but a preset whose type stack names its own mono face overrides it through
 * `Theme.fontFamilyMono` (#2318) — so this token is per-preset, though still
 * the same in both of that preset's schemes. Emitting them as tokens lets
 * components stop hardcoding magic values and keeps overlay layering / mono
 * surfaces themeable.
 */
function generateStaticTokens(
  prefix: string,
  fontFamilyMono?: string,
): Record<string, string> {
  const vars: Record<string, string> = {};
  for (const [alias, value] of Object.entries(fontFamilyAliases)) {
    vars[`${prefix}-font-family-${alias}`] = value;
  }
  // A preset whose type stack names its own monospace face overrides the
  // shared stack; every other preset keeps the #1431 default.
  if (fontFamilyMono) vars[`${prefix}-font-family-mono`] = fontFamilyMono;
  for (const [name, value] of Object.entries(fontWeightTokens)) {
    vars[`${prefix}-typography-weight-${name}`] = value;
  }
  for (const [name, value] of Object.entries(zIndexTokens)) {
    vars[`${prefix}-z-index-${name}`] = value;
  }
  return vars;
}

/**
 * Generate all CSS custom properties for a theme
 * @param theme - Theme definition
 * @param isDark - Whether to use dark mode colors
 * @param options - Generation options
 * @returns Object with CSS variable names and values
 * @deprecated Prefer the static per-preset stylesheets
 * (`themes/styles/<preset>.css`) selected by `data-theme`/`data-color-scheme`
 * attributes — ThemeProvider uses them by default for built-in presets. This
 * runtime path remains for custom registered themes, which have no static
 * stylesheet, and for the `inlineVariables` escape hatch.
 */
export function generateThemeVariables(
  theme: Theme,
  isDark: boolean,
  options: GenerateCSSOptions = {},
): Record<string, string> {
  const { prefix = '--smrt', palette, density } = options;
  const colors = isDark ? theme.dark : theme.light;
  // Per-scheme elevation: dark uses `darkElevation` when the preset defines it,
  // so the JS generator and the static dark CSS stay in lockstep (#1586).
  const elevation =
    isDark && theme.darkElevation ? theme.darkElevation : theme.elevation;

  return {
    // Shared target sizes: density is opt-in, preserving existing defaults.
    [`${prefix}-touch-target-min`]: '48px',
    [`${prefix}-control-target-min`]: '0px',
    // Theme identification
    [`${prefix}-theme-id`]: theme.id,
    [`${prefix}-theme-name`]: theme.name,
    [`${prefix}-color-scheme`]: isDark ? 'dark' : 'light',
    [`${prefix}-font-family`]: theme.fontFamily,

    // Colors
    ...generateColorVariables(colors, prefix),
    // Only the CSS delivery pair is OS-dependent. Theme palettes stay concrete
    // for tonal generation, glass tinting and static contrast tests.
    ...(theme.systemAccent
      ? {
          [`${prefix}-color-primary`]: `var(--smrt-os-accent, var(${prefix}-system-accent, ${colors.primary}))`,
          [`${prefix}-color-on-primary`]: `var(--smrt-os-accent-text, var(${prefix}-system-accent-text, ${colors.onPrimary}))`,
        }
      : {}),

    // Palette role colours over the theme's own (same generator as the static
    // palette stylesheet and the provider's runtime path)
    ...(palette
      ? generateThemePaletteVariables(theme, palette, isDark, prefix)
      : {}),

    // Typography
    ...generateTypographyVariables(theme.typography, prefix),

    // Spacing
    ...generateSpacingVariables(theme.spacing, prefix),

    // Border radius
    ...generateBorderRadiusVariables(theme.borderRadius, prefix),

    // Elevation
    ...generateElevationVariables(elevation, prefix),

    // Duration
    ...generateDurationVariables(theme.duration, prefix),

    // Easing
    ...generateEasingVariables(theme.easing, prefix),

    // Theme-independent helper tokens (mono font, named weights, z-index)
    ...generateStaticTokens(prefix, theme.fontFamilyMono),

    // Premium baseline: surface ladder, hairlines, state layers, shadow colour,
    // control geometry, focus ring, native chrome, glass, scheme motion, font
    // features (#3865)
    ...generateBaselineVariables(theme, isDark, prefix),
    ...(density ? generateDensityVariables(density, prefix) : {}),
    ...(density === 'touch'
      ? generateGeometryResetVariables(theme.geometry, prefix)
      : {}),
  };
}

/**
 * Convert variables object to CSS style string
 * @param variables - Record of CSS variable names and values
 * @returns CSS string for style attribute
 */
export function variablesToStyleString(
  variables: Record<string, string>,
): string {
  return Object.entries(variables)
    .map(([key, value]) => `${key}: ${value}`)
    .join('; ');
}

/**
 * Generate CSS class content for a theme
 * @param theme - Theme definition
 * @param isDark - Whether to use dark mode
 * @param options - Generation options
 * @returns CSS string for embedding in a <style> tag
 */
export function generateThemeCSS(
  theme: Theme,
  isDark: boolean,
  options: GenerateCSSOptions = {},
): string {
  const { includeDataAttr = true } = options;
  const variables = generateThemeVariables(theme, isDark, options);
  const varDeclarations = Object.entries(variables)
    .map(([key, value]) => `  ${key}: ${value};`)
    .join('\n');

  if (includeDataAttr) {
    const scheme = isDark ? 'dark' : 'light';
    return `[data-theme="${theme.id}"][data-color-scheme="${scheme}"] {\n${varDeclarations}\n}`;
  }

  return `:root {\n${varDeclarations}\n}`;
}

/**
 * Generate all theme CSS for all presets and modes
 * @returns Complete CSS for all themes
 */
export async function generateAllThemesCSS(): Promise<string> {
  const cssParts = [SMRT_CASCADE_LAYERS_CSS];

  for (const theme of Object.values<Theme>(themes)) {
    cssParts.push(generateThemeCSS(theme, false, { includeDataAttr: true }));
    cssParts.push(generateThemeCSS(theme, true, { includeDataAttr: true }));
    cssParts.push(generateSystemAccentCSS(theme));
    cssParts.push(generateCompactDensityCSS(theme));
  }

  return cssParts.join('\n\n');
}

/**
 * CSS-only fallback aliases, defined for every preset and scheme. Keep these
 * outside generateThemeVariables: an inline concrete alias would outrank the
 * feature query on inline/custom providers. The primary pair references them
 * but always retains a concrete fallback when no stylesheet is loaded.
 */
export function generateSystemAccentCSS(theme: Theme): string {
  const blocks = (['light', 'dark'] as const).map((scheme) => {
    const colors = theme[scheme];
    const selector = `:where([data-theme="${theme.id}"][data-color-scheme="${scheme}"])`;
    return `${selector} {
  --smrt-system-accent: ${colors.primary};
  --smrt-system-accent-text: ${colors.onPrimary};
}`;
  });
  if (theme.systemAccent) {
    // OS-selected colours cannot be statically contrast-tested. Only this
    // primary/on-primary delivery pair is exempt; the concrete fallback and
    // every other role continue through the unchanged contrast suites.
    blocks.push(`@supports (color: AccentColor) and (color: AccentColorText) {
  :where([data-theme="${theme.id}"]) {
    --smrt-system-accent: AccentColor;
    --smrt-system-accent-text: AccentColorText;
  }
}`);
  }
  // Unregistered custom properties have a guaranteed-invalid initial value,
  // so var(..., fallback) still resolves the system/static colour. Define the
  // bridge hooks only on :root: provider-local defaults would mask values
  // inherited from the desktop bridge's inline <html> properties.
  return `@layer smrt.theme {
:root {
  --smrt-os-accent: initial;
  --smrt-os-accent-text: initial;
}\n\n${blocks.join('\n\n')}
}`;
}

/**
 * Generate the opt-in compact rule shared by every preset. A theme that sets
 * `geometry` also gets a touch rule restoring the defaults it overrode.
 */
export function generateCompactDensityCSS(theme: Theme): string {
  const rule = (density: string, variables: Record<string, string>) => {
    const declarations = Object.entries(variables)
      .map(([key, value]) => `  ${key}: ${value};`)
      .join('\n');
    return `[data-theme="${theme.id}"][data-density="${density}"] {\n${declarations}\n}`;
  };
  const compact = rule('compact', generateDensityVariables('compact'));
  const touch = generateGeometryResetVariables(theme.geometry);
  return Object.keys(touch).length > 0
    ? `${compact}\n${rule('touch', touch)}`
    : compact;
}
