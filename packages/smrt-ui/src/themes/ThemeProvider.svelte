<script lang="ts">
import { DEV } from 'esm-env';
import type { Snippet } from 'svelte';
import { getContext, onMount, tick, untrack } from 'svelte';
import { SMRT_CASCADE_LAYERS_CSS } from '../styles/layers.js';
import {
  setThemeContext,
  type ThemeContext,
  tryGetThemeContext,
} from './context.svelte.js';
import { derivePrimaryOverrides } from './create-theme.js';
import { generateThemeVariables } from './css-generator.js';
import { FORCED_COLORS_TOKENS } from './forced-colors.js';
import { generatePaletteCSS } from './palette-css.js';
import {
  getCustomPalettes,
  isValidPalette,
  resolvePalette,
} from './palette-registry.js';
import type { Palette, PaletteId } from './palettes.js';
import { defaultPaletteId } from './palettes.js';
import { availablePresets, getTheme, isValidPreset } from './registry.js';
import type {
  ColorScheme,
  ComfortableControlStyle,
  ContrastPreference,
  ResolvedContrast,
  Theme,
  ThemeAppearance,
  ThemeConfig,
  ThemePreset,
  ThemeState as ThemeStateType,
} from './types.js';
import { defaultThemeConfig } from './types.js';

interface Props {
  /**
   * Default control target density for descendants; individual controls may
   * override it. Painted providers set body text size in compact and
   * comfortable density.
   */
  density?: ThemeConfig['density'];
  /**
   * Restore classic medium Button and expanded TenantNav styling in
   * comfortable density on fine-pointer devices. Inherited by nested providers.
   */
  comfortableControls?: ComfortableControlStyle;
  /**
   * Contrast preference. `auto` (default) follows `prefers-contrast: more`;
   * `forced-colors: active` always wins. Persisted when set explicitly.
   */
  contrast?: ContrastPreference;
  /** Theme preset to use */
  preset?: ThemePreset;
  /** Color scheme preference */
  colorScheme?: ColorScheme;
  /**
   * Primary accent color override. Sits above the app's default `palette` and
   * below the user's own palette pick: while a user pick is active this is
   * ignored.
   */
  primaryColor?: string;
  /**
   * The app's default palette id (`blue`, `violet`, `teal`, `green`, `orange`,
   * `rose`, or a registered custom id). Applies until the user picks one with
   * `setPalette`; `primaryColor` and a product accent sit above it. Unknown ids
   * fall back to `blue`; `happyvertical` ignores palettes.
   */
  palette?: PaletteId;
  /** Host-saved appearance for the first render, ahead of the browser cache. */
  initialAppearance?: ThemeAppearance;
  /** Border radius preference */
  borderRadius?: ThemeConfig['borderRadius'];
  /** Custom CSS variable overrides */
  overrides?: Record<string, string>;
  /**
   * Paint the theme's background/color/font onto the wrapper. Set false when
   * the host app owns its surface palette and only wants the CSS variables +
   * scheme context — avoids specificity-fighting `.smrt-theme-provider__root`.
   */
  paintSurface?: boolean;
  /** Persist preferences to localStorage */
  persist?: boolean;
  /** Storage key for persistence */
  storageKey?: string;
  /**
   * Force runtime generation of the full CSS variable set onto the wrapper's
   * inline style (the legacy delivery path). Defaults to `true` for custom
   * registered themes — they have no static stylesheet — and `false` for
   * built-in presets, whose variables ship as static CSS
   * (`themes/styles/<preset>.css`) selected by the `data-theme` /
   * `data-color-scheme` attributes. Leave unset unless you cannot import the
   * static stylesheet for a built-in preset.
   */
  inlineVariables?: boolean;
  /**
   * Where the theme attributes land. `document` (the default for a root
   * provider) also stamps `data-theme`, `data-color-scheme`, the `dark` class,
   * `color-scheme`, `data-contrast`, `data-density` and
   * `data-smrt-theme-changing` onto `<html>`. `local` themes only this
   * provider's own wrapper and never touches the document. A provider nested
   * inside another `ThemeProvider` is `local` by default, so an embedded
   * widget cannot retheme its host page (#4485). A nested provider whose
   * `colorScheme` is `system` also follows its parent's resolved scheme
   * rather than the OS (#5025).
   */
  scope?: 'document' | 'local';
  /** Content */
  children: Snippet;
}

