// Static Application Design Standard checks for `review-smrt-project` and
// `smrt-dev-mcp review` (happyvertical/smrt#6000).

import { existsSync, readFileSync } from 'node:fs';
import { basename, dirname, join, relative, resolve, sep } from 'node:path';

export interface DesignStandardSourceFile {
  path: string;
  packageDir: string;
  content: string;
}

export interface DesignStandardEvidence {
  filePath: string;
  line?: number;
  detail: string;
}

export interface DesignStandardFinding {
  severity: 'high' | 'medium' | 'low';
  area: 'design-standard';
  code:
    | 'design/kitchen-sink-route'
    | 'design/container-media-override'
    | 'design/smrt-vite-watch-loop';
  title: string;
  message: string;
  file: string;
  evidence: DesignStandardEvidence[];
  recommendation: string;
  suggestedIssueTitle: string;
}

export const MAX_SINGLE_JOB_ROUTE_LINES = 400;
export const MAX_SINGLE_JOB_POST_FORMS = 3;

const PAGE_ROUTE_FILENAME = /^\+page(?:@[^.]*)?\.svelte$/;
const VITE_CONFIG_FILENAME = /^vite\.config\.[mc]?[tj]s$/;

function toPosixPath(filePath: string): string {
  return filePath.replace(/\\/g, '/');
}

/**
 * Precomputed 0-based start offsets of each 1-based line in `content`.
 * Built in one linear `O(N)` pass; lookups use `O(log L)` binary search so
 * multi-match files never degrade to `O(N^2)`.
 */
export class LineIndex {
  private readonly lineStarts: number[];
  readonly logicalLines: number;

  constructor(content: string) {
    const starts = [0];
    for (let index = 0; index < content.length; index += 1) {
      if (content.charCodeAt(index) === 10) {
        starts.push(index + 1);
      }
    }
    this.lineStarts = starts;
    if (content.length === 0) {
      this.logicalLines = 0;
    } else if (content.charCodeAt(content.length - 1) === 10) {
      this.logicalLines = starts.length - 1;
    } else {
      this.logicalLines = starts.length;
    }
  }

  lineAt(offset: number): number {
    const clamped = Math.max(0, offset);
    let low = 0;
    let high = this.lineStarts.length - 1;
    while (low <= high) {
      const mid = (low + high) >>> 1;
      if (this.lineStarts[mid] <= clamped) {
        low = mid + 1;
      } else {
        high = mid - 1;
      }
    }
    return Math.max(1, low);
  }
}

/**
 * Strips JS/TS `//` and block comments without corrupting globs, regexes, or
 * URLs inside single-quoted, double-quoted, or backtick string literals (or JS
 * regex literals). Preserves `\n` so offsets map back to original line numbers
 * in a single `O(N)` pass.
 */
const JS_REGEX_PRECEDING_KEYWORDS = new Set([
  'return',
  'export',
  'default',
  'typeof',
  'void',
  'delete',
  'throw',
  'case',
  'in',
  'instanceof',
  'yield',
  'await',
  'of',
]);

function canStartJsRegex(
  lastSigChar: string,
  prevTwoSig: string,
  lastWord: string,
): boolean {
  if (prevTwoSig === '++' || prevTwoSig === '--') return false;
  if (lastWord !== '' && JS_REGEX_PRECEDING_KEYWORDS.has(lastWord)) return true;
  return lastSigChar === '' || '({[=:,;!&|?~+-*%^<>'.includes(lastSigChar);
}

export function stripJsCommentsPreservingLines(source: string): string {
  const out: string[] = [];
  let index = 0;
  let quote: "'" | '"' | '`' | null = null;
  let lastSigChar = '';
  let prevTwoSig = '';
  let lastWord = '';

  while (index < source.length) {
    const ch = source[index];
    const next = source[index + 1];

    if (quote !== null) {
      out.push(ch);
      if (ch === '\\' && index + 1 < source.length) {
        out.push(source[index + 1]);
        index += 2;
        continue;
      }
      if (ch === quote) {
        quote = null;
        prevTwoSig = `${lastSigChar}${ch}`;
        lastSigChar = ch;
        lastWord = '';
      }
      index += 1;
      continue;
    }

    if (ch === "'" || ch === '"' || ch === '`') {
      quote = ch;
      out.push(ch);
      index += 1;
      continue;
    }

    if (ch === '/' && next === '/') {
      while (index < source.length && source[index] !== '\n') {
        out.push(' ');
        index += 1;
      }
      continue;
    }

    if (ch === '/' && next === '*') {
      out.push(' ', ' ');
      index += 2;
      while (index < source.length) {
        if (source[index] === '*' && source[index + 1] === '/') {
          out.push(' ', ' ');
          index += 2;
          break;
        }
        out.push(source[index] === '\n' ? '\n' : ' ');
        index += 1;
      }
      continue;
    }

    // Preserve regex literals `/.../` so quotes or `//` inside a regex class
    // never desynchronize string/comment scanning.
    if (ch === '/' && canStartJsRegex(lastSigChar, prevTwoSig, lastWord)) {
      let probe = index + 1;
      let inClass = false;
      let closed = false;
      while (probe < source.length && source[probe] !== '\n') {
        const cur = source[probe];
        if (cur === '\\' && probe + 1 < source.length) {
          probe += 2;
          continue;
        }
        if (cur === '[') inClass = true;
        else if (cur === ']') inClass = false;
        else if (cur === '/' && !inClass) {
          closed = true;
          probe += 1;
          break;
        }
        probe += 1;
      }
      if (closed) {
        while (
          probe < source.length &&
          isAsciiAlpha(source.charCodeAt(probe))
        ) {
          probe += 1;
        }
        out.push(source.slice(index, probe));
        prevTwoSig = `${lastSigChar}/`;
        lastSigChar = '/';
        lastWord = '';
        index = probe;
        continue;
      }
    }

    const code = ch.charCodeAt(0);
    if (
      (code >= 65 && code <= 90) ||
      (code >= 97 && code <= 122) ||
      code === 95 ||
      code === 36
    ) {
      const wordStart = index;
      index += 1;
      while (index < source.length) {
        const c = source.charCodeAt(index);
        if (
          (c >= 65 && c <= 90) ||
          (c >= 97 && c <= 122) ||
          (c >= 48 && c <= 57) ||
          c === 95 ||
          c === 36
        ) {
          index += 1;
        } else {
          break;
        }
      }
      const word = source.slice(wordStart, index);
      out.push(word);
      const tail = word[word.length - 1];
      prevTwoSig = `${lastSigChar}${tail}`;
      lastSigChar = tail;
      lastWord = word;
      continue;
    }

    out.push(ch);
    if (!/\s/.test(ch)) {
      prevTwoSig = `${lastSigChar}${ch}`;
      lastSigChar = ch;
      lastWord = '';
    }
    index += 1;
  }

  return out.join('');
}

function stripCssCommentsPreservingLines(css: string): string {
  const out: string[] = [];
  let index = 0;
  let quote: "'" | '"' | null = null;

  while (index < css.length) {
    const ch = css[index];
    const next = css[index + 1];

    if (quote !== null) {
      out.push(ch);
      if (ch === '\\' && index + 1 < css.length) {
        out.push(css[index + 1]);
        index += 2;
        continue;
      }
      if (ch === quote) quote = null;
      index += 1;
      continue;
    }

    if (ch === "'" || ch === '"') {
      quote = ch;
      out.push(ch);
      index += 1;
      continue;
    }

    if (ch === '/' && next === '*') {
      out.push(' ', ' ');
      index += 2;
      while (index < css.length) {
        if (css[index] === '*' && css[index + 1] === '/') {
          out.push(' ', ' ');
          index += 2;
          break;
        }
        out.push(css[index] === '\n' ? '\n' : ' ');
        index += 1;
      }
      continue;
    }

    out.push(ch);
    index += 1;
  }

  return out.join('');
}

interface ParsedTagAttribute {
  kind: 'literal' | 'expression';
  value: string;
}

interface ScannedOpenTag {
  tagName: string;
  offset: number;
  endOffset: number;
  selfClosing: boolean;
  terminated: boolean;
  attributes: Map<string, ParsedTagAttribute>;
}

interface ScannedStyleBlock {
  cssStartOffset: number;
  rawCss: string;
}

interface ScannedSvelteDocument {
  formTags: ScannedOpenTag[];
  styleBlocks: ScannedStyleBlock[];
}

function isAsciiAlpha(code: number): boolean {
  return (code >= 65 && code <= 90) || (code >= 97 && code <= 122);
}

function isTagNameChar(ch: string): boolean {
  if (!ch) return false;
  const code = ch.charCodeAt(0);
  return (
    isAsciiAlpha(code) ||
    (code >= 48 && code <= 57) ||
    ch === '-' ||
    ch === '_' ||
    ch === ':' ||
    ch === '.'
  );
}

function isAttrNameChar(ch: string): boolean {
  return (
    ch !== '' &&
    ch !== ' ' &&
    ch !== '\t' &&
    ch !== '\n' &&
    ch !== '\r' &&
    ch !== '=' &&
    ch !== '>' &&
    ch !== '/' &&
    ch !== '{' &&
    ch !== '"' &&
    ch !== "'"
  );
}

