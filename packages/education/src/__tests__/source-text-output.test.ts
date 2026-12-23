import { describe, expect, it } from 'vitest';
import { parseEasyPeasyPage } from '../sources/easy-peasy-parser.js';
import { parseIllustrativeMathematicsK5Index } from '../sources/illustrative-mathematics-parser.js';
import { parseOerCommonsRssFeed } from '../sources/oer-commons-rss-parser.js';
import { imText } from '../sources/public-illustrative-mathematics-parser.js';

// Pins the text each source parser extracts from ordinary markup.
describe('source parser text extraction', () => {
  it('reads Easy Peasy titles through comments, scripts and entities', () => {
    const page = parseEasyPeasyPage(
      `<!-- <h1>Old</h1> --><script>var h = "<h1>No</h1>";</script>
      <style>h1 { color: red }</style>
      <h1 class="entry-title">Math&nbsp;&amp;amp; <em>Science</em> &#x41;&#66; &LT;4&gt;</h1>
      <h2>Lesson 1</h2><p>Read.</p>`,
      'https://allinonehomeschool.com/math-4/',
    );
    expect(page.title).toBe('Math &amp; Science AB <4>');
    expect(page.lessons.map((lesson) => lesson.day)).toEqual([1]);
  });

  it('strips Illustrative Mathematics index markup without decoding', () => {
    const [record] = parseIllustrativeMathematicsK5Index(
      '<a href="/K5/families/grade-1/units.html"><span>Grade  1</span> &amp; <> <br/>families</a>',
      '2026-01-01',
    );
    expect(record.suppliedDescription).toBe('Grade 1 &amp; <> families');
  });

  it('unwraps CDATA, strips tags and decodes feed entities once', () => {
    const [record] = parseOerCommonsRssFeed(
      `<rss><item><link>https://example.org/a</link>
      <title><![CDATA[Cells <b>and</b> tissue]]></title>
      <description>A &amp;lt; B <> &#39; &LT; &quot;C&quot;</description>
      </item></rss>`,
      '2026-01-01',
    );
    expect(record.title).toBe('Cells and tissue');
    expect(record.suppliedDescription).toBe('A &lt; B <> &#39; &LT; "C"');
  });

  it('keeps the first-edition entity set', () => {
    expect(imText('<b>A</b>&nbsp;&#160;&apos;&#39;&quot; &amp; &lt; <>x')).toBe(
      `A ''" & &lt; x`,
    );
  });
});
