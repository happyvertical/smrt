import { describe, expect, it } from 'vitest';
import {
  extractBodyImages,
  htmlToMarkdown,
  looksLikeHtml,
  normalizeEditorHtml,
  removeThumbnailFromBody,
  renderMarkdownToHtml,
  setBodyMainImage,
  stripHtml,
} from './body-format';

const SIZE = 200_000;
const fill = (unit: string, head = '', tail = '', size = SIZE) =>
  head + unit.repeat(Math.ceil(size / unit.length)) + tail;

const cases: Array<[string, () => unknown]> = [
  ['tag detection', () => looksLikeHtml(fill('</a\t'))],
  ['tag stripping', () => stripHtml(fill('<'))],
  ['image openers', () => renderMarkdownToHtml(fill('!['))],
  ['link openers', () => renderMarkdownToHtml(fill('['))],
  ['open link urls', () => renderMarkdownToHtml(fill('![](a'))],
  ['open link titles', () => renderMarkdownToHtml(fill('![](a "'))],
  [
    'heading with a bare CR',
    () => renderMarkdownToHtml(fill('\t', '# ', 'a\rb')),
  ],
  [
    'list item with a bare CR',
    () => renderMarkdownToHtml(fill('\t', '- ', 'a\rb')),
  ],
  [
    'spaces in an attribute',
    () => normalizeEditorHtml(fill(' ', '<img src="a" alt="b', 'c">')),
  ],
  ['spaces in text', () => htmlToMarkdown(fill(' ', '<p>a', 'b</p>'))],
  ['markdown images', () => extractBodyImages(fill('!['), 'markdown')],
  ['unclosed img tags', () => extractBodyImages(fill('<img '), 'html')],
  [
    'unclosed figures',
    () => extractBodyImages(fill('<figure>', '', '', 4 * SIZE), 'html'),
  ],
  [
    'long attribute name',
    () => extractBodyImages(fill('a', '<img ', '>'), 'html'),
  ],
  [
    'whitespace before no tag',
    () => removeThumbnailFromBody(fill(' ', '', 'x'), 'html'),
  ],
  [
    'unclosed marked figures',
    () =>
      removeThumbnailFromBody(
        fill('<figure data-smrt-thumbnail="">', '', '', 4 * SIZE),
        'html',
      ),
  ],
  ['unclosed paragraphs', () => removeThumbnailFromBody(fill('<p '), 'html')],
  [
    'markdown thumbnail lines',
    () => removeThumbnailFromBody(fill('![\n'), 'markdown'),
  ],
  [
    'whitespace inside a tag',
    () => setBodyMainImage(fill(' ', '<img ', 'x>'), 'html', 'a1'),
  ],
  [
    'unclosed tags when marking',
    () => setBodyMainImage(fill('<img'), 'html', 'a1'),
  ],
  [
    'markdown images when marking',
    () => setBodyMainImage(fill('!['), 'markdown', 'a1'),
  ],
];

describe('content body helpers on crafted input', () => {
  it.each(cases)('stays fast on %s', (_name, run) => {
    const started = performance.now();
    run();
    expect(performance.now() - started).toBeLessThan(1500);
  });
});
