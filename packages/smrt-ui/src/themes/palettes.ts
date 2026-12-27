/**
 * Colour palettes
 *
 * A palette is a complete, free-standing set of role colours for the light and
 * dark schemes: primary, secondary, tertiary, error, warning, success and info
 * (each with its on-colour, container and on-container) plus `inversePrimary`.
 * Theme preset, palette and colour scheme are three independent choices; the
 * theme system puts no constraint on a palette's values. "Familiar" lives only
 * in the values of the palettes shipped here: `blue` (the default, exactly the
 * shared {@link roleColors}), `violet`, `teal`, `green`, `orange`, `rose` and
 * `charcoal-gold`.
 *
 * Node-safe (no `.svelte`, no browser global): re-exported from
 * `@happyvertical/smrt-ui/themes/presets` so a CLI, server or picker can list
 * the palettes and draw swatches from their values. Register your own with
 * `createPalette()` / `registerPalette()` (see `create-palette.ts`).
 *
 * Contrast: every shipped palette's primary reads as text, and its on-primary
 * reads on it, at 4.5:1 on every surface of smrt, material, studio and glass
 * in both schemes (`__tests__/palette-contrast.test.ts`). That is a quality bar
 * on what we ship, not a runtime restriction on custom palettes.
 */

import { type RoleColors, roleColors } from './role-colors.js';

export type { RoleColorKey, RoleColors } from './role-colors.js';

/** The palettes that ship with smrt-ui. */
export type ShippedPaletteId =
  | 'blue'
  | 'violet'
  | 'teal'
  | 'green'
  | 'orange'
  | 'rose'
  | 'charcoal-gold';

/** A palette id: a shipped one, or a custom id registered by the app. */
export type PaletteId = ShippedPaletteId | (string & {});

/** A complete role-colour set for both colour schemes. */
export interface Palette {
  /** Palette identifier: lowercase letters, digits and hyphens */
  id: PaletteId;
  /** Human-readable name (what a picker shows) */
  name: string;
  /** Optional code-origin display name translation; custom names remain literal. */
  nameKey?: string;
  /** Light scheme role colours */
  light: RoleColors;
  /** Dark scheme role colours */
  dark: RoleColors;
}

/** The default palette: today's shared role colours. */
export const defaultPaletteId = 'blue' satisfies ShippedPaletteId;

/** Blue: signal blue `#1d4ed8` light / `#78afff` dark; the default. */
const bluePalette: Palette = {
  id: 'blue',
  name: 'Blue',
  light: roleColors.light,
  dark: roleColors.dark,
};

// The remaining palettes keep blue's secondary, info and warning, and (except
// where noted) its success and error. Green and teal take a lime success, and
// rose a scarlet error, so a status colour never reads as the brand colour.
/** Violet: #6d3fd4 light / #b9a2ff dark primary. */
const violetPalette: Palette = {
  id: 'violet',
  name: 'Violet',
  light: {
    primary: '#6d3fd4',
    onPrimary: '#ffffff',
    primaryContainer: '#e6dbff',
    onPrimaryContainer: '#280b6a',
    secondary: '#5b6470',
    onSecondary: '#ffffff',
    secondaryContainer: '#e7eaee',
    onSecondaryContainer: '#2a2f37',
    tertiary: '#0f766e',
    onTertiary: '#ffffff',
    tertiaryContainer: '#e0fffd',
    onTertiaryContainer: '#226d67',
    info: '#2c6a96',
    onInfo: '#ffffff',
    infoContainer: '#dcebf5',
    onInfoContainer: '#0f3149',
    error: '#c0362c',
    onError: '#ffffff',
    errorContainer: '#fbe0dd',
    onErrorContainer: '#6b1109',
    warning: '#b06a00',
    onWarning: '#ffffff',
    warningContainer: '#ffedd0',
    onWarningContainer: '#6b4200',
    success: '#0f7a5f',
    onSuccess: '#ffffff',
    successContainer: '#d7f2e8',
    onSuccessContainer: '#043a2c',
    inversePrimary: '#b9a2ff',
  },
  dark: {
    primary: '#b9a2ff',
    onPrimary: '#150b32',
    primaryContainer: '#1e143e',
    onPrimaryContainer: '#c9b8ff',
    secondary: '#9aa3af',
    onSecondary: '#14171c',
    secondaryContainer: '#23272e',
    onSecondaryContainer: '#e6e9ee',
    tertiary: '#5fd0c4',
    onTertiary: '#1a4d47',
    tertiaryContainer: '#24524d',
    onTertiaryContainer: '#d6fffb',
    info: '#6fa8d6',
    onInfo: '#08202f',
    infoContainer: '#162a39',
    onInfoContainer: '#b5d6ee',
    error: '#ff6b6b',
    onError: '#2a0a0a',
    errorContainer: '#3a1414',
    onErrorContainer: '#ffc4c4',
    warning: '#ffb020',
    onWarning: '#1a0e02',
    warningContainer: '#3a2a0c',
    onWarningContainer: '#ffd9a3',
    success: '#3fb98f',
    onSuccess: '#00261c',
    successContainer: '#103a30',
    onSuccessContainer: '#7fd9be',
    inversePrimary: '#6d3fd4',
  },
};

