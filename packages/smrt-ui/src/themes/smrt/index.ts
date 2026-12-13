/**
 * SMRT Theme
 *
 * Dark-first "engineering instrument panel" theme adapted from the
 * happyvertical.com workbench look: near-black surfaces, a blue signal
 * accent (`#78afff` dark, `#1d4ed8` light), hairline outlines, deep low shadows, and a
 * Space Grotesk / Inter / JetBrains Mono type stack.
 *
 * Depth is calm: two-layer shadows (contact + short ambient) and graphite surface
 * lightness, never far-spread or glowing shadows.
 *
 * The token palette restyles every existing smrt-ui component; the signature
 * motifs (engineering-grid background, glow, oscilloscope hairline, instrument
 * readouts, monospace technical labels) ship as opt-in utility classes in
 * `styles/smrt.css`, and the fonts in `styles/fonts.css`.
 */

import { baselineTokens, opaqueGlass } from '../derive.js';
import { roleColors } from '../role-colors.js';
import {
  borderRadiusScale,
  darkInsetHighlight,
  durationScale,
  hairlineInset,
  hairlineMix,
  noInsetHighlight,
  noShadow,
  shadow,
  spacingScale,
} from '../shared.js';
import type {
  ColorPalette,
  EasingScale,
  ElevationScale,
  Theme,
  TypographyScale,
} from '../types.js';

/** Display family (headings) — falls back gracefully when fonts.css is absent. */
const DISPLAY_FONT = '"Space Grotesk", system-ui, -apple-system, sans-serif';

/**
 * SMRT light color palette.
 *
 * The instrument aesthetic is dark-first; the light scheme uses the blue
 * signal (`#1d4ed8`, white text at 6.7:1) over cool paper greys.
 */
const lightColors: ColorPalette = {
  ...roleColors.light,

  // Surface - Cool paper greys
  surface: '#ffffff',
  onSurface: '#14171c',
  surfaceVariant: '#f5f6f8',
  onSurfaceVariant: '#5b6470',
  surfaceContainer: '#f5f6f8',
  surfaceContainerLow: '#fafbfc',
  surfaceContainerHigh: '#eef1f4',
  surfaceContainerHighest: '#e7eaee',
  surfaceContainerLowest: '#ffffff',
  surfaceDim: '#e3e6ea',
  surfaceBright: '#ffffff',

  // Background
  background: '#edeff2',
  onBackground: '#14171c',

  // Outline - Hairline / line greys
  // Boundary role: clears 3:1 non-text on every surface in this scheme so
  // control borders are perceivable (WCAG 1.4.11). Was #c6ccd4 (1.29–1.62:1),
  // which read as a divider, not a boundary (#2322). outlineVariant below
  // remains the hairline for dividers, readout rows, and panel edges.
  outline: '#7c7f85',
  outlineVariant: '#dfe3e8',

  inverseSurface: '#14171c',
  inverseOnSurface: '#f4f6f8',

  // Effects
  shadow: 'rgba(20, 26, 36, 0.28)',
  scrim: 'rgba(0, 0, 0, 0.5)',
};

/**
 * SMRT dark color palette (default).
 *
 * Near-black engineering surfaces (`#0b0c0e` base, `#121417` panels) with the
 * blue signal `#78afff` and hairline outlines.
 */
const darkColors: ColorPalette = {
  ...roleColors.dark,

  // Surface - Near-black instrument panels
  surface: '#121417',
  onSurface: '#c9cdd3',
  surfaceVariant: '#181b1f',
  onSurfaceVariant: '#9aa3af',
  surfaceContainer: '#121417',
  surfaceContainerLow: '#0e1013',
  surfaceContainerHigh: '#181b1f',
  surfaceContainerHighest: '#1f242b',
  surfaceContainerLowest: '#0a0c10',
  surfaceDim: '#0b0c0e',
  surfaceBright: '#23272e',

  // Background
  background: '#0b0c0e',
  onBackground: '#c9cdd3',

  // Outline - Line / hairline strokes
  // See the light-scheme note: boundary role, 3:1 on every dark surface.
  // Was #333842 (1.23–1.57:1).
  outline: '#70747b',
  outlineVariant: '#23272e',

  inverseSurface: '#edeff2',
  inverseOnSurface: '#14171c',

  // Effects
  shadow: 'rgba(0, 0, 0, 0.8)',
  scrim: 'rgba(0, 0, 0, 0.7)',
};