let {
  preset = defaultThemeConfig.preset,
  colorScheme = defaultThemeConfig.colorScheme,
  primaryColor,
  palette,
  initialAppearance,
  borderRadius = defaultThemeConfig.borderRadius,
  overrides = {},
  paintSurface = true,
  persist = defaultThemeConfig.persist,
  storageKey = defaultThemeConfig.storageKey,
  inlineVariables,
  scope,
  children,
  density,
  comfortableControls,
  contrast = 'auto',
}: Props = $props();

// Internal state — seed from the props (which already default to
// defaultThemeConfig) rather than the defaults directly, so the FIRST render
// reflects the requested preset. The prop-sync $effect below only runs on the
// client, so seeding from defaults made SSR / first paint / JS-disabled emit
// the default preset regardless of the `preset` prop.
const savedAppearance = untrack(() => initialAppearance);
let config = $state<ThemeConfig>(
  // untrack: intentionally capture the props' initial values here; the
  // "Sync props to state" $effect below keeps config reactive to later changes.
  untrack(() => ({
    preset: savedAppearance?.preset ?? preset,
    colorScheme: savedAppearance?.colorScheme ?? colorScheme,
    primaryColor,
    palette,
    palettePick: isValidPalette(savedAppearance?.palettePick)
      ? savedAppearance.palettePick
      : undefined,
    borderRadius,
    density: savedAppearance?.density ?? density,
    contrast,
    overrides,
    persist,
    storageKey,
  })),
);

// A parent provider means this one is nested. Resolved before this provider
// registers its own context. Fixed at creation: a provider does not move
// between root and nested.
const parentContext: ThemeContext | null = tryGetThemeContext();
// Hosts that run themeScript in <head> opt in during SSR as well as hydration.
// Until mount, the document owns the persisted/system scheme and palette;
// redeclaring guessed wrapper tokens here would cover the correct first paint.
const prepaintDocument = getContext<boolean>('smrt-theme-prepaint') === true;

let systemPrefersDark = $state(false);
let systemContrastMore = $state(false);
let systemForcedColors = $state(false);
let isChangingScheme = $state(false);
let mounted = $state(false);
const writesDocument = untrack(
  () => (scope ?? (parentContext ? 'local' : 'document')) === 'document',
);
const awaitingPrepaint = $derived(
  prepaintDocument && writesDocument && !mounted,
);

/** Control radius per `borderRadius` choice: [control, small]. `md` is the preset default. */
const CONTROL_RADIUS: Record<
  NonNullable<ThemeConfig['borderRadius']>,
  [string, string]
> = {
  none: ['var(--smrt-radius-none)', 'var(--smrt-radius-none)'],
  sm: ['var(--smrt-radius-sm)', 'var(--smrt-radius-sm)'],
  md: ['var(--smrt-radius-md)', 'var(--smrt-radius-sm)'],
  lg: ['var(--smrt-radius-lg)', 'var(--smrt-radius-md)'],
  xl: ['var(--smrt-radius-xl)', 'var(--smrt-radius-lg)'],
  full: ['var(--smrt-radius-full)', 'var(--smrt-radius-full)'],
};

const resolvedContrast = $derived<ResolvedContrast>(
  systemForcedColors
    ? 'forced'
    : config.contrast === 'more' ||
        (config.contrast !== 'standard' && systemContrastMore)
      ? 'more'
      : 'standard',
);

// Derived state
const currentTheme = $derived<Theme>(getTheme(config.preset));

// A nested provider that asks for `system` follows its nearest parent provider
// (the host application's choice) instead of the OS, and tracks it live. An
// explicit `light`/`dark` still wins, and a root provider follows the OS.
const followsParent = $derived(
  parentContext !== null && config.colorScheme === 'system',
);

// Before mount the parent's choice is unknown (the server cannot read the
// host's stored preference, and the parent loads it only after this provider
// mounts), so a follower renders no scheme-keyed values of its own and
// inherits the host's through the cascade instead of painting a guess.
const inheritingUntilMount = $derived(
  (followsParent && !mounted) || awaitingPrepaint,
);

