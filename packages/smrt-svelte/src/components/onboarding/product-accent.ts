// The product accent colour: ONE colour (plus an optional dark-mode variant) a
// product sets through config (`SMRT_APP_SHELL_ACCENT`, `SMRT_APP_SHELL_ACCENT_DARK`;
// smrt-desktop sets them from `accent` / `accentDark` in smrt-desktop.json).
//
// It is a restrained accent, not a theme: primary buttons, links, focus rings,
// the selected navigation item and the attention count. Backgrounds, surfaces,
// text and borders stay on the shell's neutral palette. A value that cannot
// meet WCAG AA text contrast on the shell's surfaces in its mode is not used:
// light mode then keeps the shell default, dark mode derives a lighter shade of
// the same hue. Pure functions; no DOM, so the server renders the CSS.

type Rgb = readonly [number, number, number];

/** Surfaces the accent is used on as text, per mode (smrt preset: the lowest and highest ones). */
const LIGHT_SURFACES: readonly Rgb[] = [
  [255, 255, 255],
  [237, 239, 242],
];
const DARK_SURFACES: readonly Rgb[] = [
  [18, 20, 23],
  [31, 36, 43],
];
const LIGHT_BASE: Rgb = [255, 255, 255];
const DARK_BASE: Rgb = [18, 20, 23];
const WHITE: Rgb = [255, 255, 255];
const NEAR_BLACK: Rgb = [16, 18, 20];
/** WCAG AA for normal text. */
const MIN_CONTRAST = 4.5;

export interface HostEnv {
  readonly [name: string]: string | undefined;
}

/** `#rgb` or `#rrggbb` to channels, or null. */
export function parseHexColor(value: unknown): Rgb | null {
  if (typeof value !== 'string') return null;
  const m = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(value.trim());
  if (!m) return null;
  const hex =
    m[1].length === 3
      ? [...m[1]].map((c) => c + c).join('')
      : m[1].toLowerCase();
  return [
    Number.parseInt(hex.slice(0, 2), 16),
    Number.parseInt(hex.slice(2, 4), 16),
    Number.parseInt(hex.slice(4, 6), 16),
  ];
}

function toHex(rgb: Rgb): string {
  return `#${rgb.map((c) => Math.round(c).toString(16).padStart(2, '0')).join('')}`;
}

