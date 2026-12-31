/**
 * Palette precedence in the cascade (#6137).
 *
 *   preset default < app default palette < product accent / primaryColor
 *   < the user's palette pick
 *
 * jsdom does not resolve custom-property cascades, so this pins the order the
 * way the browser decides it: by computing selector specificity (and
 * `!important` / inline) from the generated CSS, with the rules in either
 * source order. The product accent selector below is the framework product accent helper's
 * (`packages/smrt-svelte/src/components/onboarding/product-accent.ts`); the helper cannot be edited
 * from smrt-ui, so the ladder is pinned against the selector it ships today.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { generatePaletteCSS } from '../palette-css.js';
import { palettes } from '../palettes.js';

type Spec = [number, number, number];

/** Specificity of one complex selector (CSS Selectors 4). */
function specificity(selector: string): Spec {
  const total: Spec = [0, 0, 0];
  const add = (s: Spec) => {
    total[0] += s[0];
    total[1] += s[1];
    total[2] += s[2];
  };
  const max = (list: string[]): Spec =>
    list
      .map(specificity)
      .reduce<Spec>(
        (a, b) => (b[0] - a[0] || b[1] - a[1] || b[2] - a[2] > 0 ? b : a),
        [0, 0, 0],
      );
  let rest = selector.trim();
  // Functional pseudo-classes first, balanced-paren aware.
  for (;;) {
    const m = /:(is|where|not|has)\(/.exec(rest);
    if (!m) break;
    let depth = 1;
    let i = m.index + m[0].length;
    const start = i;
    while (depth > 0 && i < rest.length) {
      if (rest[i] === '(') depth++;
      else if (rest[i] === ')') depth--;
      i++;
    }
    const args = splitTop(rest.slice(start, i - 1));
    if (m[1] === 'is' || m[1] === 'not' || m[1] === 'has') add(max(args));
    rest = rest.slice(0, m.index) + rest.slice(i);
  }
  rest = rest.replace(/\[[^\]]*\]/g, () => {
    total[1]++;
    return '';
  });
  rest = rest.replace(/::[a-z-]+/gi, () => {
    total[2]++;
    return '';
  });
  rest = rest.replace(/:[a-z-]+/gi, () => {
    total[1]++;
    return '';
  });
  rest = rest.replace(/\.[a-z0-9_-]+/gi, () => {
    total[1]++;
    return '';
  });
  rest = rest.replace(/#[a-z0-9_-]+/gi, () => {
    total[0]++;
    return '';
  });
  for (const part of rest.split(/[\s>+~]+/).filter(Boolean)) {
    if (part !== '*') total[2]++;
  }
  return total;
}

function splitTop(list: string): string[] {
  const out: string[] = [];
  let depth = 0;
  let cur = '';
  for (const ch of list) {
    if (ch === '(' || ch === '[') depth++;
    if (ch === ')' || ch === ']') depth--;
    if (ch === ',' && depth === 0) {
      out.push(cur.trim());
      cur = '';
    } else cur += ch;
  }
  if (cur.trim()) out.push(cur.trim());
  return out;
}

const gt = (a: Spec, b: Spec) =>
  (a[0] - b[0] || a[1] - b[1] || a[2] - b[2]) > 0;

describe('the specificity helper', () => {
  it('computes known cases', () => {
    expect(
      specificity('[data-theme="smrt"][data-color-scheme="light"]'),
    ).toEqual([0, 2, 0]);
    expect(
      specificity(
        ':is(html, div)[data-palette="violet"][data-color-scheme="light"]:where([data-theme="smrt"], [data-theme="glass"])',
      ),
    ).toEqual([0, 2, 1]);
    expect(
      specificity(
        "[data-theme][data-color-scheme='light']:not([data-forced-colors])",
      ),
    ).toEqual([0, 3, 0]);
    expect(specificity('.a .b:not([x])')).toEqual([0, 3, 0]);
    expect(specificity('html[x] .smrt-theme-provider__root:not([y])')).toEqual([
      0, 3, 1,
    ]);
  });
});

/** The product accent rule for a scheme, as shipped (accent.ts `accentCss`). */
const accentSelectors = (scheme: 'light' | 'dark') => [
  `[data-theme][data-color-scheme='${scheme}']:not([data-forced-colors])`,
  `:root[data-color-scheme='${scheme}']:not([data-theme])`,
];
const presetSelector = (id: string, scheme: string) =>
  `[data-theme="${id}"][data-color-scheme="${scheme}"]`;