const resolvedScheme = $derived<'light' | 'dark'>(
  config.colorScheme !== 'system'
    ? config.colorScheme
    : parentContext
      ? parentContext.state.resolvedScheme
      : systemPrefersDark
        ? 'dark'
        : 'light',
);

const isDark = $derived(resolvedScheme === 'dark');

// Effective palette. Highest first: this provider's own user pick; a parent
// provider's user pick (a pick follows the person into nested providers); the
// app default from the `palette` prop; the parent's effective palette; `blue`.
// A nested provider redeclares the preset's tokens on its own element, so it has
// to carry the palette attributes itself: inheriting is what keeps it from
// being a blue island inside a violet app.
const paletteState = $derived.by(() => {
  const parent = parentContext?.state;
  if (config.palettePick !== undefined) {
    return { id: config.palettePick, picked: true, provided: false };
  }
  if (parent?.palettePicked) {
    return { id: parent.palette, picked: true, provided: false };
  }
  if (config.palette !== undefined) {
    return {
      id: resolvePalette(config.palette).id,
      picked: false,
      provided: isValidPalette(config.palette),
    };
  }
  return {
    id: parent?.palette ?? defaultPaletteId,
    picked: false,
    provided: parent?.paletteProvided ?? false,
  };
});
const paletteDefinition = $derived<Palette>(resolvePalette(paletteState.id));
const palettePicked = $derived(paletteState.picked);
// A brand theme with fixed colours (happyvertical) ignores palettes entirely:
// nothing is stamped or generated for it, and a pick does not displace its
// `primaryColor`. The pick is still recorded in state (and inherited by nested
// providers that use another preset).
const paletteActs = $derived(!currentTheme.fixedPalette);
const pickActs = $derived(palettePicked && paletteActs);
// Blue is implicit except when an app explicitly chooses it over an OS accent.
const paletteStamp = $derived(
  paletteActs &&
    (palettePicked ||
      paletteDefinition.id !== defaultPaletteId ||
      (currentTheme.systemAccent && paletteState.provided))
    ? paletteDefinition.id
    : undefined,
);

// Custom registered palettes have no static stylesheet; their rules come from
// the same generator as the shipped ones. Only a root provider emits them (a
// nested one shares the page), for every registered palette so a stored pick
// paints before hydration. Register palettes before the first render.
const customPaletteCss = parentContext
  ? ''
  : getCustomPalettes()
      .map((customPalette) => generatePaletteCSS(customPalette))
      .join('\n\n');

// Static-first variable delivery: built-in presets ship their full variable
// set as static stylesheets (`themes/styles/<preset>.css`) selected by the
// data-theme/data-color-scheme attributes, so the wrapper carries no ~200-var
// inline style. Custom registered themes have no static file, so they keep the
// legacy runtime generation (opt built-ins back in with `inlineVariables`).
const isBuiltInPreset = $derived(
  (availablePresets as string[]).includes(config.preset),
);
const useInlineVariables = $derived(inlineVariables ?? !isBuiltInPreset);

// Convert to style string — full variable set only on the runtime path;
// otherwise just the explicit accent/overrides so they layer over static CSS.
const styleString = $derived.by(() => {
  if (awaitingPrepaint) return '';
  const declarations: string[] = [];

  if (useInlineVariables && !inheritingUntilMount) {
    for (const [key, value] of Object.entries(
      generateThemeVariables(currentTheme, isDark, {
        palette: paletteStamp ? paletteDefinition : undefined,
        density: config.density,
      }),
    )) {
      declarations.push(`${key}: ${value}`);
    }
  }

  // Border radius: only a non-default choice is emitted, so `md` keeps the
  // preset's own control radius from the static stylesheet.
  if (config.borderRadius && config.borderRadius !== 'md') {
    const [control, small] = CONTROL_RADIUS[config.borderRadius];
    declarations.push(
      `--smrt-control-radius: ${control}`,
      `--smrt-control-radius-small: ${small}`,
    );
  }

  // Primary colour override: the whole derived set for the resolved scheme so
  // on-primary / container / focus / accent never stay mismatched. A user's
  // palette pick beats it, so it is not applied while one is active.
  if (config.primaryColor && !inheritingUntilMount && !pickActs) {
    try {
      for (const [key, value] of Object.entries(
        derivePrimaryOverrides(config.primaryColor, resolvedScheme),
      )) {
        declarations.push(`${key}: ${value}`);
      }
    } catch {
      // Unparseable colour (e.g. a named colour): keep the single variable.
      declarations.push(`--smrt-color-primary: ${config.primaryColor}`);
    }
  }

  if (config.density !== undefined) {
    declarations.push(
      `--smrt-control-target-min: ${config.density === 'touch' ? 'var(--smrt-touch-target-min)' : '0px'}`,
    );
  }

  // Forced colors (#3908): system palette beats every preset, runtime theme and
  // primaryColor value; explicit `overrides` still win below.
  if (resolvedContrast === 'forced') {
    for (const [key, value] of Object.entries(FORCED_COLORS_TOKENS)) {
      declarations.push(`${key}: ${value}`);
    }
  }

  // Apply custom overrides
  for (const [key, value] of Object.entries(config.overrides ?? {})) {
    declarations.push(`${key}: ${value}`);
  }

  return declarations.join('; ');
});

