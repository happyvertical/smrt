// Static Application Design Standard checks for `review-smrt-project` and
// `smrt-dev-mcp review` (happyvertical/smrt#6000).

import { existsSync, readFileSync } from 'node:fs';
import { basename, join, relative } from 'node:path';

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
 * Built in one linear `O(N)` pass; lookups use `O(log L)` binary search (or an
 * `O(1)` amortized forward hint) so multi-match files never degrade to `O(N^2)`.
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

function blankPreservingNewlines(segment: string): string {
  return segment.replace(/[^\n]/g, ' ');
}

function blankSpecialBlocks(
  content: string,
  options: { scripts: boolean; styles: boolean },
): string {
  let result = content.replace(/<!--[\s\S]*?-->/g, blankPreservingNewlines);
  if (options.scripts) {
    result = result.replace(
      /<script\b[^>]*>[\s\S]*?<\/script>/gi,
      blankPreservingNewlines,
    );
  }
  if (options.styles) {
    result = result.replace(
      /<style\b[^>]*>[\s\S]*?<\/style>/gi,
      blankPreservingNewlines,
    );
  }
  return result;
}

/**
 * Strips JS/TS `//` and block comments without corrupting globs or URLs inside
 * single-quoted, double-quoted, or backtick string literals. Preserves `\n` so
 * offsets map back to original line numbers.
 */
export function stripJsCommentsPreservingLines(source: string): string {
  const out: string[] = [];
  let index = 0;
  let quote: "'" | '"' | '`' | null = null;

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
      if (ch === quote) quote = null;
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

    out.push(ch);
    index += 1;
  }

  return out.join('');
}

