/**
 * Palette CSS: the selector rules that deliver a palette to the page.
 *
 * One generator for the static stylesheet (`styles/palettes.css`, written by
 * `scripts/generate-theme-styles.ts`) and for the runtime style element
 * ThemeProvider emits for custom registered palettes. Values come from
 * {@link generateThemePaletteVariables}.
 *
 * Precedence (lowest to highest), and how the selectors achieve it:
 *
 * 1. Preset default, `[data-theme][data-color-scheme]`: specificity (0,2,0).
 * 2. The app's default palette, `data-palette`: (0,2,1). The type selector
 *    (`html` / the provider's `div`) lifts it one step over the preset rule,
 *    including on a nested provider that redeclares the preset's tokens on its
 *    own element, and keeps it below (0,3,0).
 * 3. A product accent / `primaryColor`: app-shell's accent rule is (0,3,0);
 *    ThemeProvider's `primaryColor` is inline style. Both sit above (2).
 * 4. The user's pick, `data-palette-picked`: (0,3,1), above an accent
 *    stylesheet; ThemeProvider drops `primaryColor` while a pick is active.
 *
 * A second rule per palette covers the window before hydration: the
 * pre-hydration script stamps the stored pick on `<html>`, but the
 * server-rendered ThemeProvider element does not carry it yet, so that element
 * would redeclare the unpicked colours (and an inline `primaryColor`). The rule
 * keyed on `html[data-palette-picked]` repaints the element until the provider
 * stamps its own attributes; its primary family is `!important` to beat an
 * inline `primaryColor` for that window only. The window ends when the
 * provider mounts and stamps `data-palette-hydrated` on its root, so the rule
 * cannot outlive hydration (a `scope="local"` provider never clears `<html>`).
 */

import { generateThemePaletteVariables } from './palette-tokens.js';
import type { Palette } from './palettes.js';
import { defaultPaletteId } from './palettes.js';
import { themes } from './registry.js';
import type { Theme } from './types.js';

/** Attribute carrying the effective palette id. */
export const paletteAttribute = 'data-palette';
/** Attribute present when the effective palette is the user's own pick. */
export const palettePickedAttribute = 'data-palette-picked';
/**
 * Attribute ThemeProvider puts on its root once it has mounted, ending the
 * pre-hydration rule's window whatever `<html>` still carries.
 */
export const paletteHydratedAttribute = 'data-palette-hydrated';

/** The tokens a `primaryColor` override also sets; `!important` pre-hydration. */
const PRIMARY_FAMILY = new Set([
  '--smrt-color-primary',
  '--smrt-color-on-primary',
  '--smrt-color-primary-container',
  '--smrt-color-on-primary-container',
  '--smrt-color-inverse-primary',
]);

interface ThemeGroup {
  themes: Theme[];
  /** `:where(...)` list of the group's `[data-theme]` selectors */
  where: string;
  systemAccentWhere?: string;
}

/**
 * Built-in themes that take palettes, grouped by how they render them (solid
 * or translucent containers), so smrt, material and studio share one rule.
 */
function groupThemes(source: readonly Theme[]): ThemeGroup[] {
  const groups = new Map<string, Theme[]>();
  for (const theme of source) {
    if (theme.fixedPalette) continue;
    const alpha = theme.paletteContainerAlpha;
    const key = alpha ? `${alpha.light}/${alpha.dark}` : 'solid';
    groups.set(key, [...(groups.get(key) ?? []), theme]);
  }
  const selector = (members: readonly Theme[]) =>
    `:where(${members.map((theme) => `[data-theme="${theme.id}"]`).join(', ')})`;
  return [...groups.values()].map((members) => {
    const systemAccent = members.filter((theme) => theme.systemAccent);
    return {
      themes: members,
      where: selector(members),
      systemAccentWhere: systemAccent.length
        ? selector(systemAccent)
        : undefined,
    };
  });
}

function declarations(
  variables: Record<string, string>,
  important: boolean,
): string {
  return Object.entries(variables)
    .map(
      ([key, value]) =>
        `  ${key}: ${value}${important && PRIMARY_FAMILY.has(key) ? ' !important' : ''};`,
    )
    .join('\n');
}

/**
 * The CSS for one palette across the built-in themes that take palettes (or
 * the `source` themes given). Blue, the default, gets only the user-pick
 * rules except on OS-accent presets, where an explicit app-default blue must
 * replace the system accent too. A blue user pick still beats a product accent.
 */
export function generatePaletteCSS(
  palette: Palette,
  source: readonly Theme[] = Object.values<Theme>(themes),
): string {
  const id = palette.id;
  const isDefault = id === defaultPaletteId;
  const blocks: string[] = [];
  for (const group of groupThemes(source)) {
    for (const scheme of ['light', 'dark'] as const) {
      const isDark = scheme === 'dark';
      const variables = generateThemePaletteVariables(
        group.themes[0],
        palette,
        isDark,
      );
      const base = `[${paletteAttribute}="${id}"][data-color-scheme="${scheme}"]`;
      const appWhere = isDefault ? group.systemAccentWhere : group.where;
      const selectors = [
        ...(appWhere ? [`:is(html, div)${base}${appWhere}`] : []),
        `:is(html, div)[${palettePickedAttribute}]${base}${group.where}`,
      ];
      blocks.push(
        `${selectors.join(',\n')} {\n${declarations(variables, false)}\n}`,
      );
      blocks.push(
        `html[${palettePickedAttribute}][${paletteAttribute}="${id}"] .smrt-theme-provider__root:not([${palettePickedAttribute}]):not([${paletteHydratedAttribute}])[data-color-scheme="${scheme}"]${group.where} {\n${declarations(variables, true)}\n}`,
      );
    }
  }
  return blocks.join('\n\n');
}

/** The CSS for several palettes, in order. */
export function generatePalettesCSS(
  list: readonly Palette[],
  source?: readonly Theme[],
): string {
  return list
    .map((palette) => generatePaletteCSS(palette, source))
    .join('\n\n');
}

/**
 * The complete `styles/palettes.css` file for a palette list: a header comment
 * and every palette's rules. `styles-lockstep.test.ts` requires the shipped
 * file to equal this for the shipped palettes.
 */
export function generatePalettesStylesheet(
  list: readonly Palette[],
  source?: readonly Theme[],
): string {
  const ids = list.map((palette) => palette.id).join(', ');
  return `/**
 * Palette CSS (generated; do not edit)
 *
 * Role-colour rules for the shipped palettes (${ids}) on the
 * smrt, material, studio, native and glass presets, selected by the \`data-palette\`
 * attribute ThemeProvider (or themeScript) stamps. happyvertical ignores
 * palettes. With no palette selected nothing here applies, so the preset
 * stylesheets render exactly as before.
 *
 * Precedence, lowest to highest: preset default, the app's default palette,
 * a product accent / primaryColor, the user's palette pick
 * (data-palette-picked). See themes/README.md "Palettes".
 *
 * Regenerate: pnpm --filter @happyvertical/smrt-ui generate:themes
 *
 * @usage import '@happyvertical/smrt-ui/themes/styles/palettes.css';
 */

${generatePalettesCSS(list, source)}
`;
}