// Theme state for context
const themeState = $derived<ThemeStateType>({
  comfortableControls:
    comfortableControls ?? parentContext?.state.comfortableControls,
  preset: config.preset,
  colorScheme: config.colorScheme,
  resolvedScheme,
  isDark,
  contrast: resolvedContrast,
  isChangingScheme,
  config,
  theme: currentTheme,
  palette: paletteDefinition.id,
  paletteDefinition,
  palettePicked,
  paletteProvided: paletteState.provided,
});

// Context methods
function setPreset(newPreset: ThemePreset): void {
  config.preset = newPreset;
  persistConfig();
}

function setPalette(newPalette: PaletteId): void {
  // A user pick, even of the default: it beats the app default and any accent.
  config.palettePick = resolvePalette(newPalette).id;
  persistConfig();
}

function clearPalette(): void {
  config.palettePick = undefined;
  persistConfig();
}

function setColorScheme(scheme: ColorScheme): void {
  config.colorScheme = scheme;
  persistConfig();
}

function toggleColorScheme(): void {
  const newScheme = isDark ? 'light' : 'dark';
  setColorScheme(newScheme);
}

function updateConfig(updates: Partial<ThemeConfig>): void {
  config = { ...config, ...updates };
  persistConfig();
}

// Persistence
// A nested provider that persists under its parent's storage key shares one
// stored record with it. The palette pick in that record is the parent's: the
// nested provider does not read it as its own pick (it inherits the parent's,
// live), and writes the parent's back so saving its own preset or scheme never
// erases it. A pick made through the nested provider's own setter is therefore
// kept for the session only. A different storage key is an independent record.
function sharesParentStore(): boolean {
  const parent = parentContext?.state.config;
  return (
    parent !== undefined &&
    parent.persist === true &&
    config.persist === true &&
    parent.storageKey === config.storageKey
  );
}

function persistedPalettePick(): string | undefined {
  return sharesParentStore()
    ? parentContext?.state.config.palettePick
    : config.palettePick;
}

function persistConfig(): void {
  if (!config.persist) return;

  try {
    const data = JSON.stringify({
      preset: config.preset,
      colorScheme: config.colorScheme,
      borderRadius: config.borderRadius,
      // Only the user's pick is stored; the app default is never persisted,
      // or the next load would read it back as a pick.
      ...(persistedPalettePick() ? { palette: persistedPalettePick() } : {}),
      ...(config.density ? { density: config.density } : {}),
      ...(config.contrast && config.contrast !== 'auto'
        ? { contrast: config.contrast }
        : {}),
    });
    localStorage.setItem(config.storageKey!, data);
  } catch {
    // Ignore storage errors (e.g., private mode, quota exceeded)
  }
}

