# smrt Svelte Themes

A comprehensive, multi-theme system for smrt Svelte with support for Material Design, Apple Glass, Google AI Studio, the smrt instrument-panel aesthetic, the HappyVertical brand identity, and a native desktop preset. All themes include both light and dark modes.

## Features

- **6 Theme Presets**: Material (improved M3), Glass (Apple-style), Studio (Google AI Studio flat), smrt (dark-first blue instrument panel), HappyVertical (the "Day Shift" brand identity — calm enamel/faceplate panel, one amber accent), Native (system fonts and neutral desktop geometry)
- **Light & Dark Modes**: Automatic system detection with manual override
- **Runtime Theme Switching**: Change themes without page reload
- **CSS Custom Properties**: Full theming via CSS variables
- **Persistence**: Theme preferences saved to localStorage
- **Type-Safe**: Full TypeScript support

## Installation

```bash
npm install @happyvertical/smrt-ui
```


In development, `ThemeProvider` checks `--smrt-color-background` on its wrapper
once after mount and warns if a built-in preset has no resolved token. Import
`@happyvertical/smrt-ui/themes/styles/<preset>.css` (or `themes/styles/all.css`)
in the app. The check runs after persisted preferences settle, skips custom
themes and `inlineVariables={true}`, and is absent in production and SSR. It
never injects a preset stylesheet or token values.

## Creating Custom Themes

You can create your own themes and use them alongside or instead of the built-in themes.

### Simple Custom Theme (Recommended)

```typescript
// src/lib/themes/brand.ts
import { createTheme, registerTheme } from '@happyvertical/smrt-ui/themes';

const brandTheme = createTheme({
  id: 'brand',
  name: 'Brand Theme',
  light: {
    primary: '#ff6b35',
    background: '#fafafa',
    surface: '#ffffff',
    // ... other colors (auto-generated if not specified)
  },
  dark: {
    primary: '#ff8c5a',
    background: '#0a0a0a',
    surface: '#1a1a1a',
    // ... other colors
  },
  fontFamily: 'Inter, system-ui, sans-serif',
});

// Register for use with ThemeProvider
registerTheme(brandTheme);

export { brandTheme };
```

```svelte
<!-- +layout.svelte -->
<script>
  import { ThemeProvider } from '@happyvertical/smrt-ui/themes';
  import '@happyvertical/smrt-ui/themes/styles/base.css';
  import '@happyvertical/smrt-ui/themes/styles/all.css';
  import '#lib/themes/brand.js'; // Import to register
</script>

<ThemeProvider preset="brand" colorScheme="system">
  {@render children()}
</ThemeProvider>
```

### Theme from a Single Color

```typescript
import { createThemeFromColor, registerTheme } from '@happyvertical/smrt-ui/themes';

const autoTheme = createThemeFromColor('#6366f1', 'indigo', 'Indigo Theme');
registerTheme(autoTheme);
```

Generated dark themes use tonal primary colors so primary text and icon
containers remain readable even when the brand seed is very dark.

### Full Custom Theme with All Options

```typescript
import { createTheme, registerTheme } from '@happyvertical/smrt-ui/themes';

const completeTheme = createTheme({
  id: 'fintech',
  name: 'Fintech Pro',
  
  // Extend an existing theme as a base
  extend: 'material',
  
  // Light mode colors (required)
  light: {
    primary: '#0066ff',
    onPrimary: '#ffffff',
    primaryContainer: '#e6f0ff',
    onPrimaryContainer: '#001a4d',
    secondary: '#00c853',
    onSecondary: '#000000',
    background: '#f8fafc',
    surface: '#ffffff',
    surfaceVariant: '#f1f5f9',
    error: '#dc2626',
    success: '#22c55e',
    warning: '#f59e0b',
    outline: '#e2e8f0',
  },
  
  // Dark mode colors (optional, auto-generated if not provided)
  dark: {
    primary: '#4d94ff',
    onPrimary: '#001a4d',
    primaryContainer: '#0047b3',
    onPrimaryContainer: '#e6f0ff',
    background: '#0f172a',
    surface: '#1e293b',
    // ... etc
  },
  
  // Custom typography (optional)
  typography: {
    displayLarge: {
      size: '4rem',
      lineHeight: '1.1',
      weight: '700',
      tracking: '-0.02em',
    },
    // ... other type scales
  },
  
  // Custom elevation (optional)
  elevation: {
    1: '0 2px 4px rgba(0,0,0,0.05)',
    2: '0 4px 8px rgba(0,0,0,0.08)',
    // ... etc
  },
  
  // Custom font
  fontFamily: '"SF Pro Display", Inter, system-ui, sans-serif',
  
  // Glass effects (optional)
  glass: {
    blur: '24px',
    saturation: '200%',
    borderOpacity: '0.2',
    backgroundOpacity: '0.8',
  },
});

registerTheme(completeTheme);
```

### Using Custom Themes Without Registration

If you don't want to register a theme globally, you can pass it directly to ThemeProvider:

```svelte
<script>
  import { ThemeProvider } from '@happyvertical/smrt-ui/themes';
  import { materialTheme } from '@happyvertical/smrt-ui/themes';
  
  // Create a one-off theme by extending
  const myOneOffTheme = {
    ...materialTheme,
    id: 'custom',
    name: 'Custom',
    light: {
      ...materialTheme.light,
      primary: '#custom-color',
    },
  };
</script>

<!-- Note: This requires the theme CSS to be loaded manually -->
<ThemeProvider preset="material" overrides={{
  '--smrt-color-primary': '#custom-color'
}}>
  {@render children()}
</ThemeProvider>
```

### CSS-Only Custom Themes

For projects that don't use JavaScript theming, create a CSS file:

```css
/* src/styles/my-theme.css */

/* Import base tokens */
@import '@happyvertical/smrt-ui/themes/styles/material.css';

/* Override with custom values */
[data-theme="custom"] {
  --smrt-color-primary: #ff6b35;
  --smrt-color-on-primary: #ffffff;
  --smrt-color-primary-container: #fff0e6;
  --smrt-color-on-primary-container: #cc4a1d;
  
  /* Custom typography */
  --smrt-font-family: 'Inter', system-ui, sans-serif;
  
  /* Custom border radius */
  --smrt-radius-md: 0.75rem;
  --smrt-radius-lg: 1rem;
}

[data-theme="custom"][data-color-scheme="dark"] {
  --smrt-color-primary: #ff8c5a;
  --smrt-color-background: #0a0a0a;
  --smrt-color-surface: #1a1a1a;
}
```

```svelte
<!-- +layout.svelte -->
<script>
  import '../styles/my-theme.css';
</script>

<div data-theme="custom" data-color-scheme="light">
  {@render children()}
</div>
```

