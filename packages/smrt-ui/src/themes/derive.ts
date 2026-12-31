/**
 * Premium-baseline token derivation (epic #3864, issue #3865).
 *
 * Resolves the surface ladder, hairlines, state layers, shadow colour, control
 * geometry, focus ring, native chrome, glass and motion/typography tokens for
 * one theme and scheme. Presets set explicit values on `Theme`; anything a theme
 * omits (custom themes, `createTheme()`) is derived here from its palette so
 * every theme always defines every token.
 */

import { hexToRgb } from '../utils/theme/color.js';
import { compactDensityScale, noInsetHighlight, noShadow } from './shared.js';
import type {
  ColorPalette,
  ControlTokens,
  FocusRingTokens,
  GlassEffects,
  GlassSurfaces,
  HairlineTokens,
  NativeChromeTokens,
  StateLayers,
  SurfaceLadder,
  Theme,
  ThemeDensity,
  ThemeGeometry,
} from './types.js';

export const defaultStateLayers: StateLayers = {
  hover: '0.08',
  pressed: '0.12',
  selected: '0.12',
  focus: '0.12',
  dragged: '0.16',
  disabled: '0.38',
};

export const defaultSchemeDuration = 'var(--smrt-duration-medium1)';
export const defaultFontFeatureSettings = 'normal';

/** `rgb(r g b)` from any palette colour; black when it cannot be parsed. */
export function toRgbTriplet(color: string): string {
  try {
    const { r, g, b } = hexToRgb(color);
    if ([r, g, b].some((n) => Number.isNaN(n))) return 'rgb(0 0 0)';
    return `rgb(${Math.round(r)} ${Math.round(g)} ${Math.round(b)})`;
  } catch {
    return 'rgb(0 0 0)';
  }
}

export function deriveSurfaces(
  colors: ColorPalette,
  isDark: boolean,
): SurfaceLadder {
  return {
    ground: colors.background,
    panel: colors.surface,
    control: isDark
      ? colors.surfaceContainerHigh
      : colors.surfaceContainerLowest,
    raised: isDark
      ? colors.surfaceContainerHigh
      : colors.surfaceContainerLowest,
    sunken: isDark ? colors.surfaceContainerLowest : colors.surfaceContainer,
    overlay: colors.scrim,
  };
}

export function deriveHairlines(
  isDark: boolean,
  prefix = '--smrt',
): HairlineTokens {
  return {
    color: `color-mix(in srgb, var(${prefix}-color-on-surface) 12%, transparent)`,
    strongColor: `color-mix(in srgb, var(${prefix}-color-on-surface) 20%, transparent)`,
    insetHighlight: isDark
      ? 'inset 0 1px 0 rgb(255 255 255 / 0.06)'
      : noInsetHighlight,
  };
}

export function deriveControls(prefix = '--smrt'): ControlTokens {
  return {
    radius: `var(${prefix}-radius-md)`,
    radiusSmall: `var(${prefix}-radius-sm)`,
    height: '2.75rem',
    heightSmall: '2.25rem',
    weight: '500',
    border: `var(${prefix}-hairline-strong)`,
  };
}

export function deriveFocus(prefix = '--smrt'): FocusRingTokens {
  return {
    color: `var(${prefix}-color-primary)`,
    width: '2px',
    offset: '2px',
  };
}

export function deriveNative(prefix = '--smrt'): NativeChromeTokens {
  return {
    accent: `var(${prefix}-color-primary)`,
    selectionBackground: `var(${prefix}-color-primary-container)`,
    selectionColor: `var(${prefix}-color-on-primary-container)`,
    caret: `var(${prefix}-color-primary)`,
    scrollbarThumb: `var(${prefix}-hairline-strong-color)`,
    scrollbarTrack: 'transparent',
  };
}

export function deriveGlassSurfaces(prefix = '--smrt'): GlassSurfaces {
  return {
    surface: `var(${prefix}-surface-panel)`,
    surfaceStrong: `var(${prefix}-surface-raised)`,
    border: `var(${prefix}-hairline-color)`,
  };
}

/** Opaque glass default for themes that are not glass. */
export const opaqueGlass: GlassEffects = { blur: '0px', saturation: '100%' };

/**
 * Complete set of baseline sections derived from a palette pair. Presets spread
 * this and override what they tune; `createTheme()` uses it directly.
 */
export function baselineTokens(
  light: ColorPalette,
  dark: ColorPalette,
): Pick<
  Theme,
  | 'surfaces'
  | 'hairlines'
  | 'states'
  | 'shadowColor'
  | 'controls'
  | 'focus'
  | 'native'
  | 'schemeDuration'
  | 'fontFeatureSettings'
