import MarkdownIt from 'markdown-it';
import type Token from 'markdown-it/lib/token.mjs';
import type {
  ManualChapter,
  ManualChapterSource,
  ManualSearchResult,
  ManualSection,
} from './types.js';

const markdown = new MarkdownIt({ html: false });
const safeMarkdownLink = markdown.validateLink;
markdown.validateLink = (url) =>
  !url.startsWith('//') &&
  !/[\\\s\p{Cc}]/u.test(url) &&
  (!/^[a-z][a-z0-9+.-]*:/i.test(url) || /^(https?|mailto|tel):/i.test(url)) &&
  safeMarkdownLink(url);

export interface ParsedChapter {
  chapter: ManualChapter;
  passages: readonly ManualSearchResult[];
}

function headingText(inline: Token | undefined): string {
  return (
    inline?.children
      ?.map((token) =>
        token.type === 'softbreak' || token.type === 'hardbreak'
          ? ' '
          : token.content,
      )
      .join('')
      .trim() ?? ''
  );
}

function anchorBase(heading: string): string {
  return (
    heading
      .normalize('NFKC')
      .toLowerCase()
      .replace(/['’]/g, '')
      .replace(/[^\p{L}\p{M}\p{N}]+/gu, '-')
      .replace(/^-|-$/g, '') || 'section'
  );
}

export function parseChapter(
  source: ManualChapterSource,
  url: string,
): ParsedChapter {
  const content = source.markdown.replace(/\r\n?/g, '\n');
  const lines = content.split('\n');
  // Parse the whole chapter so references resolve even across section boundaries.
  const tokens = markdown.parse(content, {});
  const sections: ManualSection[] = [];
  const passages: ManualSearchResult[] = [];
  const anchors = new Set(['intro']);
  let id = 'intro';
  let heading = source.title;
  let level: number | null = null;
  let tokenStart = 0;
  let lineStart = 0;

  function addSection(tokenEnd: number, lineEnd: number) {
    const body = tokens.slice(tokenStart, tokenEnd);
    if (level === null && body.length === 0) return;
    const citation = `${url}#${encodeURIComponent(id)}`;
    sections.push(
      Object.freeze({
        id,
        heading,
        level,
        html: markdown.renderer.render(body, markdown.options, {}),
        url: citation,
      }),
    );
    passages.push(
      Object.freeze({
        chapterId: source.id,
        chapterTitle: source.title,
        heading,
        text: lines.slice(lineStart, lineEnd).join('\n').trim(),
        url: citation,
      }),
    );
  }

  for (const [index, token] of tokens.entries()) {
    if (token.type !== 'heading_open' || token.level !== 0 || !token.map) {
      continue;
    }
    const [openingLine, nextLine] = token.map;
    // The route renders the supplied chapter title as its h1.
    if (index !== 0 || token.tag !== 'h1') {
      addSection(index, openingLine);
      heading = headingText(tokens[index + 1]) || source.title;
      level = Math.max(2, Number(token.tag.slice(1)));
      const base = anchorBase(heading);
      id = base;
      for (let suffix = 2; anchors.has(id); suffix += 1) {
        id = `${base}-${suffix}`;
      }
      anchors.add(id);
    }
    tokenStart = index + 3;
    lineStart = nextLine;
  }
  addSection(tokens.length, lines.length);
  return {
    chapter: Object.freeze({
      id: source.id,
      title: source.title,
      url,
      sections: Object.freeze(sections),
    }),
    passages,
  };
}
