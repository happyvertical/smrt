/**
 * Palette tokens: the one function that turns a palette into CSS variables.
 *
 * The static palette stylesheet (`styles/palettes.css`), the JS ThemeProvider's
 * runtime path and the style element for custom registered palettes all take
 * their values from {@link generatePaletteVariables}, so the three delivery
 * paths cannot drift. The output is only the role colours: the focus ring,
 * `accent-color`, caret, selection, scrollbar, state layers, hairlines and
 * shadows are theme tokens built from the role-colour tokens (for example
 * `var(--smrt-color-primary)`) or from neutral
 * colours, so they follow the palette without being generated here. The one
 * place a role hue was baked into a literal is the glass theme's translucent
 * containers; they are re-tinted here from the palette (`paletteContainerAlpha`).
 *
 * Node-safe: imports no `.svelte` file.
 */

import type { Palette } from './palettes.js';
import {
  type RoleColors,
  roleColorKeys,
  tintRoleContainers,
} from './role-colors.js';
import { colorTokenName } from './shared.js';
import type { Theme } from './types.js';

export interface PaletteVariableOptions {
  /** CSS variable prefix (default: --smrt) */
  prefix?: string;
  /**
   * Render the container roles as translucent tints of their role hues at this
   * alpha (glass) instead of the palette's solid containers.
   */
  containerAlpha?: number;
}

/** The role-colour variables of one palette scheme. */
export function generatePaletteVariables(
  palette: Palette,
  isDark: boolean,
  options: PaletteVariableOptions = {},
): Record<string, string> {
  const { prefix = '--smrt', containerAlpha } = options;
  const base: RoleColors = isDark ? palette.dark : palette.light;
  const colors: RoleColors =
    containerAlpha === undefined
      ? base
      : { ...base, ...tintRoleContainers(base, containerAlpha) };
  const variables: Record<string, string> = {};
  for (const key of roleColorKeys) {
    const value = colors[key];
    if (value !== undefined) variables[colorTokenName(key, prefix)] = value;
  }
  return variables;
}

/**
 * The palette's variables as one theme renders them: translucent containers
 * for a theme that sets `paletteContainerAlpha` (glass), nothing for a theme
 * with `fixedPalette` (a brand theme).
 */
export function generateThemePaletteVariables(
  theme: Theme,
  palette: Palette,
  isDark: boolean,
  prefix = '--smrt',
): Record<string, string> {
  if (theme.fixedPalette) return {};
  return generatePaletteVariables(palette, isDark, {
    prefix,
    containerAlpha: theme.paletteContainerAlpha?.[isDark ? 'dark' : 'light'],
  });
}