/** Selector lists of every palette rule in a stylesheet, by kind. */
function ruleSelectors(css: string) {
  const rules: { selectors: string[]; body: string }[] = [];
  const re = /([^{}]+)\{([^}]*)\}/g;
  for (let m = re.exec(css); m; m = re.exec(css)) {
    rules.push({
      selectors: splitTop(m[1].replace(/\/\*[\s\S]*?\*\//g, '')),
      body: m[2],
    });
  }
  return rules;
}

describe('the cascade order', () => {
  const css = readFileSync(
    join(process.cwd(), 'src/themes/styles/palettes.css'),
    'utf8',
  );
  const rules = ruleSelectors(css);
  const defaults = rules.flatMap((r) =>
    r.selectors.filter((s) => !s.includes('data-palette-picked')),
  );
  const picked = rules.flatMap((r) =>
    r.selectors.filter(
      (s) =>
        s.includes('data-palette-picked') && s.startsWith(':is(html, div)'),
    ),
  );

  it('has default-palette and picked selectors for every palette', () => {
    expect(defaults.length).toBeGreaterThan(0);
    expect(picked.length).toBeGreaterThan(0);
  });

  it('the app default palette outranks the preset rule, on html and on a nested provider element, in any source order', () => {
    for (const s of defaults.filter((s) => s.startsWith(':is(html, div)'))) {
      expect(specificity(s), s).toEqual([0, 2, 1]);
      for (const id of ['smrt', 'material', 'studio', 'glass', 'native']) {
        expect(
          gt(specificity(s), specificity(presetSelector(id, 'light'))),
        ).toBe(true);
      }
    }
  });

  it('the app default palette stays below the product accent (specificity decides, not order)', () => {
    for (const scheme of ['light', 'dark'] as const) {
      for (const accent of accentSelectors(scheme)) {
        for (const s of defaults.filter((s) =>
          s.startsWith(':is(html, div)'),
        )) {
          expect(
            gt(specificity(accent), specificity(s)),
            `${accent} vs ${s}`,
          ).toBe(true);
        }
      }
    }
  });

  it('the user pick outranks the product accent and the app default palette', () => {
    for (const scheme of ['light', 'dark'] as const) {
      for (const accent of accentSelectors(scheme)) {
        for (const s of picked) {
          expect(
            gt(specificity(s), specificity(accent)),
            `${s} vs ${accent}`,
          ).toBe(true);
        }
      }
    }
    for (const s of picked) {
      expect(specificity(s)).toEqual([0, 3, 1]);
    }
  });

  it("the pre-hydration rule outranks the provider element's own preset and accent rules, and !important beats inline primaryColor", () => {
    const pre = rules.filter((r) =>
      r.selectors.every((s) => s.startsWith('html[data-palette-picked]')),
    );
    expect(pre.length).toBeGreaterThan(0);
    for (const rule of pre) {
      for (const s of rule.selectors) {
        expect(
          gt(specificity(s), specificity(accentSelectors('light')[0])),
        ).toBe(true);
        expect(s).toContain(':not([data-palette-picked])');
        // ...and stops matching once the provider has mounted.
        expect(s).toContain(':not([data-palette-hydrated])');
      }
      // The primary family beats the inline `primaryColor` for that window...
      expect(rule.body).toMatch(
        /--smrt-color-primary: #[0-9a-f]{6} !important;/,
      );
      expect(rule.body).toMatch(
        /--smrt-color-inverse-primary: #[0-9a-f]{6} !important;/,
      );
      // ...and only that family: the rest stays overridable.
      expect(rule.body).toMatch(/--smrt-color-secondary: #[0-9a-f]{6};/);
    }
  });

  it('blue has an app-default rule only for OS-accent presets and still beats an accent when picked', () => {
    const blue = generatePaletteCSS(palettes.blue);
    const defaults = ruleSelectors(blue).flatMap((r) =>
      r.selectors.filter((s) =>
        s.startsWith(':is(html, div)[data-palette="blue"]'),
      ),
    );
    expect(defaults).toHaveLength(2);
    for (const s of defaults) {
      expect(s).toContain(':where([data-theme="native"])');
      expect(specificity(s)).toEqual([0, 2, 1]);
    }
    expect(blue).toMatch(
      /:is\(html, div\)\[data-palette-picked\]\[data-palette="blue"\]/,
    );
  });

  it('palette rules set only role-colour tokens, so they never collide with forced colours', () => {
    for (const rule of rules) {
      for (const line of rule.body
        .split(';')
        .map((l) => l.trim())
        .filter(Boolean)) {
        expect(line.startsWith('--smrt-color-'), line).toBe(true);
      }
    }
  });

  it('every selector targets only elements carrying the palette attribute', () => {
    for (const rule of rules) {
      for (const s of rule.selectors) {
        // never a bare descendant combinator onto arbitrary content
        expect(s).toMatch(/\[data-palette="[a-z-]+"\]/);
      }
    }
  });
});