/**
 * SMRT typography scale.
 *
 * Tight, punchy display metrics in Space Grotesk (negative tracking, near-1
 * line-heights) over Inter body text — the workbench's display/body split.
 */
const typography: TypographyScale = {
  displayLarge: {
    size: '3.5rem',
    lineHeight: '0.98',
    weight: '600',
    tracking: '-0.03em',
    fontFamily: DISPLAY_FONT,
  },
  displayMedium: {
    size: '2.75rem',
    lineHeight: '1',
    weight: '600',
    tracking: '-0.03em',
    fontFamily: DISPLAY_FONT,
  },
  displaySmall: {
    size: '2.25rem',
    lineHeight: '1.05',
    weight: '600',
    tracking: '-0.02em',
    fontFamily: DISPLAY_FONT,
  },
  headlineLarge: {
    size: '2rem',
    lineHeight: '1.1',
    weight: '600',
    tracking: '-0.02em',
    fontFamily: DISPLAY_FONT,
  },
  headlineMedium: {
    size: '1.6rem',
    lineHeight: '1.15',
    weight: '600',
    tracking: '-0.02em',
    fontFamily: DISPLAY_FONT,
  },
  headlineSmall: {
    size: '1.3rem',
    lineHeight: '1.2',
    weight: '600',
    tracking: '-0.01em',
    fontFamily: DISPLAY_FONT,
  },
  titleLarge: {
    size: '1.125rem',
    lineHeight: '1.3',
    weight: '600',
    tracking: '-0.01em',
    fontFamily: 'var(--smrt-font-family)',
  },
  titleMedium: {
    size: '1rem',
    lineHeight: '1.4',
    weight: '600',
    tracking: '0',
    fontFamily: 'var(--smrt-font-family)',
  },
  titleSmall: {
    size: '0.875rem',
    lineHeight: '1.4',
    weight: '600',
    tracking: '0',
    fontFamily: 'var(--smrt-font-family)',
  },
  bodyLarge: {
    size: '1.0625rem',
    lineHeight: '1.6',
    weight: '400',
    tracking: '0',
    fontFamily: 'var(--smrt-font-family)',
  },
  bodyMedium: {
    size: '0.9375rem',
    lineHeight: '1.6',
    weight: '400',
    tracking: '0',
    fontFamily: 'var(--smrt-font-family)',
  },
  bodySmall: {
    size: '0.8125rem',
    lineHeight: '1.55',
    weight: '400',
    tracking: '0',
    fontFamily: 'var(--smrt-font-family)',
  },
  labelLarge: {
    size: '0.8125rem',
    lineHeight: '1.4',
    weight: '500',
    tracking: '0.01em',
    fontFamily: 'var(--smrt-font-family)',
  },
  labelMedium: {
    size: '0.6875rem',
    lineHeight: '1.4',
    weight: '500',
    tracking: '0.03em',
    fontFamily: 'var(--smrt-font-family)',
  },
  labelSmall: {
    size: '0.625rem',
    lineHeight: '1.4',
    weight: '500',
    tracking: '0.05em',
    fontFamily: 'var(--smrt-font-family)',
  },
};

/**
 * SMRT elevation (light) — calm, visible two-layer shadows. Level 1 is the
 * hairline; the former far-spread drop shadows (44-90px blur, -28 to -50px
 * spread, which disappeared on paper) are replaced by a contact shadow plus a
 * short ambient layer.
 */
const elevation: ElevationScale = {
  0: noShadow,
  1: hairlineInset,
  2: shadow([
    [1, 2, 0, 10],
    [4, 10, -4, 10],
  ]),
  3: shadow([
    [1, 3, 0, 12],
    [8, 18, -6, 14],
  ]),
  4: shadow([
    [2, 4, 0, 14],
    [14, 28, -8, 16],
  ]),
  5: shadow([
    [2, 6, 0, 16],
    [24, 48, -12, 20],
  ]),
};

