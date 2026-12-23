import { describe, expect, it } from 'vitest';
import { parseEasyPeasyPage } from '../sources/easy-peasy-parser.js';
import { parseIllustrativeMathematicsK5Index } from '../sources/illustrative-mathematics-parser.js';
import { parseOerCommonsRssFeed } from '../sources/oer-commons-rss-parser.js';
import { parseImFirstEditionPage } from '../sources/public-illustrative-mathematics-parser.js';

const boundMs = 5_000;

/** Time a parse; refusing the page is as acceptable as reading it. */
function elapsed(run: () => unknown): number {
  const started = performance.now();
  try {
    run();
  } catch {}
  return performance.now() - started;
}

const fill = (unit: string, bytes: number) =>
  unit.repeat(Math.ceil(bytes / unit.length));

const selfClosed = (name: string) =>
  `<${name} ${'x'.repeat(200)}/>`.repeat(40_000);

describe('source parsers on unclosed elements', () => {
  it.each([
    ['div openers', fill('<div ', 250_000)],
    ['bold children of divs', fill('<div><b>', 300_000)],
    ['bold runs before no lesson', fill('<b>', 150_000)],
    ['headings', fill('<h2>', 220_000)],
    ['paragraphs', fill('<p>', 500_000)],
    ['links', fill('<a>', 500_000)],
    ['title classes', `<h1 ${fill('class=', 300_000)}`],
    ['page titles', fill('<title>', 1_900_000)],
  ])('reads a lesson page of %s in linear time', (_name, run) => {
    const html = `<h1>Math</h1><h2>Lesson 1</h2>${run}`;
    expect(
      elapsed(() =>
        parseEasyPeasyPage(html, 'https://allinonehomeschool.com/math/'),
      ),
    ).toBeLessThan(boundMs);
  });

  it.each([
    ['unfinished tags', fill('<a ', 180_000)],
    ['space inside one tag', `<a${' '.repeat(5_000)}`],
    ['footers', fill('<footer>', 1_900_000)],
    ['footer paragraphs', `<footer>${fill('<p>', 500_000)}</footer>`],
    // Self-closed tags stay under the role scan's depth and token limits.
    ['links', selfClosed('a')],
    ['main sections', selfClosed('main')],
    ['titles', selfClosed('title')],
  ])('reads a first-edition page of %s in linear time', (_name, html) => {
    expect(
      elapsed(() => parseImFirstEditionPage(html, '/k5/curriculum.html')),
    ).toBeLessThan(boundMs);
  });

  it('reads an index of unclosed links in linear time', () => {
    const html = fill('<a>', 600_000);
    expect(
      elapsed(() => parseIllustrativeMathematicsK5Index(html, '2026-01-01')),
    ).toBeLessThan(boundMs);
  });

  it.each([
    ['items', fill('<item>', 800_000)],
    ['elements', `<item>${fill('<title>', 1_900_000)}</item>`],
  ])('reads a feed of unclosed %s in linear time', (_name, xml) => {
    expect(
      elapsed(() => parseOerCommonsRssFeed(xml, '2026-01-01')),
    ).toBeLessThan(boundMs);
  });
});

const numbered = (bytes: number, unit: (day: number) => string) =>
  Array.from({ length: Math.ceil(bytes / unit(1).length) }, (_, index) =>
    unit(index + 1),
  ).join('');

describe('lesson page with very many containers and lessons', () => {
  it.each([
    ['unclosed day divs', numbered(400_000, (day) => `<div id=day${day}>`)],
    [
      'nested day divs',
      numbered(250_000, (day) => `<div id=day${day}>`) +
        '</div>'.repeat(11_000),
    ],
    [
      'sibling day divs',
      numbered(1_600_000, (day) => `<div id=day${day}></div>`),
    ],
    [
      'days before headings',
      numbered(1_000_000, (day) => `<div id=day${day}></div>`) +
        fill('<h2>a</h2>', 1_000_000),
    ],
    [
      'detached lesson markers',
      `<div id=day1></div>${fill('x ', 100_000)}${fill('<p><b>Lesson 1</b></p>', 100_000)}`,
    ],
    [
      'lesson paragraphs',
      numbered(700_000, (day) => `<p><b>Lesson ${day}</b></p>`),
    ],
  ])('reads %s in linear time', (_name, run) => {
    expect(
      elapsed(() =>
        parseEasyPeasyPage(
          `<h1>Math</h1>${run}`,
          'https://allinonehomeschool.com/math/',
        ),
      ),
    ).toBeLessThan(boundMs);
  });
});