/** Teal: #0e6c65 light / #4fd1c5 dark primary. */
const tealPalette: Palette = {
  id: 'teal',
  name: 'Teal',
  light: {
    primary: '#0e6c65',
    onPrimary: '#ffffff',
    primaryContainer: '#dbfffc',
    onPrimaryContainer: '#0b6a63',
    secondary: '#5b6470',
    onSecondary: '#ffffff',
    secondaryContainer: '#e7eaee',
    onSecondaryContainer: '#2a2f37',
    tertiary: '#4f46e5',
    onTertiary: '#ffffff',
    tertiaryContainer: '#e2e0ff',
    onTertiaryContainer: '#26226d',
    info: '#2c6a96',
    onInfo: '#ffffff',
    infoContainer: '#dcebf5',
    onInfoContainer: '#0f3149',
    error: '#c0362c',
    onError: '#ffffff',
    errorContainer: '#fbe0dd',
    onErrorContainer: '#6b1109',
    warning: '#b06a00',
    onWarning: '#ffffff',
    warningContainer: '#ffedd0',
    onWarningContainer: '#6b4200',
    success: '#56700a',
    onSuccess: '#ffffff',
    successContainer: '#ebf2d7',
    onSuccessContainer: '#2c3a04',
    inversePrimary: '#4fd1c5',
  },
  dark: {
    primary: '#4fd1c5',
    onPrimary: '#0b322f',
    primaryContainer: '#143e3a',
    onPrimaryContainer: '#b8fff8',
    secondary: '#9aa3af',
    onSecondary: '#14171c',
    secondaryContainer: '#23272e',
    onSecondaryContainer: '#e6e9ee',
    tertiary: '#a5b4fc',
    onTertiary: '#1a224d',
    tertiaryContainer: '#242c52',
    onTertiaryContainer: '#d6ddff',
    info: '#6fa8d6',
    onInfo: '#08202f',
    infoContainer: '#162a39',
    onInfoContainer: '#b5d6ee',
    error: '#ff6b6b',
    onError: '#2a0a0a',
    errorContainer: '#3a1414',
    onErrorContainer: '#ffc4c4',
    warning: '#ffb020',
    onWarning: '#1a0e02',
    warningContainer: '#3a2a0c',
    onWarningContainer: '#ffd9a3',
    success: '#b4d95c',
    onSuccess: '#1b2600',
    successContainer: '#2e3a10',
    onSuccessContainer: '#bed97f',
    inversePrimary: '#0e6c65',
  },
};

/** Green: #126e35 light / #6fd08c dark primary. */
const greenPalette: Palette = {
  id: 'green',
  name: 'Green',
  light: {
    primary: '#126e35',
    onPrimary: '#ffffff',
    primaryContainer: '#dbffe9',
    onPrimaryContainer: '#0b6a2f',
    secondary: '#5b6470',
    onSecondary: '#ffffff',
    secondaryContainer: '#e7eaee',
    onSecondaryContainer: '#2a2f37',
    tertiary: '#0e7490',
    onTertiary: '#ffffff',
    tertiaryContainer: '#e0f8ff',
    onTertiaryContainer: '#225d6d',
    info: '#2c6a96',
    onInfo: '#ffffff',
    infoContainer: '#dcebf5',
    onInfoContainer: '#0f3149',
    error: '#c0362c',
    onError: '#ffffff',
    errorContainer: '#fbe0dd',
    onErrorContainer: '#6b1109',
    warning: '#b06a00',
    onWarning: '#ffffff',
    warningContainer: '#ffedd0',
    onWarningContainer: '#6b4200',
    success: '#56700a',
    onSuccess: '#ffffff',
    successContainer: '#ebf2d7',
    onSuccessContainer: '#2c3a04',
    inversePrimary: '#6fd08c',
  },
  dark: {
    primary: '#6fd08c',
    onPrimary: '#0b3217',
    primaryContainer: '#143e20',
    onPrimaryContainer: '#b8ffcd',
    secondary: '#9aa3af',
    onSecondary: '#14171c',
    secondaryContainer: '#23272e',
    onSecondaryContainer: '#e6e9ee',
    tertiary: '#67d3ea',
    onTertiary: '#1a444d',
    tertiaryContainer: '#244952',
    onTertiaryContainer: '#d6f8ff',
    info: '#6fa8d6',
    onInfo: '#08202f',
    infoContainer: '#162a39',
    onInfoContainer: '#b5d6ee',
    error: '#ff6b6b',
    onError: '#2a0a0a',
    errorContainer: '#3a1414',
    onErrorContainer: '#ffc4c4',
    warning: '#ffb020',
    onWarning: '#1a0e02',
    warningContainer: '#3a2a0c',
    onWarningContainer: '#ffd9a3',
    success: '#b4d95c',
    onSuccess: '#1b2600',
    successContainer: '#2e3a10',
    onSuccessContainer: '#bed97f',
    inversePrimary: '#126e35',
  },
};