interface ParsedFormAttribute {
  kind: 'literal' | 'expression';
  value: string;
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

function skipBracedExpression(markup: string, start: number): number {
  let index = start;
  let depth = 0;
  let quote: "'" | '"' | '`' | null = null;
  while (index < markup.length) {
    const ch = markup[index];
    if (quote !== null) {
      if (ch === '\\' && index + 1 < markup.length) {
        index += 2;
        continue;
      }
      if (ch === quote) quote = null;
      index += 1;
      continue;
    }
    if (ch === "'" || ch === '"' || ch === '`') {
      quote = ch;
      index += 1;
      continue;
    }
    if (ch === '{') depth += 1;
    else if (ch === '}') {
      depth -= 1;
      if (depth <= 0) return index + 1;
    }
    index += 1;
  }
  return index;
}

interface ScannedFormTag {
  offset: number;
  endOffset: number;
  attributes: Map<string, ParsedFormAttribute>;
}

/**
 * Linear Svelte `<form ...>` / `<Form ...>` open-tag scanner. Supports quoted
 * (`method="POST"`), unquoted (`method=post`), and braced (`method={'POST'}`)
 * attributes, as well as `{...spread}` attributes containing `>`.
 */
function scanFormOpenTagAt(
  markup: string,
  tagStart: number,
): ScannedFormTag | null {
  const afterOpen = tagStart + 1;
  const tagName = markup.slice(afterOpen, afterOpen + 4);
  if (tagName !== 'form' && tagName !== 'Form') return null;

  const boundary = markup[afterOpen + 4] ?? '';
  if (
    boundary !== ' ' &&
    boundary !== '\t' &&
    boundary !== '\n' &&
    boundary !== '\r' &&
    boundary !== '>' &&
    boundary !== '/'
  ) {
    return null;
  }

  const attributes = new Map<string, ParsedFormAttribute>();
  let index = afterOpen + 4;

  while (index < markup.length) {
    while (index < markup.length && /\s/.test(markup[index])) index += 1;
    if (index >= markup.length) return null;

    const ch = markup[index];
    if (ch === '>') {
      return { offset: tagStart, endOffset: index + 1, attributes };
    }
    if (ch === '/' && markup[index + 1] === '>') {
      return { offset: tagStart, endOffset: index + 2, attributes };
    }
    if (ch === '{') {
      index = skipBracedExpression(markup, index);
      continue;
    }

    const nameStart = index;
    while (index < markup.length && isAttrNameChar(markup[index])) index += 1;
    if (index === nameStart) {
      index += 1;
      continue;
    }
    const attrName = markup.slice(nameStart, index).toLowerCase();

    while (index < markup.length && /\s/.test(markup[index])) index += 1;
    if (markup[index] !== '=') {
      attributes.set(attrName, { kind: 'literal', value: '' });
      continue;
    }
    index += 1; // skip '='
    while (index < markup.length && /\s/.test(markup[index])) index += 1;
    if (index >= markup.length) return null;

    const valStartChar = markup[index];
    if (valStartChar === '"' || valStartChar === "'") {
      const quote = valStartChar;
      index += 1;
      const valueStart = index;
      while (index < markup.length && markup[index] !== quote) index += 1;
      attributes.set(attrName, {
        kind: 'literal',
        value: markup.slice(valueStart, index),
      });
      if (index < markup.length) index += 1;
      continue;
    }

    if (valStartChar === '{') {
      const exprEnd = skipBracedExpression(markup, index);
      const inner = markup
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
      index = exprEnd;
      continue;
    }

    const unquotedStart = index;
    while (
      index < markup.length &&
      !/[\s>"'`=]/.test(markup[index]) &&
      !(markup[index] === '/' && markup[index + 1] === '>')
    ) {
      if (markup[index] === '{') {
        index = skipBracedExpression(markup, index);
      } else {
        index += 1;
      }
    }
    attributes.set(attrName, {
      kind: 'literal',
      value: markup.slice(unquotedStart, index),
    });
  }

  return null;
}

interface PostFormBlock {
  actionKey: string;
  actionLabel: string;
  line: number;
}

function extractDistinctPostForms(
  content: string,
  lineIndex: LineIndex,
): PostFormBlock[] {
  const markup = blankSpecialBlocks(content, { scripts: true, styles: true });
  const distinct = new Map<string, PostFormBlock>();
  let unnamedIndex = 0;
  let cursor = 0;

  while (cursor < markup.length) {
    const openIdx = markup.indexOf('<', cursor);
    if (openIdx === -1) break;

    const nextChar = markup[openIdx + 1];
    if (nextChar !== 'f' && nextChar !== 'F') {
      cursor = openIdx + 1;
      continue;
    }

    const parsed = scanFormOpenTagAt(markup, openIdx);
    if (!parsed) {
      cursor = openIdx + 1;
      continue;
    }
    cursor = parsed.endOffset;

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
    const postForms = extractDistinctPostForms(file.content, lineIndex);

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

const MEDIA_MAX_WIDTH_HEADER =
  /\(\s*(?:max-(?:width|inline-size)\s*:|(?:width|inline-size)\s*<=?)/i;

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
  const styleBlockPattern = /(<style\b[^>]*>)([\s\S]*?)<\/style>/gi;

  for (const file of sourceFiles) {
    if (!file.path.endsWith('.svelte')) continue;

    const uncommentedHtml = blankSpecialBlocks(file.content, {
      scripts: true,
      styles: false,
    });
    const relPath = toPosixPath(relative(projectPath, file.path));
    const evidence: DesignStandardEvidence[] = [];
    let lineIndex: LineIndex | null = null;

    for (const styleMatch of uncommentedHtml.matchAll(styleBlockPattern)) {
      const openTag = styleMatch[1] ?? '';
      const rawCss = styleMatch[2] ?? '';
      const cssStartOffset = (styleMatch.index ?? 0) + openTag.length;
      const cleanCss = rawCss.replace(
        /\/\*[\s\S]*?\*\//g,
        blankPreservingNewlines,
      );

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
            lineIndex ??= new LineIndex(file.content);
            const containerLine = lineIndex.lineAt(
              cssStartOffset + containerMatch.index,
            );
            const mediaLine = lineIndex.lineAt(cssStartOffset + atIdx);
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

function hasInstalledSmrtWatchGuard(
  packageDir: string,
  projectPath: string,
): boolean {
  const roots =
    packageDir === projectPath ? [packageDir] : [packageDir, projectPath];

  for (const root of roots) {
    const coreDir = join(root, 'node_modules', '@happyvertical', 'smrt-core');
    if (!existsSync(coreDir)) continue;
    for (const relCandidate of INSTALLED_CORE_WATCH_GUARD_CANDIDATES) {
      const candidatePath = join(coreDir, relCandidate);
      if (!existsSync(candidatePath)) continue;
      try {
        const text = readFileSync(candidatePath, 'utf-8');
        if (text.includes('**/.smrt/**')) return true;
      } catch {
        // Keep checking remaining candidates.
      }
    }
  }

  return false;
}

/**
 * Slices a balanced `{ ... }`, `[ ... ]`, or `( ... )` block starting at
 * `openIndex` in comment-stripped JS/TS code while respecting string literals.
 */
function sliceBalancedGroup(
  stripped: string,
  openIndex: number,
): string | null {
  const openChar = stripped[openIndex];
  const closeChar =
    openChar === '{'
      ? '}'
      : openChar === '['
        ? ']'
        : openChar === '('
          ? ')'
          : null;
  if (!closeChar) return null;

  let depth = 0;
  let quote: "'" | '"' | '`' | null = null;
  for (let index = openIndex; index < stripped.length; index += 1) {
    const ch = stripped[index];
    if (quote !== null) {
      if (ch === '\\' && index + 1 < stripped.length) {
        index += 1;
        continue;
      }
      if (ch === quote) quote = null;
      continue;
    }
    if (ch === "'" || ch === '"' || ch === '`') {
      quote = ch;
      continue;
    }
    if (ch === openChar) depth += 1;
    else if (ch === closeChar) {
      depth -= 1;
      if (depth === 0) return stripped.slice(openIndex, index + 1);
    }
  }
  return null;
}

/**
 * Extracts a property value expression (`key: <expr>`) at top-level or nested
 * object literal boundaries in comment-stripped JS/TS source.
 */
function extractPropertyValues(
  stripped: string,
  propertyName: string,
): string[] {
  const values: string[] = [];
  const propPattern = new RegExp(
    `(?:^|[{,\\s])(?:['"]${propertyName}['"]|\\b${propertyName}\\b)\\s*:\\s*`,
    'g',
  );

  for (const match of stripped.matchAll(propPattern)) {
    let valStart = (match.index ?? 0) + match[0].length;
    while (valStart < stripped.length && /\s/.test(stripped[valStart])) {
      valStart += 1;
    }
    if (valStart >= stripped.length) continue;

    const lead = stripped[valStart];
    if (lead === '{' || lead === '[' || lead === '(') {
      const group = sliceBalancedGroup(stripped, valStart);
      if (group !== null) values.push(group);
      continue;
    }

    let index = valStart;
    let quote: "'" | '"' | '`' | null = null;
    let depth = 0;
    while (index < stripped.length) {
      const ch = stripped[index];
      if (quote !== null) {
        if (ch === '\\' && index + 1 < stripped.length) {
          index += 2;
          continue;
        }
        if (ch === quote) quote = null;
        index += 1;
        continue;
      }
      if (ch === "'" || ch === '"' || ch === '`') {
        quote = ch;
        index += 1;
        continue;
      }
      if (ch === '{' || ch === '[' || ch === '(') depth += 1;
      else if (ch === '}' || ch === ']' || ch === ')') {
        if (depth === 0) break;
        depth -= 1;
      } else if (ch === ',' && depth === 0) {
        break;
      }
      index += 1;
    }
    values.push(stripped.slice(valStart, index).trim());
  }

  return values;
}

function resolveIdentifierInitializer(
  stripped: string,
  identifier: string,
): string | null {
  if (!/^[A-Za-z_$][A-Za-z0-9_$]*$/.test(identifier)) return null;
  const declPattern = new RegExp(
    `\\b(?:const|let|var)\\s+${identifier}\\b[^=]*=\\s*`,
  );
  const match = declPattern.exec(stripped);
  if (!match) return null;

  let start = match.index + match[0].length;
  while (start < stripped.length && /\s/.test(stripped[start])) start += 1;
  const lead = stripped[start];
  if (lead === '[' || lead === '{' || lead === '(') {
    return sliceBalancedGroup(stripped, start);
  }
  const lineEnd = stripped.indexOf('\n', start);
  return stripped.slice(start, lineEnd === -1 ? stripped.length : lineEnd);
}

function exprExcludesSmrtDir(expr: string, fullStripped: string): boolean {
  if (/['"`/][^'"`\n]*\.smrt(?:\/|\*|\b|['"`])/i.test(expr)) return true;
  const identMatches = expr.match(/\b[A-Za-z_$][A-Za-z0-9_$]*\b/g) ?? [];
  for (const ident of identMatches) {
    if (
      ident === 'true' ||
      ident === 'false' ||
      ident === 'null' ||
      ident === 'undefined'
    ) {
      continue;
    }
    const resolved = resolveIdentifierInitializer(fullStripped, ident);
    if (resolved && /['"`/][^'"`\n]*\.smrt(?:\/|\*|\b|['"`])/i.test(resolved)) {
      return true;
    }
  }
  return false;
}

function viteConfigExcludesSmrtFromWatcher(stripped: string): boolean {
  const watchValues = extractPropertyValues(stripped, 'watch');
  for (const watchExpr of watchValues) {
    if (watchExpr === 'null') return true;
    if (!watchExpr.startsWith('{')) continue;
    const ignoredValues = extractPropertyValues(watchExpr, 'ignored');
    for (const ignoredExpr of ignoredValues) {
      if (exprExcludesSmrtDir(ignoredExpr, stripped)) return true;
    }
  }
  return false;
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

    // Library builds do not run a SvelteKit/app dev watcher loop.
    if (/\bcreatePackageConfig\s*\(/.test(stripped)) continue;
    const buildBlocks = extractPropertyValues(stripped, 'build');
    if (
      buildBlocks.some(
        (block) =>
          block.startsWith('{') &&
          extractPropertyValues(block, 'lib').some((val) => val !== 'false'),
      )
    ) {
      continue;
    }

    if (viteConfigExcludesSmrtFromWatcher(stripped)) continue;
    if (hasInstalledSmrtWatchGuard(file.packageDir, projectPath)) continue;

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
