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
  let braceDepth = 0;
  const templateBraceStack: number[] = [];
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
      if (quote === '`' && ch === '$' && next === '{') {
        out.push('{');
        braceDepth += 1;
        templateBraceStack.push(braceDepth);
        quote = null;
        prevTwoSig = '${';
        lastSigChar = '{';
        lastWord = '';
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

    if (ch === '{') {
      braceDepth += 1;
      out.push(ch);
      prevTwoSig = `${lastSigChar}{`;
      lastSigChar = '{';
      lastWord = '';
      index += 1;
      continue;
    }

    if (ch === '}') {
      out.push(ch);
      if (
        templateBraceStack.length > 0 &&
        templateBraceStack[templateBraceStack.length - 1] === braceDepth
      ) {
        templateBraceStack.pop();
        braceDepth -= 1;
        quote = '`';
        index += 1;
        continue;
      }
      if (braceDepth > 0) braceDepth -= 1;
      prevTwoSig = `${lastSigChar}}`;
      lastSigChar = '}';
      lastWord = '';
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
      const precededByDot = lastSigChar === '.';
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
      lastWord = precededByDot ? '' : word;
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
  const templateBraceStack: number[] = [];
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
      if (quote === '`' && ch === '$' && next === '{') {
        depth += 1;
        templateBraceStack.push(depth);
        quote = null;
        prevTwoSig = '${';
        lastSigChar = '{';
        lastWord = '';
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
      if (
        templateBraceStack.length > 0 &&
        templateBraceStack[templateBraceStack.length - 1] === depth
      ) {
        templateBraceStack.pop();
        depth -= 1;
        quote = '`';
        index += 1;
        continue;
      }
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
      const precededByDot = lastSigChar === '.';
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
      const tail = word[word.length - 1];
      prevTwoSig = `${lastSigChar}${tail}`;
      lastSigChar = tail;
      lastWord = precededByDot ? '' : word;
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
      let hasInterpolation = false;
      while (index < source.length && source[index] !== quote) {
        if (source[index] === '{') {
          hasInterpolation = true;
          index = skipBracedExpression(source, index);
        } else {
          index += 1;
        }
      }
      if (captureAttrs) {
        attributes.set(attrName, {
          kind: hasInterpolation ? 'expression' : 'literal',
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

function canStartRegexAfter(
  prev: JsNode | undefined,
  prevPrev: JsNode | undefined,
): boolean {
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
    if (prevPrev?.kind === 'punct' && prevPrev.value === '.') {
      return false;
    }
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
      let hasTemplateInterpolation = false;
      while (index < stripped.length) {
        const cur = stripped[index];
        if (cur === '\\' && index + 1 < stripped.length) {
          unescaped += stripped[index + 1];
          index += 2;
          continue;
        }
        if (quote === '`' && cur === '$' && stripped[index + 1] === '{') {
          hasTemplateInterpolation = true;
          index = skipBracedExpression(stripped, index + 1);
          continue;
        }
        if (cur === quote) {
          index += 1;
          break;
        }
        unescaped += cur;
        index += 1;
      }
      if (hasTemplateInterpolation) {
        currentList().push({
          kind: 'punct',
          value: 'template-expr',
          offset: start,
        });
      } else {
        currentList().push({
          kind: 'string',
          value: unescaped,
          raw: stripped.slice(start, index),
          offset: start,
        });
      }
      continue;
    }

    if (ch === '/') {
      const list = currentList();
      const prev = list[list.length - 1];
      const prevPrev = list[list.length - 2];
      if (canStartRegexAfter(prev, prevPrev)) {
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

    const three = stripped.slice(index, index + 3);
    if (
      three === '===' ||
      three === '!==' ||
      three === '&&=' ||
      three === '||=' ||
      three === '??=' ||
      three === '**=' ||
      three === '<<=' ||
      three === '>>='
    ) {
      currentList().push({ kind: 'punct', value: three, offset: index });
      index += 3;
      continue;
    }

    const two = stripped.slice(index, index + 2);
    if (
      two === '=>' ||
      two === '++' ||
      two === '--' ||
      two === '&&' ||
      two === '||' ||
      two === '??' ||
      two === '==' ||
      two === '!=' ||
      two === '<=' ||
      two === '>=' ||
      two === '+=' ||
      two === '-=' ||
      two === '*=' ||
      two === '/=' ||
      two === '%=' ||
      two === '**' ||
      two === '<<' ||
      two === '>>'
    ) {
      currentList().push({ kind: 'punct', value: two, offset: index });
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

type RelevantKey = 'server' | 'watch' | 'ignored' | 'build' | 'lib';
const RELEVANT_KEYS: readonly RelevantKey[] = [
  'server',
  'watch',
  'ignored',
  'build',
  'lib',
];
const RELEVANT_KEY_SET = new Set<string>(RELEVANT_KEYS);

interface PropSlot {
  readonly mayExist: boolean;
  readonly mustExist: boolean;
  readonly value: AbstractVal;
}

/**
 * Finite `O(1)` abstract domain value summarizing any Vite config expression
 * across the 5 relevant config keys (`server`, `watch`, `ignored`, `build`, `lib`).
 * Every `joinVal`, shallow spread, and `mergeViteConfigs` operation runs in
 * bounded `O(1)` space—eliminating branch-list and merge-sequence blowups while
 * preserving sound `unknown` results on unresolved arms.
 */
interface AbstractVal {
  readonly kind: 'unknown' | 'exact';
  readonly mustBePlainObject: boolean;
  readonly mustBeArray: boolean;
  readonly mustBeNull: boolean;
  readonly mustBeUndefined: boolean;
  readonly mustBeNullish: boolean;
  readonly mustBeTruthyNonNullish: boolean;
  readonly mustCoverSmrtIgnore: boolean;
  readonly mustExcludeAsWatchVal: boolean;
  readonly mayHaveUnknownKeys: boolean;
  readonly props: Readonly<Partial<Record<RelevantKey, PropSlot>>>;
  readonly callable?: {
    readonly params: readonly JsNode[];
    readonly body: readonly JsNode[];
    readonly isBlockBody: boolean;
  };
}

const UNKNOWN_VAL: AbstractVal = {
  kind: 'unknown',
  mustBePlainObject: false,
  mustBeArray: false,
  mustBeNull: false,
  mustBeUndefined: false,
  mustBeNullish: false,
  mustBeTruthyNonNullish: false,
  mustCoverSmrtIgnore: false,
  mustExcludeAsWatchVal: false,
  mayHaveUnknownKeys: true,
  props: {},
};

const NULL_VAL: AbstractVal = {
  kind: 'exact',
  mustBePlainObject: false,
  mustBeArray: false,
  mustBeNull: true,
  mustBeUndefined: false,
  mustBeNullish: true,
  mustBeTruthyNonNullish: false,
  mustCoverSmrtIgnore: false,
  mustExcludeAsWatchVal: true,
  mayHaveUnknownKeys: false,
  props: {},
};

const UNDEFINED_VAL: AbstractVal = {
  kind: 'exact',
  mustBePlainObject: false,
  mustBeArray: false,
  mustBeNull: false,
  mustBeUndefined: true,
  mustBeNullish: true,
  mustBeTruthyNonNullish: false,
  mustCoverSmrtIgnore: false,
  mustExcludeAsWatchVal: false,
  mayHaveUnknownKeys: false,
  props: {},
};

const FALSE_VAL: AbstractVal = {
  kind: 'exact',
  mustBePlainObject: false,
  mustBeArray: false,
  mustBeNull: false,
  mustBeUndefined: false,
  mustBeNullish: false,
  mustBeTruthyNonNullish: false,
  mustCoverSmrtIgnore: false,
  mustExcludeAsWatchVal: false,
  mayHaveUnknownKeys: false,
  props: {},
};

const TRUE_VAL: AbstractVal = {
  kind: 'exact',
  mustBePlainObject: false,
  mustBeArray: false,
  mustBeNull: false,
  mustBeUndefined: false,
  mustBeNullish: false,
  mustBeTruthyNonNullish: true,
  mustCoverSmrtIgnore: false,
  mustExcludeAsWatchVal: false,
  mayHaveUnknownKeys: false,
  props: {},
};

function makePrimitiveVal(opts: {
  truthy: boolean;
  coversSmrt: boolean;
}): AbstractVal {
  return {
    kind: 'exact',
    mustBePlainObject: false,
    mustBeArray: false,
    mustBeNull: false,
    mustBeUndefined: false,
    mustBeNullish: false,
    mustBeTruthyNonNullish: opts.truthy,
    mustCoverSmrtIgnore: opts.coversSmrt,
    mustExcludeAsWatchVal: false,
    mayHaveUnknownKeys: false,
    props: {},
  };
}

function makeArrayVal(coversSmrt: boolean): AbstractVal {
  return {
    kind: 'exact',
    mustBePlainObject: false,
    mustBeArray: true,
    mustBeNull: false,
    mustBeUndefined: false,
    mustBeNullish: false,
    mustBeTruthyNonNullish: true,
    mustCoverSmrtIgnore: coversSmrt,
    mustExcludeAsWatchVal: false,
    mayHaveUnknownKeys: false,
    props: {},
  };
}

function makePlainObjectVal(
  props: Partial<Record<RelevantKey, PropSlot>>,
  mayHaveUnknownKeys: boolean,
): AbstractVal {
  const ignoredSlot = props.ignored;
  const coversViaIgnored = Boolean(
    ignoredSlot?.mustExist &&
      ignoredSlot.value.kind === 'exact' &&
      ignoredSlot.value.mustCoverSmrtIgnore,
  );
  return {
    kind: 'exact',
    mustBePlainObject: true,
    mustBeArray: false,
    mustBeNull: false,
    mustBeUndefined: false,
    mustBeNullish: false,
    mustBeTruthyNonNullish: true,
    mustCoverSmrtIgnore: false,
    mustExcludeAsWatchVal: coversViaIgnored,
    mayHaveUnknownKeys,
    props,
  };
}

function getSlot(val: AbstractVal, key: RelevantKey): PropSlot {
  if (val.kind === 'unknown') {
    return { mayExist: true, mustExist: false, value: UNKNOWN_VAL };
  }
  const direct = val.props[key];
  if (direct) return direct;
  if (val.mustBeNullish) {
    return { mayExist: false, mustExist: false, value: UNDEFINED_VAL };
  }
  if (val.mayHaveUnknownKeys || !val.mustBePlainObject) {
    return { mayExist: true, mustExist: false, value: UNKNOWN_VAL };
  }
  return { mayExist: false, mustExist: false, value: UNDEFINED_VAL };
}

function pruneValDepth(val: AbstractVal, maxDepth: number): AbstractVal {
  if (val.kind === 'unknown' || maxDepth <= 0) {
    return {
      ...val,
      props: {},
      callable: undefined,
    };
  }
  const prunedProps: Partial<Record<RelevantKey, PropSlot>> = {};
  for (const key of RELEVANT_KEYS) {
    const slot = val.props[key];
    if (!slot) continue;
    prunedProps[key] = {
      mayExist: slot.mayExist,
      mustExist: slot.mustExist,
      value: pruneValDepth(slot.value, maxDepth - 1),
    };
  }
  return { ...val, props: prunedProps };
}

function joinVal(a: AbstractVal, b: AbstractVal, depth = 0): AbstractVal {
  if (depth > 4 || a.kind === 'unknown' || b.kind === 'unknown') {
    return UNKNOWN_VAL;
  }
  const props: Partial<Record<RelevantKey, PropSlot>> = {};
  for (const key of RELEVANT_KEYS) {
    const sa = getSlot(a, key);
    const sb = getSlot(b, key);
    if (!sa.mayExist && !sb.mayExist) continue;
    const joinedValue =
      sa.mayExist && sb.mayExist
        ? joinVal(sa.value, sb.value, depth + 1)
        : sa.mayExist
          ? sa.value
          : sb.value;
    props[key] = {
      mayExist: sa.mayExist || sb.mayExist,
      mustExist: sa.mustExist && sb.mustExist,
      value: joinedValue,
    };
  }
  return {
    kind: 'exact',
    mustBePlainObject: a.mustBePlainObject && b.mustBePlainObject,
    mustBeArray: a.mustBeArray && b.mustBeArray,
    mustBeNull: a.mustBeNull && b.mustBeNull,
    mustBeUndefined: a.mustBeUndefined && b.mustBeUndefined,
    mustBeNullish: a.mustBeNullish && b.mustBeNullish,
    mustBeTruthyNonNullish:
      a.mustBeTruthyNonNullish && b.mustBeTruthyNonNullish,
    mustCoverSmrtIgnore: a.mustCoverSmrtIgnore && b.mustCoverSmrtIgnore,
    mustExcludeAsWatchVal: a.mustExcludeAsWatchVal && b.mustExcludeAsWatchVal,
    mayHaveUnknownKeys: a.mayHaveUnknownKeys || b.mayHaveUnknownKeys,
    props,
  };
}

/**
 * Abstract counterpart of Vite 8's `mergeConfigRecursively(defaults, overrides)`
 * in `O(1)` time and `O(1)` memory. Matches Vite's exact `if (value == null) continue;`
 * skip rule, array concatenation on `ignored`, and recursive plain-object merge.
 */
function mergeViteConfigs(
  defaults: AbstractVal,
  overrides: AbstractVal,
  depth = 0,
): AbstractVal {
  if (
    depth > 4 ||
    defaults.kind === 'unknown' ||
    overrides.kind === 'unknown' ||
    !defaults.mustBePlainObject ||
    !overrides.mustBePlainObject
  ) {
    return UNKNOWN_VAL;
  }

  const mergePresentProperty = (
    key: RelevantKey,
    existing: AbstractVal,
    incoming: AbstractVal,
  ): AbstractVal => {
    if (existing.kind === 'unknown' || incoming.kind === 'unknown') {
      return UNKNOWN_VAL;
    }
    if (incoming.mustBeNullish) {
      return existing;
    }
    if (existing.mustBeNullish) {
      return incoming;
    }
    if (key === 'ignored' && (existing.mustBeArray || incoming.mustBeArray)) {
      return makeArrayVal(
        existing.mustCoverSmrtIgnore || incoming.mustCoverSmrtIgnore,
      );
    }
    if (existing.mustBePlainObject && incoming.mustBePlainObject) {
      return mergeViteConfigs(existing, incoming, depth + 1);
    }
    if (
      !existing.mustBePlainObject &&
      !incoming.mustBePlainObject &&
      !existing.mustBeArray &&
      !incoming.mustBeArray
    ) {
      return incoming;
    }
    return UNKNOWN_VAL;
  };

  const mergedProps: Partial<Record<RelevantKey, PropSlot>> = {};
  for (const key of RELEVANT_KEYS) {
    const sa = getSlot(defaults, key);
    const sb = getSlot(overrides, key);
    if (!sa.mayExist && !sb.mayExist) continue;
    if (!sb.mayExist) {
      mergedProps[key] = sa;
      continue;
    }
    if (sb.mustExist && sb.value.kind === 'exact' && sb.value.mustBeNullish) {
      if (sa.mayExist) mergedProps[key] = sa;
      continue;
    }
    if (!sa.mayExist) {
      const mayBeNullish =
        sb.value.kind === 'unknown' ||
        (!sb.value.mustBeTruthyNonNullish && !sb.value.mustBePlainObject);
      mergedProps[key] = {
        mayExist: true,
        mustExist: sb.mustExist && !mayBeNullish,
        value: sb.value,
      };
      continue;
    }
    if (sa.mustExist && sb.mustExist) {
      mergedProps[key] = {
        mayExist: true,
        mustExist: true,
        value: mergePresentProperty(key, sa.value, sb.value),
      };
      continue;
    }
    const bothPresent = mergePresentProperty(key, sa.value, sb.value);
    const fallback = sa.mayExist ? sa.value : sb.value;
    mergedProps[key] = {
      mayExist: true,
      mustExist: sa.mustExist,
      value: joinVal(bothPresent, fallback, depth + 1),
    };
  }

  return makePlainObjectVal(
    mergedProps,
    defaults.mayHaveUnknownKeys || overrides.mayHaveUnknownKeys,
  );
}

interface CallbackEnvScope {
  readonly commandIdent: string | null;
  readonly envIdent: string | null;
  readonly shadowed: ReadonlySet<string>;
}

const NO_ENV_SCOPE: CallbackEnvScope = {
  commandIdent: null,
  envIdent: null,
  shadowed: new Set(),
};

const ASSIGN_OPERATORS = new Set([
  '=',
  '+=',
  '-=',
  '*=',
  '/=',
  '%=',
  '**=',
  '<<=',
  '>>=',
  '&&=',
  '||=',
  '??=',
]);

function isAssignOrUpdateAfter(tok: JsNode | undefined): boolean {
  return (
    tok?.kind === 'punct' &&
    (ASSIGN_OPERATORS.has(tok.value) ||
      tok.value === '++' ||
      tok.value === '--')
  );
}

const OBJECT_READONLY_METHODS = new Set([
  'keys',
  'values',
  'entries',
  'hasOwn',
  'is',
  'isFrozen',
  'isSealed',
  'isExtensible',
  'freeze',
  'getPrototypeOf',
  'getOwnPropertyNames',
  'getOwnPropertySymbols',
  'getOwnPropertyDescriptor',
  'getOwnPropertyDescriptors',
]);

const REFLECT_READONLY_METHODS = new Set([
  'get',
  'has',
  'ownKeys',
  'isExtensible',
  'getPrototypeOf',
  'getOwnPropertyDescriptor',
]);

function unwrapSingleIdentInParens(node: JsNode | undefined): string | null {
  let cur = node;
  let guard = 0;
  while (cur?.kind === 'group' && cur.open === '(' && guard < 64) {
    const inner = stripTsTypeAssertions(cur.children);
    if (inner.length !== 1) return null;
    cur = inner[0];
    guard += 1;
  }
  return cur?.kind === 'ident' ? cur.value : null;
}

function isReadonlyInspectorCallAt(
  list: readonly JsNode[],
  callGroupIndex: number,
): boolean {
  // Matches `Boolean(...)`, `Object.<readonly>(...)`, `Reflect.<readonly>(...)`,
  // `JSON.stringify(...)`, or `console.<method>(...)`.
  const prev1 = list[callGroupIndex - 1];
  const prev2 = list[callGroupIndex - 2];
  const prev3 = list[callGroupIndex - 3];
  if (
    prev1?.kind === 'ident' &&
    prev1.value === 'Boolean' &&
    !isPunct(prev2, '.')
  ) {
    return true;
  }
  if (
    prev1?.kind === 'ident' &&
    isPunct(prev2, '.') &&
    prev3?.kind === 'ident' &&
    !isPunct(list[callGroupIndex - 4], '.')
  ) {
    if (prev3.value === 'Object')
      return OBJECT_READONLY_METHODS.has(prev1.value);
    if (prev3.value === 'Reflect') {
      return REFLECT_READONLY_METHODS.has(prev1.value);
    }
    if (prev3.value === 'JSON') return prev1.value === 'stringify';
    if (prev3.value === 'console') return true;
  }
  return false;
}

function isPrefixMutatorBefore(tok: JsNode | undefined): boolean {
  if (!tok) return false;
  if (tok.kind === 'punct') {
    return tok.value === '++' || tok.value === '--';
  }
  return tok.kind === 'ident' && tok.value === 'delete';
}

function collectPatternBoundNamesIterative(
  patternNode: JsNode | undefined,
  tick: () => boolean,
): string[] {
  if (!patternNode) return [];
  const bound: string[] = [];
  const stack: JsNode[] = [patternNode];
  while (stack.length > 0) {
    if (!tick()) return bound;
    const cur = stack.pop();
    if (!cur) break;
    if (cur.kind === 'ident') {
      bound.push(cur.value);
      continue;
    }
    if (cur.kind === 'group' && cur.open === '{') {
      for (const field of splitByComma(cur.children)) {
        if (field.length === 0) continue;
        const eqIdx = field.findIndex((t) => isPunct(t, '='));
        const lhs = eqIdx === -1 ? field : field.slice(0, eqIdx);
        const colonIdx = lhs.findIndex((t) => isPunct(t, ':'));
        const target = colonIdx !== -1 ? lhs[colonIdx + 1] : lhs[0];
        if (target) stack.push(target);
      }
      continue;
    }
    if (cur.kind === 'group' && cur.open === '[') {
      for (const elem of splitByComma(cur.children)) {
        if (elem.length === 0) continue;
        const eqIdx = elem.findIndex((t) => isPunct(t, '='));
        const lhs = eqIdx === -1 ? elem : elem.slice(0, eqIdx);
        const target =
          lhs.length >= 4 &&
          isPunct(lhs[0], '.') &&
          isPunct(lhs[1], '.') &&
          isPunct(lhs[2], '.')
            ? lhs[3]
            : lhs[0];
        if (target) stack.push(target);
      }
    }
  }
  return bound;
}

function stripTsTypeAssertions(tokens: readonly JsNode[]): readonly JsNode[] {
  for (let i = 1; i < tokens.length; i += 1) {
    if (isIdent(tokens[i], 'as') || isIdent(tokens[i], 'satisfies')) {
      return tokens.slice(0, i);
    }
  }
  return tokens;
}

const MAX_ANALYSIS_STEPS = 25_000;
const MAX_EVAL_DEPTH = 64;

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

class ViteConfigAnalyzer {
  private readonly bindings: BindingMap;
  private readonly singleExprMemo = new Map<string, readonly JsNode[]>();
  private readonly valMemo = new Map<string, AbstractVal>();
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

  warmBindings(roots?: readonly (readonly JsNode[])[]): void {
    const visited = new Set<string>();
    const topoOrder: string[] = [];

    const collectDeps = (nodes: readonly JsNode[]): string[] => {
      const deps: string[] = [];
      const queue: Array<readonly JsNode[]> = [nodes];
      while (queue.length > 0) {
        if (!this.tick()) return deps;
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
      if (this.budgetExceeded) break;
      if (visited.has(rootName)) continue;
      const stack: Array<{ name: string; expanded: boolean }> = [
        { name: rootName, expanded: false },
      ];
      while (stack.length > 0) {
        if (!this.tick()) break;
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
      if (rhs && !this.valMemo.has(name)) {
        const val = this.evaluateRootExpr(rhs, false);
        if (!this.budgetExceeded) {
          this.valMemo.set(name, val);
        }
      }
    }
  }

  /**
   * Evaluates a `ConfigEnv` condition under `command === 'serve'` using
   * three-valued Kleene logic (`'true' | 'false' | 'unknown'`), sharing the
   * analyzer's step and depth budget and matching ONLY the callback's bound
   * `ConfigEnv` parameter (`command` or `env.command`).
   */
  evaluateServeCondition(
    rawTokens: readonly JsNode[],
    envScope: CallbackEnvScope,
    depth = 0,
  ): ServeConditionVerdict {
    if (this.budgetExceeded || !this.tick() || depth > MAX_EVAL_DEPTH) {
      return 'unknown';
    }
    if (envScope.commandIdent === null && envScope.envIdent === null) {
      return 'unknown';
    }

    let tokens = rawTokens;
    while (
      tokens.length === 1 &&
      tokens[0].kind === 'group' &&
      tokens[0].open === '('
    ) {
      if (!this.tick()) return 'unknown';
      tokens = tokens[0].children;
    }
    if (tokens.length === 0) return 'unknown';

    const orArms = splitByOperator(tokens, '||');
    if (orArms.length > 1) {
      let allFalse = true;
      for (const arm of orArms) {
        const res = this.evaluateServeCondition(arm, envScope, depth + 1);
        if (res === 'true') return 'true';
        if (res !== 'false') allFalse = false;
      }
      return allFalse ? 'false' : 'unknown';
    }

    const andArms = splitByOperator(tokens, '&&');
    if (andArms.length > 1) {
      let allTrue = true;
      for (const arm of andArms) {
        const res = this.evaluateServeCondition(arm, envScope, depth + 1);
        if (res === 'false') return 'false';
        if (res !== 'true') allTrue = false;
      }
      return allTrue ? 'true' : 'unknown';
    }

    if (isPunct(tokens[0], '!')) {
      const inner = this.evaluateServeCondition(
        tokens.slice(1),
        envScope,
        depth + 1,
      );
      if (inner === 'true') return 'false';
      if (inner === 'false') return 'true';
      return 'unknown';
    }

    const isCommandRef = (slice: readonly JsNode[]): boolean => {
      if (
        envScope.commandIdent !== null &&
        slice.length === 1 &&
        isIdent(slice[0], envScope.commandIdent)
      ) {
        return true;
      }
      if (
        envScope.envIdent !== null &&
        slice.length === 3 &&
        isIdent(slice[0], envScope.envIdent) &&
        isPunct(slice[1], '.') &&
        isIdent(slice[2], 'command')
      ) {
        return true;
      }
      return false;
    };

    let opStart = -1;
    let opStr = '';
    for (let i = 0; i < tokens.length; i += 1) {
      const curTok = tokens[i];
      if (
        curTok.kind === 'punct' &&
        (curTok.value === '===' ||
          curTok.value === '!==' ||
          curTok.value === '==' ||
          curTok.value === '!=')
      ) {
        opStart = i;
        opStr = curTok.value;
        break;
      }
    }
    if (opStart === -1) return 'unknown';

    const lhs = stripTsTypeAssertions(tokens.slice(0, opStart));
    const rhs = stripTsTypeAssertions(tokens.slice(opStart + 1));

    let comparedLiteral: string | null = null;
    if (isCommandRef(lhs) && rhs.length === 1 && rhs[0].kind === 'string') {
      comparedLiteral = rhs[0].value;
    } else if (
      isCommandRef(rhs) &&
      lhs.length === 1 &&
      lhs[0].kind === 'string'
    ) {
      comparedLiteral = lhs[0].value;
    }
    if (comparedLiteral === null) return 'unknown';

    const isEq = opStr === '==' || opStr === '===';
    if (comparedLiteral === 'serve') return isEq ? 'true' : 'false';
    if (comparedLiteral === 'build') return isEq ? 'false' : 'true';
    return isEq ? 'false' : 'unknown';
  }

  evaluateExportedConfig(rawExpr: readonly JsNode[]): AbstractVal {
    const val = this.evaluateRootExpr(rawExpr, true);
    if (this.budgetExceeded) return UNKNOWN_VAL;
    if (val.callable) {
      return this.invokeConfigCallback(val.callable);
    }
    return val;
  }

  private extractCallbackEnvScope(
    rawParamTokens: readonly JsNode[],
    bodyTokens: readonly JsNode[],
  ): CallbackEnvScope {
    if (this.budgetExceeded || !this.tick()) return NO_ENV_SCOPE;
    let paramTokens = rawParamTokens;
    if (isIdent(paramTokens[0], 'async')) {
      paramTokens = paramTokens.slice(1);
    }
    if (
      paramTokens.length >= 1 &&
      paramTokens[0].kind === 'group' &&
      paramTokens[0].open === '('
    ) {
      paramTokens = paramTokens[0].children;
    }

    const firstParam = splitByComma(paramTokens)[0] ?? [];
    let commandIdent: string | null = null;
    let envIdent: string | null = null;
    const paramDeclared = new Set<string>();

    for (const part of splitByComma(paramTokens)) {
      if (part.length === 0) continue;
      for (const name of collectPatternBoundNamesIterative(part[0], () =>
        this.tick(),
      )) {
        paramDeclared.add(name);
      }
    }

    if (
      firstParam.length >= 1 &&
      firstParam[0].kind === 'group' &&
      firstParam[0].open === '{'
    ) {
      for (const field of splitByComma(firstParam[0].children)) {
        if (field.length === 0) continue;
        const eqIdx = field.findIndex((t) => isPunct(t, '='));
        const lhs = eqIdx === -1 ? field : field.slice(0, eqIdx);
        const colonIdx = lhs.findIndex((t) => isPunct(t, ':'));
        if (colonIdx === -1 && lhs.length === 1 && isIdent(lhs[0], 'command')) {
          commandIdent = 'command';
        } else if (
          colonIdx === 1 &&
          isIdent(lhs[0], 'command') &&
          isIdent(lhs[2])
        ) {
          commandIdent = lhs[2].value;
        }
      }
    } else if (firstParam.length >= 1 && isIdent(firstParam[0])) {
      const candidate = firstParam[0].value;
      if (
        firstParam.length === 1 ||
        isPunct(firstParam[1], ':') ||
        isPunct(firstParam[1], '=')
      ) {
        envIdent = candidate;
      }
    }

    // Iteratively scan `bodyTokens` (across `{`, `(`, `[` groups, charged to
    // the analyzer's step budget) for shadowing declarations, direct variable
    // writes, alias propagation (`const options = env`), and receiver/alias
    // mutations (`options.command = ...`, `Object.assign(env, ...)`, etc.),
    // while allowing read-only inspection such as `Object.keys(env)`.
    const bodyShadowed = new Set<string>();
    const aliasAdj = new Map<string, Set<string>>();
    const mutatedReceivers = new Set<string>();
    const nonReadonlyCallArgs = new Set<string>();
    const containerCapturedIdents = new Set<string>();
    let sawAnyCommandOrBracketWrite = false;

    const addAliasEdge = (from: string, to: string): void => {
      let set = aliasAdj.get(from);
      if (!set) {
        set = new Set();
        aliasAdj.set(from, set);
      }
      set.add(to);
    };

    const collectValueIdentsFromRhs = (rhs: readonly JsNode[]): string[] => {
      const found: string[] = [];
      const stack: Array<readonly JsNode[]> = [stripTsTypeAssertions(rhs)];
      while (stack.length > 0) {
        if (!this.tick()) return found;
        const slice = stack.pop() ?? [];
        for (let k = 0; k < slice.length; k += 1) {
          const t = slice[k];
          if (t.kind === 'group' && t.open === '(') {
            if (k === 0 || !isIdent(slice[k - 1])) {
              stack.push(stripTsTypeAssertions(t.children));
            }
            continue;
          }
          if (
            t.kind === 'ident' &&
            !isPunct(slice[k - 1], '.') &&
            !isPunct(slice[k + 1], '.') &&
            !(
              slice[k + 1]?.kind === 'group' &&
              (slice[k + 1] as JsGroupNode).open === '['
            ) &&
            !(
              slice[k + 1]?.kind === 'group' &&
              (slice[k + 1] as JsGroupNode).open === '('
            )
          ) {
            found.push(t.value);
          }
        }
      }
      return found;
    };

    const worklist: Array<{
      tokens: readonly JsNode[];
      containerKind: 'root' | '{' | '[' | '(';
      isReadonlyCallArgs: boolean;
    }> = [
      {
        tokens: bodyTokens,
        containerKind: 'root',
        isReadonlyCallArgs: false,
      },
    ];

    while (worklist.length > 0) {
      if (!this.tick()) return NO_ENV_SCOPE;
      const frame = worklist.pop();
      if (!frame) break;
      const curList = frame.tokens;

      // Track identifiers passed to non-readonly calls or stored in `{...}` / `[...]`
      if (frame.containerKind === '(' && !frame.isReadonlyCallArgs) {
        // Check if this `(` was a function call argument list ( handled when pushing )
      }

      for (let i = 0; i < curList.length; i += 1) {
        if (!this.tick()) return NO_ENV_SCOPE;
        const tok = curList[i];

        if (tok.kind === 'group') {
          const isCallArgs =
            tok.open === '(' &&
            i > 0 &&
            (curList[i - 1]?.kind === 'ident' ||
              (curList[i - 1]?.kind === 'group' &&
                ((curList[i - 1] as JsGroupNode).open === '(' ||
                  (curList[i - 1] as JsGroupNode).open === '['))) &&
            !isIdent(curList[i - 1], 'if') &&
            !isIdent(curList[i - 1], 'while') &&
            !isIdent(curList[i - 1], 'for') &&
            !isIdent(curList[i - 1], 'switch') &&
            !isIdent(curList[i - 1], 'catch') &&
            !isIdent(curList[i - 1], 'return');

          const readonlyCall =
            isCallArgs && isReadonlyInspectorCallAt(curList, i);
          if (isCallArgs && !readonlyCall) {
            for (const argSlice of splitByComma(tok.children)) {
              for (const id of collectValueIdentsFromRhs(argSlice)) {
                nonReadonlyCallArgs.add(id);
              }
            }
          }

          if (tok.open === '[') {
            // Array literal (not member bracket `obj[...]`): capture stored object refs
            const prev = curList[i - 1];
            const isMemberBracket =
              prev?.kind === 'ident' ||
              (prev?.kind === 'group' &&
                (prev.open === '(' || prev.open === '['));
            if (!isMemberBracket) {
              for (const elemSlice of splitByComma(tok.children)) {
                for (const id of collectValueIdentsFromRhs(elemSlice)) {
                  containerCapturedIdents.add(id);
                }
              }
            }
          }

          if (tok.open === '{') {
            // Check object-literal property values `{ e: env }` or shorthand `{ env }`
            for (const entry of splitByComma(tok.children)) {
              if (entry.length === 1 && entry[0].kind === 'ident') {
                containerCapturedIdents.add(entry[0].value);
              } else {
                const colon = entry.findIndex((t) => isPunct(t, ':'));
                if (colon === 1) {
                  for (const id of collectValueIdentsFromRhs(entry.slice(2))) {
                    containerCapturedIdents.add(id);
                  }
                }
              }
            }
          }

          // Parenthesized receiver write `((options)).command = ...` or `((options))[...] = ...`
          if (tok.open === '(') {
            const innerIdent = unwrapSingleIdentInParens(tok);
            if (innerIdent) {
              if (
                isPunct(curList[i + 1], '.') &&
                isIdent(curList[i + 2], 'command') &&
                (isAssignOrUpdateAfter(curList[i + 3]) ||
                  isPrefixMutatorBefore(curList[i - 1]))
              ) {
                mutatedReceivers.add(innerIdent);
                sawAnyCommandOrBracketWrite = true;
              }
              const nextBracket = curList[i + 1];
              if (
                nextBracket?.kind === 'group' &&
                nextBracket.open === '[' &&
                (isAssignOrUpdateAfter(curList[i + 2]) ||
                  isPrefixMutatorBefore(curList[i - 1]))
              ) {
                mutatedReceivers.add(innerIdent);
                sawAnyCommandOrBracketWrite = true;
              }
            }
          }

          worklist.push({
            tokens: tok.children,
            containerKind: tok.open,
            isReadonlyCallArgs: readonlyCall,
          });
          continue;
        }

        // Detect any `.command = ...` or `[...] = ...` anywhere in callback body
        if (
          isPunct(tok, '.') &&
          isIdent(curList[i + 1], 'command') &&
          isAssignOrUpdateAfter(curList[i + 2])
        ) {
          sawAnyCommandOrBracketWrite = true;
        }

        if (tok.kind !== 'ident') continue;

        if (
          tok.value === 'const' ||
          tok.value === 'let' ||
          tok.value === 'var'
        ) {
          // Walk comma-separated declarators `const a = 1, options = env;`
          let d = i + 1;
          while (d < curList.length && !isPunct(curList[d], ';')) {
            if (!this.tick()) return NO_ENV_SCOPE;
            const patternTok = curList[d];
            for (const name of collectPatternBoundNamesIterative(
              patternTok,
              () => this.tick(),
            )) {
              bodyShadowed.add(name);
            }
            let eqPos = d + 1;
            while (
              eqPos < curList.length &&
              !isPunct(curList[eqPos], '=') &&
              !isPunct(curList[eqPos], ',') &&
              !isPunct(curList[eqPos], ';')
            ) {
              eqPos += 1;
            }
            let nextCommaOrEnd = eqPos;
            if (isPunct(curList[eqPos], '=')) {
              nextCommaOrEnd = eqPos + 1;
              while (
                nextCommaOrEnd < curList.length &&
                !isPunct(curList[nextCommaOrEnd], ',') &&
                !isPunct(curList[nextCommaOrEnd], ';')
              ) {
                nextCommaOrEnd += 1;
              }
              if (patternTok?.kind === 'ident') {
                const rhsSlice = curList.slice(eqPos + 1, nextCommaOrEnd);
                for (const srcId of collectValueIdentsFromRhs(rhsSlice)) {
                  addAliasEdge(srcId, patternTok.value);
                }
              }
            }
            if (isPunct(curList[nextCommaOrEnd], ',')) {
              d = nextCommaOrEnd + 1;
              continue;
            }
            break;
          }
          continue;
        }

        if (tok.value === 'function' || tok.value === 'class') {
          const next = curList[i + 1];
          if (next?.kind === 'ident') {
            bodyShadowed.add(next.value);
          }
          continue;
        }

        // Direct write / increment on bare identifier (`command = ...`, `options = env`)
        if (!isPunct(curList[i - 1], '.')) {
          const nextTok = curList[i + 1];
          if (
            isAssignOrUpdateAfter(nextTok) ||
            isPrefixMutatorBefore(curList[i - 1])
          ) {
            bodyShadowed.add(tok.value);
            if (
              nextTok?.kind === 'punct' &&
              (nextTok.value === '=' ||
                nextTok.value === '||=' ||
                nextTok.value === '??=' ||
                nextTok.value === '&&=')
            ) {
              let rhsEnd = i + 2;
              while (
                rhsEnd < curList.length &&
                !isPunct(curList[rhsEnd], ';') &&
                !isPunct(curList[rhsEnd], ',')
              ) {
                rhsEnd += 1;
              }
              for (const srcId of collectValueIdentsFromRhs(
                curList.slice(i + 2, rhsEnd),
              )) {
                addAliasEdge(srcId, tok.value);
              }
            }
          }
        }

        // Property assignment storing an identifier (`holder.ref = env`)
        if (isPunct(curList[i - 1], '.') && isPunct(curList[i + 1], '=')) {
          let rhsEnd = i + 2;
          while (
            rhsEnd < curList.length &&
            !isPunct(curList[rhsEnd], ';') &&
            !isPunct(curList[rhsEnd], ',')
          ) {
            rhsEnd += 1;
          }
          for (const srcId of collectValueIdentsFromRhs(
            curList.slice(i + 2, rhsEnd),
          )) {
            containerCapturedIdents.add(srcId);
          }
        }

        // Receiver write (`<id>.command = ...`, `delete <id>.command`, `<id>[...] = ...`)
        if (!isPunct(curList[i - 1], '.')) {
          if (
            isPunct(curList[i + 1], '.') &&
            isIdent(curList[i + 2], 'command') &&
            (isAssignOrUpdateAfter(curList[i + 3]) ||
              isPrefixMutatorBefore(curList[i - 1]))
          ) {
            mutatedReceivers.add(tok.value);
            sawAnyCommandOrBracketWrite = true;
          }
          const bracket = curList[i + 1];
          if (
            bracket?.kind === 'group' &&
            bracket.open === '[' &&
            (isAssignOrUpdateAfter(curList[i + 2]) ||
              isPrefixMutatorBefore(curList[i - 1]))
          ) {
            mutatedReceivers.add(tok.value);
            sawAnyCommandOrBracketWrite = true;
          }
        }
      }
    }

    if (this.budgetExceeded) return NO_ENV_SCOPE;

    let envCommandMutated = false;
    if (envIdent !== null && !bodyShadowed.has(envIdent)) {
      const envAliases = new Set<string>([envIdent]);
      const bfs: string[] = [envIdent];
      while (bfs.length > 0) {
        if (!this.tick()) return NO_ENV_SCOPE;
        const cur = bfs.pop();
        if (!cur) break;
        const targets = aliasAdj.get(cur);
        if (!targets) continue;
        for (const dst of targets) {
          if (!envAliases.has(dst)) {
            envAliases.add(dst);
            bfs.push(dst);
          }
        }
      }

      for (const alias of envAliases) {
        if (
          mutatedReceivers.has(alias) ||
          nonReadonlyCallArgs.has(alias) ||
          (containerCapturedIdents.has(alias) && sawAnyCommandOrBracketWrite)
        ) {
          envCommandMutated = true;
          break;
        }
      }
    }
    if (commandIdent && bodyShadowed.has(commandIdent)) {
      commandIdent = null;
    }
    if (envIdent && (bodyShadowed.has(envIdent) || envCommandMutated)) {
      envIdent = null;
    }

    const shadowed = new Set<string>([...paramDeclared, ...bodyShadowed]);
    return { commandIdent, envIdent, shadowed };
  }

  private invokeConfigCallback(
    callable: NonNullable<AbstractVal['callable']>,
  ): AbstractVal {
    const envScope = this.extractCallbackEnvScope(
      callable.params,
      callable.body,
    );
    if (this.budgetExceeded) return UNKNOWN_VAL;
    const visiting = new Set<string>();
    return callable.isBlockBody
      ? (this.evalFunctionBody(callable.body, envScope, visiting, 1).value ??
          UNDEFINED_VAL)
      : this.evalExpr(callable.body, envScope, visiting, 1, true);
  }

  private evaluateRootExpr(
    rawExpr: readonly JsNode[],
    invokeTopCallable: boolean,
  ): AbstractVal {
    const visiting = new Set<string>();
    const val = this.evalExpr(rawExpr, NO_ENV_SCOPE, visiting, 0, true);
    if (this.budgetExceeded) return UNKNOWN_VAL;
    if (invokeTopCallable && val.callable) {
      return this.invokeConfigCallback(val.callable);
    }
    return val;
  }

  private evalExpr(
    initialExpr: readonly JsNode[],
    envScope: CallbackEnvScope,
    visiting: Set<string>,
    depth: number,
    allowConfigCallback: boolean,
  ): AbstractVal {
    if (this.budgetExceeded || !this.tick()) return UNKNOWN_VAL;
    if (depth > MAX_EVAL_DEPTH) {
      this.budgetExceeded = true;
      return UNKNOWN_VAL;
    }

    let rawExpr = stripTsTypeAssertions(initialExpr);
    while (
      rawExpr.length === 1 &&
      rawExpr[0].kind === 'group' &&
      rawExpr[0].open === '('
    ) {
      if (!this.tick()) return UNKNOWN_VAL;
      rawExpr = stripTsTypeAssertions(rawExpr[0].children);
    }
    if (rawExpr.length === 0) return UNDEFINED_VAL;

    if (rawExpr.length === 1 && rawExpr[0].kind === 'ident') {
      const identName = rawExpr[0].value;
      if (identName === 'null') return NULL_VAL;
      if (identName === 'undefined') return UNDEFINED_VAL;
      if (identName === 'false') return FALSE_VAL;
      if (identName === 'true') return TRUE_VAL;
      if (envScope.shadowed.has(identName)) return UNKNOWN_VAL;
      const directMemo = this.valMemo.get(identName);
      if (directMemo) return directMemo;
    }

    const expr =
      rawExpr.length === 1 &&
      rawExpr[0].kind === 'ident' &&
      !envScope.shadowed.has(rawExpr[0].value)
        ? stripTsTypeAssertions(this.resolveAlias(rawExpr))
        : rawExpr;
    if (this.budgetExceeded) return UNKNOWN_VAL;

    if (expr.length === 1) {
      const single = expr[0];
      if (single.kind === 'ident') {
        const name = single.value;
        if (name === 'null') return NULL_VAL;
        if (name === 'undefined') return UNDEFINED_VAL;
        if (name === 'false') return FALSE_VAL;
        if (name === 'true') return TRUE_VAL;
        if (envScope.shadowed.has(name)) return UNKNOWN_VAL;
        const cached = this.valMemo.get(name);
        if (cached) return cached;
        const bound = this.bindings.get(name);
        if (!bound) return UNKNOWN_VAL;
        if (visiting.has(name)) {
          this.budgetExceeded = true;
          return UNKNOWN_VAL;
        }
        visiting.add(name);
        const computed = this.evalExpr(
          bound,
          NO_ENV_SCOPE,
          visiting,
          depth + 1,
          true,
        );
        visiting.delete(name);
        if (!this.budgetExceeded) {
          this.valMemo.set(name, computed);
        }
        return computed;
      }

      if (single.kind === 'string') {
        return makePrimitiveVal({
          truthy: single.value.length > 0,
          coversSmrt: globStringCoversSmrtDirectory(single.value),
        });
      }

      if (single.kind === 'regex') {
        return makePrimitiveVal({
          truthy: true,
          coversSmrt: regexPatternCoversSmrtDirectory(
            single.pattern,
            single.flags,
          ),
        });
      }

      if (single.kind === 'group') {
        if (single.open === '(') {
          return this.evalExpr(
            single.children,
            envScope,
            visiting,
            depth + 1,
            allowConfigCallback,
          );
        }
        if (single.open === '[') {
          let anyCovers = false;
          for (const item of splitByComma(single.children)) {
            if (item.length === 0) continue;
            if (
              item.length >= 4 &&
              isPunct(item[0], '.') &&
              isPunct(item[1], '.') &&
              isPunct(item[2], '.')
            ) {
              const sv = this.evalExpr(
                item.slice(3),
                envScope,
                visiting,
                depth + 1,
                false,
              );
              if (
                sv.kind === 'exact' &&
                sv.mustBeArray &&
                sv.mustCoverSmrtIgnore
              ) {
                anyCovers = true;
              }
            } else {
              const ev = this.evalExpr(
                item,
                envScope,
                visiting,
                depth + 1,
                false,
              );
              if (ev.kind === 'exact' && ev.mustCoverSmrtIgnore) {
                anyCovers = true;
              }
            }
          }
          return makeArrayVal(anyCovers);
        }
        if (single.open === '{') {
          return this.evalObjectGroup(single, envScope, visiting, depth + 1);
        }
      }
    }

    // Arrow function `(params) => body` or `async (params) => body`
    const arrowIdx = expr.findIndex((tok) => isPunct(tok, '=>'));
    if (arrowIdx !== -1) {
      const params = expr.slice(0, arrowIdx);
      const rhs = expr.slice(arrowIdx + 1);
      const isBlockBody =
        rhs.length === 1 && rhs[0].kind === 'group' && rhs[0].open === '{';
      const body = isBlockBody ? (rhs[0] as JsGroupNode).children : rhs;
      if (!allowConfigCallback) return UNKNOWN_VAL;
      return {
        ...UNKNOWN_VAL,
        kind: 'exact',
        mustBeTruthyNonNullish: true,
        mayHaveUnknownKeys: false,
        callable: { params, body, isBlockBody },
      };
    }

    // `function [name](params) { body }` or `async function [name](params) { body }`
    const fnStart =
      isIdent(expr[0], 'async') && isIdent(expr[1], 'function')
        ? 1
        : isIdent(expr[0], 'function')
          ? 0
          : -1;
    if (fnStart !== -1) {
      let cursor = fnStart + 1;
      if (isIdent(expr[cursor])) cursor += 1;
      const paramsGroup = expr[cursor];
      const bodyGroup = expr[cursor + 1];
      if (
        allowConfigCallback &&
        paramsGroup?.kind === 'group' &&
        paramsGroup.open === '(' &&
        bodyGroup?.kind === 'group' &&
        bodyGroup.open === '{'
      ) {
        return {
          ...UNKNOWN_VAL,
          kind: 'exact',
          mustBeTruthyNonNullish: true,
          mayHaveUnknownKeys: false,
          callable: {
            params: [paramsGroup],
            body: bodyGroup.children,
            isBlockBody: true,
          },
        };
      }
      return UNKNOWN_VAL;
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
        const verdict = this.evaluateServeCondition(cond, envScope, depth + 1);
        const evalArm = (armTokens: readonly JsNode[]): AbstractVal => {
          const v = this.evalExpr(
            armTokens,
            envScope,
            visiting,
            depth + 1,
            allowConfigCallback,
          );
          return allowConfigCallback && v.callable
            ? this.invokeConfigCallback(v.callable)
            : v;
        };
        if (verdict === 'true') return evalArm(consequent);
        if (verdict === 'false') return evalArm(alternate);
        return joinVal(evalArm(consequent), evalArm(alternate));
      }
    }

    // `defineConfig(arg)`
    if (
      expr.length === 2 &&
      isIdent(expr[0], 'defineConfig') &&
      !envScope.shadowed.has('defineConfig') &&
      expr[1].kind === 'group' &&
      expr[1].open === '('
    ) {
      const args = splitByComma(expr[1].children);
      if (args.length !== 1) return UNKNOWN_VAL;
      const inner = this.evalExpr(
        args[0],
        envScope,
        visiting,
        depth + 1,
        allowConfigCallback,
      );
      if (allowConfigCallback && inner.callable) {
        return this.invokeConfigCallback(inner.callable);
      }
      return inner;
    }

    // `mergeConfig(a, b)`
    if (
      expr.length === 2 &&
      isIdent(expr[0], 'mergeConfig') &&
      !envScope.shadowed.has('mergeConfig') &&
      expr[1].kind === 'group' &&
      expr[1].open === '('
    ) {
      const args = splitByComma(expr[1].children);
      if (args.length < 2) return UNKNOWN_VAL;
      let acc = this.evalExpr(args[0], envScope, visiting, depth + 1, false);
      for (let idx = 1; idx < args.length; idx += 1) {
        if (this.budgetExceeded || !this.tick()) return UNKNOWN_VAL;
        const nextVal = this.evalExpr(
          args[idx],
          envScope,
          visiting,
          depth + 1,
          false,
        );
        acc = mergeViteConfigs(acc, nextVal);
      }
      return acc;
    }

    // `Object.assign(target, s1, s2, ...)`
    if (
      expr.length === 4 &&
      isIdent(expr[0], 'Object') &&
      !envScope.shadowed.has('Object') &&
      isPunct(expr[1], '.') &&
      isIdent(expr[2], 'assign') &&
      expr[3].kind === 'group' &&
      expr[3].open === '('
    ) {
      const args = splitByComma(expr[3].children);
      if (args.length === 0) return UNKNOWN_VAL;
      return this.applyShallowEntries(
        args.map((arg) => ({ kind: 'spread' as const, expr: arg })),
        envScope,
        visiting,
        depth + 1,
      );
    }

    return UNKNOWN_VAL;
  }

  private evalObjectGroup(
    group: JsGroupNode,
    envScope: CallbackEnvScope,
    visiting: Set<string>,
    depth: number,
  ): AbstractVal {
    if (group.open !== '{') return UNKNOWN_VAL;
    type Entry =
      | { kind: 'prop'; key: string; expr: readonly JsNode[] }
      | { kind: 'spread'; expr: readonly JsNode[] }
      | { kind: 'unknown' };
    const entries: Entry[] = [];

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
        entries.push({ kind: 'prop', key: item[0].value, expr: [item[0]] });
        continue;
      }
      const colonIdx = item.findIndex((tok) => isPunct(tok, ':'));
      if (colonIdx === 1) {
        const keyTok = item[0];
        if (keyTok.kind === 'ident' || keyTok.kind === 'string') {
          entries.push({
            kind: 'prop',
            key: keyTok.value,
            expr: item.slice(2),
          });
          continue;
        }
        entries.push({ kind: 'unknown' });
        continue;
      }
      const maybeKey =
        isIdent(item[0], 'get') || isIdent(item[0], 'set') ? item[1] : item[0];
      if (
        (maybeKey?.kind === 'ident' || maybeKey?.kind === 'string') &&
        RELEVANT_KEY_SET.has(maybeKey.value)
      ) {
        entries.push({ kind: 'unknown' });
      }
    }

    return this.applyShallowEntries(entries, envScope, visiting, depth);
  }

  private applyShallowEntries(
    entries: readonly (
      | { kind: 'prop'; key: string; expr: readonly JsNode[] }
      | { kind: 'spread'; expr: readonly JsNode[] }
      | { kind: 'unknown' }
    )[],
    envScope: CallbackEnvScope,
    visiting: Set<string>,
    depth: number,
  ): AbstractVal {
    if (this.budgetExceeded || !this.tick()) return UNKNOWN_VAL;
    const props: Partial<Record<RelevantKey, PropSlot>> = {};
    let mayHaveUnknownKeys = false;

    for (const entry of entries) {
      if (this.budgetExceeded || !this.tick()) return UNKNOWN_VAL;

      if (entry.kind === 'prop') {
        if (RELEVANT_KEY_SET.has(entry.key)) {
          const val = this.evalExpr(
            entry.expr,
            envScope,
            visiting,
            depth + 1,
            false,
          );
          props[entry.key as RelevantKey] = {
            mayExist: true,
            mustExist: true,
            value: pruneValDepth(val, 3),
          };
        }
        continue;
      }

      if (entry.kind === 'unknown') {
        mayHaveUnknownKeys = true;
        for (const key of RELEVANT_KEYS) {
          props[key] = { mayExist: true, mustExist: false, value: UNKNOWN_VAL };
        }
        continue;
      }

      const spreadVal = this.evalExpr(
        entry.expr,
        envScope,
        visiting,
        depth + 1,
        false,
      );
      if (this.budgetExceeded) return UNKNOWN_VAL;

      if (spreadVal.kind === 'exact' && spreadVal.mustBeNullish) {
        continue;
      }

      if (
        spreadVal.kind === 'unknown' ||
        (!spreadVal.mustBePlainObject && !spreadVal.mustBeNullish)
      ) {
        const isObjectOrNullishJoin =
          spreadVal.kind === 'exact' && !spreadVal.mayHaveUnknownKeys;
        if (!isObjectOrNullishJoin) {
          mayHaveUnknownKeys = true;
          for (const key of RELEVANT_KEYS) {
            props[key] = {
              mayExist: true,
              mustExist: false,
              value: UNKNOWN_VAL,
            };
          }
          continue;
        }
      }

      if (spreadVal.mayHaveUnknownKeys) {
        mayHaveUnknownKeys = true;
      }

      for (const key of RELEVANT_KEYS) {
        const sSlot = getSlot(spreadVal, key);
        if (!sSlot.mayExist) continue;
        if (sSlot.mustExist) {
          props[key] = {
            mayExist: true,
            mustExist: true,
            value: pruneValDepth(sSlot.value, 3),
          };
          continue;
        }
        const prev = props[key];
        if (!prev?.mayExist) {
          props[key] = {
            mayExist: true,
            mustExist: false,
            value: pruneValDepth(sSlot.value, 3),
          };
        } else {
          props[key] = {
            mayExist: true,
            mustExist: prev.mustExist,
            value: pruneValDepth(joinVal(prev.value, sSlot.value), 3),
          };
        }
      }
    }

    return makePlainObjectVal(props, mayHaveUnknownKeys);
  }

  private evalFunctionBody(
    tokens: readonly JsNode[],
    envScope: CallbackEnvScope,
    visiting: Set<string>,
    depth: number,
  ): { value: AbstractVal | null; alwaysReturnsOnServe: boolean } {
    if (this.budgetExceeded || !this.tick()) {
      return { value: UNKNOWN_VAL, alwaysReturnsOnServe: false };
    }
    if (depth > MAX_EVAL_DEPTH) {
      this.budgetExceeded = true;
      return { value: UNKNOWN_VAL, alwaysReturnsOnServe: false };
    }

    let accumulated: AbstractVal | null = null;
    const mergeReturn = (v: AbstractVal): void => {
      accumulated = accumulated === null ? v : joinVal(accumulated, v);
    };

    let alwaysReturnsOnServe = false;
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
        const start = i;
        i += 2;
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
      if (!this.tick()) {
        return { value: UNKNOWN_VAL, alwaysReturnsOnServe: false };
      }

      if (
        isIdent(tokens[i], 'if') &&
        tokens[i + 1]?.kind === 'group' &&
        (tokens[i + 1] as JsGroupNode).open === '('
      ) {
        const condTokens = (tokens[i + 1] as JsGroupNode).children;
        const verdict = this.evaluateServeCondition(
          condTokens,
          envScope,
          depth + 1,
        );
        i += 2;

        const thenTokens = readBranchStatement();
        let elseTokens: readonly JsNode[] | null = null;
        if (isIdent(tokens[i], 'else')) {
          i += 1;
          elseTokens = readBranchStatement();
        }

        let thenAlways = false;
        if (verdict !== 'false') {
          const thenRes = this.evalFunctionBody(
            thenTokens,
            envScope,
            visiting,
            depth + 1,
          );
          if (thenRes.value !== null) mergeReturn(thenRes.value);
          thenAlways = thenRes.alwaysReturnsOnServe;
          if (verdict === 'true' && thenAlways) {
            alwaysReturnsOnServe = true;
            break;
          }
        }

        let elseAlways = false;
        if (elseTokens !== null && verdict !== 'true') {
          const elseRes = this.evalFunctionBody(
            elseTokens,
            envScope,
            visiting,
            depth + 1,
          );
          if (elseRes.value !== null) mergeReturn(elseRes.value);
          elseAlways = elseRes.alwaysReturnsOnServe;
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

      if (isIdent(tokens[i], 'switch') || isIdent(tokens[i], 'try')) {
        mergeReturn(UNKNOWN_VAL);
        i += 1;
        continue;
      }

      if (isIdent(tokens[i], 'return')) {
        let end = i + 1;
        while (end < tokens.length && !isPunct(tokens[end], ';')) end += 1;
        const retVal = this.evalExpr(
          tokens.slice(i + 1, end),
          envScope,
          visiting,
          depth + 1,
          false,
        );
        mergeReturn(retVal);
        alwaysReturnsOnServe = true;
        break;
      }

      i += 1;
    }

    if (!alwaysReturnsOnServe && depth === 1) {
      mergeReturn(UNDEFINED_VAL);
    }

    return { value: accumulated, alwaysReturnsOnServe };
  }

  valIsLibraryBuild(rootVal: AbstractVal): boolean {
    if (
      this.budgetExceeded ||
      rootVal.kind !== 'exact' ||
      !rootVal.mustBePlainObject
    ) {
      return false;
    }
    const buildSlot = getSlot(rootVal, 'build');
    if (
      !buildSlot.mustExist ||
      buildSlot.value.kind !== 'exact' ||
      !buildSlot.value.mustBePlainObject
    ) {
      return false;
    }
    const libSlot = getSlot(buildSlot.value, 'lib');
    return (
      libSlot.mustExist &&
      libSlot.value.kind === 'exact' &&
      libSlot.value.mustBeTruthyNonNullish
    );
  }

  valExcludesSmrtFromServerWatch(rootVal: AbstractVal): boolean {
    if (
      this.budgetExceeded ||
      rootVal.kind !== 'exact' ||
      !rootVal.mustBePlainObject
    ) {
      return false;
    }
    const serverSlot = getSlot(rootVal, 'server');
    if (
      !serverSlot.mustExist ||
      serverSlot.value.kind !== 'exact' ||
      !serverSlot.value.mustBePlainObject
    ) {
      return false;
    }
    const watchSlot = getSlot(serverSlot.value, 'watch');
    return (
      watchSlot.mustExist &&
      watchSlot.value.kind === 'exact' &&
      watchSlot.value.mustExcludeAsWatchVal
    );
  }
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
 * Accepts only stateless regex patterns that provably cover the entire `.smrt`
 * directory under Vite's effective absolute-path watcher semantics (rejecting
 * stateful `g`/`y` flags, incompatible start anchors such as `/^\.smrt/`, and
 * child subpath restrictions such as `/\.smrt\/(?:cache|logs)/`).
 */
function regexPatternCoversSmrtDirectory(pattern: string, flags = ''): boolean {
  if (!/^[imsuvd]*$/.test(flags)) return false;
  const trimmed = pattern.trim();
  const structurallyWholeDir =
    /^(?:\^\.\*(?:\\\/|\/)?|\.\*(?:\\\/|\/)?|\(\?:\^\|(?:\\\/|\/)\)|\\\/|\/)?\\\.smrt(?:\\\/|\/|\(\?:\\\/\|\$\)|\(\?:\/\|\$\)|\\b|\.\*)?$/.test(
      trimmed,
    );
  if (!structurallyWholeDir) return false;

  try {
    const re = new RegExp(trimmed, flags);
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
    const exportedSummaries = exportedExprs.map((expr) =>
      analyzer.evaluateExportedConfig(expr),
    );

    if (
      !analyzer.budgetExceeded &&
      exportedSummaries.length > 0 &&
      exportedSummaries.every((summary) => analyzer.valIsLibraryBuild(summary))
    ) {
      continue;
    }
    if (
      !analyzer.budgetExceeded &&
      exportedSummaries.length > 0 &&
      exportedSummaries.every((summary) =>
        analyzer.valExcludesSmrtFromServerWatch(summary),
      )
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