const SVELTE_CLOSING_DIRECTIVE = /^\{\s*\/[A-Za-z][\w-]*\s*\}/;
const SVELTE_OPENING_DIRECTIVE =
  /^\{\s*(?:#(?:if|each|await|key|snippet)|:(?:else(?:\s+if)?|then|catch)|@(?:html|const|render|debug))\b/;

function skipBracedExpression(source: string, start: number): number {
  if (source[start] === '{') {
    const head = source.slice(start, start + 48);
    const closeMatch = SVELTE_CLOSING_DIRECTIVE.exec(head);
    if (closeMatch) {
      return start + closeMatch[0].length;
    }
  }

  let index = start;
  let depth = 0;
  let quote: "'" | '"' | '`' | null = null;
  let lastSigChar = '';
  let prevTwoSig = '';
  let lastWord = '';

  if (source[start] === '{') {
    const openMatch = SVELTE_OPENING_DIRECTIVE.exec(
      source.slice(start, start + 48),
    );
    if (openMatch) {
      index = start + openMatch[0].length;
      depth = 1;
      lastSigChar = '(';
    }
  }

  while (index < source.length) {
    const ch = source[index];
    const next = source[index + 1];

    if (quote !== null) {
      if (ch === '\\' && index + 1 < source.length) {
        index += 2;
        continue;
      }
      if (ch === quote) {
        quote = null;
        prevTwoSig = `${lastSigChar}${ch}`;
        lastSigChar = ch;
        lastWord = '';
      }
      index += 1;
      continue;
    }

    if (ch === "'" || ch === '"' || ch === '`') {
      quote = ch;
      index += 1;
      continue;
    }

    if (ch === '/' && next === '/') {
      const nl = source.indexOf('\n', index + 2);
      index = nl === -1 ? source.length : nl + 1;
      continue;
    }

    if (ch === '/' && next === '*') {
      const close = source.indexOf('*/', index + 2);
      index = close === -1 ? source.length : close + 2;
      continue;
    }

    if (ch === '/' && canStartJsRegex(lastSigChar, prevTwoSig, lastWord)) {
      let probe = index + 1;
      let inClass = false;
      let closed = false;
      while (probe < source.length && source[probe] !== '\n') {
        const cur = source[probe];
        if (cur === '\\' && probe + 1 < source.length) {
          probe += 2;
          continue;
        }
        if (cur === '[') inClass = true;
        else if (cur === ']') inClass = false;
        else if (cur === '/' && !inClass) {
          closed = true;
          probe += 1;
          break;
        }
        probe += 1;
      }
      if (closed) {
        while (
          probe < source.length &&
          isAsciiAlpha(source.charCodeAt(probe))
        ) {
          probe += 1;
        }
        prevTwoSig = `${lastSigChar}/`;
        lastSigChar = '/';
        lastWord = '';
        index = probe;
        continue;
      }
    }

    if (ch === '{') {
      depth += 1;
      prevTwoSig = `${lastSigChar}{`;
      lastSigChar = '{';
      lastWord = '';
      index += 1;
      continue;
    }
    if (ch === '}') {
      depth -= 1;
      prevTwoSig = `${lastSigChar}}`;
      lastSigChar = '}';
      lastWord = '';
      if (depth <= 0) return index + 1;
      index += 1;
      continue;
    }

    const code = ch.charCodeAt(0);
    if (
      (code >= 65 && code <= 90) ||
      (code >= 97 && code <= 122) ||
      code === 95 ||
      code === 36
    ) {
      const wordStart = index;
      index += 1;
      while (index < source.length) {
        const c = source.charCodeAt(index);
        if (
          (c >= 65 && c <= 90) ||
          (c >= 97 && c <= 122) ||
          (c >= 48 && c <= 57) ||
          c === 95 ||
          c === 36
        ) {
          index += 1;
        } else {
          break;
        }
      }
      lastWord = source.slice(wordStart, index);
      const tail = lastWord[lastWord.length - 1];
      prevTwoSig = `${lastSigChar}${tail}`;
      lastSigChar = tail;
      continue;
    }

    if (!/\s/.test(ch)) {
      prevTwoSig = `${lastSigChar}${ch}`;
      lastSigChar = ch;
      lastWord = '';
    }
    index += 1;
  }

  return source.length;
}

function scanOpenTagAt(
  source: string,
  tagStart: number,
): ScannedOpenTag | null {
  const first = source.charCodeAt(tagStart + 1);
  if (!isAsciiAlpha(first)) return null;

  let index = tagStart + 2;
  while (index < source.length && isTagNameChar(source[index])) index += 1;
  const tagName = source.slice(tagStart + 1, index);
  const captureAttrs = tagName === 'form' || tagName === 'Form';
  const attributes = new Map<string, ParsedTagAttribute>();

  while (index < source.length) {
    while (index < source.length && /\s/.test(source[index])) index += 1;
    if (index >= source.length) break;

    const ch = source[index];
    if (ch === '>') {
      return {
        tagName,
        offset: tagStart,
        endOffset: index + 1,
        selfClosing: false,
        terminated: true,
        attributes,
      };
    }
    if (ch === '/' && source[index + 1] === '>') {
      return {
        tagName,
        offset: tagStart,
        endOffset: index + 2,
        selfClosing: true,
        terminated: true,
        attributes,
      };
    }
    if (ch === '{') {
      index = skipBracedExpression(source, index);
      continue;
    }

    const nameStart = index;
    while (index < source.length && isAttrNameChar(source[index])) index += 1;
    if (index === nameStart) {
      index += 1;
      continue;
    }
    const attrName = captureAttrs
      ? source.slice(nameStart, index).toLowerCase()
      : '';

    while (index < source.length && /\s/.test(source[index])) index += 1;
    if (source[index] !== '=') {
      if (captureAttrs) {
        attributes.set(attrName, { kind: 'literal', value: '' });
      }
      continue;
    }
    index += 1;
    while (index < source.length && /\s/.test(source[index])) index += 1;
    if (index >= source.length) break;

    const valChar = source[index];
    if (valChar === '"' || valChar === "'") {
      const quote = valChar;
      index += 1;
      const valueStart = index;
      while (index < source.length && source[index] !== quote) index += 1;
      if (captureAttrs) {
        attributes.set(attrName, {
          kind: 'literal',
          value: source.slice(valueStart, index),
        });
      }
      if (index < source.length) index += 1;
      continue;
    }

    if (valChar === '{') {
      const exprEnd = skipBracedExpression(source, index);
      if (captureAttrs) {
        const inner = source
          .slice(index + 1, Math.max(index + 1, exprEnd - 1))
          .trim();
        const quotedLiteral =
          (inner.startsWith("'") &&
            inner.endsWith("'") &&
            !inner.slice(1, -1).includes("'")) ||
          (inner.startsWith('"') &&
            inner.endsWith('"') &&
            !inner.slice(1, -1).includes('"'))
            ? inner.slice(1, -1)
            : null;
        attributes.set(
          attrName,
          quotedLiteral !== null
            ? { kind: 'literal', value: quotedLiteral }
            : { kind: 'expression', value: inner },
        );
      }
      index = exprEnd;
      continue;
    }

    const unquotedStart = index;
    while (
      index < source.length &&
      !/[\s>"'`=]/.test(source[index]) &&
      !(source[index] === '/' && source[index + 1] === '>')
    ) {
      if (source[index] === '{') {
        index = skipBracedExpression(source, index);
      } else {
        index += 1;
      }
    }
    if (captureAttrs) {
      attributes.set(attrName, {
        kind: 'literal',
        value: source.slice(unquotedStart, index),
      });
    }
  }

  return {
    tagName,
    offset: tagStart,
    endOffset: source.length,
    selfClosing: false,
    terminated: false,
    attributes,
  };
}

/**
 * Matches HTML5 & Svelte raw-text end tags (`</script>` / `</style>`). In HTML
 * and Svelte, `<script>` and `<style>` are raw-text elements terminated by the
 * first `</tagName` followed by whitespace, `>`, or `/`—never quote-parsed, so
 * regex literals such as `/['"]/` inside `<script>` cannot swallow the closing
 * `</script>` tag.
 */
function findRawTextCloseTag(
  source: string,
  fromIndex: number,
  lowerTagName: 'script' | 'style',
): { bodyEnd: number; afterClose: number } {
  const needleLen = lowerTagName.length;
  let searchFrom = fromIndex;

  while (searchFrom < source.length) {
    const closeStart = source.indexOf('</', searchFrom);
    if (closeStart === -1) break;

    const candidate = source
      .slice(closeStart + 2, closeStart + 2 + needleLen)
      .toLowerCase();
    if (candidate === lowerTagName) {
      const boundaryIdx = closeStart + 2 + needleLen;
      const boundary = source[boundaryIdx] ?? '';
      if (boundary === '>' || boundary === '/' || /\s/.test(boundary)) {
        const gt = source.indexOf('>', boundaryIdx);
        return {
          bodyEnd: closeStart,
          afterClose: gt === -1 ? source.length : gt + 1,
        };
      }
    }

    searchFrom = closeStart + 2;
  }

  return { bodyEnd: source.length, afterClose: source.length };
}

/**
 * Single forward-pass `O(N)` Svelte scanner. Extracts actual mounted `<form>` /
 * `<Form>` element open tags and `<style>` blocks while skipping HTML comments,
 * `<script>` blocks, `{...}` template expressions (such as escaped code
 * samples), and attribute values on other elements—never rescanning on
 * incomplete or unterminated markup.
 */
function scanSvelteDocument(content: string): ScannedSvelteDocument {
  const formTags: ScannedOpenTag[] = [];
  const styleBlocks: ScannedStyleBlock[] = [];
  let index = 0;

  while (index < content.length) {
    const ch = content[index];

    if (ch === '{') {
      index = skipBracedExpression(content, index);
      continue;
    }

    if (ch !== '<') {
      index = findNextAngleOrBrace(content, index + 1);
      continue;
    }

    if (content.startsWith('<!--', index)) {
      const close = content.indexOf('-->', index + 4);
      index = close === -1 ? content.length : close + 3;
      continue;
    }

    const second = content[index + 1];
    if (second === '/' || second === '!' || second === '?') {
      const close = content.indexOf('>', index + 2);
      index = close === -1 ? content.length : close + 1;
      continue;
    }

    const openTag = scanOpenTagAt(content, index);
    if (!openTag) {
      index += 1;
      continue;
    }

    if (!openTag.terminated) {
      break;
    }

    const lower = openTag.tagName.toLowerCase();
    if (lower === 'script' && !openTag.selfClosing) {
      const closed = findRawTextCloseTag(content, openTag.endOffset, 'script');
      index = closed.afterClose;
      continue;
    }

    if (lower === 'style' && !openTag.selfClosing) {
      const closed = findRawTextCloseTag(content, openTag.endOffset, 'style');
      styleBlocks.push({
        cssStartOffset: openTag.endOffset,
        rawCss: content.slice(openTag.endOffset, closed.bodyEnd),
      });
      index = closed.afterClose;
      continue;
    }

    if (openTag.tagName === 'form' || openTag.tagName === 'Form') {
      formTags.push(openTag);
    }
    index = openTag.endOffset;
  }

  return { formTags, styleBlocks };
}

function findNextAngleOrBrace(content: string, from: number): number {
  for (let i = from; i < content.length; i += 1) {
    const code = content.charCodeAt(i);
    if (code === 60 || code === 123) return i;
  }
  return content.length;
}

interface PostFormBlock {
  actionKey: string;
  actionLabel: string;
  line: number;
}

function extractDistinctPostForms(
  formTags: readonly ScannedOpenTag[],
  lineIndex: LineIndex,
): PostFormBlock[] {
  const distinct = new Map<string, PostFormBlock>();
  let unnamedIndex = 0;

  for (const parsed of formTags) {
    const methodAttr = parsed.attributes.get('method');
    if (
      methodAttr?.kind !== 'literal' ||
      methodAttr.value.trim().toLowerCase() !== 'post'
    ) {
      continue;
    }

    const line = lineIndex.lineAt(parsed.offset);
    const actionAttr = parsed.attributes.get('action');

    let actionKey: string;
    let actionLabel: string;
    if (actionAttr && actionAttr.value.trim() !== '') {
      const trimmed = actionAttr.value.trim();
      if (actionAttr.kind === 'literal') {
        actionKey = `literal:${trimmed}`;
        actionLabel = trimmed;
      } else {
        actionKey = `expr:${trimmed}`;
        actionLabel = `{${trimmed}}`;
      }
    } else {
      unnamedIndex += 1;
      actionKey = `default:${unnamedIndex}`;
      actionLabel = '(default POST)';
    }

    if (!distinct.has(actionKey)) {
      distinct.set(actionKey, { actionKey, actionLabel, line });
    }
  }

  return Array.from(distinct.values());
}

const MEDIA_MAX_WIDTH_HEADER =
  /\(\s*(?:max-(?:width|inline-size)\s*:|(?:width|inline-size)\s*<=?)/i;

function collectContainerMediaEvidence(
  styleBlocks: readonly ScannedStyleBlock[],
  relPath: string,
  content: string,
  existingLineIndex?: LineIndex,
): DesignStandardEvidence[] {
  const evidence: DesignStandardEvidence[] = [];
  let lineIndex: LineIndex | undefined = existingLineIndex;

  for (const block of styleBlocks) {
    const cleanCss = stripCssCommentsPreservingLines(block.rawCss);
    const containerMatch = /@container\b/i.exec(cleanCss);
    if (!containerMatch) continue;

    let searchFrom = containerMatch.index + containerMatch[0].length;
    while (searchFrom < cleanCss.length) {
      const atIdx = cleanCss.indexOf('@', searchFrom);
      if (atIdx === -1) break;
      const headSlice = cleanCss.slice(atIdx, atIdx + 7);
      if (
        headSlice.toLowerCase().startsWith('@media') &&
        !/[A-Za-z0-9_-]/.test(cleanCss[atIdx + 6] ?? '')
      ) {
        const braceIdx = cleanCss.indexOf('{', atIdx + 6);
        const headerEnd = braceIdx === -1 ? cleanCss.length : braceIdx;
        const mediaHeader = cleanCss.slice(atIdx + 6, headerEnd);
        if (MEDIA_MAX_WIDTH_HEADER.test(mediaHeader)) {
          lineIndex ??= new LineIndex(content);
          const containerLine = lineIndex.lineAt(
            block.cssStartOffset + containerMatch.index,
          );
          const mediaLine = lineIndex.lineAt(block.cssStartOffset + atIdx);
          evidence.push({
            filePath: relPath,
            line: mediaLine,
            detail: `@media max-width override appears after @container rule at line ${containerLine}, clobbering container-query responsiveness in split panes and docked shells.`,
          });
        }
        searchFrom = headerEnd + 1;
      } else {
        searchFrom = atIdx + 1;
      }
    }
  }

  return evidence;
}

/**
 * `design/kitchen-sink-route`: flags `+page.svelte` routes exceeding 400 lines
 * or mounting >3 distinct `<form method="POST"` action blocks without sub-route
 * decomposition (#6000, Rule 2 / FN-12).
 */
export function findKitchenSinkRoutes(
  sourceFiles: readonly DesignStandardSourceFile[],
  projectPath: string,
): DesignStandardFinding[] {
  const findings: DesignStandardFinding[] = [];

  for (const file of sourceFiles) {
    if (!PAGE_ROUTE_FILENAME.test(basename(file.path))) continue;

    const relPath = toPosixPath(relative(projectPath, file.path));
    const lineIndex = new LineIndex(file.content);
    const lineCount = lineIndex.logicalLines;
    const scanned = scanSvelteDocument(file.content);
    const postForms = extractDistinctPostForms(scanned.formTags, lineIndex);

    const exceedsLines = lineCount > MAX_SINGLE_JOB_ROUTE_LINES;
    const exceedsForms = postForms.length > MAX_SINGLE_JOB_POST_FORMS;
    if (!exceedsLines && !exceedsForms) continue;

    const evidence: DesignStandardEvidence[] = [];
    if (exceedsLines) {
      evidence.push({
        filePath: relPath,
        line: 1,
        detail: `Route spans ${lineCount} lines (single-job route maximum is ${MAX_SINGLE_JOB_ROUTE_LINES} lines).`,
      });
    }
    if (exceedsForms) {
      for (const form of postForms) {
        evidence.push({
          filePath: relPath,
          line: form.line,
          detail: `Mounts POST form action "${form.actionLabel}" (${postForms.length} distinct POST form blocks on one route; maximum is ${MAX_SINGLE_JOB_POST_FORMS}).`,
        });
      }
    }

    const primaryLine = exceedsForms ? (postForms[0]?.line ?? 1) : 1;
    const reasons: string[] = [];
    if (exceedsLines) {
      reasons.push(`${lineCount} lines > ${MAX_SINGLE_JOB_ROUTE_LINES}`);
    }
    if (exceedsForms) {
      reasons.push(
        `${postForms.length} POST form actions > ${MAX_SINGLE_JOB_POST_FORMS}`,
      );
    }
    const summary = `${relPath} exceeds the single-job route budget (${reasons.join('; ')})`;

    findings.push({
      severity: 'medium',
      area: 'design-standard',
      code: 'design/kitchen-sink-route',
      title: `Kitchen-sink route detected in ${relPath}`,
      message: summary,
      file: `${relPath}:${primaryLine}`,
      evidence,
      recommendation:
        'Give each +page.svelte one primary job (<= 400 lines, <= 3 POST actions): split sibling workflows into sub-routes under a shared sticky <SectionBar>, and move creation or secondary mutation forms to /new, modals, or <details> disclosures (agents/design-standard.md).',
      suggestedIssueTitle: `Decompose kitchen-sink route ${relPath} into single-job sub-routes`,
    });
  }

  return findings;
}

/**
 * `design/container-media-override`: flags `<style>` blocks that declare
 * `@media (max-width: ...)` (or width `<=` range overrides) after `@container`
 * rules, which clobber container-driven layouts when sidebars or docks resize
 * `<main>` (#6000, FN-28).
 */
export function findContainerMediaOverrides(
  sourceFiles: readonly DesignStandardSourceFile[],
  projectPath: string,
): DesignStandardFinding[] {
  const findings: DesignStandardFinding[] = [];

  for (const file of sourceFiles) {
    if (!file.path.endsWith('.svelte')) continue;

    const relPath = toPosixPath(relative(projectPath, file.path));
    const scanned = scanSvelteDocument(file.content);
    const evidence = collectContainerMediaEvidence(
      scanned.styleBlocks,
      relPath,
      file.content,
    );
    if (evidence.length === 0) continue;

    const firstLine = evidence[0]?.line ?? 1;
    findings.push({
      severity: 'medium',
      area: 'design-standard',
      code: 'design/container-media-override',
      title: `${relPath} mixes @media (max-width:) overrides after @container rules`,
      message: `${relPath} declares @media max-width rules after @container queries`,
      file: `${relPath}:${firstLine}`,
      evidence,
      recommendation:
        'Drive component responsiveness inside <SectionPage> exclusively with @container queries (aligned at 34rem / 58rem) and remove trailing @media (max-width: ...) overrides (agents/design-standard.md, FN-28).',
      suggestedIssueTitle: `Remove @media max-width overrides after @container in ${relPath}`,
    });
  }

  return findings;
}

const INSTALLED_CORE_WATCH_GUARD_CANDIDATES = [
  join('dist', 'vite-plugin', 'plugin-contract.js'),
  join('dist', 'vite-plugin', 'index.js'),
  join('dist', 'vite-plugin.js'),
  join('dist', 'plugin-contract.js'),
  join('dist', 'index.js'),
];

function directoryDeclaresWorkspace(dir: string): boolean {
  if (existsSync(join(dir, 'pnpm-workspace.yaml'))) return true;
  const pkgJsonPath = join(dir, 'package.json');
  if (!existsSync(pkgJsonPath)) return false;
  try {
    const parsed = JSON.parse(readFileSync(pkgJsonPath, 'utf-8')) as {
      workspaces?: unknown;
    };
    return (
      Array.isArray(parsed.workspaces) ||
      (typeof parsed.workspaces === 'object' && parsed.workspaces !== null)
    );
  } catch {
    return false;
  }
}

/**
 * Resolves the highest directory Node module resolution from `viteConfigPath`
 * may consult: `projectPath`, lifted to an enclosing pnpm/npm workspace root
 * when `--directory apps/web` reviews a workspace member directly (never
 * escaping past a `.git` root or more than 6 parent levels).
 */
function resolveDependencyCeiling(
  viteConfigPath: string,
  projectPath: string,
): string {
  let ceiling = resolve(projectPath);
  let cursor = dirname(resolve(viteConfigPath));

  for (let hops = 0; hops < 8; hops += 1) {
    if (directoryDeclaresWorkspace(cursor)) {
      if (ceiling.startsWith(`${cursor}${sep}`) || ceiling === cursor) {
        ceiling = cursor;
      }
      break;
    }
    if (existsSync(join(cursor, '.git'))) break;
    const parent = dirname(cursor);
    if (parent === cursor) break;
    cursor = parent;
  }

  return ceiling;
}

/**
 * Resolves `@happyvertical/smrt-core` from `viteConfigPath` walking up to the
 * dependency ceiling (workspace root or `projectPath`), stopping at the FIRST
 * `node_modules/@happyvertical/smrt-core` directory encountered so an older
 * app-local install is never masked by a newer workspace-root install, while a
 * hoisted workspace-root install is still found when `--directory apps/web`
 * reviews a member package directly.
 */
function hasInstalledSmrtWatchGuard(
  viteConfigPath: string,
  projectPath: string,
): boolean {
  const ceiling = resolveDependencyCeiling(viteConfigPath, projectPath);
  let current = dirname(resolve(viteConfigPath));

  for (;;) {
    const coreDir = join(
      current,
      'node_modules',
      '@happyvertical',
      'smrt-core',
    );
    if (existsSync(coreDir)) {
      for (const relCandidate of INSTALLED_CORE_WATCH_GUARD_CANDIDATES) {
        const candidatePath = join(coreDir, relCandidate);
        if (!existsSync(candidatePath)) continue;
        try {
          const text = readFileSync(candidatePath, 'utf-8');
          if (text.includes('**/.smrt/**')) return true;
        } catch {
          // Keep checking remaining candidates in this resolved package.
        }
      }
      return false;
    }

    if (current === ceiling || !current.startsWith(`${ceiling}${sep}`)) {
      break;
    }
    const parent = dirname(current);
    if (parent === current) break;
    current = parent;
  }

  return false;
}

// ---- Single-pass O(N) JS/TS token tree for vite.config.* analysis -----------

type JsNode =
  | { kind: 'ident'; value: string; offset: number }
  | { kind: 'string'; value: string; raw: string; offset: number }
  | { kind: 'regex'; pattern: string; flags: string; offset: number }
  | { kind: 'punct'; value: string; offset: number }
  | {
      kind: 'group';
      open: '{' | '[' | '(';
      children: JsNode[];
      offset: number;
    };

type JsGroupNode = Extract<JsNode, { kind: 'group' }>;

function isJsIdentStart(code: number): boolean {
  return (
    (code >= 65 && code <= 90) ||
    (code >= 97 && code <= 122) ||
    code === 95 ||
    code === 36
  );
}

function isJsIdentPart(code: number): boolean {
  return isJsIdentStart(code) || (code >= 48 && code <= 57);
}

function canStartRegexAfter(prev: JsNode | undefined): boolean {
  if (!prev) return true;
  if (prev.kind === 'punct') {
    return (
      prev.value !== ')' &&
      prev.value !== ']' &&
      prev.value !== '++' &&
      prev.value !== '--'
    );
  }
  if (prev.kind === 'ident') {
    return JS_REGEX_PRECEDING_KEYWORDS.has(prev.value);
  }
  return false;
}

/**
 * Tokenizes comment-stripped JS/TS into a nested `{}` / `[]` / `()` tree in a
 * single strictly linear `O(N)` pass.
 */
function parseJsTokenTree(stripped: string): JsNode[] {
  const root: JsNode[] = [];
  const stack: Array<{ open: '{' | '[' | '('; children: JsNode[] }> = [];
  const currentList = (): JsNode[] =>
    stack.length > 0 ? stack[stack.length - 1].children : root;

  let index = 0;
  while (index < stripped.length) {
    const ch = stripped[index];
    if (/\s/.test(ch)) {
      index += 1;
      continue;
    }

    const code = ch.charCodeAt(0);
    if (isJsIdentStart(code)) {
      const start = index;
      index += 1;
      while (
        index < stripped.length &&
        isJsIdentPart(stripped.charCodeAt(index))
      ) {
        index += 1;
      }
      currentList().push({
        kind: 'ident',
        value: stripped.slice(start, index),
        offset: start,
      });
      continue;
    }

    if (ch === "'" || ch === '"' || ch === '`') {
      const quote = ch;
      const start = index;
      index += 1;
      let unescaped = '';
      while (index < stripped.length) {
        const cur = stripped[index];
        if (cur === '\\' && index + 1 < stripped.length) {
          unescaped += stripped[index + 1];
          index += 2;
          continue;
        }
        if (cur === quote) {
          index += 1;
          break;
        }
        unescaped += cur;
        index += 1;
      }
      currentList().push({
        kind: 'string',
        value: unescaped,
        raw: stripped.slice(start, index),
        offset: start,
      });
      continue;
    }

    if (ch === '/') {
      const list = currentList();
      const prev = list[list.length - 1];
      if (canStartRegexAfter(prev)) {
        const start = index;
        index += 1;
        let inClass = false;
        let closed = false;
        while (index < stripped.length && stripped[index] !== '\n') {
          const cur = stripped[index];
          if (cur === '\\' && index + 1 < stripped.length) {
            index += 2;
            continue;
          }
          if (cur === '[') inClass = true;
          else if (cur === ']') inClass = false;
          else if (cur === '/' && !inClass) {
            closed = true;
            index += 1;
            break;
          }
          index += 1;
        }
        if (closed) {
          const patternEnd = index - 1;
          const flagStart = index;
          while (
            index < stripped.length &&
            isAsciiAlpha(stripped.charCodeAt(index))
          ) {
            index += 1;
          }
          list.push({
            kind: 'regex',
            pattern: stripped.slice(start + 1, patternEnd),
            flags: stripped.slice(flagStart, index),
            offset: start,
          });
          continue;
        }
        index = start;
      }
      currentList().push({ kind: 'punct', value: '/', offset: index });
      index += 1;
      continue;
    }

    if (ch === '{' || ch === '[' || ch === '(') {
      const group: {
        open: '{' | '[' | '(';
        children: JsNode[];
        offset: number;
      } = {
        open: ch,
        children: [],
        offset: index,
      };
      currentList().push({ kind: 'group', ...group });
      stack.push(group);
      index += 1;
      continue;
    }

    if (ch === '}' || ch === ']' || ch === ')') {
      const expected = ch === '}' ? '{' : ch === ']' ? '[' : '(';
      if (stack.length > 0 && stack[stack.length - 1].open === expected) {
        stack.pop();
      }
      index += 1;
      continue;
    }

    if (ch === '=' && stripped[index + 1] === '>') {
      currentList().push({ kind: 'punct', value: '=>', offset: index });
      index += 2;
      continue;
    }

    if (
      (ch === '+' && stripped[index + 1] === '+') ||
      (ch === '-' && stripped[index + 1] === '-') ||
      (ch === '&' && stripped[index + 1] === '&') ||
      (ch === '|' && stripped[index + 1] === '|')
    ) {
      currentList().push({
        kind: 'punct',
        value: stripped.slice(index, index + 2),
        offset: index,
      });
      index += 2;
      continue;
    }

    currentList().push({ kind: 'punct', value: ch, offset: index });
    index += 1;
  }

  return root;
}

type BindingMap = Map<string, JsNode[]>;

function isIdent(
  node: JsNode | undefined,
  expected?: string,
): node is Extract<JsNode, { kind: 'ident' }> {
  return (
    node?.kind === 'ident' &&
    (expected === undefined || node.value === expected)
  );
}

function isPunct(
  node: JsNode | undefined,
  expected?: string,
): node is Extract<JsNode, { kind: 'punct' }> {
  return (
    node?.kind === 'punct' &&
    (expected === undefined || node.value === expected)
  );
}

function collectTopLevelBindings(nodes: readonly JsNode[]): BindingMap {
  const bindings: BindingMap = new Map();
  let index = 0;

  while (index < nodes.length) {
    const node = nodes[index];
    if (
      isIdent(node) &&
      (node.value === 'const' || node.value === 'let' || node.value === 'var')
    ) {
      index += 1;
      while (index < nodes.length) {
        const nameNode = nodes[index];
        if (!isIdent(nameNode)) break;
        index += 1;
        while (
          index < nodes.length &&
          !isPunct(nodes[index], '=') &&
          !isPunct(nodes[index], ';') &&
          !isPunct(nodes[index], ',')
        ) {
          index += 1;
        }
        if (isPunct(nodes[index], '=')) {
          index += 1;
          const exprStart = index;
          while (
            index < nodes.length &&
            !isPunct(nodes[index], ';') &&
            !isPunct(nodes[index], ',') &&
            !(
              isIdent(nodes[index]) &&
              (isIdent(nodes[index], 'const') ||
                isIdent(nodes[index], 'let') ||
                isIdent(nodes[index], 'var') ||
                isIdent(nodes[index], 'export') ||
                isIdent(nodes[index], 'import'))
            )
          ) {
            index += 1;
          }
          bindings.set(nameNode.value, nodes.slice(exprStart, index));
          if (isPunct(nodes[index], ',')) {
            index += 1;
            continue;
          }
        }
        break;
      }
      continue;
    }
    index += 1;
  }

  return bindings;
}

function splitByComma(nodes: readonly JsNode[]): JsNode[][] {
  const parts: JsNode[][] = [];
  let start = 0;
  for (let i = 0; i < nodes.length; i += 1) {
    if (isPunct(nodes[i], ',')) {
      parts.push(nodes.slice(start, i));
      start = i + 1;
    }
  }
  if (start < nodes.length) parts.push(nodes.slice(start));
  return parts;
}

/**
 * Canonical shallow-resolved object literal (`{ ... }` or `Object.assign(...)`),
 * preserving exact JavaScript source-order overwrite semantics across explicit
 * properties and `...spread` entries.
 */
interface ResolvedConfigObject {
  readonly id: number;
  readonly props: ReadonlyMap<string, readonly JsNode[]>;
}

/**
 * One reachable exported configuration branch: an ordered sequence of
 * `ResolvedConfigObject`s combined by `mergeConfig(base, override)`. Distinct
 * `return` paths or `? A : B` ternary arms form separate `ConfigBranch`
 * entries, and EVERY serve-reachable branch must exclude `.smrt` (without
 * exceeding the analysis budget) to suppress `design/smrt-vite-watch-loop`.
 */
type ConfigBranch = readonly ResolvedConfigObject[];

const MAX_BRANCHES_PER_EXPR = 64;
const MAX_ANALYSIS_STEPS = 20_000;
const MAX_EVAL_DEPTH = 64;

class ViteConfigAnalyzer {
  private readonly bindings: BindingMap;
  private readonly singleExprMemo = new Map<string, readonly JsNode[]>();
  private readonly branchesMemo = new Map<string, ConfigBranch[]>();
  private readonly ignoredMemo = new Map<string, boolean>();
  private readonly objectPool = new Map<string, ResolvedConfigObject>();
  private nextObjectId = 1;
  private steps = 0;
  public budgetExceeded = false;

  constructor(bindings: BindingMap) {
    this.bindings = bindings;
  }

  private tick(cost = 1): boolean {
    this.steps += cost;
    if (this.steps > MAX_ANALYSIS_STEPS) {
      this.budgetExceeded = true;
      return false;
    }
    return true;
  }

  private internObject(
    props: ReadonlyMap<string, readonly JsNode[]>,
  ): ResolvedConfigObject {
    const sig = [...props.entries()]
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
      .map(([k, v]) => {
        const first = v[0]?.offset ?? -1;
        const last = v[v.length - 1]?.offset ?? -1;
        return `${k}@${first}:${last}:${v.length}`;
      })
      .join('|');
    const existing = this.objectPool.get(sig);
    if (existing) return existing;
    const created: ResolvedConfigObject = {
      id: this.nextObjectId++,
      props,
    };
    this.objectPool.set(sig, created);
    return created;
  }

  private emptyBranch(): ConfigBranch {
    return [this.internObject(new Map())];
  }

  private dedupeBranches(branches: readonly ConfigBranch[]): ConfigBranch[] {
    if (this.budgetExceeded) return [];
    const seen = new Set<string>();
    const unique: ConfigBranch[] = [];
    for (const branch of branches) {
      if (!this.tick()) return [];
      const key = branch.map((obj) => obj.id).join(',');
      if (seen.has(key)) continue;
      seen.add(key);
      unique.push(branch);
      if (unique.length > MAX_BRANCHES_PER_EXPR) {
        this.budgetExceeded = true;
        return [];
      }
    }
    return unique;
  }

  /**
   * Iteratively resolves a bare identifier chain (`const a = b; const b = c;`)
   * in `O(1)` amortized time with memoization and cycle protection—no recursion
   * and no per-hop `Set` cloning.
   */
  resolveAlias(expr: readonly JsNode[]): readonly JsNode[] {
    if (expr.length !== 1 || expr[0].kind !== 'ident') return expr;

    const startName = expr[0].value;
    const cached = this.singleExprMemo.get(startName);
    if (cached) return cached;

    const trail: string[] = [];
    const seen = new Set<string>();
    let current: readonly JsNode[] = expr;

    while (current.length === 1 && current[0].kind === 'ident') {
      if (!this.tick()) return current;
      const name = current[0].value;
      const memoHit = this.singleExprMemo.get(name);
      if (memoHit) {
        current = memoHit;
        break;
      }
      if (seen.has(name)) break;
      const next = this.bindings.get(name);
      if (!next) break;
      seen.add(name);
      trail.push(name);
      current = next;
    }

    for (const visitedName of trail) {
      this.singleExprMemo.set(visitedName, current);
    }
    return current;
  }

  /**
   * Pre-warms bindings reachable from `roots` in iterative topological
   * post-order so arbitrarily long referenced chains (`const c1 = defineConfig(c0); ...`)
   * resolve in `O(1)` stack depth and `O(N)` total time via memo hits.
   */
  warmBindings(roots?: readonly (readonly JsNode[])[]): void {
    const visited = new Set<string>();
    const topoOrder: string[] = [];

    const collectDeps = (nodes: readonly JsNode[]): string[] => {
      const deps: string[] = [];
      const queue: Array<readonly JsNode[]> = [nodes];
      while (queue.length > 0) {
        const cur = queue.pop() ?? [];
        for (const tok of cur) {
          if (tok.kind === 'ident' && this.bindings.has(tok.value)) {
            deps.push(tok.value);
          } else if (tok.kind === 'group') {
            queue.push(tok.children);
          }
        }
      }
      return deps;
    };

    const seedNames = roots
      ? roots.flatMap((expr) => collectDeps(expr))
      : [...this.bindings.keys()];

    for (const rootName of seedNames) {
      if (visited.has(rootName)) continue;
      const stack: Array<{ name: string; expanded: boolean }> = [
        { name: rootName, expanded: false },
      ];
      while (stack.length > 0) {
        const frame = stack.pop();
        if (!frame) break;
        if (frame.expanded) {
          topoOrder.push(frame.name);
          continue;
        }
        if (visited.has(frame.name)) continue;
        visited.add(frame.name);
        stack.push({ name: frame.name, expanded: true });
        const rhs = this.bindings.get(frame.name);
        if (!rhs) continue;
        for (const dep of collectDeps(rhs)) {
          if (!visited.has(dep)) {
            stack.push({ name: dep, expanded: false });
          }
        }
      }
    }

    for (const name of topoOrder) {
      if (this.budgetExceeded) break;
      const rhs = this.bindings.get(name);
      if (rhs && !this.branchesMemo.has(name)) {
        const resolved = this.resolveServeBranches(rhs);
        if (!this.budgetExceeded) {
          this.branchesMemo.set(name, resolved);
        }
      }
    }
  }

  /**
   * Resolves all serve-reachable `ConfigBranch` alternatives from an expression
   * with memoization, shared-alternative deduplication, and bounded total work.
   */
  resolveServeBranches(initialExpr: readonly JsNode[]): ConfigBranch[] {
    if (this.budgetExceeded) return [];
    const visiting = new Set<string>();

    const evalExpr = (
      rawExpr: readonly JsNode[],
      depth = 0,
    ): ConfigBranch[] => {
      if (this.budgetExceeded || !this.tick()) return [];
      if (depth > MAX_EVAL_DEPTH) {
        this.budgetExceeded = true;
        return [];
      }
      if (rawExpr.length === 1 && rawExpr[0].kind === 'ident') {
        const directCached = this.branchesMemo.get(rawExpr[0].value);
        if (directCached) return directCached;
      }
      const expr = this.resolveAlias(rawExpr);
      if (this.budgetExceeded) return [];

      if (expr.length === 1 && expr[0].kind === 'ident') {
        const name = expr[0].value;
        const cached = this.branchesMemo.get(name);
        if (cached) return cached;
        const bound = this.bindings.get(name);
        if (!bound) return [];
        if (visiting.has(name)) {
          this.budgetExceeded = true;
          return [];
        }
        visiting.add(name);
        const computed = this.dedupeBranches(evalExpr(bound, depth + 1));
        visiting.delete(name);
        if (!this.budgetExceeded) {
          this.branchesMemo.set(name, computed);
        }
        return computed;
      }

      // Arrow function `(env) => body`: evaluate only the body after `=>`.
      const arrowIdx = expr.findIndex((tok) => isPunct(tok, '=>'));
      if (arrowIdx !== -1) {
        return evalExpr(expr.slice(arrowIdx + 1), depth + 1);
      }

      // Top-level conditional `cond ? consequent : alternate`
      const qIdx = expr.findIndex((tok) => isPunct(tok, '?'));
      if (qIdx !== -1) {
        let qDepth = 0;
        let colonIdx = -1;
        for (let i = qIdx + 1; i < expr.length; i += 1) {
          if (isPunct(expr[i], '?')) qDepth += 1;
          else if (isPunct(expr[i], ':')) {
            if (qDepth === 0) {
              colonIdx = i;
              break;
            }
            qDepth -= 1;
          }
        }
        if (colonIdx !== -1) {
          const cond = expr.slice(0, qIdx);
          const consequent = expr.slice(qIdx + 1, colonIdx);
          const alternate = expr.slice(colonIdx + 1);
          const verdict = evaluateServeCondition(cond);
          if (verdict === 'false') return evalExpr(alternate, depth + 1);
          if (verdict === 'true') return evalExpr(consequent, depth + 1);
          return this.dedupeBranches([
            ...evalExpr(consequent, depth + 1),
            ...evalExpr(alternate, depth + 1),
          ]);
        }
      }

      // `mergeConfig(a, b)`: Vite deep-merges arguments in call order.
      if (
        expr.length >= 2 &&
        isIdent(expr[0], 'mergeConfig') &&
        expr[1].kind === 'group' &&
        expr[1].open === '('
      ) {
        const args = splitByComma(expr[1].children);
        let acc: ConfigBranch[] = [[]];
        for (const arg of args) {
          const argBranches = evalExpr(arg, depth + 1);
          if (this.budgetExceeded) return [];
          if (argBranches.length === 0) {
            acc = acc.map((b) => [...b, ...this.emptyBranch()]);
            continue;
          }
          const nextAcc: ConfigBranch[] = [];
          for (const left of acc) {
            for (const right of argBranches) {
              if (!this.tick()) return [];
              nextAcc.push([...left, ...right]);
            }
          }
          acc = this.dedupeBranches(nextAcc);
          if (this.budgetExceeded) return [];
        }
        return acc.filter((b) => b.length > 0);
      }

      // `Object.assign(target, s1, s2)`: shallow-overwrites keys in argument order.
      if (
        expr.length >= 4 &&
        isIdent(expr[0], 'Object') &&
        isPunct(expr[1], '.') &&
        isIdent(expr[2], 'assign') &&
        expr[3].kind === 'group' &&
        expr[3].open === '('
      ) {
        const args = splitByComma(expr[3].children);
        return applyShallowSpreadSequence(
          args.map((arg) => ({ kind: 'spread' as const, expr: arg })),
          depth + 1,
        );
      }

      const branches: ConfigBranch[] = [];
      for (let i = 0; i < expr.length; i += 1) {
        const node = expr[i];
        if (node.kind === 'ident' && this.bindings.has(node.value)) {
          const cached = this.branchesMemo.get(node.value);
          if (cached) {
            branches.push(...cached);
            continue;
          }
          if (!visiting.has(node.value)) {
            visiting.add(node.value);
            const bound = this.bindings.get(node.value);
            const computed = bound
              ? this.dedupeBranches(evalExpr(bound, depth + 1))
              : [];
            visiting.delete(node.value);
            if (!this.budgetExceeded) {
              this.branchesMemo.set(node.value, computed);
            }
            branches.push(...computed);
          }
          continue;
        }
        if (node.kind !== 'group') continue;

        if (node.open === '(') {
          branches.push(...evalExpr(node.children, depth + 1));
          continue;
        }

        if (node.open === '{') {
          const hasFunctionControl = node.children.some(
            (child) =>
              isIdent(child, 'return') ||
              isIdent(child, 'if') ||
              isIdent(child, 'switch'),
          );
          if (hasFunctionControl) {
            branches.push(
              ...evalFunctionBody(node.children, depth + 1).branches,
            );
          } else {
            branches.push(...evalObjectGroup(node, depth + 1));
          }
        }
      }

      return this.dedupeBranches(branches);
    };

    type ObjectEntry =
      | { kind: 'prop'; key: string; value: readonly JsNode[] }
      | { kind: 'spread'; expr: readonly JsNode[] }
      | { kind: 'unknown' };

    const applyShallowSpreadSequence = (
      entries: readonly ObjectEntry[],
      depth: number,
    ): ConfigBranch[] => {
      if (this.budgetExceeded || !this.tick()) return [];
      let partials: Array<Map<string, readonly JsNode[]>> = [new Map()];

      const dedupePartials = (
        maps: Array<Map<string, readonly JsNode[]>>,
      ): Array<Map<string, readonly JsNode[]>> => {
        const seen = new Set<number>();
        const out: Array<Map<string, readonly JsNode[]>> = [];
        for (const m of maps) {
          if (!this.tick()) return [];
          const interned = this.internObject(m);
          if (seen.has(interned.id)) continue;
          seen.add(interned.id);
          out.push(m);
          if (out.length > MAX_BRANCHES_PER_EXPR) {
            this.budgetExceeded = true;
            return [];
          }
        }
        return out;
      };

      for (const entry of entries) {
        if (this.budgetExceeded) return [];
        if (entry.kind === 'prop') {
          for (const m of partials) {
            m.set(entry.key, entry.value);
          }
          continue;
        }
        if (entry.kind === 'unknown') {
          // A computed property `[dynamicKey]: val` may overwrite `server`,
          // `watch`, or `ignored`, so discard previously set keys.
          for (const m of partials) {
            m.clear();
          }
          continue;
        }

        const spreadBranches = evalExpr(entry.expr, depth + 1);
        if (this.budgetExceeded) return [];
        if (spreadBranches.length === 0) {
          // Unresolvable spread (e.g. external import or parameter): any prior
          // properties could be overwritten, while properties AFTER this spread
          // in source order still take effect.
          for (const m of partials) {
            m.clear();
          }
          continue;
        }

        const nextPartials: Array<Map<string, readonly JsNode[]>> = [];
        for (const baseMap of partials) {
          for (const spreadBranch of spreadBranches) {
            if (!this.tick()) return [];
            const combined = new Map(baseMap);
            if (spreadBranch.length === 1) {
              for (const [k, v] of spreadBranch[0].props) {
                combined.set(k, v);
              }
            } else {
              const seenInMerge = new Set<string>();
              for (const obj of spreadBranch) {
                for (const [k, v] of obj.props) {
                  if (seenInMerge.has(k)) {
                    // Two deep-merged objects touched the same top-level key
                    // inside a shallow spread; treat that key conservatively.
                    combined.delete(k);
                  } else {
                    seenInMerge.add(k);
                    combined.set(k, v);
                  }
                }
              }
            }
            nextPartials.push(combined);
          }
        }
        partials = dedupePartials(nextPartials);
        if (this.budgetExceeded) return [];
      }

      return this.dedupeBranches(partials.map((m) => [this.internObject(m)]));
    };

    const evalObjectGroup = (
      group: JsGroupNode,
      depth: number,
    ): ConfigBranch[] => {
      if (group.open !== '{') return [];
      const entries: ObjectEntry[] = [];
      for (const item of splitByComma(group.children)) {
        if (item.length === 0) continue;
        if (
          item.length >= 4 &&
          isPunct(item[0], '.') &&
          isPunct(item[1], '.') &&
          isPunct(item[2], '.')
        ) {
          entries.push({ kind: 'spread', expr: item.slice(3) });
          continue;
        }
        if (item.length === 1 && isIdent(item[0])) {
          entries.push({ kind: 'prop', key: item[0].value, value: [item[0]] });
          continue;
        }
        const colonIdx = item.findIndex((tok) => isPunct(tok, ':'));
        if (colonIdx === 1) {
          const keyTok = item[0];
          if (keyTok.kind === 'ident' || keyTok.kind === 'string') {
            entries.push({
              kind: 'prop',
              key: keyTok.value,
              value: item.slice(2),
            });
            continue;
          }
          if (keyTok.kind === 'group' && keyTok.open === '[') {
            entries.push({ kind: 'unknown' });
          }
        }
      }
      return applyShallowSpreadSequence(entries, depth);
    };

    const evalFunctionBody = (
      tokens: readonly JsNode[],
      depth: number,
    ): { branches: ConfigBranch[]; alwaysReturnsOnServe: boolean } => {
      if (this.budgetExceeded || !this.tick()) {
        return { branches: [], alwaysReturnsOnServe: false };
      }
      if (depth > MAX_EVAL_DEPTH) {
        this.budgetExceeded = true;
        return { branches: [], alwaysReturnsOnServe: false };
      }

      const branches: ConfigBranch[] = [];
      let alwaysReturnsOnServe = false;
      let sawPartialServeReturn = false;
      let i = 0;

      const readBranchStatement = (): readonly JsNode[] => {
        if (
          tokens[i]?.kind === 'group' &&
          (tokens[i] as JsGroupNode).open === '{'
        ) {
          const body = (tokens[i] as JsGroupNode).children;
          i += 1;
          return body;
        }
        if (isIdent(tokens[i], 'if')) {
          // Consume `if (cond) stmt [else stmt]` as a single nested statement
          // so `else if (...)` chains work cleanly.
          const start = i;
          i += 2; // `if` + `(cond)`
          readBranchStatement();
          if (isIdent(tokens[i], 'else')) {
            i += 1;
            readBranchStatement();
          }
          return tokens.slice(start, i);
        }
        const stmtStart = i;
        while (i < tokens.length && !isPunct(tokens[i], ';')) i += 1;
        const slice = tokens.slice(stmtStart, i);
        if (isPunct(tokens[i], ';')) i += 1;
        return slice;
      };

      while (i < tokens.length) {
        if (
          isIdent(tokens[i], 'if') &&
          tokens[i + 1]?.kind === 'group' &&
          (tokens[i + 1] as JsGroupNode).open === '('
        ) {
          const condTokens = (tokens[i + 1] as JsGroupNode).children;
          const verdict = evaluateServeCondition(condTokens);
          i += 2;

          const thenTokens = readBranchStatement();
          let elseTokens: readonly JsNode[] | null = null;
          if (isIdent(tokens[i], 'else')) {
            i += 1;
            elseTokens = readBranchStatement();
          }

          let thenAlways = false;
          if (verdict !== 'false') {
            const thenRes = evalFunctionBody(thenTokens, depth + 1);
            branches.push(...thenRes.branches);
            thenAlways = thenRes.alwaysReturnsOnServe;
            if (thenRes.branches.length > 0) sawPartialServeReturn = true;
            if (verdict === 'true' && thenAlways) {
              alwaysReturnsOnServe = true;
              break;
            }
          }

          let elseAlways = false;
          if (elseTokens !== null && verdict !== 'true') {
            const elseRes = evalFunctionBody(elseTokens, depth + 1);
            branches.push(...elseRes.branches);
            elseAlways = elseRes.alwaysReturnsOnServe;
            if (elseRes.branches.length > 0) sawPartialServeReturn = true;
            if (verdict === 'false' && elseAlways) {
              alwaysReturnsOnServe = true;
              break;
            }
          }

          if (verdict === 'unknown' && thenAlways && elseAlways) {
            alwaysReturnsOnServe = true;
            break;
          }
          continue;
        }

        if (isIdent(tokens[i], 'return')) {
          let end = i + 1;
          while (end < tokens.length && !isPunct(tokens[end], ';')) end += 1;
          const retBranches = evalExpr(tokens.slice(i + 1, end), depth + 1);
          branches.push(
            ...(retBranches.length > 0 ? retBranches : [this.emptyBranch()]),
          );
          alwaysReturnsOnServe = true;
          break;
        }

        i += 1;
      }

      if (!alwaysReturnsOnServe && sawPartialServeReturn) {
        // An unknown conditional returned on one arm while another serve path
        // fell through without an analyzed return; preserve an unguarded branch.
        branches.push(this.emptyBranch());
      }

      return {
        branches: this.dedupeBranches(branches),
        alwaysReturnsOnServe,
      };
    };

    return evalExpr(initialExpr, 0);
  }

  ignoredExprCoversSmrt(initialExpr: readonly JsNode[]): boolean {
    const worklist: Array<readonly JsNode[]> = [initialExpr];
    const seenBindings = new Set<string>();

    while (worklist.length > 0) {
      if (!this.tick()) return false;
      const expr = this.resolveAlias(worklist.pop() ?? []);
      if (this.budgetExceeded) return false;
      for (const node of expr) {
        if (
          node.kind === 'string' &&
          globStringCoversSmrtDirectory(node.value)
        ) {
          return true;
        }
        if (
          node.kind === 'regex' &&
          regexPatternCoversSmrtDirectory(node.pattern, node.flags)
        ) {
          return true;
        }
        if (node.kind === 'group' && (node.open === '[' || node.open === '(')) {
          for (const item of splitByComma(node.children)) {
            worklist.push(item);
          }
        }
        if (node.kind === 'ident') {
          const cached = this.ignoredMemo.get(node.value);
          if (cached === true) return true;
          if (cached === false || seenBindings.has(node.value)) continue;
          const bound = this.bindings.get(node.value);
          if (bound) {
            seenBindings.add(node.value);
            worklist.push(bound);
          }
        }
      }
    }

    for (const name of seenBindings) {
      if (!this.ignoredMemo.has(name)) {
        this.ignoredMemo.set(name, false);
      }
    }
    return false;
  }

  branchIsLibraryBuild(branch: ConfigBranch): boolean {
    let effectiveLib = false;
    for (const configObj of branch) {
      if (!configObj.props.has('build')) continue;
      const buildExpr = configObj.props.get('build');
      if (!buildExpr) {
        effectiveLib = false;
        continue;
      }
      const buildBranches = this.resolveServeBranches(buildExpr);
      if (this.budgetExceeded || buildBranches.length === 0) {
        effectiveLib = false;
        continue;
      }
      effectiveLib = buildBranches.every((subBranch) => {
        let subLib = effectiveLib;
        for (const buildObj of subBranch) {
          if (!buildObj.props.has('lib')) continue;
          const libExpr = buildObj.props.get('lib');
          if (!libExpr) {
            subLib = false;
            continue;
          }
          const resolved = this.resolveAlias(libExpr);
          const isFalsy =
            resolved.length === 1 &&
            (isIdent(resolved[0], 'false') ||
              isIdent(resolved[0], 'null') ||
              isIdent(resolved[0], 'undefined'));
          subLib = !isFalsy;
        }
        return subLib;
      });
    }
    return effectiveLib;
  }

  branchExcludesSmrtFromServerWatch(branch: ConfigBranch): boolean {
    type WatchState = 'none' | 'null' | 'ignored';
    let state: WatchState = 'none';

    const evalWatchSub = (
      watchSub: ConfigBranch,
      initial: WatchState,
    ): WatchState => {
      let cur: WatchState = initial === 'null' ? 'none' : initial;
      for (const watchObj of watchSub) {
        if (!watchObj.props.has('ignored')) continue;
        const ignoredExpr = watchObj.props.get('ignored');
        cur =
          ignoredExpr && this.ignoredExprCoversSmrt(ignoredExpr)
            ? 'ignored'
            : 'none';
      }
      return cur;
    };

    const evalServerSub = (
      serverSub: ConfigBranch,
      initial: WatchState,
    ): WatchState => {
      let cur = initial;
      for (const serverObj of serverSub) {
        if (!serverObj.props.has('watch')) continue;
        const watchExpr = serverObj.props.get('watch');
        if (!watchExpr) {
          cur = 'none';
          continue;
        }
        const resolvedWatch = this.resolveAlias(watchExpr);
        if (resolvedWatch.length === 1 && isIdent(resolvedWatch[0], 'null')) {
          cur = 'null';
          continue;
        }
        if (
          resolvedWatch.length === 1 &&
          (isIdent(resolvedWatch[0], 'undefined') ||
            isIdent(resolvedWatch[0], 'false'))
        ) {
          cur = 'none';
          continue;
        }
        const watchBranches = this.resolveServeBranches(resolvedWatch);
        if (this.budgetExceeded || watchBranches.length === 0) {
          cur = 'none';
          continue;
        }
        const states = watchBranches.map((wb) => evalWatchSub(wb, cur));
        if (states.every((s) => s === 'ignored')) cur = 'ignored';
        else if (states.every((s) => s !== 'none')) cur = 'ignored';
        else cur = 'none';
      }
      return cur;
    };

    for (const configObj of branch) {
      if (!configObj.props.has('server')) continue;
      const serverExpr = configObj.props.get('server');
      if (!serverExpr) {
        state = 'none';
        continue;
      }
      const resolvedServer = this.resolveAlias(serverExpr);
      if (
        resolvedServer.length === 1 &&
        (isIdent(resolvedServer[0], 'undefined') ||
          isIdent(resolvedServer[0], 'null'))
      ) {
        state = 'none';
        continue;
      }
      const serverBranches = this.resolveServeBranches(serverExpr);
      if (this.budgetExceeded || serverBranches.length === 0) {
        state = 'none';
        continue;
      }
      const states = serverBranches.map((sb) => evalServerSub(sb, state));
      if (states.every((s) => s === 'null')) state = 'null';
      else if (states.every((s) => s !== 'none')) state = 'ignored';
      else state = 'none';
    }

    return !this.budgetExceeded && state !== 'none';
  }
}

type ServeConditionVerdict = 'true' | 'false' | 'unknown';

function splitByOperator(
  tokens: readonly JsNode[],
  op: '||' | '&&',
): JsNode[][] {
  const parts: JsNode[][] = [];
  let start = 0;
  for (let i = 0; i < tokens.length; i += 1) {
    if (isPunct(tokens[i], op)) {
      parts.push(tokens.slice(start, i));
      start = i + 1;
    }
  }
  if (parts.length > 0) {
    parts.push(tokens.slice(start));
  }
  return parts;
}

/**
 * Evaluates a `ConfigEnv` condition under `command === 'serve'` using
 * three-valued Kleene logic (`'true' | 'false' | 'unknown'`). Compound
 * conditions like `command === 'serve' && mode === 'test'` evaluate to
 * `'unknown'` so both branches remain serve-reachable.
 */
function evaluateServeCondition(
  rawTokens: readonly JsNode[],
): ServeConditionVerdict {
  let tokens = rawTokens;
  while (
    tokens.length === 1 &&
    tokens[0].kind === 'group' &&
    tokens[0].open === '('
  ) {
    tokens = tokens[0].children;
  }
  if (tokens.length === 0) return 'unknown';

  const orArms = splitByOperator(tokens, '||');
  if (orArms.length > 1) {
    let allFalse = true;
    for (const arm of orArms) {
      const res = evaluateServeCondition(arm);
      if (res === 'true') return 'true';
      if (res !== 'false') allFalse = false;
    }
    return allFalse ? 'false' : 'unknown';
  }

  const andArms = splitByOperator(tokens, '&&');
  if (andArms.length > 1) {
    let allTrue = true;
    for (const arm of andArms) {
      const res = evaluateServeCondition(arm);
      if (res === 'false') return 'false';
      if (res !== 'true') allTrue = false;
    }
    return allTrue ? 'true' : 'unknown';
  }

  if (isPunct(tokens[0], '!')) {
    const inner = evaluateServeCondition(tokens.slice(1));
    if (inner === 'true') return 'false';
    if (inner === 'false') return 'true';
    return 'unknown';
  }

  for (const tok of tokens) {
    if (tok.kind !== 'ident' && tok.kind !== 'punct' && tok.kind !== 'string') {
      return 'unknown';
    }
  }

  const text = tokens
    .map((tok) => {
      if (tok.kind === 'ident' || tok.kind === 'punct') return tok.value;
      if (tok.kind === 'string') return `'${tok.value}'`;
      return '?';
    })
    .join('');

  const cmd = '(?:[A-Za-z_$][\\w$]*\\.)?command';
  if (
    new RegExp(`^${cmd}===?'serve'$`).test(text) ||
    new RegExp(`^'serve'===?${cmd}$`).test(text) ||
    new RegExp(`^${cmd}!==?'build'$`).test(text) ||
    new RegExp(`^'build'!==?${cmd}$`).test(text)
  ) {
    return 'true';
  }
  if (
    new RegExp(`^${cmd}===?'build'$`).test(text) ||
    new RegExp(`^'build'===?${cmd}$`).test(text) ||
    new RegExp(`^${cmd}!==?'serve'$`).test(text) ||
    new RegExp(`^'serve'!==?${cmd}$`).test(text)
  ) {
    return 'false';
  }
  return 'unknown';
}

function findExportedExpressions(root: readonly JsNode[]): JsNode[][] {
  const exported: JsNode[][] = [];

  for (let i = 0; i < root.length - 1; i += 1) {
    if (isIdent(root[i], 'export') && isIdent(root[i + 1], 'default')) {
      let end = i + 2;
      while (end < root.length && !isPunct(root[end], ';')) {
        end += 1;
      }
      exported.push(root.slice(i + 2, end));
      i = end;
      continue;
    }

    if (
      isIdent(root[i], 'module') &&
      isPunct(root[i + 1], '.') &&
      isIdent(root[i + 2], 'exports') &&
      isPunct(root[i + 3], '=')
    ) {
      let end = i + 4;
      while (end < root.length && !isPunct(root[end], ';')) {
        end += 1;
      }
      exported.push(root.slice(i + 4, end));
      i = end;
    }
  }

  return exported;
}

// Checks whether a single glob string covers the entire generated `.smrt/`
// directory (for example `.smrt/**`, `.smrt/`, `.smrt`, `./.smrt/**`, or the
// root globstar variant), rejecting narrow subpaths such as `.smrt/cache/**`
// or `.smrt/manifest.json` that leave sibling generated files watched.
function globStringCoversSmrtDirectory(rawValue: string): boolean {
  const normalized = rawValue.trim().replace(/\\/g, '/');
  return /^(?:\*\*\/|\.?\/)?\.smrt(?:\/\*\*|\/)?$/.test(normalized);
}

/**
 * Accepts only regex patterns that provably cover the entire `.smrt` directory
 * under Vite's effective absolute-path watcher semantics (rejecting incompatible
 * start anchors such as `/^\.smrt/` as well as child subpath restrictions such
 * as `/\.smrt\/(?:cache|logs)/`).
 */
function regexPatternCoversSmrtDirectory(pattern: string, flags = ''): boolean {
  const trimmed = pattern.trim();
  const structurallyWholeDir =
    /^(?:\^\.\*(?:\\\/|\/)?|\.\*(?:\\\/|\/)?|\(\?:\^\|(?:\\\/|\/)\)|\\\/|\/)?\\\.smrt(?:\\\/|\/|\(\?:\\\/\|\$\)|\(\?:\/\|\$\)|\\b|\.\*)?$/.test(
      trimmed,
    );
  if (!structurallyWholeDir) return false;

  try {
    const safeFlags = flags.replace(/[gy]/g, '');
    const re = new RegExp(trimmed, safeFlags);
    const requiresTrailingSlash = /(?:\\\/|\/)$/.test(trimmed);
    if (!requiresTrailingSlash && !re.test('/workspace/app/.smrt')) {
      return false;
    }
    return (
      re.test('/workspace/app/.smrt/manifest.json') &&
      re.test('/workspace/app/.smrt/cache/entry.json') &&
      !re.test('/workspace/app/src/routes/+page.svelte')
    );
  } catch {
    return false;
  }
}

/**
 * `design/smrt-vite-watch-loop`: flags `vite.config.*` files using `smrtPlugin`
 * (or `smrtConsumer` / `smrt`) without `.smrt` in `server.watch.ignored`
 * when not already guarded by an installed `@happyvertical/smrt-core` carrying
 * the automatic `server.watch.ignored` hook (#6000, FN-03).
 */
export function findSmrtViteWatchLoops(
  sourceFiles: readonly DesignStandardSourceFile[],
  projectPath: string,
): DesignStandardFinding[] {
  const findings: DesignStandardFinding[] = [];

  for (const file of sourceFiles) {
    if (!VITE_CONFIG_FILENAME.test(basename(file.path))) continue;

    const stripped = stripJsCommentsPreservingLines(file.content);
    const pluginCall =
      /\b(smrtPlugin|smrtConsumer)\s*\(/.exec(stripped) ??
      (/@happyvertical\/smrt-core\/vite\b/.test(stripped)
        ? /\b(smrt)\s*\(/.exec(stripped)
        : null);
    if (!pluginCall) continue;

    if (/\bcreatePackageConfig\s*\(/.test(stripped)) continue;

    const rootTokens = parseJsTokenTree(stripped);
    const bindings = collectTopLevelBindings(rootTokens);
    const analyzer = new ViteConfigAnalyzer(bindings);
    const exportedExprs = findExportedExpressions(rootTokens);
    analyzer.warmBindings(exportedExprs);
    const serveBranches = exportedExprs.flatMap((expr) =>
      analyzer.resolveServeBranches(expr),
    );

    if (
      !analyzer.budgetExceeded &&
      serveBranches.length > 0 &&
      serveBranches.every((branch) => analyzer.branchIsLibraryBuild(branch)) &&
      !analyzer.budgetExceeded
    ) {
      continue;
    }
    if (
      !analyzer.budgetExceeded &&
      serveBranches.length > 0 &&
      serveBranches.every((branch) =>
        analyzer.branchExcludesSmrtFromServerWatch(branch),
      ) &&
      !analyzer.budgetExceeded
    ) {
      continue;
    }
    if (hasInstalledSmrtWatchGuard(file.path, projectPath)) continue;

    const relPath = toPosixPath(relative(projectPath, file.path));
    const callLine = new LineIndex(file.content).lineAt(pluginCall.index);
    const pluginName = pluginCall[1];

    findings.push({
      severity: 'medium',
      area: 'design-standard',
      code: 'design/smrt-vite-watch-loop',
      title: `${relPath} uses ${pluginName}() without ignoring **/.smrt/** in Vite server.watch`,
      message: `${relPath} invokes ${pluginName}() without **/.smrt/** in server.watch.ignored`,
      file: `${relPath}:${callLine}`,
      evidence: [
        {
          filePath: relPath,
          line: callLine,
          detail: `${pluginName}() writes .smrt/manifest.json, .smrt/register.js, and .smrt/build-schema.js; without server.watch.ignored: ['**/.smrt/**'] (or an upgraded @happyvertical/smrt-core that auto-injects it), Vite 8 restarts infinitely during dev.`,
        },
      ],
      recommendation:
        "Add `server: { watch: { ignored: ['**/.smrt/**'] } }` to vite.config or upgrade @happyvertical/smrt-core to a release that auto-injects the .smrt watcher ignore (agents/design-standard.md, FN-03).",
      suggestedIssueTitle: `Ignore **/.smrt/** in ${relPath} server.watch to prevent Vite dev restart loops`,
    });
  }

  return findings;
}

export function findDesignStandardViolations(
  sourceFiles: readonly DesignStandardSourceFile[],
  projectPath: string,
): DesignStandardFinding[] {
  return [
    ...findKitchenSinkRoutes(sourceFiles, projectPath),
    ...findContainerMediaOverrides(sourceFiles, projectPath),
    ...findSmrtViteWatchLoops(sourceFiles, projectPath),
  ];
}
