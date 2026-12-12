#!/usr/bin/env node
// Writes every smrt brand asset from brand/source: the logo set, icons, avatar and share cards
// here, and the copies the docs site serves in docs/static.
//   node brand/generate.mjs
// Needs an installed workspace (it borrows sharp from packages/images). No fonts needed.
import { copyFileSync, mkdirSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  avatar,
  CREAM,
  LOCKUP,
  lockup,
  mark,
  monoMark,
  shareCard,
  svg,
  tile,
  tileColors,
  tokens,
} from './source/mark.mjs';

// How the glasses are drawn on dark grounds: 'cream' or 'outline' (see source/mark.mjs).
const dark = 'cream';

const brand = dirname(fileURLToPath(import.meta.url));
const root = dirname(brand);
const docs = join(root, 'docs', 'static');
const kitchen = join(root, 'plugins', 'smrt-kitchen', 'assets');
const sharp = createRequire(join(root, 'packages', 'images', 'package.json'))('sharp');

const png = (markup, width) =>
  sharp(Buffer.from(markup), { density: 72 * 4 })
    .resize({ width })
    .png({ compressionLevel: 9 })
    .toBuffer();
const write = (file, data) => {
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, data);
};

/** An .ico holding PNG entries. */
function ico(entries) {
  const header = Buffer.alloc(6 + 16 * entries.length);
  header.writeUInt16LE(1, 2);
  header.writeUInt16LE(entries.length, 4);
  let offset = header.length;
  for (const [i, { size, data }] of entries.entries()) {
    const at = 6 + 16 * i;
    header[at] = size;
    header[at + 1] = size;
    header.writeUInt16LE(1, at + 4);
    header.writeUInt16LE(32, at + 6);
    header.writeUInt32LE(data.length, at + 8);
    header.writeUInt32LE(offset, at + 12);
    offset += data.length;
  }
  return Buffer.concat([header, ...entries.map((entry) => entry.data)]);
}

// --- Logo set. light is for light grounds, dark for dark ones; mono is black, mono-reversed white.
const variants = {
  light: [mark('light', { dark }), tokens.light.heading],
  dark: [mark('dark', { dark }), CREAM],
  mono: [monoMark('#000000'), '#000000'],
  'mono-reversed': [monoMark('#ffffff'), '#ffffff'],
};
for (const [name, [art, ink]] of Object.entries(variants)) {
  const markSvg = svg(128, 128, art);
  const lockupSvg = svg(LOCKUP.width, LOCKUP.height, lockup(art, ink));
  write(join(brand, 'logo', `smrt-mark-${name}.svg`), markSvg);
  write(join(brand, 'logo', `smrt-lockup-${name}.svg`), lockupSvg);
  write(join(brand, 'logo', 'png', `smrt-mark-${name}.png`), await png(markSvg, 512));
  write(join(brand, 'logo', 'png', `smrt-lockup-${name}.png`), await png(lockupSvg, 1452));
}

// --- Icons. The SVG favicon follows the viewer's scheme; fixed PNGs use the light tile, where the
// flame is drawn exactly as the owner's original.
const icon = (scheme) => svg(100, 100, tile(scheme, { dark }));
write(join(brand, 'icons', 'icon-light.svg'), icon('light'));
write(join(brand, 'icons', 'icon-dark.svg'), icon('dark'));
const favicon = svg(
  100,
  100,
  '<style>.d{display:none}@media(prefers-color-scheme:dark){.d{display:inline}.l{display:none}}</style>' +
    `<g class="l">${tile('light', { dark })}</g><g class="d">${tile('dark', { dark })}</g>`,
);
write(join(brand, 'icons', 'favicon.svg'), favicon);
const small = [];
for (const size of [16, 32, 48]) {
  const data = await png(icon('light'), size);
  small.push({ size, data });
  write(join(brand, 'icons', `favicon-${size}.png`), data);
}
write(join(brand, 'icons', 'favicon.ico'), ico(small));
for (const size of [192, 512]) {
  write(join(brand, 'icons', `icon-${size}.png`), await png(icon('light'), size));
}
const bleed = (flameScale) => svg(100, 100, tile('light', { dark, bleed: true, flameScale }));
write(join(brand, 'icons', 'apple-touch-icon.png'), await png(bleed(0.64), 180));
// Maskable: the whole flame stays inside the safe circle (radius 40%).
write(join(brand, 'icons', 'icon-maskable-512.png'), await png(bleed(0.56), 512));

// --- Avatar and share cards.
for (const scheme of ['light', 'dark']) {
  write(join(brand, 'avatar', `smrt-avatar-${scheme}.svg`), avatar(scheme, { dark }));
  write(join(brand, 'avatar', `smrt-avatar-${scheme}.png`), await png(avatar(scheme, { dark }), 1024));
  write(join(brand, 'share', `smrt-og-${scheme}.svg`), shareCard(scheme, { dark }));
  write(join(brand, 'share', `smrt-og-${scheme}.png`), await png(shareCard(scheme, { dark }), 1200));
}

// --- Palette as CSS variables.
const vars = (scheme, indent) =>
  Object.entries(tokens[scheme])
    .map(([name, value]) => `${indent}--smrt-brand-${name}: ${value.replace(/,(?=\S)/g, ', ')};\n`)
    .join('');
write(
  join(brand, 'tokens.css'),
  `/* Generated from tokens.json by generate.mjs. smrt's own brand palette, not the app theme. */\n` +
    `:root {\n${vars('light', '  ')}}\n\n` +
    `@media (prefers-color-scheme: dark) {\n  :root:not([data-theme="light"]) {\n${vars('dark', '    ')}  }\n}\n\n` +
    `:root[data-theme="dark"] {\n${vars('dark', '  ')}}\n`,
);

// --- The copies other surfaces serve.
const copies = {
  'icons/favicon.ico': join(docs, 'img', 'favicon.ico'),
  'icons/favicon.svg': join(docs, 'img', 'favicon.svg'),
  'icons/apple-touch-icon.png': join(docs, 'img', 'apple-touch-icon.png'),
  'icons/icon-192.png': join(docs, 'img', 'icon-192.png'),
  'icons/icon-512.png': join(docs, 'img', 'icon-512.png'),
  'icons/icon-maskable-512.png': join(docs, 'img', 'icon-maskable-512.png'),
  'logo/smrt-mark-light.svg': join(docs, 'img', 'smrt-mark-light.svg'),
  'logo/smrt-mark-dark.svg': join(docs, 'img', 'smrt-mark-dark.svg'),
  'share/smrt-og-light.png': join(docs, 'img', 'smrt-social-card.png'),
};
for (const [from, to] of Object.entries(copies)) {
  mkdirSync(dirname(to), { recursive: true });
  copyFileSync(join(brand, from), to);
}
write(
  join(docs, 'manifest.webmanifest'),
  `${JSON.stringify(
    {
      name: 'smrt documentation',
      short_name: 'smrt',
      icons: [
        { src: 'img/icon-192.png', sizes: '192x192', type: 'image/png' },
        { src: 'img/icon-512.png', sizes: '512x512', type: 'image/png' },
        { src: 'img/icon-maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
      ],
      theme_color: tokens.light.bg,
      background_color: tileColors('light').fill,
      display: 'browser',
    },
    null,
    2,
  )}\n`,
);
write(join(kitchen, 'icon.png'), await png(icon('light'), 128));
write(join(kitchen, 'logo.png'), await png(icon('light'), 512));

console.log(`smrt brand assets written (glasses on dark: ${dark})`);
