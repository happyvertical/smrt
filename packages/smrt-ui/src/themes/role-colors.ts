/**
 * Shared Role Colors
 *
 * The foundational role colors (primary, secondary, tertiary, info, error,
 * warning, success — each with its on-color, container and on-container — plus
 * `inversePrimary`) are defined ONCE here and shared by the `smrt`, `material`,
 * `studio` and `glass` presets, so switching between them changes the surface
 * character (backgrounds, outlines, typography, elevation, motion) but not
 * what "primary" or "error" look like.
 *
 * `happyvertical` is a brand theme and keeps its own hand-tuned palette.
 *
 * Presets spread `roleColors.light` / `roleColors.dark` into their palettes;
 * surfaces, outlines, scrim and shadow stay per preset. The values were tuned
 * against the smrt preset's surfaces; `shared-role-colors.test.ts` pins every
 * sharing preset to this set and `primary-text-contrast.test.ts` checks
 * primary/onPrimary contrast against each preset's own surfaces.
 */

import type { ColorPalette } from './types.js';

/** The role-color keys of {@link ColorPalette} shared across presets. */
export type RoleColorKey =
  | 'primary'
  | 'onPrimary'
  | 'primaryContainer'
  | 'onPrimaryContainer'
  | 'secondary'
  | 'onSecondary'
  | 'secondaryContainer'
  | 'onSecondaryContainer'
  | 'tertiary'
  | 'onTertiary'
  | 'tertiaryContainer'
  | 'onTertiaryContainer'
  | 'info'
  | 'onInfo'
  | 'infoContainer'
  | 'onInfoContainer'
  | 'error'
  | 'onError'
  | 'errorContainer'
  | 'onErrorContainer'
  | 'warning'
  | 'onWarning'
  | 'warningContainer'
  | 'onWarningContainer'
  | 'success'
  | 'onSuccess'
  | 'successContainer'
  | 'onSuccessContainer'
  | 'inversePrimary';

/** One scheme's worth of shared role colors. */
export type RoleColors = Pick<ColorPalette, RoleColorKey>;

/** Role colors for the light scheme. */
export const lightRoleColors: RoleColors = {
  // Primary - Signal blue
  primary: '#1d4ed8',
  onPrimary: '#ffffff',
  primaryContainer: '#dbe7ff',
  onPrimaryContainer: '#0b2a6b',

  // Secondary - Cool slate
  secondary: '#5b6470',
  onSecondary: '#ffffff',
  secondaryContainer: '#e7eaee',
  onSecondaryContainer: '#2a2f37',

  // Tertiary - Violet
  tertiary: '#6b4eff',
  onTertiary: '#ffffff',
  tertiaryContainer: '#e7e0ff',
  onTertiaryContainer: '#3a2b8c',

  // Info - Steel blue
  info: '#2c6a96',
  onInfo: '#ffffff',
  infoContainer: '#dcebf5',
  onInfoContainer: '#0f3149',

  // Error - Red
  error: '#c0362c',
  onError: '#ffffff',
  errorContainer: '#fbe0dd',
  onErrorContainer: '#6b1109',

  // Warning - Amber
  warning: '#b06a00',
  onWarning: '#ffffff',
  warningContainer: '#ffedd0',
  onWarningContainer: '#6b4200',

  // Success - Green
  success: '#0f7a5f',
  onSuccess: '#ffffff',
  successContainer: '#d7f2e8',
  onSuccessContainer: '#043a2c',

  // Inverse accent (primary on the inverse surface)
  inversePrimary: '#78afff',
};

/** Role colors for the dark scheme. */
export const darkRoleColors: RoleColors = {
  // Primary - Signal blue
  primary: '#78afff',
  onPrimary: '#0b1a33',
  primaryContainer: '#14233d',
  onPrimaryContainer: '#b7d3ff',

  // Secondary - Cool slate
  secondary: '#9aa3af',
  onSecondary: '#14171c',
  secondaryContainer: '#23272e',
  onSecondaryContainer: '#e6e9ee',

  // Tertiary - Violet
  tertiary: '#b9a8ff',
  onTertiary: '#241a4d',
  tertiaryContainer: '#2a2350',
  onTertiaryContainer: '#ddd4ff',

  // Info - Steel blue
  info: '#6fa8d6',
  onInfo: '#08202f',
  infoContainer: '#162a39',
  onInfoContainer: '#b5d6ee',

  // Error - Red
  error: '#ff6b6b',
  onError: '#2a0a0a',
  errorContainer: '#3a1414',
  onErrorContainer: '#ffc4c4',

  // Warning - Amber
  warning: '#ffb020',
  onWarning: '#1a0e02',
  warningContainer: '#3a2a0c',
  onWarningContainer: '#ffd9a3',

  // Success - Green
  success: '#3fb98f',
  onSuccess: '#00261c',
  successContainer: '#103a30',
  onSuccessContainer: '#7fd9be',

  // Inverse accent (primary on the inverse surface)
  inversePrimary: '#1d4ed8',
};

/** Light and dark role colors, keyed by scheme. */
export const roleColors = {
  light: lightRoleColors,
  dark: darkRoleColors,
} as const;

/** The role-colour keys, in emission order. */
export const roleColorKeys = Object.keys(lightRoleColors) as RoleColorKey[];

/** The container roles a translucent-container theme (glass) tints. */
export const roleContainerKeys = [
  'primaryContainer',
  'secondaryContainer',
  'tertiaryContainer',
  'infoContainer',
  'errorContainer',
  'warningContainer',
  'successContainer',
] as const satisfies readonly RoleColorKey[];

/** Container roles keyed by the role hue they are tinted from. */
const containerSource = {
  primaryContainer: 'primary',
  secondaryContainer: 'secondary',
  tertiaryContainer: 'tertiary',
  infoContainer: 'info',
  errorContainer: 'error',
  warningContainer: 'warning',
  successContainer: 'success',
} as const satisfies Record<(typeof roleContainerKeys)[number], RoleColorKey>;

/**
 * Translucent tint of a role hue. A `#rrggbb` hue becomes `rgba(r, g, b,
 * alpha)`; any other CSS colour (a custom palette may use `rgb()`, `hsl()`, a
 * `var()`) is mixed with `color-mix`, so the container is still translucent.
 */
export function tintColor(color: string, alpha: number): string {
  if (/^#[0-9a-f]{6}$/i.test(color)) {
    const n = Number.parseInt(color.slice(1), 16);
    return `rgba(${(n >> 16) & 255}, ${(n >> 8) & 255}, ${n & 255}, ${alpha})`;
  }
  return `color-mix(in srgb, ${color} ${Math.round(alpha * 100)}%, transparent)`;
}

/**
 * The seven container roles as translucent tints of their role hues. The one
 * transform behind glass's frosted containers: the glass theme and the palette
 * generator both call it, so a palette on glass keeps the translucent treatment.
 */
export function tintRoleContainers(
  role: RoleColors,
  alpha: number,
): Pick<RoleColors, (typeof roleContainerKeys)[number]> {
  const tinted = {} as Pick<RoleColors, (typeof roleContainerKeys)[number]>;
  for (const key of roleContainerKeys) {
    // `info` is optional on ColorPalette; the theme generator falls back to
    // tertiary for it, so the tint does too.
    tinted[key] = tintColor(role[containerSource[key]] ?? role.tertiary, alpha);
  }
  return tinted;
}

/** Presets that take their role colors from {@link roleColors}. */
export const roleColorPresets = [
  'smrt',
  'material',
  'studio',
  'glass',
  'native',
] as const;
