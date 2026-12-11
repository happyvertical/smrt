// The shell's look: one of the five built-in theme presets plus a colour
// scheme. A product picks the default preset with `SMRT_APP_SHELL_THEME`
// (smrt-desktop sets it from `theme` in smrt-desktop.json); the owner's saved
// choice (the welcome step, Settings > Appearance) wins over it. The colour
// scheme defaults to following the computer. Pure functions: the server
// renders the result into the first HTML so there is no flash of another look.

export const THEME_PRESETS = [
  'smrt',
  'material',
  'studio',
  'glass',
  'happyvertical',
] as const;
export type ThemePreset = (typeof THEME_PRESETS)[number];

export const COLOR_SCHEMES = ['system', 'light', 'dark'] as const;
export type ColorScheme = (typeof COLOR_SCHEMES)[number];

/** The preset when neither the product nor the owner chose one. */
export const FALLBACK_THEME: ThemePreset = 'smrt';

export function isThemePreset(value: unknown): value is ThemePreset {
  return (THEME_PRESETS as readonly unknown[]).includes(value);
}

export function isColorScheme(value: unknown): value is ColorScheme {
  return (COLOR_SCHEMES as readonly unknown[]).includes(value);
}

export interface HostEnv {
  readonly [name: string]: string | undefined;
}

/**
 * The product's default preset from `SMRT_APP_SHELL_THEME`. Unset is the
 * `smrt` preset; an unknown name is the `smrt` preset too, with a warning.
 */
export function productTheme(
  env: HostEnv = typeof process === 'undefined' ? {} : process.env,
  warn: (message: string) => void = (message) => {
    if (typeof process !== 'undefined') process.stderr.write(`${message}\n`);
  },
): ThemePreset {
  const raw = env.SMRT_APP_SHELL_THEME?.trim();
  if (!raw) return FALLBACK_THEME;
  const name = raw.toLowerCase();
  if (isThemePreset(name)) return name;
  warn(
    `SMRT_APP_SHELL_THEME "${raw}" is not a theme preset (${THEME_PRESETS.join(', ')}); using "${FALLBACK_THEME}".`,
  );
  return FALLBACK_THEME;
}

export interface Appearance {
  preset: ThemePreset;
  colorScheme: ColorScheme;
  /** The owner has chosen (saved): their choice replaces what the browser remembers. */
  saved: boolean;
  /** Desktop host-only cookie name, scoped by the product data directory. */
  cookieName?: string;
}

/** The look to render: the owner's saved choice over the product default. */
export function resolveAppearance(
  saved: { theme?: unknown; colorScheme?: unknown } | null | undefined,
  env?: HostEnv,
  warn?: (message: string) => void,
): Appearance {
  const preset = isThemePreset(saved?.theme) ? saved.theme : undefined;
  const colorScheme = isColorScheme(saved?.colorScheme)
    ? saved.colorScheme
    : undefined;
  return {
    preset: preset ?? productTheme(env, warn),
    colorScheme: colorScheme ?? 'system',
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
  return `(function(){${cookieSetup}try{var k='smrt-theme',c;try{c=JSON.parse(localStorage.getItem(k)||'null')}catch(e){};if(!c||typeof c!=='object')c={};${cookieRead}var f=${appearance.saved ? 'true' : 'false'};if(f||typeof c.preset!=='string')c.preset='${preset}';if(f||typeof c.colorScheme!=='string')c.colorScheme='${scheme}';${cookieWrite}localStorage.setItem(k,JSON.stringify(c))}catch(e){}})();`;
}
