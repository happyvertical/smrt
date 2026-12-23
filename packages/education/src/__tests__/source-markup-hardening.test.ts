import { describe, expect, it } from 'vitest';
import { parseEasyPeasyPage } from '../sources/easy-peasy-parser.js';
import {
  removeComments,
  removeScriptsAndStyles,
  stripTags,
} from '../sources/html-text.js';
import { parseIllustrativeMathematicsK5Index } from '../sources/illustrative-mathematics-parser.js';
import { parseOerCommonsRssFeed } from '../sources/oer-commons-rss-parser.js';
import {
  imText,
  parseImFirstEditionPage,
} from '../sources/public-illustrative-mathematics-parser.js';

const clean = (html: string) => removeScriptsAndStyles(removeComments(html));
const boundMs = 5_000;

function elapsed(run: () => unknown): number {
  const started = performance.now();
  run();
  return performance.now() - started;
}

describe('source markup stripping', () => {
  it.each([
    '<scr<script></script>ipt>alert(1)</script>',
    '<sty<style></style>le>x{}</style>',
    '<<!---->script>alert(1)<<!---->/script>',
    '<!<!---->-- hidden -->',
    '<!-<script></script>- hidden -->',
    '<!<style></style><!---->-- hidden -->',
  ])('does not assemble a new opener from %s', (html) => {
    expect(clean(html)).not.toMatch(/<!--|<script\b|<style\b/i);
  });

  it('closes the gap around ordinary comments and elements', () => {
    expect(clean('Les<!-- x -->son <script>1</script >2')).toBe('Lesson 2');
    expect(clean('a <!-- open <script>b')).toBe('a <!-- open <script>b');
  });

  it('leaves no tag behind for nested brackets', () => {
    expect(stripTags('<<b>script>x</<b>script>')).not.toMatch(/<[^>]*>/);
  });

  it('decodes escaped entities only once', () => {
    expect(imText('&amp;#39; &amp;quot; &amp;apos;')).toBe(
      '&#39; &quot; &apos;',
    );
  });
});

describe('source parsers on hostile markup', () => {
  it('stays linear on long whitespace inside layout divs', () => {
    for (const run of ['\t'.repeat(400_000), '<div>\t\t'.repeat(50_000)]) {
      const html = `<h1>Math</h1><h2>Lesson 1</h2><div>${run}x`;
      expect(
        elapsed(() =>
          parseEasyPeasyPage(html, 'https://allinonehomeschool.com/math/'),
        ),
      ).toBeLessThan(boundMs);
    }
  });

  it('stays linear on unclosed comments and scripts in a lesson page', () => {
    for (const run of ['<!--'.repeat(200_000), '<script '.repeat(100_000)]) {
      const html = `<h1>Math</h1><h2>Lesson 1</h2>${run}`;
      expect(
        elapsed(() =>
          parseEasyPeasyPage(html, 'https://allinonehomeschool.com/math/'),
        ),
      ).toBeLessThan(boundMs);
    }
  });

  it('stays linear on unclosed comments in a first-edition page', () => {
    expect(
      elapsed(() =>
        parseImFirstEditionPage('<!--'.repeat(200_000), '/k5/curriculum.html'),
      ),
    ).toBeLessThan(boundMs);
  });

  it('stays linear on unclosed tags in an index description', () => {
    const html = `<a href="/K5/families/grade-1/units.html">${'<'.repeat(300_000)}</a>`;
    expect(
      elapsed(() => parseIllustrativeMathematicsK5Index(html, '2026-01-01')),
    ).toBeLessThan(boundMs);
  });

  it('stays linear on unclosed CDATA and tags in a feed', () => {
    for (const run of ['<![CDATA['.repeat(100_000), '<'.repeat(300_000)]) {
      const xml = `<item><link>https://example.org/a</link><title>T</title><description>${run}</description></item>`;
      expect(
        elapsed(() => parseOerCommonsRssFeed(xml, '2026-01-01')),
      ).toBeLessThan(boundMs);
    }
  });
});