function luminance([r, g, b]: Rgb): number {
  const lin = (c: number) => {
    const s = c / 255;
    return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
}

/** WCAG contrast ratio, 1 to 21. */
export function contrastRatio(a: Rgb, b: Rgb): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

function mix(from: Rgb, to: Rgb, amount: number): Rgb {
  return [
    from[0] + (to[0] - from[0]) * amount,
    from[1] + (to[1] - from[1]) * amount,
    from[2] + (to[2] - from[2]) * amount,
  ];
}

const passesOn = (color: Rgb, surfaces: readonly Rgb[]) =>
  surfaces.every((s) => contrastRatio(color, s) >= MIN_CONTRAST);

/** Move `color` toward `toward` in 2% steps until it reads on every surface. */
function until(color: Rgb, toward: Rgb, surfaces: readonly Rgb[]): Rgb {
  for (let step = 0; step <= 50; step++) {
    const candidate = mix(color, toward, step / 50);
    if (passesOn(candidate, surfaces)) return candidate;
  }
  return toward;
}

export interface AccentTokens {
  primary: string;
  onPrimary: string;
  container: string;
  onContainer: string;
}

function tokens(
  accent: Rgb,
  base: Rgb,
  surfaces: readonly Rgb[],
): AccentTokens {
  const onPrimary =
    contrastRatio(accent, WHITE) >= contrastRatio(accent, NEAR_BLACK)
      ? WHITE
      : NEAR_BLACK;
  // The selected-item fill is the accent faintly over the neutral surface; its
  // text is the accent pushed toward the readable end until it passes on it.
  const container = mix(base, accent, base === LIGHT_BASE ? 0.12 : 0.22);
  const readable = base === LIGHT_BASE ? NEAR_BLACK : WHITE;
  return {
    primary: toHex(accent),
    onPrimary: toHex(onPrimary),
    container: toHex(container),
    onContainer: toHex(until(accent, readable, [...surfaces, container])),
  };
}

export interface ProductAccent {
  light: AccentTokens | null;
  dark: AccentTokens | null;
}

/**
 * The tokens for a product accent. Light mode needs the accent itself to read
 * as text on the light surfaces, else there is none (the shell default stays).
 * Dark mode uses the product's dark colour when it reads on the dark surfaces,
 * else a lighter shade of the light (or dark) colour that does.
 */
export function productAccent(light: unknown, dark?: unknown): ProductAccent {
  const lightRgb = parseHexColor(light);
  const darkRgb = parseHexColor(dark);
  const lightOk = lightRgb && passesOn(lightRgb, LIGHT_SURFACES);
  const seed = darkRgb ?? lightRgb;
  if (!seed) return { light: null, dark: null };
  const darkUse = passesOn(seed, DARK_SURFACES)
    ? seed
    : until(seed, WHITE, DARK_SURFACES);
  return {
    light: lightOk ? tokens(lightRgb, LIGHT_BASE, LIGHT_SURFACES) : null,
    dark: tokens(darkUse, DARK_BASE, DARK_SURFACES),
  };
}

const declarations = (t: AccentTokens) =>
  Object.entries({
    '--smrt-color-primary': t.primary,
    '--smrt-color-on-primary': t.onPrimary,
    // The shell's button shade (ui.css) follows the accent in both modes.
    '--smrt-app-shell-action': t.primary,
    // The accent's selected-item fill and its text. Only the navigation (below)
    // and Help's chapter list read them.
    '--smrt-app-shell-accent-container': t.container,
    '--smrt-app-shell-on-accent-container': t.onContainer,
    // Everything else that reads the container pair (chat bubbles, chips,
    // pills, labels) stays on the neutral palette: no tinted panels.
    '--smrt-color-primary-container':
      'var(--smrt-color-surface-container-high)',
    '--smrt-color-on-primary-container': 'var(--smrt-color-on-surface)',
  })
    .map(([name, value]) => `${name}:${value}`)
    .join(';');

// TenantNav selected rows consume the secondary pair; keep this override
// scoped to navigation so other secondary containers retain the preset.
const selected =
  '--smrt-color-secondary-container:var(--smrt-app-shell-accent-container);--smrt-color-on-secondary-container:var(--smrt-app-shell-on-accent-container)';

/**
 * The CSS for the host's accent, or '' when none is set or usable. Only
 * validated hex values reach the output. The tokens are set on every element
 * the preset's own `[data-theme][data-color-scheme]` rules match (the document
 * root and the ThemeProvider's element, which redeclares them for everything
 * inside it), with one more attribute-weight selector so they win whatever the
 * stylesheet order; forced colours keep the system palette, and so does a
 * user's palette pick (the product accent is the default, not an override). The primary colour (buttons,
 * links, focus ring, caret) follows the accent; the selected navigation item
 * alone gets the accent's faint fill; every other container stays neutral.
 */
export function accentCss(env: HostEnv = readEnv()): string {
  const { light, dark } = productAccent(
    env.SMRT_APP_SHELL_ACCENT,
    env.SMRT_APP_SHELL_ACCENT_DARK,
  );
  const rules: string[] = [];
  for (const [scheme, tokens] of [
    ['light', light],
    ['dark', dark],
  ] as const) {
    if (!tokens) continue;
    // A user's own palette pick (`data-palette-picked`, stamped by the theme
    // script and the provider) outranks the product accent: every rule here
    // steps aside for it, so the palette's colours apply untouched.
    const themed = `[data-theme][data-color-scheme='${scheme}']:not([data-forced-colors]):not([data-palette-picked])`;
    rules.push(
      `${themed},:root[data-color-scheme='${scheme}']:not([data-theme]):not([data-forced-colors]):not([data-palette-picked]){${declarations(tokens)}}`,
      `:root[data-color-scheme='${scheme}']:not([data-forced-colors]):not([data-palette-picked]) .smrt-tenant-nav{${selected}}`,
    );
  }
  return rules.join('\n');
}

/** The accent as the colour row draws it; a mode without one is null. */
export interface AccentSwatch {
  light: string | null;
  dark: string | null;
}

/**
 * The product accent's primary colour in each mode (what the buttons use), or
 * null when no usable accent is set. The colour row shows it as "Default".
 */
export function accentSwatch(env: HostEnv = readEnv()): AccentSwatch | null {
  const { light, dark } = productAccent(
    env.SMRT_APP_SHELL_ACCENT,
    env.SMRT_APP_SHELL_ACCENT_DARK,
  );
  if (!light && !dark) return null;
  return { light: light?.primary ?? null, dark: dark?.primary ?? null };
}

/** The `<style>` element for `css` (from {@link accentCss}), or '' for none. */
export function accentStyleTag(css: string | undefined): string {
  return css ? `<style>${css}</style>` : '';
}

function readEnv(): HostEnv {
  return typeof process === 'undefined' ? {} : process.env;
}