function loadPersistedConfig(): void {
  if (!config.persist) return;

  try {
    const stored = localStorage.getItem(config.storageKey!);
    if (stored) {
      const data = JSON.parse(stored) as unknown;
      if (!data || typeof data !== 'object') return;
      const persisted = data as Record<string, unknown>;
      if (
        !savedAppearance &&
        typeof persisted.preset === 'string' &&
        isValidPreset(persisted.preset)
      ) {
        config.preset = persisted.preset;
      }
      // An unknown stored id is not a pick: the app default / blue applies.
      if (
        !savedAppearance &&
        !sharesParentStore() &&
        isValidPalette(persisted.palette)
      ) {
        config.palettePick = persisted.palette;
      }
      // A nested provider asked for `system` follows its parent, so a stored
      // scheme (written by an earlier build, or by a person's explicit pick in
      // a nested control) must not beat the host's choice.
      if (
        !savedAppearance &&
        !(parentContext && colorScheme === 'system') &&
        (persisted.colorScheme === 'light' ||
          persisted.colorScheme === 'dark' ||
          persisted.colorScheme === 'system')
      ) {
        config.colorScheme = persisted.colorScheme;
      }
      if (
        persisted.borderRadius === 'none' ||
        persisted.borderRadius === 'sm' ||
        persisted.borderRadius === 'md' ||
        persisted.borderRadius === 'lg' ||
        persisted.borderRadius === 'xl' ||
        persisted.borderRadius === 'full'
      ) {
        config.borderRadius = persisted.borderRadius;
      }
      if (
        savedAppearance?.density === undefined &&
        (persisted.density === 'comfortable' ||
          persisted.density === 'compact' ||
          persisted.density === 'touch')
      ) {
        config.density = persisted.density;
      }
      if (persisted.contrast === 'standard' || persisted.contrast === 'more') {
        config.contrast = persisted.contrast;
      }
    }
  } catch {
    // Ignore storage errors (e.g., corrupted data, JSON parse errors)
  }
}

// Create context
const context: ThemeContext = {
  get state() {
    return themeState;
  },
  setPreset,
  setPalette,
  clearPalette,
  setColorScheme,
  toggleColorScheme,
  updateConfig,
};

// Resolved before this provider registers itself: a parent context means this
// provider is nested, so it themes its own subtree only unless told otherwise.
// Fixed at creation: a provider does not move between root and nested.

setThemeContext(context);

onMount(() => {
  // Check system preference
  if (typeof window !== 'undefined') {
    const mediaQuery = window.matchMedia('(prefers-color-scheme: dark)');
    systemPrefersDark = mediaQuery.matches;

    // Listen for system preference changes
    const handler = (e: MediaQueryListEvent) => {
      systemPrefersDark = e.matches;
    };
    mediaQuery.addEventListener('change', handler);

    // Contrast preferences (guarded: matchMedia stubs may omit these queries)
    const moreQuery = window.matchMedia('(prefers-contrast: more)');
    const forcedQuery = window.matchMedia('(forced-colors: active)');
    systemContrastMore = !!moreQuery?.matches;
    systemForcedColors = !!forcedQuery?.matches;
    const moreHandler = (e: MediaQueryListEvent) => {
      systemContrastMore = e.matches;
    };
    const forcedHandler = (e: MediaQueryListEvent) => {
      systemForcedColors = e.matches;
    };
    moreQuery?.addEventListener?.('change', moreHandler);
    forcedQuery?.addEventListener?.('change', forcedHandler);

    // Load persisted preferences
    loadPersistedConfig();
    if (savedAppearance) persistConfig();

    mounted = true;

    return () => {
      mediaQuery.removeEventListener('change', handler);
      moreQuery?.removeEventListener?.('change', moreHandler);
      forcedQuery?.removeEventListener?.('change', forcedHandler);
      if (schemeTimer) clearTimeout(schemeTimer);
    };
  }
});

// Wait for persisted preferences and root attributes to settle before reading CSS.
// DEV is a build-time constant, so production drops this diagnostic entirely.
if (DEV) {
  onMount(() => {
    let active = true;
    void tick().then(() => {
      if (!active || !rootEl || !isBuiltInPreset || useInlineVariables) return;
      const background = getComputedStyle(rootEl)
        .getPropertyValue('--smrt-color-background')
        .trim();
      if (!background) {
        console.warn(
          `[smrt-ui] ThemeProvider preset "${config.preset}" has no resolved theme tokens. Add import '@happyvertical/smrt-ui/themes/styles/${config.preset}.css' (or themes/styles/all.css) to your app.`,
        );
      }
    });
    return () => {
      active = false;
    };
  });
}

