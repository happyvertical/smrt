/**
 * Theme Styles
 *
 * Static CSS imports for build-time theming.
 * Import the theme you need for your application.
 *
 * @example
 * ```ts
 * // Import specific theme
 * import '@happyvertical/smrt-ui/themes/styles/native.css';
 *
 * // Or import all themes (for multi-theme apps)
 * import '@happyvertical/smrt-ui/themes/styles/all.css';
 * ```
 */

// Note: CSS imports are handled by your bundler (Vite, Webpack, etc.)
// These exports are for TypeScript module resolution

export const themeStyles = {
  /** Application sizing, surface, typography, and form-control baseline. */
  base: './base.css',
  material: './material.css',
  glass: './glass.css',
  studio: './studio.css',
  smrt: './smrt.css',
  happyvertical: './happyvertical.css',
  native: './native.css',
  /** Shipped colour palettes (violet, teal, green, orange, rose, and an explicit blue pick). */
  palettes: './palettes.css',
  /** @font-face declarations for the SMRT theme (Space Grotesk / Inter / JetBrains Mono). */
  fonts: './fonts.css',
  /** @font-face declarations for the HappyVertical theme (Archivo / B612 / B612 Mono). */
  happyverticalFonts: './happyvertical-fonts.css',
  all: './all.css',
} as const;
