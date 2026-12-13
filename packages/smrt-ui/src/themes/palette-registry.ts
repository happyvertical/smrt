/**
 * Palette Registry
 *
 * Lookup, validation and registration for palettes, mirroring `registry.ts`:
 * built-in palettes first, then custom registered ones. Unknown ids fall back
 * to `blue` through {@link resolvePalette}; {@link getPalette} throws.
 */

import {
  availablePalettes,
  defaultPaletteId,
  type Palette,
  type PaletteId,
  palettes,
  type ShippedPaletteId,
} from './palettes.js';

/**
 * Get a palette by id. Checks built-in palettes first, then custom registered
 * ones.
 * @throws Error if the id is unknown
 */
export function getPalette(id: PaletteId): Palette {
  const builtIn = palettes[id as ShippedPaletteId];
  if (builtIn) return builtIn;
  const custom = getCustomPalette(id);
  if (custom) return custom;
  throw new Error(
    `Unknown palette: ${id}. Available: ${getAllPaletteIds().join(', ')}`,
  );
}

/** Check if a palette id is known (built-in or custom). */
export function isValidPalette(id: unknown): id is PaletteId {
  return (
    typeof id === 'string' &&
    (Object.hasOwn(palettes, id) || customPaletteRegistry.has(id))
  );
}

/**
 * The palette for an id, falling back to `blue` for an unknown or absent id.
 * What the provider and the pre-hydration script use, so a stale stored id or
 * a typo never breaks the theme.
 */
export function resolvePalette(id: PaletteId | null | undefined): Palette {
  return id !== undefined && id !== null && isValidPalette(id)
    ? getPalette(id)
    : palettes[defaultPaletteId];
}

/** Get a palette's display name (the id when unknown). */
export function getPaletteName(id: PaletteId): string {
  return isValidPalette(id) ? getPalette(id).name : id;
}

/** Get all built-in palettes as an array. */
export function getAllPalettes(): Palette[] {
  return availablePalettes.map((id) => palettes[id]);
}

/** Palette options for UI selection: built-in first, then custom. */
export function getPaletteOptions(): {
  value: PaletteId;
  label: string;
  labelKey?: string;
}[] {
  const builtIn = availablePalettes.map((id) => ({
    value: id as PaletteId,
    label: palettes[id].name,
  }));
  const custom = Array.from(customPaletteRegistry.values()).map((palette) => ({
    value: palette.id,
    label: palette.name,
    ...(palette.nameKey ? { labelKey: palette.nameKey } : {}),
  }));
  return [...builtIn, ...custom];
}

// --- Custom Palette Support ---

const customPaletteRegistry = new Map<string, Palette>();

/**
 * Register a custom palette in the registry
 * @internal Use registerPalette from create-palette.ts instead
 */
export function registerCustomPalette(palette: Palette): void {
  customPaletteRegistry.set(palette.id, palette);
}

/** @internal */
export function getCustomPalette(id: string): Palette | undefined {
  return customPaletteRegistry.get(id);
}

/** All custom registered palettes, in registration order. */
export function getCustomPalettes(): Palette[] {
  return Array.from(customPaletteRegistry.values());
}

function getAllPaletteIds(): string[] {
  return [...availablePalettes, ...customPaletteRegistry.keys()];
}
