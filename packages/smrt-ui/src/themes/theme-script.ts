/**
 * Pre-paint theme bootstrap script generator.
 *
 * ThemeProvider resolves the persisted/system color scheme only after mount,
 * so apps without a pre-paint script flash the wrong scheme on load. Apps used
 * to hand-duplicate the provider's storage logic in `app.html`; this helper
 * generates that script from the same config so the two never drift.
 *
 * The script only stamps attributes (`data-theme`, `data-color-scheme`, the
 * `dark` class, `color-scheme` style) — the actual variable values come from
 * the static per-preset stylesheets (`themes/styles/<preset>.css`), which are
 * keyed on exactly those attributes and apply before first paint. This keeps
 * the inline bootstrap ~400 bytes instead of shipping a full preset×scheme
 * variable matrix in every HTML response.
 *
 * Usage (root layout — SSR renders `svelte:head` into the initial HTML, so the
 * script runs before first paint):
 *
 * ```svelte
 * <script lang="ts">
 *   import { themeScript } from '@happyvertical/smrt-ui/themes';
 *   import '@happyvertical/smrt-ui/themes/styles/all.css';
 * </script>
 *
 * <svelte:head>
 *   {@html `<script>${themeScript({ preset: 'studio' })}</script>`}
 * </svelte:head>
 * ```
 */

import { getPaletteOptions } from './palette-registry.js';
import type { PaletteId } from './palettes.js';
import { defaultPaletteId } from './palettes.js';
import { getTheme, getThemeOptions } from './registry.js';
import { readThemeStorage } from './theme-storage.js';
import type { ColorScheme, ThemePreset } from './types.js';
import { defaultThemeConfig } from './types.js';

export interface ThemeScriptOptions {
  /** Preset to stamp as `data-theme` when nothing is persisted. */
  preset?: ThemePreset;
  /** Read persisted preferences. Must match ThemeProvider's `persist` prop. */
  persist?: boolean;
  /** localStorage key — must match ThemeProvider's `storageKey`. */
  storageKey?: string;
  /** Optional host-only cookie mirror, matching the host's data-smrt-theme-cookie attribute. */
  cookieName?: string;
  /** Fallback scheme when storage holds no value. Default: 'system'. */
  defaultColorScheme?: ColorScheme;
  /**
   * The app's default palette (ThemeProvider's `palette` prop), stamped as
   * `data-palette` when nothing is stored. A stored user pick wins and also
   * stamps `data-palette-picked`. Palette ids are those registered when this
   * runs: register custom palettes before calling `themeScript()`.
   */
  palette?: PaletteId;
}

function inlineJSON(value: unknown): string {
  return JSON.stringify(value)
    .replace(/</g, '\\u003c')
    .replace(/\u2028/g, '\\u2028')
    .replace(/\u2029/g, '\\u2029');
}

/**
 * Returns the JS body (no `<script>` tags) of a pre-paint bootstrap that
 * mirrors ThemeProvider's persistence: reads the stored config, resolves
 * 'system' via matchMedia, then stamps `data-theme`, `data-color-scheme`,
 * the `dark` class, and `color-scheme` style on <html>, plus `data-contrast`
 * (`standard|more|forced`, from the persisted preference and
 * `prefers-contrast`/`forced-colors`), `data-density` (persisted only) and the
 * palette contract: `data-palette` (a stored pick, else the app default when it
 * is not `blue`) and `data-palette-picked` (a stored, known pick; an unknown
 * stored id is not a pick). Variable values are
 * delivered by the static stylesheets selected by those attributes, so the
 * persisted preset/scheme paints correctly before hydration with no inline
 * variable payload.
 */
export function themeScript(options: ThemeScriptOptions = {}): string {
  const presetNames = getThemeOptions().map(({ value }) => value);
  const requestedPreset = options.preset ?? defaultThemeConfig.preset;
  const preset = presetNames.includes(requestedPreset)
    ? requestedPreset
    : defaultThemeConfig.preset;
  const persist = options.persist ?? defaultThemeConfig.persist;
  const storageKey = options.storageKey ?? defaultThemeConfig.storageKey;
  const requestedFallback =
    options.defaultColorScheme ?? defaultThemeConfig.colorScheme;
  const fallback: ColorScheme = ['light', 'dark', 'system'].includes(
    requestedFallback,
  )
    ? requestedFallback
    : defaultThemeConfig.colorScheme;

  // Brand themes with fixed colours take no palette (happyvertical).
  const fixedPresets = presetNames.filter((id) => getTheme(id).fixedPalette);
  const paletteIds = getPaletteOptions().map(({ value }) => value);
  const appPalette =
    options.palette !== undefined &&
    options.palette !== defaultPaletteId &&
    paletteIds.includes(options.palette)
      ? options.palette
      : '';

  // Keep this dependency-free and ES5-ish: it runs inline in every browser
  // before any framework code. Must stay in sync with
  // ThemeProvider.svelte's loadPersistedConfig()/resolvedScheme.
  const storageRead = options.cookieName
    ? `(${readThemeStorage.toString()})(${inlineJSON(storageKey)},${inlineJSON(options.cookieName)})`
    : `localStorage.getItem(${inlineJSON(storageKey)})`;
  const read = persist
    ? `try{var raw=${storageRead};if(raw){var d=JSON.parse(raw);if(d&&typeof d==='object'){var s=d.colorScheme;if(s==='light'||s==='dark'||s==='system')scheme=s;if(typeof d.preset==='string'&&presets.indexOf(d.preset)!==-1)preset=d.preset;if(typeof d.palette==='string'&&pals.indexOf(d.palette)!==-1){pal=d.palette;pick=1}if(d.density==='comfortable'||d.density==='touch')den=d.density;if(d.contrast==='standard'||d.contrast==='more')con=d.contrast;}}}catch(_){}`
    : '';
  return `(function(){try{var presets=${inlineJSON(presetNames)},pals=${inlineJSON(paletteIds)},fixed=${inlineJSON(fixedPresets)},pal=${inlineJSON(appPalette)},pick,scheme=${inlineJSON(fallback)},preset=${inlineJSON(preset)},den,con,m=function(q){return window.matchMedia(q).matches};${read}if(scheme==='system')scheme=m('(prefers-color-scheme: dark)')?'dark':'light';var forced=m('(forced-colors: active)'),el=document.documentElement;el.setAttribute('data-theme',preset);el.setAttribute('data-color-scheme',scheme);el.setAttribute('data-contrast',forced?'forced':con==='more'||(con!=='standard'&&m('(prefers-contrast: more)'))?'more':'standard');if(forced)el.setAttribute('data-forced-colors','');if(den)el.setAttribute('data-density',den);if((pick||pal)&&fixed.indexOf(preset)===-1){el.setAttribute('data-palette',pal);if(pick)el.setAttribute('data-palette-picked','')}el.classList.toggle('dark',scheme==='dark');el.style.colorScheme=scheme;}catch(_){}})();`;
}
