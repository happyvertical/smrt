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

const MAX_PASSAGE_INPUT = 3_000;
const MAX_EMBEDDING_CONTEXT = 512;

export interface ManualPassage {
  result: ManualSearchResult;
  ancestors: readonly string[];
  embeddingContext: string;
}

interface ParsedChapter {
  chapter: ManualChapter;
  passages: readonly ManualPassage[];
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

function passageChunks(body: string, maxLength: number): string[] {
  const chunks: string[] = [];
  const preferredStart = Math.floor(maxLength / 2);
  let offset = 0;
  while (offset < body.length) {
    const window = body.slice(offset, offset + maxLength);
    let end = window.length;
    if (offset + end < body.length) {
      // Prefer keeping paragraphs, lines (including table rows), or words whole.
      const nearEnd = window.slice(preferredStart);
      for (const boundary of ['\n\n', '\n', ' ', '\t']) {
        const breakAt = nearEnd.lastIndexOf(boundary);
        if (breakAt !== -1) {
          end = preferredStart + breakAt + boundary.length;
          break;
        }
      }
      // A hard split in a long unbroken string should preserve Unicode pairs.
      const lastCodeUnit = window.charCodeAt(end - 1);
      if (lastCodeUnit >= 0xd800 && lastCodeUnit <= 0xdbff) end -= 1;
    }
    const chunk = window.slice(0, end).trim();
    if (chunk) chunks.push(chunk);
    offset += end;
  }
  return chunks;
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
  const passages: ManualPassage[] = [];
  const headingPath: { level: number; text: string }[] = [];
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
    // Keep headings in Help even when their content starts under a child heading.
    if (body.length === 0) return;
    const ancestors = headingPath.slice(0, -1).map(({ text }) => text);
    const embeddingContext = (
      level === null
        ? source.title
        : [source.title, ...ancestors, heading].join('\n')
    ).slice(0, MAX_EMBEDDING_CONTEXT);
    const sectionText = lines.slice(lineStart, lineEnd).join('\n').trim();
    for (const text of passageChunks(
      sectionText,
      MAX_PASSAGE_INPUT - embeddingContext.length - 1,
    )) {
      passages.push({
        result: {
          chapterId: source.id,
          chapterTitle: source.title,
          heading,
          text,
          url: citation,
        },
        ancestors,
        embeddingContext,
      });
    }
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
      const headingLevel = Number(token.tag.slice(1));
      level = Math.max(2, headingLevel);
      while ((headingPath.at(-1)?.level ?? 0) >= headingLevel) {
        headingPath.pop();
      }
      headingPath.push({ level: headingLevel, text: heading });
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