// Update document classes and attributes
$effect(() => {
  if (typeof document !== 'undefined' && mounted && writesDocument) {
    const html = document.documentElement;

    // Dark mode class for Tailwind/tailwindcss-dark-mode compatibility
    html.classList.toggle('dark', isDark);

    // Theme data attributes
    html.setAttribute('data-theme', config.preset);
    html.setAttribute('data-color-scheme', resolvedScheme);

    // Palette contract (themeScript stamps the same pre-paint): the effective
    // palette, and whether it is the user's own pick.
    if (paletteStamp) html.setAttribute('data-palette', paletteStamp);
    else html.removeAttribute('data-palette');
    html.toggleAttribute('data-palette-picked', pickActs);

    // Color scheme for browser UI
    html.style.colorScheme = resolvedScheme;

    // Contrast / density contract (themeScript stamps the same pre-paint)
    html.setAttribute('data-contrast', resolvedContrast);
    html.toggleAttribute('data-forced-colors', resolvedContrast === 'forced');
    if (config.density) html.setAttribute('data-density', config.density);
    else html.removeAttribute('data-density');
  }
});

// Scheme crossfade: flag the root for one --smrt-duration-scheme after the
// resolved scheme CHANGES post-mount (never on first paint, never under
// prefers-reduced-motion) so base.css/components can transition colours.
const FALLBACK_SCHEME_MS = 250;
let schemeTimer: ReturnType<typeof setTimeout> | undefined;
let lastScheme: 'light' | 'dark' | undefined;

function parseDurationMs(value: string): number | undefined {
  const m = /^\s*(\d*\.?\d+)(ms|s)\s*$/.exec(value);
  if (!m) return undefined;
  return Number(m[1]) * (m[2] === 's' ? 1000 : 1);
}

function schemeDurationMs(): number {
  const style = getComputedStyle(rootEl ?? document.documentElement);
  return (
    parseDurationMs(style.getPropertyValue('--smrt-duration-scheme')) ??
    parseDurationMs(style.getPropertyValue('--smrt-duration-medium1')) ??
    FALLBACK_SCHEME_MS
  );
}

$effect(() => {
  const scheme = resolvedScheme;
  if (!mounted || typeof document === 'undefined') return;
  const previous = lastScheme;
  lastScheme = scheme;
  if (previous === undefined || previous === scheme) return;
  if (window.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches) return;
  const ms = untrack(schemeDurationMs);
  isChangingScheme = true;
  if (schemeTimer) clearTimeout(schemeTimer);
  schemeTimer = setTimeout(() => {
    isChangingScheme = false;
    schemeTimer = undefined;
  }, ms);
});

$effect(() => {
  if (typeof document === 'undefined' || !mounted || !writesDocument) return;
  document.documentElement.toggleAttribute(
    'data-smrt-theme-changing',
    isChangingScheme,
  );
});

// Sync props to state — but only on actual prop changes. config is seeded
// from the initial props above and onMount applies persisted preferences, so
// re-asserting the initial prop values here would clobber the persisted
// choice ($effect order vs onMount is not a safe thing to rely on).
let prevPreset = untrack(() => preset);
let prevColorScheme = untrack(() => colorScheme);
let prevPrimaryColor = untrack(() => primaryColor);
let prevPalette = untrack(() => palette);
let prevBorderRadius = untrack(() => borderRadius);
let prevDensity = untrack(() => density);
let prevContrast = untrack(() => contrast);
let prevOverrides = untrack(() => overrides);
let prevPersist = untrack(() => persist);
let prevStorageKey = untrack(() => storageKey);
let rootEl = $state<HTMLElement | undefined>();

$effect(() => {
  if (preset !== prevPreset) {
    prevPreset = preset;
    untrack(() => {
      config.preset = preset;
    });
  }
});

$effect(() => {
  if (colorScheme !== prevColorScheme) {
    prevColorScheme = colorScheme;
    untrack(() => {
      config.colorScheme = colorScheme;
    });
  }
});

$effect(() => {
  if (primaryColor !== prevPrimaryColor) {
    prevPrimaryColor = primaryColor;
    untrack(() => {
      if (primaryColor !== undefined) {
        config.primaryColor = primaryColor;
      }
    });
  }
});

// The prop is the app's default: it never touches the user's pick.
$effect(() => {
  if (palette !== prevPalette) {
    prevPalette = palette;
    untrack(() => {
      config.palette = palette;
    });
  }
});

