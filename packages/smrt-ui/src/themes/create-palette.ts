/**
 * Create Palette Utilities
 *
 * Helpers for building and registering custom palettes, mirroring
 * `create-theme.ts`. A palette is free-standing: any colours, no contrast
 * restriction (the contrast floor is a test on the palettes smrt-ui ships, not
 * a runtime rule).
 */

import { getCustomPalette, registerCustomPalette } from './palette-registry.js';
import {
  type Palette,
  type PaletteId,
  palettes,
  type RoleColors,
} from './palettes.js';
import { roleColorKeys } from './role-colors.js';

/** Options for creating a custom palette. */
export interface CreatePaletteOptions {
  /** Palette identifier: lowercase letters, digits and hyphens; unique */
  id: string;
  /** Display name */
  name: string;
  /** Optional code-origin display name translation */
  nameKey?: string;
  /** Light scheme role colours; roles you omit start from `blue` */
  light?: Partial<RoleColors>;
  /** Dark scheme role colours; roles you omit start from `blue` */
  dark?: Partial<RoleColors>;
}

const ID_PATTERN = /^[a-z][a-z0-9-]*$/;

/**
 * A palette value ends up in a stylesheet and in a `style` attribute, so it
 * may only be a colour expression: letters, digits, `#`, `(`, `)`, `,`, `.`,
 * `%`, `/`, `+`, `-`, `_`, `*` and spaces (`#rrggbb`, `rgb(0 0 0 / 50%)`,
 * `color-mix(in srgb, red 20%, transparent)`, `var(--smrt-color-primary)`).
 */
const VALUE_PATTERN = /^[#a-zA-Z0-9(),.%/+_* -]+$/;

function checkColors(id: string, scheme: string, colors: RoleColors): void {
  for (const key of roleColorKeys) {
    const value = colors?.[key];
    if (typeof value !== 'string' || !VALUE_PATTERN.test(value)) {
      throw new TypeError(
        `Palette "${id}" ${scheme}.${key} is not a plain CSS colour expression: ${JSON.stringify(value)}`,
      );
    }
  }
}

/**
 * Create a palette. Roles left out start from the `blue` palette, so the
 * result is always complete (every role in both schemes).
 *
 * @example
 * ```typescript
 * const forest = createPalette({
 *   id: 'forest',
 *   name: 'Forest',
 *   light: { primary: '#14532d', onPrimary: '#ffffff' },
 *   dark: { primary: '#86efac', onPrimary: '#052e16' },
 * });
 * registerPalette(forest);
 * ```
 */
export function createPalette(options: CreatePaletteOptions): Palette {
  const { id, name, nameKey } = options;
  if (!ID_PATTERN.test(id)) {
    throw new TypeError(
      `Palette id "${id}" must be lowercase letters, digits and hyphens, starting with a letter`,
    );
  }
  const light: RoleColors = { ...palettes.blue.light, ...options.light };
  const dark: RoleColors = { ...palettes.blue.dark, ...options.dark };
  checkColors(id, 'light', light);
  checkColors(id, 'dark', dark);
  return { id, name, ...(nameKey ? { nameKey } : {}), light, dark };
}

/**
 * Register a custom palette so it can be selected by id (`ThemeProvider`
 * `palette` prop, `setPalette`). Register before the first render and before
 * calling `themeScript()`, so the id is known on the server and pre-hydration.
 * A shipped palette's id cannot be re-registered.
 */
export function registerPalette(palette: Palette): void {
  if (Object.hasOwn(palettes, palette.id)) {
    throw new Error(
      `Palette "${palette.id}" is a shipped palette and cannot be replaced; register a custom id`,
    );
  }
  // Re-validate: a hand-built object skips createPalette.
  if (!ID_PATTERN.test(palette.id)) {
    throw new TypeError(`Palette id "${palette.id}" is not a valid id`);
  }
  checkColors(palette.id, 'light', palette.light);
  checkColors(palette.id, 'dark', palette.dark);
  registerCustomPalette(palette);
}

/** Get a registered custom palette. */
export function getRegisteredPalette(id: PaletteId): Palette | undefined {
  return getCustomPalette(id);
}

/** Check if a custom palette is registered. */
export function isPaletteRegistered(id: PaletteId): boolean {
  return getCustomPalette(id) !== undefined;
}