## Quick Start

### Option 1: Full Runtime Theming (Recommended)

Best for apps that need theme switching and dynamic color schemes.

```svelte
<!-- +layout.svelte -->
<script>
  import { ThemeProvider } from '@happyvertical/smrt-ui/themes';
  import '@happyvertical/smrt-ui/themes/styles/all.css';
</script>

<ThemeProvider preset="material" colorScheme="system">
  {@render children()}
</ThemeProvider>
```

### Option 2: Build-Time Theming

Best for static sites or when you want minimal JavaScript overhead.

```svelte
<!-- +layout.svelte -->
<script>
  // Import only the theme you need
  import '@happyvertical/smrt-ui/themes/styles/base.css';
  import '@happyvertical/smrt-ui/themes/styles/material.css';
</script>

<!-- Set data attributes for the theme -->
<div data-theme="material" data-color-scheme="light">
  {@render children()}
</div>
```

### Option 3: System-Only (No Runtime JS)

For maximum performance, use CSS only with media queries:

```css
/* In your global CSS */
@import '@happyvertical/smrt-ui/themes/styles/material.css';

/* Override to respect system preference */
@media (prefers-color-scheme: dark) {
  :root {
    --smrt-color-background: #0e0e0e;
    --smrt-color-on-background: #e3e3e3;
    /* ... other dark mode colors */
  }
}
```

## Import CSS

Import the theme styles in your app entry point:

```ts
// Recommended application sizing, surface, and typography defaults
import '@happyvertical/smrt-ui/themes/styles/base.css';

// Import all themes (for runtime switching)
import '@happyvertical/smrt-ui/themes/styles/all.css';

// Or import specific theme only
import '@happyvertical/smrt-ui/themes/styles/material.css';
import '@happyvertical/smrt-ui/themes/styles/glass.css';
import '@happyvertical/smrt-ui/themes/styles/studio.css';
import '@happyvertical/smrt-ui/themes/styles/smrt.css';
import '@happyvertical/smrt-ui/themes/styles/happyvertical.css';
import '@happyvertical/smrt-ui/themes/styles/native.css';
import '@happyvertical/smrt-ui/themes/styles/palettes.css'; // only if you offer palettes
```

## ThemeProvider Props