$effect(() => {
  if (borderRadius !== prevBorderRadius) {
    prevBorderRadius = borderRadius;
    untrack(() => {
      config.borderRadius = borderRadius;
    });
  }
});

$effect(() => {
  if (density !== prevDensity) {
    prevDensity = density;
    untrack(() => {
      config.density = density;
    });
  }
});

$effect(() => {
  if (contrast !== prevContrast) {
    prevContrast = contrast;
    untrack(() => {
      config.contrast = contrast;
    });
  }
});

// Same guard as above (#3873): writing `config.x` reads `config`, so an
// unguarded sync re-ran on every updateConfig() and wrote the prop back over
// the programmatic value.
$effect(() => {
  if (overrides !== prevOverrides) {
    prevOverrides = overrides;
    untrack(() => {
      config.overrides = overrides;
    });
  }
});

$effect(() => {
  if (persist !== prevPersist) {
    prevPersist = persist;
    untrack(() => {
      config.persist = persist;
    });
  }
});

$effect(() => {
  if (storageKey !== prevStorageKey) {
    prevStorageKey = storageKey;
    untrack(() => {
      config.storageKey = storageKey;
    });
  }
});
</script>

<svelte:head>
  <!-- Declares the smrt cascade layer order before any layered component rule (#3823). -->
  <svelte:element this={'style'} id="smrt-cascade-layers">{SMRT_CASCADE_LAYERS_CSS}</svelte:element>
  {#if customPaletteCss}
    <!-- Rules for custom registered palettes: the same generator as palettes.css. -->
    <svelte:element this={'style'} data-smrt-palettes="custom">{customPaletteCss}</svelte:element>
  {/if}
</svelte:head>

<div
  bind:this={rootEl}
  class="smrt-theme-provider__root"
  class:smrt-theme-provider__dark={isDark && !inheritingUntilMount}
  class:smrt-theme-provider__no-paint={!paintSurface}
  class:smrt-theme-provider__glass={config.preset === 'glass'}
  style={styleString || undefined}
  data-theme={awaitingPrepaint ? undefined : config.preset}
  data-color-scheme={inheritingUntilMount ? undefined : resolvedScheme}
  data-palette={awaitingPrepaint ? undefined : paletteStamp}
  data-palette-picked={!awaitingPrepaint && pickActs ? '' : undefined}
  data-palette-hydrated={mounted ? '' : undefined}
  data-contrast={awaitingPrepaint ? undefined : resolvedContrast}
  data-forced-colors={!awaitingPrepaint && resolvedContrast === 'forced' ? '' : undefined}
  data-density={awaitingPrepaint ? undefined : config.density}
  data-smrt-theme-changing={isChangingScheme ? '' : undefined}
  data-smrt-component="ThemeProvider"
>
  {@render children()}
</div>

<style>
@layer smrt.reset, smrt.structure, smrt.theme;
@layer smrt.structure {
  .smrt-theme-provider__root {
    /* Ensure theme variables cascade properly */
    /* Note: Using block display instead of contents so styles apply correctly */
    display: block;
  }
}

@layer smrt.theme {
  .smrt-theme-provider__root {
    color: var(--smrt-color-on-background);
    background-color: var(--smrt-color-background);
    font-family: var(--smrt-font-family);
  }
  .smrt-theme-provider__root:is([data-density='compact'], [data-density='comfortable']):not(.smrt-theme-provider__no-paint) {
    font-size: var(--smrt-typography-body-large-size);
  }
  .smrt-theme-provider__root.smrt-theme-provider__no-paint {
    color: inherit;
    background-color: transparent;
    font-family: inherit;
  }
  /* HappyVertical ("Day Shift") focus indicator (#2318).
  * The brand focus ring is part of the preset, so it has to travel on BOTH
  * delivery paths: this mirrors the identical rule in
  * themes/styles/happyvertical.css so an app using ThemeProvider without
  * importing the static stylesheet still gets it. Component-scoped
  * :focus-visible rules are more specific and continue to win. */
  :global([data-theme='happyvertical'] :focus-visible) {
    outline: 2px solid var(--smrt-color-primary);
    outline-offset: 2px;
  }
}

</style>
