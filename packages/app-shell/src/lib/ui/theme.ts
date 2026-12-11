import {
  availablePresets,
  isValidPalette,
  isValidPreset,
  type PaletteId,
  type ThemePreset,
} from '@happyvertical/smrt-ui/themes/presets';

// The shell's look: a registered theme preset plus a colour
// scheme. A product picks the default preset with `SMRT_APP_SHELL_THEME_PRESET` (legacy `SMRT_APP_SHELL_THEME` also works)
// (smrt-desktop sets it from `theme` in smrt-desktop.json); the owner's saved
// choice (the welcome step, Settings > Appearance) wins over it. The colour
// scheme defaults to following the computer. Pure functions: the server
// renders the result into the first HTML so there is no flash of another look.

export const THEME_PRESETS = availablePresets;
export type { ThemePreset };

export const COLOR_SCHEMES = ['system', 'light', 'dark'] as const;
export type ColorScheme = (typeof COLOR_SCHEMES)[number];

/** The preset when neither the product nor the owner chose one. */
export const FALLBACK_THEME: ThemePreset = 'smrt';

export function isThemePreset(value: unknown): value is ThemePreset {
  return typeof value === 'string' && isValidPreset(value);
}

export function isColorScheme(value: unknown): value is ColorScheme {
  return (COLOR_SCHEMES as readonly unknown[]).includes(value);
}

export interface HostEnv {
  readonly [name: string]: string | undefined;
}

/**
 * The product's default preset from `SMRT_APP_SHELL_THEME_PRESET` (legacy `SMRT_APP_SHELL_THEME` also works). Unset is the
 * `smrt` preset; an unknown name is the `smrt` preset too, with a warning.
 */
export function productTheme(
  env: HostEnv = typeof process === 'undefined' ? {} : process.env,
  warn: (message: string) => void = (message) => {
    if (typeof process !== 'undefined') process.stderr.write(`${message}\n`);
  },
): ThemePreset {
  const raw = (
    env.SMRT_APP_SHELL_THEME_PRESET ?? env.SMRT_APP_SHELL_THEME
  )?.trim();
  if (!raw) return FALLBACK_THEME;
  const name = raw.toLowerCase();
  if (isThemePreset(name)) return name;
  warn(
    `SMRT_APP_SHELL_THEME_PRESET "${raw}" is not a theme preset (${THEME_PRESETS.join(', ')}); using "${FALLBACK_THEME}".`,
  );
  return FALLBACK_THEME;
}

export interface Appearance {
  preset: ThemePreset;
  colorScheme: ColorScheme;
  /** The owner has chosen (saved): their choice replaces what the browser remembers. */
  saved: boolean;
  /** Product default palette; a persisted user pick wins. */
  palette?: PaletteId;
  /** Desktop host-only cookie name, scoped by the product data directory. */
  cookieName?: string;
}

/** The look to render: the owner's saved choice over the product default. */
export function resolveAppearance(
  saved: { theme?: unknown; colorScheme?: unknown } | null | undefined,
  env: HostEnv = typeof process === 'undefined' ? {} : process.env,
  warn: (message: string) => void = (message) => {
    if (typeof process !== 'undefined') process.stderr.write(`${message}\n`);
  },
): Appearance {
  const preset = isThemePreset(saved?.theme) ? saved.theme : undefined;
  const colorScheme = isColorScheme(saved?.colorScheme)
    ? saved.colorScheme
    : undefined;
  const productScheme = env.SMRT_APP_SHELL_THEME_SCHEME?.trim();
  const palette = env.SMRT_APP_SHELL_THEME_PALETTE?.trim();
  if (productScheme && !isColorScheme(productScheme))
    warn(
      `Unknown SMRT_APP_SHELL_THEME_SCHEME "${productScheme}"; using system.`,
    );
  if (palette && !isValidPalette(palette))
    warn(`Unknown SMRT_APP_SHELL_THEME_PALETTE "${palette}"; ignoring.`);
  const defaultPreset = productTheme(env, warn);
  return {
    ...(palette && isValidPalette(palette) ? { palette } : {}),
    preset: preset ?? defaultPreset,
    colorScheme:
      colorScheme ?? (isColorScheme(productScheme) ? productScheme : 'system'),
    saved: preset !== undefined || colorScheme !== undefined,
  };
}

/**
 * The inline script that runs before first paint. The theme provider reads
 * the browser's remembered choice (`smrt-theme`), so the server's look is
 * written there first: always when the owner has saved one, otherwise only
 * where the browser remembers none (the product default). The values are
 * validated names, never free text.
 */
export function appearanceScript(appearance: Appearance): string {
  const preset = isThemePreset(appearance.preset)
    ? appearance.preset
    : FALLBACK_THEME;
  // Registered custom ids are not limited to the shipped identifier alphabet.
  // Encode for an inline script as well as for a JavaScript string literal.
  const presetLiteral = JSON.stringify(preset)
    .replace(/</g, '\\u003c')
    .replace(/\u2028/g, '\\u2028')
    .replace(/\u2029/g, '\\u2029');
  const scheme = isColorScheme(appearance.colorScheme)
    ? appearance.colorScheme
    : 'system';
  const cookieName = appearance.cookieName?.match(
    /^smrt-theme-[a-f0-9]{16}$/,
  )?.[0];
  const cookieSetup = cookieName
    ? `document.documentElement.setAttribute('data-smrt-theme-cookie','${cookieName}');`
    : '';
  const cookieRead = cookieName
    ? `try{var p='${cookieName}=',v=document.cookie.split(';').map(function(x){return x.trim()}).find(function(x){return x.indexOf(p)===0});if(v){var d=JSON.parse(decodeURIComponent(v.slice(p.length)));if(d&&typeof d==='object'&&!Array.isArray(d))c=d}}catch(e){}`
    : '';
  const cookieWrite = cookieName
    ? `document.cookie='${cookieName}='+encodeURIComponent(JSON.stringify(c))+'; Path=/; Max-Age=31536000; SameSite=Lax';`
    : '';
  return `(function(){${cookieSetup}try{var k='smrt-theme',c;try{c=JSON.parse(localStorage.getItem(k)||'null')}catch(e){};if(!c||typeof c!=='object')c={};${cookieRead}var f=${appearance.saved ? 'true' : 'false'};if(f||typeof c.preset!=='string')c.preset=${presetLiteral};if(f||typeof c.colorScheme!=='string')c.colorScheme='${scheme}';${cookieWrite}localStorage.setItem(k,JSON.stringify(c))}catch(e){}})();`;
}