> {
  return {
    surfaces: {
      light: deriveSurfaces(light, false),
      dark: deriveSurfaces(dark, true),
    },
    hairlines: { light: deriveHairlines(false), dark: deriveHairlines(true) },
    states: { ...defaultStateLayers },
    shadowColor: {
      light: toRgbTriplet(light.shadow),
      dark: toRgbTriplet(dark.shadow),
    },
    controls: deriveControls(),
    focus: deriveFocus(),
    native: { light: deriveNative(), dark: deriveNative() },
    schemeDuration: defaultSchemeDuration,
    fontFeatureSettings: defaultFontFeatureSettings,
  };
}

/** The token each {@link ThemeGeometry} field sets, with its default. */
function geometryTokens(
  prefix: string,
): Record<keyof ThemeGeometry, [name: string, fallback: string]> {
  return {
    cardPaddingScale: [`${prefix}-card-padding-scale`, '1'],
    navItemSize: [`${prefix}-nav-item-size`, '2.25rem'],
    tableCellPaddingBlock: [
      `${prefix}-table-cell-padding-block`,
      `var(${prefix}-spacing-3)`,
    ],
  };
}

function geometryVariables(
  geometry: ThemeGeometry | undefined,
  prefix: string,
): Record<string, string> {
  return Object.fromEntries(
    Object.entries(geometryTokens(prefix)).map(([key, [name, fallback]]) => [
      name,
      geometry?.[key as keyof ThemeGeometry] ?? fallback,
    ]),
  );
}

/**
 * The default values of the tokens `geometry` overrides: touch density has no
 * scale of its own, so it restores these.
 */
export function generateGeometryResetVariables(
  geometry: ThemeGeometry | undefined,
  prefix = '--smrt',
): Record<string, string> {
  return Object.fromEntries(
    Object.entries(geometryTokens(prefix))
      .filter(([key]) => geometry?.[key as keyof ThemeGeometry] !== undefined)
      .map(([, token]) => token),
  );
}