| Prop | Type | Default | Description |
|------|------|---------|-------------|
| `preset` | `'material' \| 'glass' \| 'studio' \| 'smrt' \| 'happyvertical' \| 'native'` | `'material'` | Theme preset |
| `colorScheme` | `'light' \| 'dark' \| 'system'` | `'system'` | Color scheme preference. Nested inside another provider, `system` follows the parent's resolved scheme instead of the OS |
| `primaryColor` | `string` | - | Override primary accent color. Above the app default `palette`, below the user's palette pick ([Palettes](#palettes)) |
| `palette` | `PaletteId` | `'blue'` | The app's default colour palette; applies until the user picks one ([Palettes](#palettes)). Unknown ids fall back to `blue`; `happyvertical` ignores it |
| `borderRadius` | `'none' \| 'sm' \| 'md' \| 'lg' \| 'xl' \| 'full'` | `'md'` | Border radius scale |
| `overrides` | `Record<string, string>` | `{}` | Custom CSS variable overrides |
| `persist` | `boolean` | `true` | Persist to localStorage |
| `initialAppearance` | `ThemeAppearance` | — | Use a host-saved preset, scheme and palette pick on the first render |
| `density` | `'comfortable' \| 'compact' \| 'touch'` | - | Default control target size (`--smrt-control-target-min`); persisted |
| `comfortableControls` | `'current' \| 'classic'` | inherited, then `'current'` | Host opt-in for [classic comfortable controls](../../README.md#classic-comfortable-controls) on fine pointers |
| `contrast` | `'auto' \| 'standard' \| 'more'` | `'auto'` | `auto` follows `prefers-contrast: more`; persisted when explicit |
| `storageKey` | `string` | `'smrt-theme'` | localStorage key |

Behaviour notes (state exposed on context: `contrast`, `isChangingScheme`):

- `borderRadius` other than `md` is emitted inline as `--smrt-control-radius` /
  `--smrt-control-radius-small` (one scale step smaller for the small radius);
  `md` leaves the preset's own control radius in place. The generic
  `--smrt-radius-*` scale is not changed.
- `primaryColor` emits the whole derived set for the resolved scheme through
  `derivePrimaryOverrides(color, scheme)` (also exported): `color-primary`, `on-primary`
  (best of white/black), `primary-container`, `on-primary-container`, `inverse-primary`,
  and the focus ring, accent, caret and selection tokens.
- After the resolved scheme changes post-mount, `data-smrt-theme-changing` is set on
  the root and `<html>` for one `--smrt-duration-scheme`, so styles can crossfade.
  Never on first paint; skipped under `prefers-reduced-motion: reduce`.
- Contrast: `data-contrast="standard|more|forced"` on `<html>` and the root;
  `forced-colors: active` also sets `data-forced-colors`. See [Forced colors](#forced-colors).
- `themeScript()` stamps `data-contrast`, `data-palette` / `data-palette-picked` and (when
  persisted) `data-density` pre-paint.
- Context: `setPalette(id)` records the user's pick, `clearPalette()` returns to the app
  default; `state.palette`, `state.paletteDefinition` and `state.palettePicked` expose it.

A host that has already loaded a saved appearance can pass the same
`initialAppearance` to `themeScript()` and `ThemeProvider`. The saved
preset, scheme and palette take precedence over localStorage, including when it
is unavailable. A `palettePick` of `null` uses the app or preset default.
Local density, contrast and control radius preferences still apply.

## Palettes

Theme **preset** (shape and character), **palette** (role colours) and **colour scheme**
(light/dark) are three independent choices. A palette is a complete, free-standing set of
role colours for light and dark: `primary`, `secondary`, `tertiary`, `error`, `warning`,
`success` and `info`, each with an on-colour, a container and an on-container, plus
`inversePrimary` (29 values per scheme, the keys of `RoleColors`). The theme system puts no
constraint on those values: status colours are not fixed by the theme, and "familiar" lives
only in the values of the palettes we ship.

| Id | Light primary | Dark primary | Notes |
| --- | --- | --- | --- |
| `blue` (default) | `#1d4ed8` | `#78afff` | exactly the shared `roleColors`; choosing nothing is choosing this |
| `violet` | `#6d3fd4` | `#b9a2ff` | teal tertiary |
| `teal` | `#0e6c65` | `#4fd1c5` | lime success, so the brand colour never reads as "success" |
| `green` | `#126e35` | `#6fd08c` | lime success, same reason |
| `orange` | `#ab390b` | `#ff9a5c` | |
| `rose` | `#be123c` | `#ff8fa3` | scarlet error, so the brand colour never reads as "error" |

`shippedPalettes` (also on `@happyvertical/smrt-ui/themes/presets`, Node-safe) lists
`{ id, name, light, dark }` for each, so a picker can render swatches from the values.
Secondary, info and warning are the blue palette's in every shipped palette. Every shipped
palette's primary reads as text, and its on-primary on it, at 4.5:1 on every surface of
smrt, material, studio and glass in both schemes (`primary-text-contrast.test.ts`). That
is a quality bar on what we ship; there is no runtime contrast restriction on custom palettes.

### Selecting a palette

```svelte
<script>
  import { ThemeProvider, getThemeContext } from '@happyvertical/smrt-ui/themes';
  import '@happyvertical/smrt-ui/themes/styles/all.css'; // includes palettes.css
</script>

<!-- the app's default; the user can still pick another -->
<ThemeProvider preset="smrt" palette="teal"><App /></ThemeProvider>
```

```ts
const theme = getThemeContext();
theme.setPalette('violet'); // the user's pick: persisted with preset and colour scheme
theme.clearPalette();       // forget the pick, back to the app default
theme.state.palette;        // effective id; state.palettePicked tells pick from default
```

- Selection is by id. The stored preferences object gains one field, `palette`, holding
  only the user's pick; the app default (the `palette` prop) is never stored.
- Stored preferences without a palette, an unknown stored id, an unknown `palette` prop and
  an unknown `setPalette` id all resolve to `blue`. An unknown stored id is not a pick.
- Picking `blue` explicitly is a pick: it beats a product accent.
- The effective palette is reflected as `data-palette="<id>"` on the provider element (and
  `<html>` for a root provider). It is absent for the unpicked default, so the default path
  emits nothing new. `data-palette-picked` is present when the effective palette is the
  user's own pick (see below).
- A nested provider inherits its parent's palette and pick state; its own pick wins over
  its parent's, and a parent's pick wins over the nested provider's `palette` prop default.
- Persistence with nested providers: a nested provider that persists under the same storage
  key as its parent shares the parent's stored record. It does not read the stored `palette`
  as its own pick (it inherits the parent's live, so a later parent `setPalette` reaches it)
  and it writes the parent's pick back, so saving its own preset or scheme never erases it.
  A pick made through such a nested provider's own setter lasts for the session only. A
  nested provider with a different `storageKey` has an independent record.
- `happyvertical` is a brand theme (`fixedPalette: true`) and ignores palettes entirely:
  nothing is stamped or generated for it. A custom theme can opt out the same way. The
  cookbook's brand-colour theme (`theme.custom.primary`) opts out too, so an explicit brand
  colour is never repainted; the document still keeps `theme.palette` for when it is cleared.
- `themeScript({ palette })` takes the app default and stamps the stored pick before first
  paint. Register custom palettes before calling it.

### Delivery: one generator, three paths

`generatePaletteVariables()` (role colours of one palette scheme) and
`generateThemePaletteVariables()` (as one theme renders them) are the only place palette
tokens are made. Static CSS, the JS provider and custom registered palettes all use them:

- **Static**: `themes/styles/palettes.css` (generated, included by `all.css`; import it
  next to a single preset stylesheet). Shipped palettes work with this alone, plus the
  `data-palette` attribute. The preset stylesheets are untouched, so an app that selects
  no palette renders byte-identically.
- **Runtime**: `generateThemeVariables(theme, isDark, { palette })`, used by the provider's
  inline path (custom themes, `inlineVariables`).
- **Custom palettes** (below): the provider emits their rules into `<head>` from
  `generatePaletteCSS()`, the same generator that wrote `palettes.css`.

Palettes set role-colour tokens only. The focus ring, `accent-color`, caret, selection,
scrollbar, state layers, hairlines and shadows are theme tokens built from
`var(--smrt-color-*)` or neutrals, so they follow the palette. The one baked hue was
glass's translucent containers (`rgba(<role hue>, 0.15|0.25)`): glass sets
`paletteContainerAlpha`, and the palette generator re-tints containers from the selected
palette through the same `tintRoleContainers()`, so glass stays frosted in every palette.
The `.smrt-scope-fill` utility mixed its gradient with a literal `#1d4ed8`; it now mixes
with `inverse-primary` in dark and with `primary` in light (identical for blue).

### Precedence

Lowest to highest:

1. **Preset default**: the preset's own colours (the blue palette).
2. **App default palette**: the `palette` prop / `themeScript({ palette })`.
3. **Product accent / `primaryColor`**: an explicit single-colour override by the app.
4. **The user's palette pick**: `setPalette()`, restored from stored preferences.

How the order is achieved without depending on stylesheet order:

| Layer | Mechanism | Specificity |
| --- | --- | --- |
| Preset | `[data-theme][data-color-scheme]` on `<html>` and on every provider element | (0,2,0) |
| App default palette | `:is(html, div)[data-palette][data-color-scheme]:where(<themes>)`; the type selector lifts it one step over the preset rule, including on a nested provider element that redeclares the preset's tokens | (0,2,1) |
| Product accent | app-shell's `[data-theme][data-color-scheme]:not([data-forced-colors])` rule | (0,3,0) |
| `primaryColor` | inline style on the provider element, dropped while a user pick is active | inline |
| User pick | `:is(html, div)[data-palette-picked][data-palette][data-color-scheme]:where(<themes>)` | (0,3,1) |

The default palette therefore beats the preset but not an accent stylesheet, and a pick
beats an accent stylesheet even before the accent's owner yields. `palette-precedence.test.ts`
pins the numbers; the ThemeProvider tests pin `primaryColor` (inline path and stylesheet path,
nested providers, a stored pick, clearing the pick).

Before hydration a stored pick is on `<html>` (stamped by `themeScript`) but the
server-rendered provider element does not know it yet, so it would repaint the unpicked
colours and an inline `primaryColor`. A second rule keyed on `html[data-palette-picked]`
covers the provider element until it mounts and stamps `data-palette-hydrated` on its root; its
primary family is `!important` for that window only, and the rule stops matching once the root
carries that attribute (so a `scope="local"` provider cannot be held by a stale `<html>` pick). There is no flash of the accent or of blue.

**The user-pick signal is `data-palette-picked`** (a boolean attribute) on the themed
element: `<html>` for a root provider, the wrapper for any provider. A product accent
stylesheet (app-shell's `packages/app-shell/src/lib/ui/accent.ts`) yields to a user pick
by adding `:not([data-palette-picked])` to each selector it emits:

```css
/* before */
[data-theme][data-color-scheme='light']:not([data-forced-colors]),
:root[data-color-scheme='light']:not([data-theme]) { ... }
/* after: the accent's own tokens (--smrt-color-primary, --smrt-app-shell-action, ...) stay unset while picked */
[data-theme][data-color-scheme='light']:not([data-forced-colors]):not([data-palette-picked]),
:root[data-color-scheme='light']:not([data-theme]):not([data-palette-picked]) { ... }
```

and likewise for its `:root[data-color-scheme] .smrt-tenant-nav` rule (use
`:root:not([data-palette-picked])[data-color-scheme='light'] .smrt-tenant-nav`). Until it does,
`--smrt-color-primary` and the rest of the palette already win by specificity, but the
accent's own `--smrt-app-shell-*` tokens would still colour what reads them.

### Custom palettes

```ts
import { createPalette, registerPalette } from '@happyvertical/smrt-ui/themes';

registerPalette(
  createPalette({
    id: 'forest', // lowercase letters, digits, hyphens
    name: 'Forest',
    light: { primary: '#14532d', onPrimary: '#ffffff' },
    dark: { primary: '#86efac', onPrimary: '#052e16' },
  }),
);
// <ThemeProvider palette="forest" />   or   setPalette('forest')
```

`createPalette()` starts every role you omit from `blue`, so the result is always complete.
Values are any plain CSS colour expression (`#hex`, `rgb()`, `hsl()`, `color-mix()`,
`var(--x)`); characters that could escape a stylesheet are rejected. A shipped id cannot be
re-registered. Register before the first render and before `themeScript()` runs: the script's id list is
fixed when it is generated, so a stored custom pick is ignored by a script generated before
the palette was registered (it still applies at hydration, when the provider restores it).
The palette's rules reach the page with the root provider, for every registered palette. `getPaletteOptions()` lists shipped then custom palettes for a picker.

## Forced colors

Windows High Contrast (`forced-colors: active`) replaces author colours with the user's
system palette. The theme layer and the components cooperate so nothing paints over it.

**Token level** (`styles/base.css`, mirrored by `FORCED_COLORS_TOKENS` in
`forced-colors.ts`). Under `@media (forced-colors: active)` and `[data-forced-colors]`
(stamped by `ThemeProvider` and `themeScript()` only while the media query matches; a test
can set it without emulation) the theme tokens below are redefined. Surface, text and
primary colours are not mapped: in forced-colors mode the browser already replaces them
with the system palette, so the map covers only what it cannot see through (shadows,
blur, translucent state layers, custom-property colours used outside colour properties):

| Token | Forced value |
| --- | --- |
| `--smrt-hairline-color` / `-strong-color` and the `--smrt-hairline*` shorthands | `CanvasText` |
| `--smrt-focus-ring-color` / `-width` / `-offset` | `Highlight` / `3px` / `2px` |
| `--smrt-inset-highlight`, `--smrt-elevation-0..5` | transparent shadows (never `none`: components compose `box-shadow` lists) |
| `--smrt-glass-blur` / `-saturation` | `0px` / `100%` |
| `--smrt-glass-surface(-strong)`, `--smrt-surface-overlay` | `Canvas` (scrim and glass edges also `CanvasText`) |
| `--smrt-state-hover/pressed/selected/focus/dragged` | `0` (a translucent fill cannot be seen) |
| `--smrt-accent-color`, selection, caret, scrollbar | `Highlight`, `HighlightText`, `CanvasText` |

These blocks are deliberately **unlayered**. Preset stylesheets declare their tokens
unlayered on `[data-theme][data-color-scheme]`, and an unlayered rule always beats a
layered one, so a layered override would never apply. The selectors out-rank the preset
block by one attribute. While forced, `ThemeProvider` also appends the same map to the
root inline style (after generated variables and `primaryColor`, before explicit
`overrides`), so runtime themes and `primaryColor` cannot win.

**Generic rules** (in `smrt.theme`, zero specificity, so a component rule always wins):
hover is a 1px `Highlight` outline instead of a state-layer fill, disabled controls use
`GrayText`, and elements that rely on the UA focus ring get the token ring.

**Components** add `@media (forced-colors: active)` rules only where colour alone carried
meaning, using system colours: `Canvas`, `CanvasText`, `Highlight`, `HighlightText`,
`GrayText` (and `LinkText` and friends for chart series). Switch, Toggle, Checkbox and
Radio fill their track, box or mark with `Highlight`; Tabs draw the `Highlight` indicator
only on the current tab; Chip, FilterChips, SegmentedControl, ToggleButton, IconToggle
and the selected DataTable row get a `Highlight` fill or outline; Badge and Alert keep
text and border without the tinted fill; Progress uses `Highlight`/`CanvasText`. The shell
(TenantNav, phone tab bar, dock toggles, account trigger, focus tools) keeps its selected
and open states, e.g. the tenant nav start bar becomes `Highlight` and the row is bold.
Component rules use the media query only (no attribute mirror); the attribute path exists
for the token layer.

**Exceptions to `forced-color-adjust: auto`**: none are needed today, because system
colour keywords survive the adjustment. A component that must show an author colour to be
understood (a colour picker or swatch) sets `forced-color-adjust: none` on that element
only and documents why. Chart series cycle system colours by slot and the legend always
carries label, value and share as text.

Verification: Chromium e2e with `page.emulateMedia({ forcedColors: 'active' })` in
`e2e/forced-colors.spec.ts` (smrt-ui), `packages/smrt-svelte/e2e/forced-colors.spec.ts`
(shell) and the playground host. Unit parity test: `src/themes/__tests__/forced-colors.test.ts`.

## Theme Switching

`ThemeThumbnail` renders a decorative miniature of a preset from the theme
tokens. Pass the candidate `preset` and the current resolved `colorScheme`
(`light` or `dark`). Import `themes/styles/all.css`, or the candidate preset
stylesheets and `palettes.css`. Load the candidate font stylesheets when
previewing presets with bundled fonts. The thumbnail inherits the
current palette through its local provider and keeps the preset's own colours
when the preset has a fixed palette. Its 8:5 frame includes the ground, sidebar,
selected navigation row, heading and body samples, card, field and primary
action. Pair it with a separate labelled choice control.

Use the context to switch themes programmatically:

```svelte
<script>
  import { getThemeContext, ThemeSwitcher } from '@happyvertical/smrt-ui/themes';
  
  const theme = getThemeContext();
  
  // Switch to glass theme
  function goGlass() {
    theme.setPreset('glass');
  }
  
  // Toggle dark mode
  function toggleDark() {
    theme.toggleColorScheme();
  }
</script>

<!-- Or use the built-in UI components -->
<ThemeSwitcher variant="segmented" />
<ColorSchemeToggle variant="buttons" />
```

## Theme Characteristics

### Material (Default)

Modern Google Material Design 3 with refined colors and typography.

- **Colors**: Shared role colours (blue primary), clean neutrals, OLED-friendly dark mode
- **Elevation**: Multi-layer shadows with good depth perception
- **Typography**: Google Sans / Roboto style metrics
- **Use for**: General purpose, Google ecosystem alignment

### Glass

Apple-inspired glass morphism with backdrop blur effects. Its role colours
(primary, secondary, tertiary, info, error, warning, success) come from the
shared set in `role-colors.ts`, not Apple system colours; only the container fills are Glass-specific
(translucent tints of the shared hues, 0.15 alpha light and 0.25 dark). Every preset's primary
is pinned to at least 4.5:1 as text on every surface by
`__tests__/primary-text-contrast.test.ts` (no allow-list).

- **Colors**: Translucent surfaces, shared role colours, layered depth
- **Effects**: Backdrop blur, saturation boost, frosted glass
- **Ground**: Primary and tertiary palette colours tint the ground. Dark Glass
  uses stronger, wider gradients so the backdrop shows through frosted panels.
- **Inputs**: Light Glass uses a translucent white fill. Dark Glass uses a
  recessed black fill with a softened control edge.
- **Typography**: SF Pro style metrics, tighter tracking
- **Use for**: Premium feel, iOS/macOS alignment, visual depth

**Glass Utility Classes:**

```html
<div class="smrt-glass">Default glass effect</div>
<div class="smrt-glass-thick">Thicker blur</div>
<div class="smrt-glass-thin">Subtle blur</div>
```

### Studio

Google AI Studio-inspired flat design with minimal aesthetics.

- **Colors**: Monochromatic base, vibrant accent colors
- **Elevation**: Minimal shadows, inset borders, clean lines
- **Typography**: Clean sans-serif, larger body text for readability
- **Use for**: Developer tools, content-heavy apps, minimal aesthetic

**Studio Utility Classes:**

```html
<div class="smrt-flat">Flat bordered surface</div>
<div class="smrt-flat-inset">Inset border effect</div>
<div class="smrt-flat-subtle">Subtle elevation</div>
```

### smrt

Dark-first "engineering instrument panel" theme adapted from happyvertical.com:
a blue signal accent (`#78afff` dark, `#1d4ed8` light) on near-black surfaces, hairline outlines,
deep low shadows, and a Space Grotesk / Inter / JetBrains Mono type stack.

- **Colors**: Near-black engineering surfaces, signal-blue primary, smrt-violet
  tertiary, cool slate neutrals
- **Elevation**: Deep, soft, low-spread drop shadows with a hairline inset
- **Typography**: Space Grotesk display (tight, negative tracking) over Inter body
- **Use for**: Developer tools, agent dashboards, technical/terminal aesthetics

**Fonts (optional, self-hosted):**

```svelte
<script>
  // Bundled woff2 — Space Grotesk / Inter / JetBrains Mono (SIL OFL). Omit to
  // fall back to system-ui / ui-monospace stacks.
  import '@happyvertical/smrt-ui/themes/styles/fonts.css';
</script>

<ThemeProvider preset="smrt" colorScheme="dark">
  <YourApp />
</ThemeProvider>
```

**smrt Flourish Utility Classes** (opt-in signature motifs):

```html
<section class="smrt-grid-bg">Faint engineering-grid background</section>
<div class="smrt-accent-wash">Soft accent radial wash</div>
<span class="smrt-livedot"></span> <!-- pulsing accent status dot -->
<span class="smrt-label">// SECTION</span> <!-- mono, uppercase, tracked -->
<div class="smrt-readout"><div class="smrt-readout-row">…</div></div>
<div class="smrt-terminal"><pre>$ smrt …</pre></div>
<div class="smrt-scope"><span class="smrt-scope-fill" style="width:42%"></span></div>
<span class="smrt-glow">accent drop glow</span>
```

### HappyVertical ("Day Shift")

The HappyVertical brand identity: a calm instrument panel. A warm-grey enamel
ground (`#E8EBE9` / `#14181B`) carries raised faceplate panels separated by
hairline bezels, graphite ink, and exactly one budgeted accent — a signal amber
(`#9C5300` / `#FFB454`) that doubles as the focus ring. The execution rule is
"calm is less for the brain to process, not theatre": no glow, no gradients,
and nothing animates unless it represents a state change.

- **Colors**: Enamel/faceplate surfaces, amber primary, instrument-blue
  tertiary, green reserved for status lamps
- **Elevation**: Flat with hairline bezels; minimal soft shadows above level 2
- **Typography**: Archivo 500/600 display over B612 body, B612 Mono for legends
- **Motion**: ~120ms state transitions on a single calm easing
- **Use for**: HappyVertical Work and any surface that should read as calm
  instrumentation rather than a marketing page

Both schemes are hand-authored (the dark scheme is not generated from the light
one), every text pairing clears WCAG AA, and structure plus the focus ring clear
3:1 non-text. **Green is never a text color here** — it is a status lamp,
marker, or container fill.

```svelte
<script>
  // Bundled woff2 — Archivo / B612 / B612 Mono (SIL OFL). Omit to fall back to
  // Helvetica / Verdana / ui-monospace stacks.
  import '@happyvertical/smrt-ui/themes/styles/happyvertical-fonts.css';
</script>

<ThemeProvider preset="happyvertical" colorScheme="system">
  <YourApp />
</ThemeProvider>
```

**Day Shift Utility Classes** (opt-in, deliberately few):

```html
<div class="hv-panel">Faceplate panel on a hairline bezel</div>
<div class="hv-legend">Channels</div> <!-- mono legend + hairline rule -->
<span class="hv-lamp"></span> <!-- green status lamp; also -idle / -attention -->
<a class="hv-quiet-link" href="/notes">Quiet link, amber on hover</a>
```

## Project Integration Patterns

### SvelteKit App

```svelte
<!-- src/routes/+layout.svelte -->
<script>
  import { ThemeProvider, ThemeSwitcher, ColorSchemeToggle } from '@happyvertical/smrt-ui/themes';
  import '@happyvertical/smrt-ui/themes/styles/all.css';
</script>

<ThemeProvider preset="glass" colorScheme="system" persist={true}>
  <header>
    <nav>
      <ThemeSwitcher variant="segmented" />
      <ColorSchemeToggle variant="buttons" />
    </nav>
  </header>
  
  <main>
    {@render children()}
  </main>
</ThemeProvider>
```

### SvelteKit with Server-Side Theme

```typescript
// src/routes/+layout.server.ts
export const load = async ({ cookies }) => {
  return {
    theme: {
      preset: cookies.get('theme-preset') || 'material',
      colorScheme: cookies.get('theme-mode') || 'system',
    }
  };
};
```

```svelte
<!-- src/routes/+layout.svelte -->
<script>
  import { ThemeProvider } from '@happyvertical/smrt-ui/themes';
  import '@happyvertical/smrt-ui/themes/styles/all.css';
  
  let { data, children } = $props();
</script>

<ThemeProvider 
  preset={data.theme.preset} 
  colorScheme={data.theme.colorScheme}
  persist={false}
>
  {@render children()}
</ThemeProvider>
```

### Vite/Vanilla JS Project

```javascript
// main.js
import '@happyvertical/smrt-ui/themes/styles/all.css';
import { generateThemeVariables, getTheme } from '@happyvertical/smrt-ui/themes';

// Apply theme
const theme = getTheme('studio');
const isDark = window.matchMedia('(prefers-color-scheme: dark)').matches;
const vars = generateThemeVariables(theme, isDark);

// Set CSS variables
Object.entries(vars).forEach(([key, value]) => {
  document.documentElement.style.setProperty(key, value);
});
```

### Tailwind CSS Integration

```javascript
// tailwind.config.js
module.exports = {
  theme: {
    extend: {
      colors: {
        primary: 'var(--smrt-color-primary)',
        secondary: 'var(--smrt-color-secondary)',
        surface: 'var(--smrt-color-surface)',
        background: 'var(--smrt-color-background)',
        // ... map other tokens
      },
      borderRadius: {
        sm: 'var(--smrt-radius-sm)',
        md: 'var(--smrt-radius-md)',
        lg: 'var(--smrt-radius-lg)',
      },
      boxShadow: {
        1: 'var(--smrt-elevation-1)',
        2: 'var(--smrt-elevation-2)',
        3: 'var(--smrt-elevation-3)',
      },
    },
  },
};
```

```html
<!-- Use with Tailwind -->
<button class="bg-primary text-on-primary rounded-md shadow-2">
  Click me
</button>
```

## CSS Custom Properties

All themes expose CSS custom properties:

```css
/* Colors */
--smrt-color-primary
--smrt-color-surface
--smrt-color-background
/* ... and 60+ more color tokens */

/* Typography */
--smrt-typography-body-large-size
--smrt-typography-body-large-line-height
--smrt-typography-body-large-weight
/* ... for all type scales */

/* Spacing */
--smrt-spacing-1  /* 0.25rem */
--smrt-spacing-2  /* 0.5rem */
/* ... 0-24 scale */

/* Border Radius */
--smrt-radius-md  /* 0.5rem */
--smrt-radius-lg  /* 0.75rem */
/* ... sm, md, lg, xl, full */

/* Elevation */
--smrt-elevation-1
--smrt-elevation-2
/* ... 0-5 scale */

/* Animation */
--smrt-duration-normal
--smrt-easing-standard
```

### One vocabulary: `--smrt-*` only

`--smrt-*` is the only token namespace. Component CSS consumes these tokens and
nothing else; the legacy `--color-*`, `--spacing-*`, `--radius-*`, `--md-sys-*`
families were removed (issue #3822). Three rules follow:

- **Consume a token, don't invent one.** Use `var(--smrt-color-primary)` etc. Hard
  colour or spacing literals belong in a theme, not a component.
- **A component-private variable is `--smrt-<component>-<name>`**, declared on the
  component root (for example `--smrt-toast-viewport-inset`). A parent or app may set
  it. It is not a theme token and should not be read from outside the component.
- **Overrides go through a theme or a documented hook**, never a `:global` rule or
  `!important`. Unlayered app CSS still wins over the component's own styles.

`packages/smrt-ui/src/styles/tokens.css` defines the theme-invariant baseline only
(spacing, radius, duration, touch targets). Colour and typography come from a theme.

The lint gate `scripts/check-smrt-token-vocabulary.mjs` runs in `pnpm lint` and fails
on any custom property outside `--smrt-*` in `packages/*/src`. The one-time rewrite
was `scripts/codemod-smrt-tokens.mjs`; it is idempotent, so re-run it after a rebase
instead of hand-merging renamed names.

### Premium baseline token vocabulary

Every preset and every `createTheme()` result defines all of these in both schemes
(sections of `Theme` in `types.ts`; defaults derived in `derive.ts`; emitted by
`generateThemeVariables`). Themes and presets define them; **components only consume
them**. Do not redeclare a theme token on a component root (CSS or `style:`): the
required-tokens scanner (`scripts/smrt-token-scan-lib.mjs`) treats any `--smrt-*` name
a component defines on its own root as component-private and drops it from the required
list repo-wide. A per-variant override uses a component-prefixed name that falls back to
the theme token, for example `background: color-mix(in srgb, currentColor
calc(var(--smrt-button-state-hover, var(--smrt-state-hover)) * 100%), transparent)`.

| Token | Meaning | Consumed by |
| --- | --- | --- |
| `--smrt-surface-ground` | Page ground | `body`/shell background |
| `--smrt-surface-panel` | Cards, sidebars, panels on the ground | `background` of Card, sidebars, header, footer |
| `--smrt-surface-control` | Input and control fill | `background` of Input, Select, Textarea, Button (outlined/tonal) |
| `--smrt-surface-raised` | Menus, popovers, dialogs above panels | `background` of overlays |
| `--smrt-surface-sunken` | Wells and recessed regions | `background` of tables headers, code, inset areas |
| `--smrt-surface-overlay` | Modal scrim | `background` of Modal/Drawer backdrops |
| `--smrt-hairline-color` / `-strong-color` | Quiet and strong edge colours | `border-color`, `outline-color`, dividers |
| `--smrt-hairline` / `--smrt-hairline-strong` | `1px solid` edge shorthands | `border`, `border-top` etc. on panels (quiet) and controls (strong) |
| `--smrt-inset-highlight` | Top inner light line (transparent shadow on light, never `none` in a shadow list) | `box-shadow` (layer with an elevation) on raised dark surfaces |
| `--smrt-state-{hover,pressed,selected,focus,dragged,disabled}` | Unitless state-layer opacities, 0 to 1 | Mix percentage of a state overlay (`calc(var(--smrt-state-hover) * 100%)`); `disabled` as `opacity` |
| `--smrt-shadow-color` | `rgb(r g b)` shadow base, per scheme | `box-shadow` colour: `rgb(from var(--smrt-shadow-color) r g b / 0.2)` |
| `--smrt-elevation-0..5` | Existing shadow scale | `box-shadow` |
| `--smrt-control-radius` / `-radius-small` | Control corner radii | `border-radius` of controls |
| `--smrt-control-height` / `-height-small` | Control heights | `min-height`/`block-size` of controls |
| `--smrt-control-weight` | Control label weight | `font-weight` of buttons and inputs |
| `--smrt-control-border` | Control edge shorthand (`var(--smrt-hairline-strong)`) | `border` of controls |
| `--smrt-control-target-min` | Density-driven minimum hit size (set by ThemeProvider `density`) | `min-height`/`min-width` of interactive controls |
| `--smrt-control-hit-size` | Hit area of small icon controls | `inline-size`/`block-size` of icon buttons |
| `--smrt-focus-ring-{color,width,offset}` | Focus indicator | `outline: var(--smrt-focus-ring-width) solid var(--smrt-focus-ring-color)`, `outline-offset` on `:focus-visible` |
| `--smrt-accent-color` | Native control accent | `accent-color` (checkbox, radio, range, date pickers) |
| `--smrt-selection-{background,color}` | Text selection | `::selection` |
| `--smrt-caret-color` | Text caret | `caret-color` |
| `--smrt-scrollbar-{thumb,track}` | Scrollbar colours | `scrollbar-color: thumb track` |
| `--smrt-glass-blur` / `-saturation` | Backdrop filter amounts (`0px`/`100%` outside Glass) | `backdrop-filter: blur(var(--smrt-glass-blur)) saturate(var(--smrt-glass-saturation))` |
| `--smrt-glass-surface` / `-surface-strong` | Translucent (Glass) or opaque surface fills; opacity is part of the colour | `background` of floating chrome and overlays |
| `--smrt-glass-border` | Glass edge colour | `border-color` of glass surfaces |
| `--smrt-duration-scheme` | Scheme crossfade duration | `transition-duration` when the colour scheme changes |
| `--smrt-font-feature-settings` | OpenType features (`"tnum" 1, "cv11" 1` on Inter presets) | `font-feature-settings` on the root and numeric cells |

#### Semantic info colour

`ColorPalette` carries an info family beside success, warning and error:
`--smrt-color-info`, `--smrt-color-on-info`, `--smrt-color-info-container` and
`--smrt-color-on-info-container`. Day Shift (happyvertical) defines it as its tertiary
family; **smrt, Material, Studio and Glass** share one steel blue
(`#2c6a96` light, `#6fa8d6` dark), distinct from the primary blue, the violet
tertiary and the amber warning. `createTheme()` follows a supplied `tertiary` unless `info` is also
given. Components that show information status (for example `Alert` `variant="info"`)
should consume these, not tertiary.

#### Shared role colours

`smrt`, `material`, `studio`, `glass` and `native` take the foundational role colours from
one module, `role-colors.ts` (`roleColors.light` / `roleColors.dark`): the
primary, secondary, tertiary, info, error, warning and success families (each
with on-colour, container and on-container) plus `inversePrimary`. Surfaces,
outlines, typography, elevation, glass effects, motion and state layers stay
per preset, so switching presets changes the character but not what "primary" or
"error" look like. `happyvertical` (Day Shift) is a brand theme and keeps its own
palette. `createTheme()` starts from its own generic defaults and is unaffected.
Change a shared role colour in `role-colors.ts`, then run
`pnpm --filter @happyvertical/smrt-ui generate:themes`.

#### Preset identities on the baseline

| Preset | Dark ladder (ground / panel / control / raised) | Depth | State layers (hover / pressed / selected) | Controls |
| --- | --- | --- | --- | --- |
| Material | `#121316` / `#1b1c20` / `#26282c` / `#34363a` (M3 tonal, no borders needed; control border is transparent) | contact + ambient; dark adds the inset highlight | .08 / .12 / .12 | radius md / sm, 2.75rem |
| Glass | `#0b0b0f` ground; panel 72% and popover 88% frosted glass, input a recessed 28% black well; blur 20px, saturation 180% | softest, widest ambient | .10 / .14 / .14 | radius lg / md, 2.75rem |
| Studio | `#131416` / `#131416` / `#1c1d20` / `#292a2d` (flat, crisp hairlines, panel equals ground) | elevation 1 is the hairline; tight shadows | .06 / .10 / .10 | radius 0.375rem / sm, 2.5rem |
| smrt | `#0b0c0e` / `#121417` / `#181b1f` / `#1d2126` (instrument dark, blue signal, steel-blue info) | elevation 1 is the hairline; calm two-layer shadows (no far-spread) | .10 / .16 / .14 | radius sm, 2.5rem |
| Day Shift | enamel ground, faceplate panel, control a hair lighter, raised = faceplate; hairlines are the bezel | elevation 1 is the bezel hairline; minimal | .06 / .10 / .10 | radius md (6px) / sm, 2.5rem |

Elevation 2 to 5 are two-layer shadows built with `shadow()` in `shared.ts`: a contact
layer (`0 1px 2px`) plus an ambient layer (`0 Npx Mpx` with negative spread), both
`color-mix`ed from `--smrt-shadow-color`. Dark schemes prepend
`var(--smrt-inset-highlight)`. Weight is 500 on every preset. Native chrome follows the
baseline: accent and caret are primary, selection is the primary container, and the
scrollbar thumb is the strong hairline over a transparent track.

`--smrt-glass-border-opacity` and `--smrt-glass-background-opacity` are deprecated: still emitted (from `GlassEffects.borderOpacity`/`backgroundOpacity`, `1` when unset) for one release and removed in the next minor; the former
tokens, and the ThemeProvider-local `--smrt-glass-surface`/`--smrt-glass-border`,
were folded into the glass surface colours above.

### Typography

`themes/styles/base.css` (import once at the app entry) maps headings to type roles
inside `@layer smrt.structure`, scoped under `body` and `.smrt-theme-provider__root`, so presets'
display faces reach plain markup. Hosts restyle with unlayered CSS.

| Element | Role |
| --- | --- |
| `h1` | `display-small` |
| `h2` | `headline-large` |
| `h3` | `headline-medium` |
| `h4` | `headline-small` |
| `h5` | `title-large` |
| `h6` | `title-medium` |

Each heading takes `font-family`, `font-size`, `line-height`, `font-weight` and
`letter-spacing` from the role's typography tokens (for example `--smrt-typography-headline-large-size`), and a `margin-block` from
`--smrt-spacing-*` (first children lose the top margin). Utilities
`.smrt-{display,headline,title,body,label}-{large,medium,small}` apply the same five
properties to any element.

Tabular figures: the root sets `font-feature-settings: var(--smrt-font-feature-settings)`,
and `table`, `time`, `[data-smrt-component="DataTable"]`, `[data-smrt-component="Badge"]`
and `.smrt-tabular` set `font-variant-numeric: tabular-nums`.

Preset rhythm: display tracking tightens with size (about -0.02em at display, -0.01em at
headline, 0 at title), labels weigh 500 (Day Shift keeps its documented bold B612 labels),
body is 400, and display plus headline roles use the preset's display face where it has one
(smrt: Space Grotesk; Day Shift: its documented stack).

## Advanced Usage

### Build-Time Theming

For SSR or static sites, import CSS directly and set data attributes:

```html
<html data-theme="material" data-color-scheme="light">
```

### Custom Theme Overrides

```svelte
<ThemeProvider
  preset="material"
  overrides={{
    '--smrt-color-primary': '#ff5722',
    '--smrt-radius-md': '1rem'
  }}
>
  <YourApp />
</ThemeProvider>
```

### Programmatic Configuration

```svelte
<script>
  import { getThemeContext } from '@happyvertical/smrt-ui/themes';
  
  const theme = getThemeContext();
  
  // Update multiple settings at once
  theme.updateConfig({
    preset: 'studio',
    colorScheme: 'dark',
    borderRadius: 'lg'
  });
</script>
```

### Access Theme State

```svelte
<script>
  import { getThemeContext } from '@happyvertical/smrt-ui/themes';
  
  const theme = getThemeContext();
  
  // Reactive state
  $: currentPreset = theme.state.preset;
  $: isDark = theme.state.isDark;
  $: themeConfig = theme.state.config;
</script>

<p>Current theme: {currentPreset}</p>
<p>Dark mode: {isDark ? 'On' : 'Off'}</p>
```

## Migration from Legacy Theme

The legacy theme system (`@happyvertical/smrt-ui/theme`) is still available but deprecated. To migrate:

1. Import from `@happyvertical/smrt-ui/themes` instead
2. Wrap app with new `<ThemeProvider>` from themes
3. Import theme CSS files
4. Update any theme context usage to new API

```diff
- import { ThemeProvider } from '@happyvertical/smrt-ui/theme';
+ import { ThemeProvider } from '@happyvertical/smrt-ui/themes';
+ import '@happyvertical/smrt-ui/themes/styles/all.css';
```

## Troubleshooting

### CSS variables not applying

Make sure you've imported the CSS files:

```typescript
// In your main entry file (+layout.svelte, main.ts, etc.)
import '@happyvertical/smrt-ui/themes/styles/all.css';
// or specific theme
import '@happyvertical/smrt-ui/themes/styles/material.css';
```

### Theme flashes on load (FOUC)

For SSR apps, set the theme on the server and inline critical CSS:

```svelte
<!-- +layout.svelte -->
<svelte:head>
  {@html `<style>
    :root {
      --smrt-color-background: ${data.theme.isDark ? '#0e0e0e' : '#ffffff'};
      /* ... other critical vars */
    }
  </style>`}
</svelte:head>
```

### Glass theme not showing blur

The glass theme requires `backdrop-filter` support. For browsers that don't support it, the theme gracefully degrades to solid colors. To check support:

```css
@supports not (backdrop-filter: blur(20px)) {
  .glass-card {
    background: rgba(255, 255, 255, 0.95) !important;
  }
}
```

### TypeScript errors with CSS imports

If you get TypeScript errors importing CSS files, add a type declaration:

```typescript
// src/app.d.ts or types/css.d.ts
declare module '*.css' {
  const content: string;
  export default content;
}
```

### Customizing a theme

You can extend any theme by overriding CSS variables after import:

```css
/* In your global CSS, AFTER theme import */
@import '@happyvertical/smrt-ui/themes/styles/material.css';

[data-theme="material"] {
  --smrt-color-primary: #your-brand-color;
  --smrt-radius-md: 0.75rem;
}
```

## Browser Support

- **Material & Studio**: All modern browsers (Chrome 80+, Firefox 75+, Safari 13+, Edge 80+)
- **Glass**: Requires browsers with `backdrop-filter` support
  - Chrome 76+
  - Firefox 103+
  - Safari 9+
  - Edge 79+

## Contributing

Contributions are welcome! Please read the [Contributing Guide](../../CONTRIBUTING.md) for details.

## License

MIT

## Native desktop preset

The `native` preset uses system UI and monospace fonts, shared role colours,
small radii, hairline boundaries and restrained shadows without blur. It is
available in the preset registry, gallery and cookbook `set_theme` command;
light/dark scheme and palettes remain independent choices.

Each preset exposes `fontStylesheet`: a filename beneath `themes/styles`,
or `null` when it needs no web fonts. Native, Glass, Studio and Material need
none; smrt uses `fonts.css`, HappyVertical `happyvertical-fonts.css`.
Hosts should load only the resolved preset's stylesheet (including stored user
preferences). An absent option on a custom preset preserves the host's policy.

Native enables the neutral `systemAccent` preset option. Its primary pair resolves
`--smrt-os-accent` / `--smrt-os-accent-text` first, then `AccentColor` /
`AccentColorText` when supported, then the concrete shared blue pair. Only this
OS-dependent delivery pair is exempt from static contrast measurement; the preset's
concrete fallback pair and every other role still pass the normal contrast tests.
Applications supplying native OS accents must supply a readable foreground too.

The generator writes CSS-only `--smrt-system-accent[-text]` fallback aliases for
every preset. An explicit app palette (including blue), a product accent, and a
user palette pick retain their existing precedence above the native preset.

## Compact desktop density

`density="compact"` is opt-in for every preset. At the default root font size,
body text and default Button, Input and Select text are 14px. On desktop with
a fine pointer, those controls are at least 32px, standard table rows are at
least 36px, and shell navigation items are at least 28px. Card padding scales
to 75% of the selected size. Shell header, rail and sidebar defaults are
2.75rem, 3.25rem and 14rem respectively.

Default Button, Input and Select share the same size and line-height tokens in
every density. SegmentedControl options also inherit the default control height.
Coarse pointers get a 44px minimum for Button, Input, Select and SegmentedControl
options in comfortable and compact density, and for shell navigation items in
compact density. The touch density keeps the 48px target, and Input and Select
keep their mobile font-size floor. Virtualized tables size rows and scroll
spacers from the caller's `virtualization.rowHeight`.

Static delivery selects the generated rule when `data-theme` and
`data-density="compact"` are on the same element. Set `density` on the
ThemeProvider to update the wrapper and, for document scope, `<html>` as well.
Inline consumers pass `density` to `generateThemeVariables`, or apply
`generateDensityVariables` after the preset variables. Cookbook documents and
`set_theme` accept compact independently of preset, scheme and palette.

Custom presets can declare the same option through
`createTheme({ ..., fontStylesheet: null })`; leaving it absent preserves the
host's existing custom-theme loading policy.

Native's strong control hairline uses the outline role, measured at 3:1 or
better against its control fill; quiet panel/divider hairlines remain subdued.

The generated styles declare `--smrt-os-accent[-text]: initial` only on
`:root`. Their guaranteed-invalid initial values activate the fallback chain;
the bridge's inline HTML values override them and inherit into local providers.