/**
 * SMRT elevation (dark) — the hairline at level 1; above it graphite surface
 * lightness carries altitude, with the inset top highlight and black shadows in
 * support. Defined here (not only in the static `styles/smrt.css`) so the JS
 * ThemeProvider output and the static dark CSS stay in lockstep (#1586).
 */
const darkElevation: ElevationScale = {
  0: noShadow,
  1: hairlineInset,
  2: shadow(
    [
      [1, 2, 0, 36],
      [4, 10, -4, 28],
    ],
    'var(--smrt-inset-highlight)',
  ),
  3: shadow(
    [
      [1, 3, 0, 40],
      [8, 18, -6, 36],
    ],
    'var(--smrt-inset-highlight)',
  ),
  4: shadow(
    [
      [2, 4, 0, 44],
      [14, 28, -8, 42],
    ],
    'var(--smrt-inset-highlight)',
  ),
  5: shadow(
    [
      [2, 6, 0, 48],
      [24, 48, -12, 50],
    ],
    'var(--smrt-inset-highlight)',
  ),
};

/**
 * SMRT easings — the workbench reveal curve as the emphasized easing.
 */
const smrtEasing: EasingScale = {
  standard: 'cubic-bezier(0.4, 0, 0.2, 1)',
  standardDecelerate: 'cubic-bezier(0, 0, 0.2, 1)',
  standardAccelerate: 'cubic-bezier(0.4, 0, 1, 1)',
  emphasized: 'cubic-bezier(0.22, 1, 0.36, 1)',
  emphasizedDecelerate: 'cubic-bezier(0.16, 1, 0.3, 1)',
  emphasizedAccelerate: 'cubic-bezier(0.4, 0, 1, 1)',
};

/**
 * SMRT theme definition
 */
export const smrtTheme: Theme = {
  id: 'smrt',
  fontStylesheet: 'fonts.css',
  name: 's-m-r-t',
  light: lightColors,
  dark: darkColors,
  typography,
  elevation,
  darkElevation,
  spacing: spacingScale,
  borderRadius: borderRadiusScale,
  duration: durationScale,
  easing: smrtEasing,
  glass: { ...opaqueGlass },
  ...baselineTokens(lightColors, darkColors),
  shadowColor: { light: 'rgb(20 26 36)', dark: 'rgb(0 0 0)' },
  // Instrument ladder: deep ground, graphite panels, then control and raised
  // tiers that step up in lightness (dark); paper panels on a cool ground (light).
  surfaces: {
    light: {
      ground: lightColors.background,
      panel: lightColors.surface,
      control: lightColors.surfaceContainer,
      raised: lightColors.surfaceContainerLowest,
      sunken: lightColors.surfaceContainerHighest,
      overlay: lightColors.scrim,
    },
    dark: {
      ground: darkColors.background,
      panel: darkColors.surface,
      control: darkColors.surfaceContainerHigh,
      raised: '#1d2126',
      sunken: '#08090b',
      overlay: darkColors.scrim,
    },
  },
  hairlines: {
    light: hairlineMix(12, 30, noInsetHighlight),
    dark: hairlineMix(9, 24, darkInsetHighlight(0.05)),
  },
  states: {
    hover: '0.10',
    pressed: '0.16',
    selected: '0.14',
    focus: '0.16',
    dragged: '0.20',
    disabled: '0.38',
  },
  controls: {
    radius: 'var(--smrt-radius-sm)',
    radiusSmall: 'var(--smrt-radius-sm)',
    height: '2.5rem',
    heightSmall: '2rem',
    weight: '500',
  },
  // Inter: tabular figures and the flat-topped 1 keep columns of numbers aligned.
  fontFeatureSettings: '"tnum" 1, "cv11" 1',
  fontFamily: '"Inter", system-ui, -apple-system, "Segoe UI", sans-serif',
};

export default smrtTheme;