/** Flat `--prefix-*` map for the premium-baseline families. */
export function generateBaselineVariables(
  theme: Theme,
  isDark: boolean,
  prefix: string,
): Record<string, string> {
  const scheme = isDark ? 'dark' : 'light';
  const colors = isDark ? theme.dark : theme.light;
  const surfaces = theme.surfaces?.[scheme] ?? deriveSurfaces(colors, isDark);
  const hairlines =
    theme.hairlines?.[scheme] ?? deriveHairlines(isDark, prefix);
  const states = { ...defaultStateLayers, ...theme.states };
  const controls = { ...deriveControls(prefix), ...theme.controls };
  const focus = { ...deriveFocus(prefix), ...theme.focus };
  const native = theme.native?.[scheme] ?? deriveNative(prefix);
  const glass = theme.glass ?? opaqueGlass;
  const glassSurfaces = glass.surfaces?.[scheme] ?? deriveGlassSurfaces(prefix);
  // Frosted themes opt into the neutral hooks through their existing glass
  // capability. Components never branch on a preset id.
  const frosted = glass.blur !== '0px' && glass.blur !== '0';
  const filter = `blur(var(${prefix}-glass-blur)) saturate(var(${prefix}-glass-saturation))`;
  const rim = `inset 0 1px 0 var(${prefix}-glass-edge)`;
  // Composite translucent fills over the scheme ground. Dropping alpha would
  // turn a light recessed well into dark grey and destroy its boundary contrast.
  const groundColor = colors.background ?? colors.surface;
  const opaque = (value: string): string => {
    const mix = value.match(
      /color-mix\(in srgb, (#[\da-f]+) ([\d.]+)%, transparent\)/i,
    );
    const { r, g, b } = hexToRgb(mix?.[1] ?? value);
    const channels = value
      .match(/^rgba?\(([^)]+)\)$/i)?.[1]
      .split(/[\s,/]+/)
      .filter(Boolean);
    const alpha = mix ? Number(mix[2]) / 100 : Number(channels?.[3] ?? 1);
    const ground = hexToRgb(groundColor);
    return [r, g, b].every(Number.isFinite)
      ? `rgb(${[r, g, b].map((channel, i) => Math.round(channel * alpha + [ground.r, ground.g, ground.b][i] * (1 - alpha))).join(' ')})`
      : groundColor;
  };
  const shadowColor =
    theme.shadowColor?.[scheme] ?? toRgbTriplet(colors.shadow);

  return {
    // Surface ladder
    [`${prefix}-ground-image`]: frosted
      ? `radial-gradient(ellipse at 10% 0%, color-mix(in srgb, var(${prefix}-color-primary) ${isDark ? 34 : 14}%, transparent), transparent ${isDark ? 88 : 65}%), radial-gradient(ellipse at 90% 100%, color-mix(in srgb, var(${prefix}-color-tertiary) ${isDark ? 24 : 10}%, transparent), transparent ${isDark ? 88 : 65}%)`
      : 'none',
    [`${prefix}-ground-content-fill`]: frosted
      ? `var(${prefix}-fallback-ground-fill, transparent)`
      : `var(${prefix}-surface-ground)`,
    [`${prefix}-window-ground-fill`]: frosted
      ? 'transparent'
      : `var(${prefix}-surface-ground)`,
    [`${prefix}-fallback-ground-fill`]: frosted
      ? `var(${prefix}-surface-ground)`
      : 'initial',
    [`${prefix}-panel-opaque-fill`]: opaque(colors.surface),
    [`${prefix}-floating-opaque-fill`]: opaque(colors.surfaceContainerHigh),
    [`${prefix}-fallback-panel-fill`]: frosted
      ? `var(${prefix}-panel-opaque-fill)`
      : 'initial',
    [`${prefix}-fallback-floating-fill`]: frosted
      ? `var(${prefix}-floating-opaque-fill)`
      : 'initial',
    [`${prefix}-fallback-panel-fill-value`]: frosted
      ? `var(${prefix}-panel-opaque-fill)`
      : 'initial',
    [`${prefix}-fallback-floating-fill-value`]: frosted
      ? `var(${prefix}-floating-opaque-fill)`
      : 'initial',
    [`${prefix}-fallback-ground-fill-value`]: frosted
      ? `var(${prefix}-surface-ground)`
      : 'initial',
    [`${prefix}-backdrop-filter-disabled`]: 'none',
    // Neutral chrome hooks: keep header and sidebar paint independent.
    [`${prefix}-chrome-fill`]: `var(${prefix}-glass-surface)`,
    [`${prefix}-chrome-sidebar-fill`]: `var(${prefix}-surface-panel)`,
    [`${prefix}-chrome-radius`]: frosted ? `var(${prefix}-radius-xl)` : '0',
    [`${prefix}-chrome-rim`]: frosted ? rim : noShadow,
    [`${prefix}-chrome-backdrop-filter`]: `blur(var(${prefix}-glass-blur)) saturate(var(${prefix}-glass-saturation))`,
    [`${prefix}-chrome-sidebar-backdrop-filter`]: frosted ? filter : 'none',
    // `initial` deliberately leaves each role's established radius in place
    // through var() fallback, while allowing one shared opt-in override.
    [`${prefix}-floating-radius`]: frosted
      ? `var(${prefix}-radius-xl)`
      : 'initial',
    [`${prefix}-floating-backdrop-filter`]: `blur(var(${prefix}-glass-blur)) saturate(var(${prefix}-glass-saturation))`,
    [`${prefix}-tooltip-fill`]: `var(${prefix}-color-inverse-surface)`,
    [`${prefix}-dialog-scrim-backdrop-filter`]: 'blur(2px)',
    [`${prefix}-loading-scrim-backdrop-filter`]: 'blur(4px)',
    [`${prefix}-panel-fill`]: frosted
      ? `var(${prefix}-surface-panel)`
      : 'initial',
    [`${prefix}-panel-radius`]: frosted
      ? `var(${prefix}-radius-xl)`
      : 'initial',
    [`${prefix}-panel-rim`]: frosted ? rim : 'initial',
    [`${prefix}-panel-backdrop-filter`]: frosted ? filter : 'none',
    [`${prefix}-nav-item-radius-small`]: `var(${prefix}-${frosted ? 'radius-full' : 'control-radius-small'})`,
    [`${prefix}-nav-item-radius`]: `var(${prefix}-${frosted ? 'radius-full' : 'control-radius'})`,
    [`${prefix}-tab-radius`]: `var(${prefix}-control-radius)`,
    [`${prefix}-tab-radius-small`]: `var(${prefix}-control-radius-small)`,
    [`${prefix}-surface-ground`]: surfaces.ground,
    [`${prefix}-surface-panel`]: surfaces.panel,
    [`${prefix}-surface-control`]: surfaces.control,
    [`${prefix}-surface-control-opaque`]: frosted
      ? opaque(surfaces.control)
      : surfaces.control,
    [`${prefix}-surface-raised`]: surfaces.raised,
    [`${prefix}-surface-sunken`]: surfaces.sunken,
    [`${prefix}-surface-overlay`]: surfaces.overlay,
    // Hairlines
    [`${prefix}-hairline-color`]: hairlines.color,
    [`${prefix}-hairline-strong-color`]: hairlines.strongColor,
    [`${prefix}-hairline`]: `1px solid var(${prefix}-hairline-color)`,
    [`${prefix}-hairline-strong`]: `1px solid var(${prefix}-hairline-strong-color)`,
    [`${prefix}-inset-highlight`]: hairlines.insetHighlight,
    // State layers
    [`${prefix}-state-hover`]: states.hover,
    [`${prefix}-state-pressed`]: states.pressed,
    [`${prefix}-state-selected`]: states.selected,
    [`${prefix}-state-focus`]: states.focus,
    [`${prefix}-state-dragged`]: states.dragged,
    [`${prefix}-state-disabled`]: states.disabled,
    // Depth
    [`${prefix}-shadow-color`]: shadowColor,
    // Controls
    [`${prefix}-control-radius`]: controls.radius,
    [`${prefix}-control-radius-small`]: controls.radiusSmall,
    [`${prefix}-control-height`]: controls.height,
    [`${prefix}-control-height-small`]: controls.heightSmall,
    [`${prefix}-control-weight`]: controls.weight,
    [`${prefix}-control-border`]: controls.border,
    [`${prefix}-control-padding-scale`]: '1',
    [`${prefix}-coarse-control-target-min`]: '2.75rem',
    [`${prefix}-compact-control-target-min`]: '0px',
    // Neutral table and shell geometry; components may consume these defaults
    // without knowing which density/preset selected them.
    ...geometryVariables(theme.geometry, prefix),
    [`${prefix}-table-row-min-height`]: '0px',
    [`${prefix}-shell-header-size`]: '3.5rem',
    [`${prefix}-shell-rail-size`]: '4.25rem',
    [`${prefix}-shell-sidebar-size`]: '16rem',
    // Focus ring
    [`${prefix}-focus-ring-color`]: focus.color,
    [`${prefix}-focus-ring-width`]: focus.width,
    [`${prefix}-focus-ring-offset`]: focus.offset,
    // Native chrome
    [`${prefix}-accent-color`]: native.accent,
    [`${prefix}-selection-background`]: native.selectionBackground,
    [`${prefix}-selection-color`]: native.selectionColor,
    [`${prefix}-caret-color`]: native.caret,
    [`${prefix}-scrollbar-thumb`]: native.scrollbarThumb,
    [`${prefix}-scrollbar-track`]: native.scrollbarTrack,
    // Glass
    [`${prefix}-glass-blur`]: glass.blur,
    [`${prefix}-glass-saturation`]: glass.saturation,
    [`${prefix}-glass-surface`]: glassSurfaces.surface,
    [`${prefix}-glass-surface-strong`]: glassSurfaces.surfaceStrong,
    [`${prefix}-glass-edge`]: glassSurfaces.border,
    [`${prefix}-glass-border`]: `var(${prefix}-glass-edge)`,
    [`${prefix}-color-glass-border`]: `var(${prefix}-glass-edge)`,
    // Deprecated aliases kept for one release (see GlassEffects).
    [`${prefix}-glass-border-opacity`]: glass.borderOpacity ?? '1',
    [`${prefix}-glass-background-opacity`]: glass.backgroundOpacity ?? '1',
    // Motion and typography
    [`${prefix}-duration-scheme`]:
      theme.schemeDuration ?? defaultSchemeDuration,
    [`${prefix}-font-feature-settings`]:
      theme.fontFeatureSettings ?? defaultFontFeatureSettings,
  };
}

/**
 * Resolve density overrides without changing a preset's comfortable geometry.
 * Consumers apply these after the preset variables; touch target minima remain
 * the provider's responsibility and are intentionally unchanged.
 */
export function generateDensityVariables(
  density: ThemeDensity,
  prefix = '--smrt',
): Record<string, string> {
  if (density !== 'compact') return {};
  const variables = Object.fromEntries(
    Object.entries(compactDensityScale).map(([key, value]) => [
      `${prefix}-${key}`,
      value,
    ]),
  );
  for (const role of ['body-large', 'body-medium']) {
    const type = `${prefix}-typography-${role}`;
    variables[`${type}-font`] =
      `var(${type}-weight) var(${type}-size)/var(${type}-line-height) var(${type}-font-family)`;
  }
  return variables;
}