/** Orange: #ab390b light / #ff9a5c dark primary. */
const orangePalette: Palette = {
  id: 'orange',
  name: 'Orange',
  light: {
    primary: '#ab390b',
    onPrimary: '#ffffff',
    primaryContainer: '#ffe6db',
    onPrimaryContainer: '#6a260b',
    secondary: '#5b6470',
    onSecondary: '#ffffff',
    secondaryContainer: '#e7eaee',
    onSecondaryContainer: '#2a2f37',
    tertiary: '#6b4eff',
    onTertiary: '#ffffff',
    tertiaryContainer: '#e5e0ff',
    onTertiaryContainer: '#2e226d',
    info: '#2c6a96',
    onInfo: '#ffffff',
    infoContainer: '#dcebf5',
    onInfoContainer: '#0f3149',
    error: '#c0362c',
    onError: '#ffffff',
    errorContainer: '#fbe0dd',
    onErrorContainer: '#6b1109',
    warning: '#b06a00',
    onWarning: '#ffffff',
    warningContainer: '#ffedd0',
    onWarningContainer: '#6b4200',
    success: '#0f7a5f',
    onSuccess: '#ffffff',
    successContainer: '#d7f2e8',
    onSuccessContainer: '#043a2c',
    inversePrimary: '#ff9a5c',
  },
  dark: {
    primary: '#ff9a5c',
    onPrimary: '#321a0b',
    primaryContainer: '#3e2414',
    onPrimaryContainer: '#ffd3b8',
    secondary: '#9aa3af',
    onSecondary: '#14171c',
    secondaryContainer: '#23272e',
    onSecondaryContainer: '#e6e9ee',
    tertiary: '#b9a8ff',
    onTertiary: '#231a4d',
    tertiaryContainer: '#2d2452',
    onTertiaryContainer: '#ded6ff',
    info: '#6fa8d6',
    onInfo: '#08202f',
    infoContainer: '#162a39',
    onInfoContainer: '#b5d6ee',
    error: '#ff6b6b',
    onError: '#2a0a0a',
    errorContainer: '#3a1414',
    onErrorContainer: '#ffc4c4',
    warning: '#ffb020',
    onWarning: '#1a0e02',
    warningContainer: '#3a2a0c',
    onWarningContainer: '#ffd9a3',
    success: '#3fb98f',
    onSuccess: '#00261c',
    successContainer: '#103a30',
    onSuccessContainer: '#7fd9be',
    inversePrimary: '#ab390b',
  },
};

