/**
 * Regenerate the static per-preset stylesheets in `src/themes/styles/` from
 * the theme definitions.
 *
 * The two generated `[data-theme="X"][data-color-scheme="…"]` token
 * blocks and marked system-accent / compact-density sections are rewritten.
 * Header comments and hand-authored
 * extras (utilities, keyframes, focus rings) are preserved. The lockstep
 * tests (`src/themes/__tests__/styles-lockstep.test.ts`) verify the files
 * match `generateThemeCSS` output verbatim, so run this after editing any
 * `src/themes/<preset>/index.ts` definition.
 *
 * `styles/palettes.css` is written whole: it is entirely generated (the shipped
 * palettes' rules, `generatePalettesCSS(shippedPalettes)`), so the preset files
 * above never change when a palette is added or retuned.
 *
 * Usage: pnpm --filter @happyvertical/smrt-ui generate:themes
 */

import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  generateCompactDensityCSS,
  generateSystemAccentCSS,
  generateThemeCSS,
} from '../src/themes/css-generator.js';
import { generatePalettesStylesheet } from '../src/themes/palette-css.js';
import { shippedPalettes } from '../src/themes/palettes.js';
import { availablePresets, getTheme } from '../src/themes/registry.js';

const stylesDir = join(import.meta.dirname, '../src/themes/styles');
const SCHEMES = [
  ['light', false],
  ['dark', true],
] as const;

for (const preset of availablePresets) {
  const theme = getTheme(preset);
  const file = join(stylesDir, `${preset}.css`);
  let css = existsSync(file) ? readFileSync(file, 'utf8') : '';
  const layers = '@layer smrt.reset, smrt.structure, smrt.theme;';
  if (!css.includes(layers)) css = `${layers}\n${css}`;

  for (const [scheme, isDark] of SCHEMES) {
    const block = generateThemeCSS(theme, isDark);
    // Generated blocks are flat declaration lists (no nested braces), so a
    // brace-bounded match safely targets exactly one block.
    const pattern = new RegExp(
      `\\[data-theme="${preset}"\\]\\[data-color-scheme="${scheme}"\\]\\s*\\{[^}]*\\}`,
    );
    css = pattern.test(css)
      ? css.replace(pattern, block)
      : `${css.trimEnd()}\n\n${block}\n`;
  }

  const start = '/* generated-system-accent:start */';
  const end = '/* generated-system-accent:end */';
  const accentBlock = `${start}
${generateSystemAccentCSS(theme)}
${end}`;
  const accentPattern =
    /\/\* generated-system-accent:start \*\/[\s\S]*?\/\* generated-system-accent:end \*\//;
  css = accentPattern.test(css)
    ? css.replace(accentPattern, accentBlock)
    : `${css.trimEnd()}

${accentBlock}
`;

  const densityStart = '/* generated-compact-density:start */';
  const densityEnd = '/* generated-compact-density:end */';
  const densityBlock = `${densityStart}\n${generateCompactDensityCSS(theme)}\n${densityEnd}`;
  const densityPattern =
    /\/\* generated-compact-density:start \*\/[\s\S]*?\/\* generated-compact-density:end \*\//;
  css = densityPattern.test(css)
    ? css.replace(densityPattern, densityBlock)
    : `${css.trimEnd()}\n\n${densityBlock}\n`;

  writeFileSync(file, css);
  console.log(`regenerated token blocks: src/themes/styles/${preset}.css`);
}

// Shipped palettes: one generated stylesheet, never hand-edited.
writeFileSync(
  join(stylesDir, 'palettes.css'),
  generatePalettesStylesheet(shippedPalettes),
);
console.log('regenerated palette rules: src/themes/styles/palettes.css');

// The preset registry owns the combined import list too: adding a preset never
// requires a hand edit to a stylesheet.
writeFileSync(
  join(stylesDir, 'all.css'),
  `/**
 * All Themes CSS (generated; do not edit)
 *
 * Includes every registered built-in preset and shipped colour palette.
 * Web-font stylesheets remain optional: load only the resolved preset's
 * fontStylesheet metadata when it is non-null.
 *
 * Regenerate: pnpm --filter @happyvertical/smrt-ui generate:themes
 * @usage import '@happyvertical/smrt-ui/themes/styles/all.css';
 */

${availablePresets.map((preset) => `@import './${preset}.css';`).join('\n')}
@import './palettes.css';
`,
);
console.log('regenerated preset imports: src/themes/styles/all.css');
