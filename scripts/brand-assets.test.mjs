import assert from 'node:assert/strict';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join, resolve } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { svg as svgDocument } from '../brand/source/mark.mjs';

const ROOT = resolve(fileURLToPath(new URL('..', import.meta.url)));
const read = (path) => readFileSync(join(ROOT, path), 'utf8');
const decode = (text) =>
  text.replace(/&#(\d+);/g, (_, code) => String.fromCharCode(Number(code)));
const tokens = JSON.parse(read('brand/tokens.json'));

const rgb = (hex) => [1, 3, 5].map((i) => Number.parseInt(hex.slice(i, i + 2), 16));
function luminance(color) {
  const [r, g, b] = color.map((channel) => {
    const c = channel / 255;
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}
function contrast(a, b) {
  const [light, dark] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (light + 0.05) / (dark + 0.05);
}
function over(rgba, base) {
  const [r, g, b, a] = rgba.match(/[\d.]+/g).map(Number);
  return [r, g, b].map((c, i) => c * a + base[i] * (1 - a));
}
function pngSize(path) {
  const data = readFileSync(join(ROOT, path));
  assert.equal(data.toString('latin1', 1, 4), 'PNG', path);
  return [data.readUInt32BE(16), data.readUInt32BE(20)];
}

for (const scheme of ['light', 'dark']) {
  test(`brand palette text is WCAG AA: ${scheme}`, () => {
    const t = tokens[scheme];
    for (const ground of ['bg', 'surface']) {
      for (const name of ['text', 'heading', 'muted', 'accent', 'accent-soft']) {
        const ratio = contrast(rgb(t[name]), rgb(t[ground]));
        assert.ok(ratio >= 4.5, `${name} on ${ground} is ${ratio.toFixed(2)}`);
      }
      const button = over(t['btn-fill'], rgb(t[ground]));
      const ratio = contrast(rgb(t['btn-text']), button);
      assert.ok(ratio >= 4.5, `button text on ${ground} is ${ratio.toFixed(2)}`);
    }
  });

  test(`the docs site uses the brand palette: ${scheme}`, () => {
    const css = read('docs/src/css/custom.css');
    const start = css.indexOf(scheme === 'light' ? ':root {' : '[data-theme="dark"] {');
    const block = css.slice(start, css.indexOf('}', start));
    const value = (name) => new RegExp(`--${name}: (#[0-9a-f]{6});`).exec(block)?.[1];
    const t = tokens[scheme];
    assert.equal(value('ifm-color-primary'), t.accent);
    assert.equal(value('ifm-background-color'), t.bg);
    assert.equal(value('ifm-font-color-base'), t.text);
    assert.equal(value('ifm-heading-color'), t.heading);
    for (const shade of ['', '-dark', '-light']) {
      const name = `ifm-color-primary${shade}`;
      const ratio = contrast(rgb(value('smrt-docs-on-primary')), rgb(value(name)));
      assert.ok(ratio >= 4.5, `text on ${name} is ${ratio.toFixed(2)}`);
    }
  });
}

test('the ember line keeps the glasses clear of light and dark grounds', () => {
  const { ember, glasses } = tokens.flame;
  for (const [name, color] of [
    ['black frame', glasses],
    ...['light', 'dark'].flatMap((scheme) =>
      ['bg', 'surface'].map((ground) => [`${scheme} ${ground}`, tokens[scheme][ground]]),
    ),
  ]) {
    const ratio = contrast(rgb(ember), rgb(color));
    assert.ok(ratio >= 3, `ember on ${name} is ${ratio.toFixed(2)}`);
  }
  // One drawing for both grounds, line first and black on top.
  for (const file of ['smrt-mark', 'smrt-mark-small', 'smrt-lockup-light', 'smrt-lockup-dark']) {
    const strokes = [...read(`brand/logo/${file}.svg`).matchAll(/stroke="(#[0-9a-f]{6})"/g)];
    assert.deepEqual(strokes.map((match) => match[1]), [ember, glasses], file);
  }
});

test('docs code blocks in dark mode are on the palette and readable', () => {
  const config = read('docs/docusaurus.config.ts');
  const theme = config.slice(config.indexOf('const charcoalCode'), config.indexOf('\n};'));
  const ground = /backgroundColor: '([^']+)'/.exec(theme)[1];
  assert.equal(ground, tokens.dark.surface);
  const colors = [...theme.matchAll(/ color: '([^']+)'/g)].map((match) => match[1]);
  assert.ok(colors.length >= 8);
  for (const color of colors) {
    const ratio = contrast(rgb(color), rgb(ground));
    assert.ok(ratio >= 4.5, `${color} is ${ratio.toFixed(2)}`);
  }
});

test('brand masters need no installed font', () => {
  for (const directory of ['logo', 'icons', 'avatar', 'share']) {
    for (const name of readdirSync(join(ROOT, 'brand', directory))) {
      if (!name.endsWith('.svg')) continue;
      assert.doesNotMatch(read(`brand/${directory}/${name}`), /<text|font-family/, name);
    }
  }
});

test('share cards are labelled with the words they show', () => {
  const { wordmark, line } = JSON.parse(read('brand/source/outlines.json'));
  for (const scheme of ['light', 'dark']) {
    const svg = read(`brand/share/smrt-og-${scheme}.svg`);
    const label = `${wordmark.text}: ${line.text}`;
    assert.equal(decode(/<title>([^<]*)</.exec(svg)[1]), label, scheme);
    assert.equal(decode(/aria-label="([^"]*)"/.exec(svg)[1]), label, scheme);
    assert.ok(svg.includes(line.d), scheme);
  }
});

test('labels are escaped in the SVG', () => {
  const label = 'a &#38; b &#60;c&#62; &#34;d&#34;';
  const markup = svgDocument(1, 1, '', 'a & b <c> "d"');
  assert.ok(markup.includes(`aria-label="${label}"><title>${label}</title>`), markup);
});

test('docs site images exist and have the sizes they claim', () => {
  const config = read('docs/docusaurus.config.ts');
  const images = [...config.matchAll(/'(?:\/smrt\/)?(img\/[^']+|manifest\.webmanifest)'/g)];
  assert.ok(images.length >= 6);
  for (const [, path] of images) assert.ok(existsSync(join(ROOT, 'docs/static', path)), path);

  const card = /image: '([^']+)'/.exec(config)[1];
  assert.deepEqual(pngSize(`docs/static/${card}`), [1200, 630]);
  assert.deepEqual(pngSize('brand/share/smrt-og-dark.png'), [1200, 630]);

  for (const icon of JSON.parse(read('docs/static/manifest.webmanifest')).icons) {
    assert.equal(pngSize(`docs/static/${icon.src}`).join('x'), icon.sizes);
  }
});
