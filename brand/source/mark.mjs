// The smrt mark, lockup, icon tile, avatar and share card as SVG strings.
// Geometry is the owner's picks on smrt#6102: logo-E, icon-A, avatar-C, og-C.
import { readFileSync } from 'node:fs';

const read = (name) => JSON.parse(readFileSync(new URL(name, import.meta.url), 'utf8'));
const outlines = read('./outlines.json');
export const tokens = read('../tokens.json');

export const CREAM = tokens.dark.heading;
const { outer, inner, glasses } = tokens.flame;

const OUTER =
  'M64 5c-3 18-15 26-13 43-9-5-13-13-13-22C20 43 15 62 22 82c7 22 23 37 42 41 22-4 39-21 43-43 3-17-3-32-18-45 2 11 0 18-6 25C84 36 75 19 64 5Z';
const INNER =
  'M64 45c-2 15-14 22-13 38-5-4-8-9-9-15-7 10-8 20-4 30 5 12 14 20 26 23 13-3 23-12 27-25 3-11 0-20-8-29 0 7-2 12-6 16 1-16-5-27-13-38Z';

/** The glasses; `grow` widens every stroke, for an outline drawn underneath. */
const frames = (stroke, { grow = 0 } = {}) =>
  `<g fill="none" stroke="${stroke}" stroke-linecap="round" stroke-linejoin="round">` +
  `<path stroke-width="${8 + grow}" d="M7 63c12-4 27-5 43-1M78 62c16-4 31-3 43 1"/>` +
  `<rect x="12" y="58" width="46" height="35" rx="13" stroke-width="${8 + grow}"/>` +
  `<rect x="70" y="58" width="46" height="35" rx="13" stroke-width="${8 + grow}"/>` +
  `<path stroke-width="${7 + grow}" d="M57 66c5-4 9-4 14 0"/></g>`;

const flame = `<path fill="${outer}" d="${OUTER}"/><path fill="${inner}" d="${INNER}"/>`;

/** How the glasses are drawn on dark grounds. Light grounds always use `plain`. */
export const GLASSES = {
  plain: () => flame + frames(glasses),
  // A cream line around the black glasses.
  outline: () => flame + frames(CREAM, { grow: 5 }) + frames(glasses),
  // Cream glasses throughout.
  cream: () => flame + frames(CREAM),
};

/** The mark in its 128 unit box. */
export const mark = (scheme, { dark }) => GLASSES[scheme === 'dark' ? dark : 'plain']();

/** One colour: a solid flame, with a gap that keeps the glasses clear of it. */
export const monoMark = (color) =>
  `<defs><mask id="cut" maskUnits="userSpaceOnUse" x="0" y="0" width="128" height="128"><path fill="#fff" d="${OUTER}"/>${frames('#000', { grow: 5 })}</mask></defs>` +
  `<path fill="${color}" mask="url(#cut)" d="${OUTER}"/>${frames(color)}`;

/** Outlined text with its baseline origin at x, y. */
export const words = (key, { x, y, size, fill, anchor = 'start' }) => {
  const { d, advance } = outlines[key];
  const left = anchor === 'middle' ? x - (advance * size) / 2000 : x;
  return `<path fill="${fill}" transform="translate(${left.toFixed(2)} ${y}) scale(${size / 1000})" d="${d}"/>`;
};

const escape = (text) => text.replace(/[&<>"]/g, (char) => `&#${char.charCodeAt(0)};`);

export const svg = (w, h, body, label = 'smrt') =>
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${w} ${h}" width="${w}" height="${h}" role="img" aria-label="${escape(label)}"><title>${escape(label)}</title>${body}</svg>\n`;

export const LOCKUP = { width: 484, height: 150 };

/** Flame and wordmark, cropped to the art. */
export const lockup = (art, ink) =>
  `<g transform="scale(1.171875)">${art}</g>${words('wordmark', { x: 162, y: 120, size: 147, fill: ink })}`;

/** `rgba()` over an opaque hex, as hex. */
export function over(rgba, hex) {
  const [r, g, b, a] = rgba.match(/[\d.]+/g).map(Number);
  const base = [1, 3, 5].map((i) => Number.parseInt(hex.slice(i, i + 2), 16));
  const mixed = [r, g, b].map((c, i) => Math.round(c * a + base[i] * (1 - a)));
  return `#${mixed.map((c) => c.toString(16).padStart(2, '0')).join('')}`;
}

export const tileColors = (scheme) => {
  const t = tokens[scheme];
  const fill = over(t['btn-fill'], t.surface);
  return { fill, border: over(t['btn-border'], fill) };
};

/** Icon tile in a 100 unit box. `bleed` drops the corners and border. */
export const tile = (scheme, { dark, bleed = false, flameScale = bleed ? 0.64 : 0.7 }) => {
  const { fill, border } = tileColors(scheme);
  const at = (100 - flameScale * 100) / 2;
  return (
    `<rect width="100" height="100" rx="${bleed ? 0 : 20}" fill="${fill}"/>` +
    (bleed
      ? ''
      : `<rect x="2.5" y="2.5" width="95" height="95" rx="17.5" fill="none" stroke="${border}" stroke-width="5"/>`) +
    `<g transform="translate(${at.toFixed(2)} ${at.toFixed(2)}) scale(${(flameScale * 0.78125).toFixed(5)})">${mark(scheme, { dark })}</g>`
  );
};

const ground = (scheme, w, h) => {
  const t = tokens[scheme];
  const [r, g, b, a] = t.glow.match(/[\d.]+/g);
  return (
    `<defs><radialGradient id="glow" cx="0.68" cy="0.42" r="0.95" gradientTransform="translate(0 0.42) scale(1 0.7895) translate(0 -0.42)"><stop offset="0" stop-color="rgb(${r},${g},${b})" stop-opacity="${a}"/><stop offset="0.7" stop-color="rgb(${r},${g},${b})" stop-opacity="0"/></radialGradient></defs>` +
    `<rect width="${w}" height="${h}" fill="${t.bg}"/><rect width="${w}" height="${h}" fill="url(#glow)"/>`
  );
};

export const avatar = (scheme, { dark }) => {
  const t = tokens[scheme];
  return svg(
    480,
    480,
    `${ground(scheme, 480, 480)}<circle cx="240" cy="240" r="176" fill="${t.surface}" fill-opacity="0.82" stroke="${t['card-border']}" stroke-width="2"/>` +
      `<g transform="translate(120 120) scale(1.875)">${mark(scheme, { dark })}</g>`,
  );
};

export const shareCard = (scheme, { dark, domain = 'domain' }) => {
  const t = tokens[scheme];
  return svg(
    1200,
    630,
    `${ground(scheme, 1200, 630)}<g transform="translate(197.34 108) scale(1.953125)">${mark(scheme, { dark })}</g>` +
      words('wordmark', { x: 467.34, y: 308, size: 245, fill: t.heading }) +
      words('line', { x: 600, y: 478, size: 38, fill: t.text, anchor: 'middle' }) +
      words(domain, { x: 600, y: 552, size: 22, fill: t.muted, anchor: 'middle' }),
    `${outlines.wordmark.text}: ${outlines.line.text}`,
  );
};