/** Rose: #be123c light / #ff8fa3 dark primary. */
const rosePalette: Palette = {
  id: 'rose',
  name: 'Rose',
  light: {
    primary: '#be123c',
    onPrimary: '#ffffff',
    primaryContainer: '#ffdbe4',
    onPrimaryContainer: '#6a0b22',
    secondary: '#5b6470',
    onSecondary: '#ffffff',
    secondaryContainer: '#e7eaee',
    onSecondaryContainer: '#2a2f37',
    tertiary: '#7c3aed',
    onTertiary: '#ffffff',
    tertiaryContainer: '#ece0ff',
    onTertiaryContainer: '#3d226d',
    info: '#2c6a96',
    onInfo: '#ffffff',
    infoContainer: '#dcebf5',
    onInfoContainer: '#0f3149',
    error: '#bd160a',
    onError: '#ffffff',
    errorContainer: '#fbdfdd',
    onErrorContainer: '#6b1009',
    warning: '#b06a00',
    onWarning: '#ffffff',
    warningContainer: '#ffedd0',
    onWarningContainer: '#6b4200',
    success: '#0f7a5f',
    onSuccess: '#ffffff',
    successContainer: '#d7f2e8',
    onSuccessContainer: '#043a2c',
    inversePrimary: '#ff8fa3',
  },
  dark: {
    primary: '#ff8fa3',
    onPrimary: '#320b12',
    primaryContainer: '#3e141b',
    onPrimaryContainer: '#ffb8c4',
    secondary: '#9aa3af',
    onSecondary: '#14171c',
    secondaryContainer: '#23272e',
    onSecondaryContainer: '#e6e9ee',
    tertiary: '#c4b5fd',
    onTertiary: '#241a4d',
    tertiaryContainer: '#2d2452',
    onTertiaryContainer: '#dfd6ff',
    info: '#6fa8d6',
    onInfo: '#08202f',
    infoContainer: '#162a39',
    onInfoContainer: '#b5d6ee',
    error: '#ff7a45',
    onError: '#2a130a',
    errorContainer: '#3a1f14',
    onErrorContainer: '#ffd5c4',
    warning: '#ffb020',
    onWarning: '#1a0e02',
    warningContainer: '#3a2a0c',
    onWarningContainer: '#ffd9a3',
    success: '#3fb98f',
    onSuccess: '#00261c',
    successContainer: '#103a30',
    onSuccessContainer: '#7fd9be',
    inversePrimary: '#be123c',
  },
};

/**
 * Charcoal Gold: smrt brand palette (`brand/tokens.json`) — `#8a5300` light /
 * `#f2a817` dark primary with warm charcoal secondary and ember tertiary.
 */
const charcoalGoldPalette: Palette = {
  id: 'charcoal-gold',
  name: 'Charcoal Gold',
  light: {
    primary: '#8a5300',
    onPrimary: '#ffffff',
    primaryContainer: '#f5e2c0',
    onPrimaryContainer: '#503000',
    secondary: '#5e4e41',
    onSecondary: '#ffffff',
    secondaryContainer: '#ebe3da',
    onSecondaryContainer: '#241812',
    tertiary: '#a83709',
    onTertiary: '#ffffff',
    tertiaryContainer: '#fde4d7',
    onTertiaryContainer: '#5c1c05',
    info: '#2c6a96',
    onInfo: '#ffffff',
    infoContainer: '#dcebf5',
    onInfoContainer: '#0f3149',
    error: '#c0362c',
    onError: '#ffffff',
    errorContainer: '#fbe0dd',
    onErrorContainer: '#6b1109',
    warning: '#c25400',
    onWarning: '#ffffff',
    warningContainer: '#ffedd0',
    onWarningContainer: '#6b3200',
    success: '#0f7a5f',
    onSuccess: '#ffffff',
    successContainer: '#d7f2e8',
    onSuccessContainer: '#043a2c',
    inversePrimary: '#f2a817',
  },
  dark: {
    primary: '#f2a817',
    onPrimary: '#171311',
    primaryContainer: '#3b2807',
    onPrimaryContainer: '#f8cf7a',
    secondary: '#b4a497',
    onSecondary: '#171311',
    secondaryContainer: '#2d2520',
    onSecondaryContainer: '#ebe2d9',
    tertiary: '#f59976',
    onTertiary: '#2e1105',
    tertiaryContainer: '#421d0f',
    onTertiaryContainer: '#ffd8c7',
    info: '#6fa8d6',
    onInfo: '#08202f',
    infoContainer: '#162a39',
    onInfoContainer: '#b5d6ee',
    error: '#ff6b6b',
    onError: '#2a0a0a',
    errorContainer: '#3a1414',
    onErrorContainer: '#ffc4c4',
    warning: '#ffe066',
    onWarning: '#1a0e02',
    warningContainer: '#3a2a0c',
    onWarningContainer: '#ffe699',
    success: '#3fb98f',
    onSuccess: '#00261c',
    successContainer: '#103a30',
    onSuccessContainer: '#7fd9be',
    inversePrimary: '#8a5300',
  },
};

/** The shipped palettes in display order, with their values (for swatches). */
export const shippedPalettes: readonly Palette[] = [
  bluePalette,
  violetPalette,
  tealPalette,
  greenPalette,
  orangePalette,
  rosePalette,
  charcoalGoldPalette,
];

/** The shipped palette ids in display order. */
export const availablePalettes: ShippedPaletteId[] = shippedPalettes.map(
  (palette) => palette.id as ShippedPaletteId,
);

/** Shipped palettes keyed by id. */
export const palettes: Record<ShippedPaletteId, Palette> = {
  blue: bluePalette,
  violet: violetPalette,
  teal: tealPalette,
  green: greenPalette,
  orange: orangePalette,
  rose: rosePalette,
  'charcoal-gold': charcoalGoldPalette,
};
