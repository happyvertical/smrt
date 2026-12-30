/**
 * `smrt doctor --check` portable static source guardrails (#6633).
 *
 * Zero monorepo-root coupling: inspects `<projectRoot>/src` (plus optional
 * `.smrt/manifest.json`) in any downstream SMRT application.
 */

import { type Dirent, existsSync, readdirSync, readFileSync } from 'node:fs';
import { basename, dirname, join, relative, resolve, sep } from 'node:path';

export type DoctorCheckSeverity = 'error' | 'warning' | 'info';

export type DoctorCheckCode =
  | 'hand-written-ddl'
  | 'direct-model-construction'
  | 'missing-required-for'
  | 'invalid-required-for'
  | 'decimal-money-field'
  | 'module-framework-leak'
  | 'retained-request-collection';

export interface DoctorCheckFinding {
  code: DoctorCheckCode;
  severity: DoctorCheckSeverity;
  file: string;
  line: number;
  symbol?: string;
  message: string;
  fix?: string;
}

export interface DoctorCheckReport {
  ok: boolean;
  findings: DoctorCheckFinding[];
  scannedFiles: number;
  summary: {
    errors: number;
    warnings: number;
    info: number;
  };
}

export const REQUIRED_FOR_VALUES = [
  'identity',
  'tenant-scope',
  'idempotency',
  'workflow-state',
  'system-table',
  'integrity',
  'authentication',
] as const;

const REQUIRED_FOR_SET = new Set<string>(REQUIRED_FOR_VALUES);

const SKIP_DIRS = new Set([
  'node_modules',
  'dist',
  'build',
  '.smrt',
  '.svelte-kit',
  '.turbo',
  'coverage',
  '__tests__',
  '__mocks__',
  'fixtures',
  'test-fixtures',
]);

const GENERATED_FILENAMES = new Set([
  'smrt-register.ts',
  'packages.generated.ts',
]);

const SCANNED_EXT_RE = /\.(?:ts|tsx|js|mjs|svelte)$/;
const SKIP_FILE_RE = /\.(?:d\.ts|(?:optional\.)?test\.[^./]+|spec\.[^./]+)$/;
const GENERATED_BANNER_RE = /DO NOT EDIT|Auto-generated|@generated/;

const FIELD_DECORATORS = new Set([
  'field',
  'foreignKey',
  'crossPackageRef',
  'meta',
  'tenantId',
]);
const DEMANDED_INFERRED_DECORATORS = new Set([
  'field',
  'foreignKey',
  'crossPackageRef',
]);
const EMPTY_INITIALIZERS = new Set(["''", '""', '``', 'null', 'undefined']);
const MEMBER_MODIFIERS = new Set([
  'declare',
  'override',
  'public',
  'private',
  'protected',
  'readonly',
  'static',
  'accessor',
  'abstract',
  'async',
]);

const NON_MODEL_SUFFIX_RE = /(?:Collection|Service|Error|Adapter|Plugin)$/;

const MONEY_WORDS = new Set([
  'price',
  'cost',
  'amount',
  'fee',
  'total',
  'subtotal',
  'balance',
  'cents',
  'minor',
  'revenue',
  'payout',
  'budget',
  'wage',
  'salary',
  'tax',
  'discount',
  'due',
  'paid',
]);

const NON_MONEY_WORDS = new Set([
  'rate',
  'ratio',
  'percent',
  'pct',
  'percentage',
  'multiplier',
  'share',
  'factor',
  'weight',
  'score',
  'confidence',
  'credibility',
  'probability',
  'count',
  'quantity',
  'qty',
  'hours',
  'minutes',
  'seconds',
  'days',
  'index',
  'version',
]);

const MONEY_TRAILING_QUALIFIERS = new Set([
  'applied',
  'billed',
  'cad',
  'charged',
  'collected',
  'earned',
  'eur',
  'gbp',
  'gross',
  'net',
  'outstanding',
  'owed',
  'refunded',
  'remaining',
  'usd',
]);

const DDL_STATEMENT_RE =
  /\b(CREATE|ALTER|DROP)\s+(?:(?:GLOBAL\s+|LOCAL\s+)?(?:TEMP|TEMPORARY)\s+|VIRTUAL\s+|UNLOGGED\s+)?TABLE\s+(?:IF\s+(?:NOT\s+)?EXISTS\s+)?(?:ONLY\s+)?/gi;

const MODULE_PATH_RE = /^src\/lib\/modules\/[^/]+\/(?:models|services)\//;
const FRAMEWORK_SPECIFIER_RE = /^\$(?:app|env)\//;

function toPosixRelative(root: string, filePath: string): string {
  return relative(root, filePath).split(sep).join('/');
}

function lineNumberAt(source: string, offset: number): number {
  let line = 1;
  for (let i = 0; i < offset && i < source.length; i++) {
    if (source[i] === '\n') line++;
  }
  return line;
}

function isGeneratedSource(filePath: string, raw: string): boolean {
  if (GENERATED_FILENAMES.has(basename(filePath))) return true;
  return GENERATED_BANNER_RE.test(raw.slice(0, 600));
}

function* walkSourceFiles(dir: string): Generator<string> {
  let entries: Dirent<string>[];
  try {
    entries = readdirSync(dir, { withFileTypes: true });
  } catch {
    return;
  }
  entries.sort((a, b) => a.name.localeCompare(b.name));
  for (const entry of entries) {
    if (entry.isDirectory()) {
      if (SKIP_DIRS.has(entry.name) || entry.name.startsWith('__test-')) {
        continue;
      }
      yield* walkSourceFiles(join(dir, entry.name));
    } else if (entry.isFile()) {
      if (
        SCANNED_EXT_RE.test(entry.name) &&
        !SKIP_FILE_RE.test(entry.name) &&
        !entry.name.endsWith('.d.ts')
      ) {
        yield join(dir, entry.name);
      }
    }
  }
}

/**
 * Extract only `<script>` blocks from `.svelte` files, replacing everything
 * outside with spaces while preserving `\n` so line numbers stay exact.
 */
function extractSvelteScripts(raw: string): string {
  const out: string[] = raw.split('').map((c) => (c === '\n' ? '\n' : ' '));
  const scriptRe = /<script\b[^>]*>([\s\S]*?)<\/script>/gi;
  for (const match of raw.matchAll(scriptRe)) {
    const full = match[0];
    const body = match[1];
    const bodyOffset = (match.index ?? 0) + full.indexOf(body);
    for (let i = 0; i < body.length; i++) {
      out[bodyOffset + i] = body[i];
    }
  }
  return out.join('');
}

function prevSignificant(src: string, i: number): string {
  let k = i - 1;
  while (k >= 0 && /\s/.test(src[k])) k--;
  return k >= 0 ? src[k] : '';
}

function regexAllowed(src: string, i: number): boolean {
  const prev = prevSignificant(src, i);
  if (prev === '' || '(,=:[!&|?{};+-*%<>~^'.includes(prev)) return true;
  const before = src.slice(Math.max(0, i - 8), i).trimEnd();
  return /(?:^|[^\w$])(?:return|typeof|case|in|of|void|delete|throw)$/.test(
    before,
  );
}

function skipString(src: string, i: number): number {
  const quote = src[i];
  let k = i + 1;
  while (k < src.length && src[k] !== quote) {
    if (src[k] === '\\') k++;
    if (src[k] === '\n') break;
    k++;
  }
  return Math.min(k + 1, src.length);
}

function skipTemplate(src: string, i: number): number {
  let k = i + 1;
  while (k < src.length && src[k] !== '`') {
    if (src[k] === '\\') {
      k += 2;
      continue;
    }
    if (src[k] === '$' && src[k + 1] === '{') {
      let depth = 1;
      k += 2;
      while (k < src.length && depth > 0) {
        const c = src[k];
        if (c === '{') depth++;
        else if (c === '}') depth--;
        else if (c === "'" || c === '"') {
          k = skipString(src, k);
          continue;
        } else if (c === '`') {
          k = skipTemplate(src, k);
          continue;
        }
        k++;
      }
      continue;
    }
    k++;
  }
  return Math.min(k + 1, src.length);
}

function skipRegex(src: string, i: number): number {
  let k = i + 1;
  let inClass = false;
  while (k < src.length && src[k] !== '\n') {
    const c = src[k];
    if (c === '\\') k++;
    else if (c === '[') inClass = true;
    else if (c === ']') inClass = false;
    else if (c === '/' && !inClass) break;
    k++;
  }
  return Math.min(k + 1, src.length);
}

/**
 * Replace comments with spaces (preserving `\n`), leaving strings and template
 * literals intact.
 */
export function maskComments(src: string): string {
  const out = src.split('');
  const n = src.length;
  const blank = (from: number, to: number) => {
    for (let k = from; k < to; k++) {
      if (out[k] !== '\n') out[k] = ' ';
    }
  };
  let i = 0;
  while (i < n) {
    const c = src[i];
    const d = src[i + 1];
    if (c === '/' && d === '/') {
      const end = src.indexOf('\n', i);
      const stop = end === -1 ? n : end;
      blank(i, stop);
      i = stop;
    } else if (c === '/' && d === '*') {
      const end = src.indexOf('*/', i + 2);
      const stop = end === -1 ? n : end + 2;
      blank(i, stop);
      i = stop;
    } else if (c === "'" || c === '"') {
      i = skipString(src, i);
    } else if (c === '`') {
      i = skipTemplate(src, i);
    } else if (c === '/' && regexAllowed(src, i)) {
      i = skipRegex(src, i);
    } else {
      i++;
    }
  }
  return out.join('');
}

/**
 * Blank string, template, and regex bodies (keeping delimiters and `\n`)
 * on an already comment-masked source string.
 */
function blankLiterals(commentMasked: string): string {
  const out = commentMasked.split('');
  const n = commentMasked.length;
  const blank = (from: number, to: number) => {
    for (let k = from; k < to; k++) {
      if (out[k] !== '\n') out[k] = ' ';
    }
  };
  let i = 0;
  while (i < n) {
    const c = commentMasked[i];
    if (c === "'" || c === '"') {
      const stop = skipString(commentMasked, i);
      blank(i + 1, stop - 1);
      i = stop;
    } else if (c === '`') {
      const stop = skipTemplate(commentMasked, i);
      blank(i + 1, stop - 1);
      i = stop;
    } else if (c === '/' && regexAllowed(commentMasked, i)) {
      const stop = skipRegex(commentMasked, i);
      blank(i + 1, stop - 1);
      i = stop;
    } else {
      i++;
    }
  }
  return out.join('');
}

/**
 * Index of the bracket closing the one at `open` (comments already masked),
 * skipping strings, templates, and regex literals.
 */
function matchBracket(src: string, open: number): number {
  const pairs: Record<string, string> = { '(': ')', '[': ']', '{': '}' };
  const closeChar = pairs[src[open]];
  if (!closeChar) return -1;
  const stack = [closeChar];
  let i = open + 1;
  while (i < src.length) {
    const c = src[i];
    if (c === "'" || c === '"') {
      i = skipString(src, i);
      continue;
    }
    if (c === '`') {
      i = skipTemplate(src, i);
      continue;
    }
    if (c === '/' && regexAllowed(src, i)) {
      i = skipRegex(src, i);
      continue;
    }
    const paired = pairs[c];
    if (paired) stack.push(paired);
    else if (c === stack[stack.length - 1]) {
      stack.pop();
      if (stack.length === 0) return i;
    }
    i++;
  }
  return -1;
}

// ============================================================================
// (a) Hand-written DDL check
// ============================================================================

function tableToken(src: string, at: number): string {
  let i = at;
  let token = '';
  for (;;) {
    if (
      src[i] === '\\' &&
      src[i + 1] === '"' &&
      (token === '' || token.endsWith('.'))
    ) {
      const close = src.indexOf('\\"', i + 2);
      if (close === -1) break;
      token += `"${src.slice(i + 2, close)}"`;
      i = close + 2;
      continue;
    }
    const c = src[i];
    if (c === '$' && src[i + 1] === '{') {
      const close = matchBracket(src, i + 1);
      if (close === -1) break;
      token += src.slice(i, close + 1);
      i = close + 1;
    } else if (c === '"' && (token === '' || token.endsWith('.'))) {
      const close = src.indexOf('"', i + 1);
      if (close === -1) break;
      token += src.slice(i, close + 1);
      i = close + 1;
    } else if (c === '`' && (token === '' || token.endsWith('.'))) {
      const close = src.indexOf('`', i + 1);
      if (close === -1) break;
      token += src.slice(i, close + 1);
      i = close + 1;
    } else if (c !== undefined && /[\w.]/.test(c)) {
      token += c;
      i++;
    } else {
      break;
    }
    if (token.length > 80) break;
  }
  return token.replace(/\s+/g, ' ') || '?';
}

function isMigrationFile(rel: string): boolean {
  return (
    rel.startsWith('src/migrations/') ||
    rel.startsWith('migrations/') ||
    rel.includes('/migrations/')
  );
}

function checkHandWrittenDdl(
  rel: string,
  commentMasked: string,
  findings: DoctorCheckFinding[],
): void {
  if (isMigrationFile(rel)) return;
  if (!/\btable\b/i.test(commentMasked)) return;

  DDL_STATEMENT_RE.lastIndex = 0;
  for (
    let m = DDL_STATEMENT_RE.exec(commentMasked);
    m;
    m = DDL_STATEMENT_RE.exec(commentMasked)
  ) {
    const table = tableToken(commentMasked, m.index + m[0].length);
    if (table === '?') continue;
    const verb = m[1].toUpperCase();
    findings.push({
      code: 'hand-written-ddl',
      severity: 'error',
      file: rel,
      line: lineNumberAt(commentMasked, m.index),
      symbol: `${verb} TABLE ${table}`,
      message: `Hand-written DDL (${verb} TABLE ${table}) is not allowed outside migrations; declare schema on @smrt() models instead.`,
      fix: 'Define the model with @smrt() and run "smrt db:migrate", or move explicit migrations into src/migrations/.',
    });
  }
}

// ============================================================================
// Shared SMRT model + property parsing
// ============================================================================

interface ScannedFile {
  rel: string;
  abs: string;
  raw: string;
  commentMasked: string;
  codeOnly: string;
  decoratedModels: Set<string>;
  declaredClasses: Map<string, string | undefined>;
}

interface TopLevelProperty {
  key: string;
  value: string;
}

function topLevelProperties(inner: string): TopLevelProperty[] {
  const props: TopLevelProperty[] = [];
  let depthStart = 0;
  let i = 0;
  const push = (end: number) => {
    const part = inner.slice(depthStart, end).trim();
    if (!part) return;
    if (part.startsWith('...')) {
      props.push({ key: '...', value: part.slice(3).trim() });
      return;
    }
    const m = /^(?:(['"]?)([\w$-]+)\1\s*(:|,|$))/.exec(part);
    if (m) {
      const colon = part.indexOf(':');
      props.push(
        colon === -1
          ? { key: m[2], value: m[2] }
          : { key: m[2], value: part.slice(colon + 1).trim() },
      );
    }
  };
  while (i < inner.length) {
    const c = inner[i];
    if (c === "'" || c === '"') i = skipString(inner, i);
    else if (c === '`') i = skipTemplate(inner, i);
    else if (c === '/' && regexAllowed(inner, i)) i = skipRegex(inner, i);
    else if (c === '(' || c === '[' || c === '{') {
      const close = matchBracket(inner, i);
      i = close === -1 ? inner.length : close + 1;
    } else if (c === ',') {
      push(i);
      depthStart = i + 1;
      i++;
    } else {
      i++;
    }
  }
  push(inner.length);
  return props;
}

function stringLiteral(value: string): string | undefined {
  const m = /^(['"`])([^'"`\\]*)\1$/.exec(value.trim());
  return m ? m[2] : undefined;
}

function decoratorNamesForSmrt(codeOnly: string): string[] {
  const esc = (v: string) => v.replace(/\$/g, '\\$');
  const names = new Set(['smrt']);
  for (const m of codeOnly.matchAll(
    /import\s*(?:type\s*)?\{([^}]*)\}\s*from/g,
  )) {
    for (const part of m[1].split(',')) {
      const am = part.trim().match(/^smrt\s+as\s+([A-Za-z_$][\w$]*)$/);
      if (am) names.add(esc(am[1]));
    }
  }
  for (const m of codeOnly.matchAll(
    /import\s+(?:[\w$]+\s*,\s*)?\*\s*as\s+([A-Za-z_$][\w$]*)\s+from/g,
  )) {
    names.add(`${esc(m[1])}\\s*\\.\\s*smrt`);
  }
  return [...names];
}

function findDecoratedModelClasses(codeOnly: string): Set<string> {
  if (!codeOnly.includes('smrt')) return new Set();
  const alt = decoratorNamesForSmrt(codeOnly).join('|');
  const found = new Set<string>();
  const re = new RegExp(`@\\s*(?:${alt})(?![\\w$])(?!\\s*\\.)`, 'g');
  for (const m of codeOnly.matchAll(re)) {
    let k = (m.index ?? 0) + m[0].length;
    const skipWs = () => {
      while (k < codeOnly.length && /\s/.test(codeOnly[k])) k++;
    };
    skipWs();
    if (codeOnly[k] === '(') {
      const close = matchBracket(codeOnly, k);
      if (close === -1) continue;
      k = close + 1;
    }
    for (;;) {
      skipWs();
      const dm = /^@[A-Za-z_$][\w$.]*/.exec(codeOnly.slice(k, k + 200));
      if (!dm) break;
      k += dm[0].length;
      skipWs();
      if (codeOnly[k] === '(') {
        const close = matchBracket(codeOnly, k);
        if (close === -1) {
          k = -1;
          break;
        }
        k = close + 1;
      }
    }
    if (k === -1) continue;
    skipWs();
    const cm =
      /^(?:export\s+)?(?:default\s+)?(?:abstract\s+)?(?:declare\s+)?class\s+([A-Za-z_$][\w$]*)/.exec(
        codeOnly.slice(k, k + 300),
      );
    if (cm) found.add(cm[1]);
  }
  return found;
}

function findDeclaredClasses(
  codeOnly: string,
): Map<string, string | undefined> {
  const result = new Map<string, string | undefined>();
  const classRe =
    /\bclass\s+([A-Z]\w*)(?:\s*<[^>{]*?>)?(?:\s+extends\s+([A-Z]\w*))?/g;
  for (const match of codeOnly.matchAll(classRe)) {
    result.set(match[1], match[2]);
  }
  return result;
}

function loadManifestModelNames(projectRoot: string): Set<string> {
  const names = new Set<string>();
  const manifestPath = join(projectRoot, '.smrt', 'manifest.json');
  if (!existsSync(manifestPath)) return names;
  try {
    const parsed = JSON.parse(readFileSync(manifestPath, 'utf-8')) as {
      objects?: Record<string, { className?: unknown; extends?: unknown }>;
    };
    for (const [key, def] of Object.entries(parsed.objects ?? {})) {
      if (!def || typeof def !== 'object') continue;
      if (def.extends === 'SmrtCollection') continue;
      const simple =
        typeof def.className === 'string' && def.className.length > 0
          ? def.className
          : key.includes(':')
            ? key.split(':').pop()
            : key;
      if (simple && !NON_MODEL_SUFFIX_RE.test(simple)) {
        names.add(simple);
      }
    }
  } catch {
    // Ignore unreadable or malformed manifest
  }
  return names;
}

// ============================================================================
// (b) Direct model construction check
// ============================================================================

interface ImportBinding {
  local: string;
  imported: string;
  specifier: string;
}

function extractImportBindings(
  commentMasked: string,
  codeOnly: string,
): ImportBinding[] {
  const bindings: ImportBinding[] = [];

  // Static imports: match in codeOnly so string literals don't create false matches,
  // then read the module specifier from commentMasked at the matching index.
  const staticImportRe = /\bimport\s+([^;]*?)\s+from\s*(['"])/g;
  for (const m of codeOnly.matchAll(staticImportRe)) {
    const clause = m[1].trim();
    if (/^type\s+/.test(clause)) continue;
    const quoteIdx = (m.index ?? 0) + m[0].length - 1;
    const endQuote = skipString(commentMasked, quoteIdx);
    const specifier = commentMasked.slice(quoteIdx + 1, endQuote - 1);

    const namedMatch = /\{([^}]*)\}/.exec(clause);
    if (namedMatch) {
      for (const part of namedMatch[1].split(',')) {
        const trimmed = part.trim();
        if (!trimmed || /^type\s+/.test(trimmed)) continue;
        const asMatch = /^([A-Za-z_$][\w$]*)\s+as\s+([A-Za-z_$][\w$]*)$/.exec(
          trimmed,
        );
        if (asMatch) {
          bindings.push({
            imported: asMatch[1],
            local: asMatch[2],
            specifier,
          });
        } else if (/^[A-Za-z_$][\w$]*$/.test(trimmed)) {
          bindings.push({ imported: trimmed, local: trimmed, specifier });
        }
      }
    }

    const withoutNamed = clause.replace(/\{[^}]*\}/, '').trim();
    const defaultMatch = /^([A-Za-z_$][\w$]*)(?:\s*,)?/.exec(withoutNamed);
    if (defaultMatch && defaultMatch[1] !== 'type') {
      bindings.push({
        imported: defaultMatch[1],
        local: defaultMatch[1],
        specifier,
      });
    }
  }

  // Dynamic destructuring imports: `const { Foo, Bar as Baz } = await import('...')`
  const dynamicRe = /\{([^}]*)\}\s*=\s*(?:await\s+)?import\s*\(\s*(['"])/g;
  for (const m of codeOnly.matchAll(dynamicRe)) {
    const quoteIdx = (m.index ?? 0) + m[0].length - 1;
    const endQuote = skipString(commentMasked, quoteIdx);
    const specifier = commentMasked.slice(quoteIdx + 1, endQuote - 1);
    for (const part of m[1].split(',')) {
      const trimmed = part.trim();
      if (!trimmed) continue;
      const asMatch = /^([A-Za-z_$][\w$]*)\s*:\s*([A-Za-z_$][\w$]*)$/.exec(
        trimmed,
      );
      if (asMatch) {
        bindings.push({
          imported: asMatch[1],
          local: asMatch[2],
          specifier,
        });
      } else if (/^[A-Za-z_$][\w$]*$/.test(trimmed)) {
        bindings.push({ imported: trimmed, local: trimmed, specifier });
      }
    }
  }

  return bindings;
}

function checkDirectModelConstruction(
  projectRoot: string,
  scanned: ScannedFile[],
  manifestModels: Set<string>,
  allModelNames: Set<string>,
  modelFiles: Map<string, Set<string>>,
  findings: DoctorCheckFinding[],
): void {
  const byAbs = new Map<string, ScannedFile>();
  for (const item of scanned) byAbs.set(item.abs, item);

  const resolveRelativeCandidate = (
    specifier: string,
    fromFile: string,
  ): ScannedFile | undefined => {
    const stripped = specifier.replace(/\.[cm]?[jt]s$/, '');
    const base = specifier.startsWith('$lib/')
      ? resolve(projectRoot, 'src/lib', stripped.slice('$lib/'.length))
      : specifier.startsWith('#lib/')
        ? resolve(projectRoot, 'src/lib', stripped.slice('#lib/'.length))
        : resolve(dirname(fromFile), stripped);
    for (const candidate of [
      `${base}.ts`,
      `${base}.tsx`,
      `${base}.js`,
      `${base}.mjs`,
      `${base}.svelte.ts`,
      join(base, 'index.ts'),
      join(base, 'index.js'),
      base,
    ]) {
      const hit = byAbs.get(candidate);
      if (hit) return hit;
    }
    return undefined;
  };

  const isExternalSmrtSpecifier = (specifier: string): boolean =>
    /^@happyvertical\/(?:smrt-|smrter(?:\/|$))/.test(specifier);

  const isModelBinding = (
    binding: ImportBinding,
    fromFile: string,
  ): boolean => {
    if (NON_MODEL_SUFFIX_RE.test(binding.imported)) return false;

    if (isExternalSmrtSpecifier(binding.specifier)) {
      return (
        manifestModels.has(binding.imported) ||
        allModelNames.has(binding.imported)
      );
    }

    if (
      binding.specifier.startsWith('.') ||
      binding.specifier.startsWith('$lib/') ||
      binding.specifier.startsWith('#lib/')
    ) {
      const target = resolveRelativeCandidate(binding.specifier, fromFile);
      if (target) {
        if (target.declaredClasses.has(binding.imported)) {
          return modelFiles.get(binding.imported)?.has(target.abs) === true;
        }
        // Barrel / re-export file
        return (
          allModelNames.has(binding.imported) ||
          manifestModels.has(binding.imported)
        );
      }
      return (
        allModelNames.has(binding.imported) ||
        manifestModels.has(binding.imported)
      );
    }

    return false;
  };

  const newRe = /\bnew\s+([A-Z]\w*)\s*(?:<[^()]*?>)?\s*\(/g;

  for (const item of scanned) {
    const bindings = extractImportBindings(item.commentMasked, item.codeOnly);
    const importedModels = new Map<string, string>();
    for (const b of bindings) {
      if (isModelBinding(b, item.abs)) {
        importedModels.set(b.local, b.imported);
      }
    }

    for (const match of item.codeOnly.matchAll(newRe)) {
      const localName = match[1];
      if (NON_MODEL_SUFFIX_RE.test(localName)) continue;

      let resolvedModel: string | undefined;
      if (item.declaredClasses.has(localName)) {
        if (modelFiles.get(localName)?.has(item.abs) === true) {
          resolvedModel = localName;
        }
      } else {
        resolvedModel = importedModels.get(localName);
      }

      if (!resolvedModel) continue;

      findings.push({
        code: 'direct-model-construction',
        severity: 'error',
        file: item.rel,
        line: lineNumberAt(item.commentMasked, match.index ?? 0),
        symbol: resolvedModel,
        message: `Direct construction \`new ${localName}(...)\` bypasses SMRT subclass and hook resolution.`,
        fix: 'Use collection.create(...) or resolve the constructor via ObjectRegistry.getEffectiveClassByConstructor() / resolveEffectiveConstructor().',
      });
    }
  }
}

// ============================================================================
// (c) requiredFor & (d) decimal-money-field on @smrt() class members
// ============================================================================

interface DeclarationTail {
  optional: boolean;
  typeAnnotation: string | null;
  initializer: string | null;
  endPos: number;
}

function readDeclarationTail(src: string, startPos: number): DeclarationTail {
  let pos = startPos;
  let optional = false;
  if (src[pos] === '?') {
    optional = true;
    pos++;
  } else if (src[pos] === '!') {
    pos++;
  }

  let depth = 0;
  let colonPos = -1;
  let eqPos = -1;
  let initializer: string | null = null;
  let i = pos;

  for (; i < src.length; i++) {
    const c = src[i];
    if (c === "'" || c === '"') {
      i = skipString(src, i) - 1;
    } else if (c === '`') {
      i = skipTemplate(src, i) - 1;
    } else if (c === '/' && regexAllowed(src, i)) {
      i = skipRegex(src, i) - 1;
    } else if (c === '(' || c === '[' || c === '{') {
      const close = matchBracket(src, i);
      if (close === -1) break;
      i = close;
    } else if (c === '<') {
      depth++;
    } else if (c === '>' && src[i - 1] !== '=') {
      depth = Math.max(0, depth - 1);
    } else if (depth === 0 && c === ':' && colonPos === -1) {
      colonPos = i;
    } else if (depth === 0 && c === ';') {
      break;
    } else if (
      depth === 0 &&
      c === '=' &&
      src[i + 1] !== '>' &&
      src[i + 1] !== '='
    ) {
      eqPos = i;
      let j = i + 1;
      for (; j < src.length; j++) {
        const d = src[j];
        if (d === "'" || d === '"') j = skipString(src, j) - 1;
        else if (d === '`') j = skipTemplate(src, j) - 1;
        else if (d === '/' && regexAllowed(src, j)) j = skipRegex(src, j) - 1;
        else if (d === '(' || d === '[' || d === '{') {
          const close = matchBracket(src, j);
          if (close === -1) break;
          j = close;
        } else if (d === ';') {
          break;
        } else if (d === '\n') {
          const rest = src.slice(j + 1).trimStart();
          const prev = src
            .slice(i + 1, j)
            .trimEnd()
            .slice(-1);
          if (
            !/^[.?:+\-*/%&|<>=]/.test(rest) &&
            !/[.?:+\-*/%&|<>=,(]$/.test(prev)
          ) {
            break;
          }
        }
      }
      initializer = src.slice(i + 1, j).trim();
      i = j;
      break;
    } else if (depth === 0 && c === '\n') {
      const rest = src.slice(i + 1).trimStart();
      if (!/^[|&]/.test(rest) && !/[|&:]$/.test(src.slice(pos, i).trimEnd())) {
        break;
      }
    }
  }

  let typeAnnotation: string | null = null;
  if (colonPos !== -1) {
    const typeEnd = eqPos !== -1 ? eqPos : i;
    if (typeEnd > colonPos) {
      typeAnnotation = src.slice(colonPos + 1, typeEnd).trim() || null;
    }
  }

  return {
    optional,
    typeAnnotation,
    initializer,
    endPos: Math.min(i + 1, src.length),
  };
}

interface ParsedClassMember {
  className: string;
  fieldName: string;
  line: number;
  isStatic: boolean;
  decorators: string[];
  props: TopLevelProperty[];
  tail: DeclarationTail;
}

function parseDecoratorOptionsProps(
  commentMasked: string,
  openParen: number,
  closeParen: number,
): TopLevelProperty[] {
  const args = commentMasked.slice(openParen + 1, closeParen);
  let objStart = -1;
  for (let k = 0; k < args.length; k++) {
    const c = args[k];
    if (c === "'" || c === '"') k = skipString(args, k) - 1;
    else if (c === '`') k = skipTemplate(args, k) - 1;
    else if (c === '{') {
      objStart = k;
      const end = matchBracket(args, k);
      if (end === -1) break;
      k = end;
    } else if (c === '(' || c === '[') {
      const end = matchBracket(args, k);
      if (end === -1) break;
      k = end;
    }
  }
  if (objStart === -1) return [];
  const objEnd = matchBracket(args, objStart);
  if (objEnd === -1) return [];
  return topLevelProperties(args.slice(objStart + 1, objEnd));
}

function extractModelMembers(
  item: ScannedFile,
  modelFiles: Map<string, Set<string>>,
): ParsedClassMember[] {
  const src = item.commentMasked;
  const members: ParsedClassMember[] = [];
  const classRe = /\bclass\s+([A-Za-z_$][\w$]*)/g;

  for (const cm of item.codeOnly.matchAll(classRe)) {
    const className = cm[1];
    if (modelFiles.get(className)?.has(item.abs) !== true) continue;

    // Locate the class's opening `{` in commentMasked
    let k = (cm.index ?? 0) + cm[0].length;
    let bodyOpen = -1;
    while (k < src.length) {
      const c = src[k];
      if (c === "'" || c === '"') k = skipString(src, k);
      else if (c === '`') k = skipTemplate(src, k);
      else if (c === '<') {
        // Generic type parameter list on class or extends clause
        k++;
      } else if (c === '{') {
        bodyOpen = k;
        break;
      } else {
        k++;
      }
    }
    if (bodyOpen === -1) continue;
    const bodyClose = matchBracket(src, bodyOpen);
    if (bodyClose === -1) continue;

    let pos = bodyOpen + 1;
    while (pos < bodyClose) {
      while (pos < bodyClose && /[\s;]/.test(src[pos])) pos++;
      if (pos >= bodyClose) break;

      const memberStart = pos;
      const decorators: string[] = [];
      const props: TopLevelProperty[] = [];
      let isStatic = false;

      // Consume decorators and modifiers
      while (pos < bodyClose) {
        while (pos < bodyClose && /\s/.test(src[pos])) pos++;
        if (src[pos] === '@') {
          const dm = /^@([A-Za-z_$][\w$.]*)/.exec(src.slice(pos, bodyClose));
          if (!dm) break;
          const decoName = dm[1].split('.').pop() ?? dm[1];
          decorators.push(decoName);
          pos += dm[0].length;
          while (pos < bodyClose && /\s/.test(src[pos])) pos++;
          if (src[pos] === '(') {
            const close = matchBracket(src, pos);
            if (close === -1) break;
            props.push(...parseDecoratorOptionsProps(src, pos, close));
            pos = close + 1;
          }
          continue;
        }
        const wm = /^([A-Za-z_$][\w$]*)\b/.exec(src.slice(pos, bodyClose));
        if (wm && MEMBER_MODIFIERS.has(wm[1])) {
          if (wm[1] === 'static') isStatic = true;
          pos += wm[1].length;
          continue;
        }
        break;
      }

      while (pos < bodyClose && /\s/.test(src[pos])) pos++;
      if (pos >= bodyClose) break;

      // Static initializer block `static { ... }`
      if (src[pos] === '{') {
        const close = matchBracket(src, pos);
        pos = close === -1 ? bodyClose : close + 1;
        continue;
      }

      // Getter/setter prefixes
      if (/^(?:get|set)\s+[A-Za-z_$#[]/.test(src.slice(pos, pos + 40))) {
        const braceIdx = src.indexOf('{', pos);
        if (braceIdx !== -1 && braceIdx < bodyClose) {
          const close = matchBracket(src, braceIdx);
          pos = close === -1 ? bodyClose : close + 1;
          continue;
        }
      }

      const nameMatch = /^([A-Za-z_$][\w$]*)/.exec(src.slice(pos, bodyClose));
      if (!nameMatch) {
        // Index signature or computed member — advance past `;` or `{...}`
        const nextBrace = src.indexOf('{', pos);
        const nextSemi = src.indexOf(';', pos);
        if (
          nextBrace !== -1 &&
          nextBrace < bodyClose &&
          (nextSemi === -1 || nextBrace < nextSemi)
        ) {
          const close = matchBracket(src, nextBrace);
          pos = close === -1 ? bodyClose : close + 1;
        } else if (nextSemi !== -1 && nextSemi < bodyClose) {
          pos = nextSemi + 1;
        } else {
          pos++;
        }
        continue;
      }

      const fieldName = nameMatch[1];
      let afterName = pos + fieldName.length;
      while (afterName < bodyClose && /[ \t]/.test(src[afterName])) afterName++;

      // Skip methods & constructor: `foo(...)` or `foo<T>(...)`
      if (
        fieldName === 'constructor' ||
        src[afterName] === '(' ||
        src[afterName] === '<'
      ) {
        let scan = afterName;
        if (src[scan] === '<') {
          while (scan < bodyClose && src[scan] !== '(' && src[scan] !== '{') {
            scan++;
          }
        }
        if (src[scan] === '(') {
          const closeParen = matchBracket(src, scan);
          scan = closeParen === -1 ? bodyClose : closeParen + 1;
        }
        while (scan < bodyClose && src[scan] !== '{' && src[scan] !== ';') {
          if (src[scan] === "'" || src[scan] === '"') {
            scan = skipString(src, scan);
          } else if (src[scan] === '`') {
            scan = skipTemplate(src, scan);
          } else {
            scan++;
          }
        }
        if (src[scan] === '{') {
          const closeBody = matchBracket(src, scan);
          pos = closeBody === -1 ? bodyClose : closeBody + 1;
        } else {
          pos = Math.min(scan + 1, bodyClose);
        }
        continue;
      }

      // Property must be followed by `?`, `!`, `:`, `=`, `;`, or line end
      if (!/^[?!:=;\r\n}]/.test(src[afterName] ?? '')) {
        pos = afterName + 1;
        continue;
      }

      const tail = readDeclarationTail(src, afterName);
      const line = lineNumberAt(src, decorators.length > 0 ? memberStart : pos);
      members.push({
        className,
        fieldName,
        line,
        isStatic,
        decorators,
        props,
        tail,
      });
      pos = tail.endPos;
    }
  }

  return members;
}

function checkRequiredReasonsForMember(
  rel: string,
  member: ParsedClassMember,
  findings: DoctorCheckFinding[],
): void {
  if (member.isStatic) return;
  const relevantDecorators = member.decorators.filter((d) =>
    FIELD_DECORATORS.has(d),
  );
  const statesRequiredOrReason =
    member.props.some((p) => p.key === 'requiredFor') ||
    member.props.find((p) => p.key === 'required')?.value === 'true';

  if (relevantDecorators.length === 0 && !statesRequiredOrReason) return;

  const primaryDecorator = member.decorators.includes('tenantId')
    ? 'tenantId'
    : (relevantDecorators[0] ?? member.decorators[0]);

  const requiredProp = member.props.find((p) => p.key === 'required');
  const reasonProp = member.props.find((p) => p.key === 'requiredFor');
  const nullable =
    member.props.find((p) => p.key === 'nullable')?.value === 'true';
  const hasDefaultOption = member.props.some((p) => p.key === 'default');
  const isGenerated = member.props.some((p) => p.key === 'generated');
  const hasInitializer = member.tail.initializer !== null;
  const initializerHoldsValue =
    hasInitializer && !EMPTY_INITIALIZERS.has(member.tail.initializer ?? '');

  let isRequired = false;
  if (requiredProp?.value === 'true') {
    isRequired = true;
  } else if (requiredProp?.value === 'false') {
    isRequired = false;
  } else if (primaryDecorator === 'tenantId') {
    isRequired = !nullable;
  } else if (DEMANDED_INFERRED_DECORATORS.has(primaryDecorator)) {
    isRequired =
      !nullable &&
      !member.tail.optional &&
      !hasInitializer &&
      !hasDefaultOption;
  }

  if (!isRequired && !reasonProp) return;

  const symbol = `${member.className}.${member.fieldName}`;

  if (reasonProp) {
    const literal = stringLiteral(reasonProp.value);
    if (!isRequired) {
      findings.push({
        code: 'invalid-required-for',
        severity: 'error',
        file: rel,
        line: member.line,
        symbol,
        message: `${symbol} sets \`requiredFor\` on a field that is not required.`,
        fix: 'Remove `requiredFor` or mark the field `required: true`.',
      });
      return;
    }
    if (literal === undefined) {
      findings.push({
        code: 'invalid-required-for',
        severity: 'error',
        file: rel,
        line: member.line,
        symbol,
        message: `${symbol} has a non-literal \`requiredFor\`; expected one of ${REQUIRED_FOR_VALUES.join(', ')}.`,
        fix: `Set \`requiredFor\` to a string literal from: ${REQUIRED_FOR_VALUES.join(', ')}.`,
      });
      return;
    }
    if (!REQUIRED_FOR_SET.has(literal)) {
      findings.push({
        code: 'invalid-required-for',
        severity: 'error',
        file: rel,
        line: member.line,
        symbol,
        message: `${symbol} has invalid \`requiredFor: '${literal}'\`; allowed values: ${REQUIRED_FOR_VALUES.join(', ')}.`,
        fix: `Use one of: ${REQUIRED_FOR_VALUES.join(', ')}.`,
      });
      return;
    }
    return;
  }

  const demanded =
    isRequired &&
    !initializerHoldsValue &&
    !isGenerated &&
    primaryDecorator !== 'tenantId';

  if (demanded) {
    findings.push({
      code: 'missing-required-for',
      severity: 'error',
      file: rel,
      line: member.line,
      symbol,
      message: `${symbol} is required of callers without a \`requiredFor\` justification.`,
      fix: `Add \`requiredFor\` (${REQUIRED_FOR_VALUES.join(' | ')}) to the decorator, provide a non-empty class initializer, or make the field optional.`,
    });
  }
}

export function splitIdentifierWords(name: string): string[] {
  return name
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .replace(/([A-Z]+)([A-Z][a-z])/g, '$1 $2')
    .split(/[\s_$]+/)
    .filter(Boolean)
    .map((w) => w.toLowerCase());
}

export function isMoneyFieldName(name: string): boolean {
  const words = splitIdentifierWords(name);
  if (words.some((w) => NON_MONEY_WORDS.has(w))) return false;
  for (let i = words.length - 1; i >= 0; i--) {
    const word = words[i];
    if (MONEY_WORDS.has(word)) return true;
    if (!MONEY_TRAILING_QUALIFIERS.has(word)) return false;
  }
  return false;
}

function isDecimalLiteral(initializer: string | null): boolean {
  if (!initializer) return false;
  return (
    /^-?\d+\.\d+(?:[eE][+-]?\d+)?$/.test(initializer) ||
    /^-?\d+[eE]-\d+$/.test(initializer)
  );
}

function isNumericAnnotation(typeAnnotation: string | null): boolean {
  if (typeAnnotation === null) return true;
  const compact = typeAnnotation.replace(/\s/g, '');
  return (
    compact === 'number' ||
    compact === 'number|null' ||
    compact === 'number|undefined' ||
    compact === 'number|null|undefined'
  );
}

function checkDecimalMoneyMember(
  rel: string,
  member: ParsedClassMember,
  findings: DoctorCheckFinding[],
): void {
  if (member.isStatic) return;
  if (!isMoneyFieldName(member.fieldName)) return;

  if (member.decorators.includes('meta')) return;
  if (/^Meta\s*</.test(member.tail.typeAnnotation ?? '')) return;
  if (member.props.some((p) => p.key === 'transient' && p.value === 'true')) {
    return;
  }
  if (
    member.decorators.some((d) =>
      [
        'foreignKey',
        'crossPackageRef',
        'oneToMany',
        'manyToMany',
        'tenantId',
      ].includes(d),
    )
  ) {
    return;
  }

  const typeProp = member.props.find((p) => p.key === 'type');
  const explicitType = typeProp ? stringLiteral(typeProp.value) : undefined;
  const hasDecimalOption = explicitType === 'decimal';
  const hasDecimalInit = isDecimalLiteral(member.tail.initializer);

  if (!hasDecimalOption && !hasDecimalInit) return;
  if (!hasDecimalInit && !isNumericAnnotation(member.tail.typeAnnotation)) {
    return;
  }

  const symbol = `${member.className}.${member.fieldName}`;
  findings.push({
    code: 'decimal-money-field',
    severity: 'error',
    file: rel,
    line: member.line,
    symbol,
    message: `${symbol} uses a decimal/float monetary representation; SMRT money fields must use integer minor units.`,
    fix: `Store minor units as an integer (\`${member.fieldName} = 0\` or \`@field({ type: 'integer' })\`).`,
  });
}

// ============================================================================
// (e) Module framework leak & retained request-scoped collection
// ============================================================================

function checkModuleFrameworkLeak(
  rel: string,
  commentMasked: string,
  codeOnly: string,
  findings: DoctorCheckFinding[],
): void {
  if (!MODULE_PATH_RE.test(rel)) return;

  const patterns = [
    /\b(?:import|export)\s+(?:type\s+)?(?:[^;]*?\bfrom\s*)?(['"])/g,
    /\bimport\s*\(\s*(['"])/g,
  ];

  const seenOffsets = new Set<number>();

  for (const re of patterns) {
    for (const match of codeOnly.matchAll(re)) {
      const quoteIdx = (match.index ?? 0) + match[0].length - 1;
      if (seenOffsets.has(quoteIdx)) continue;
      seenOffsets.add(quoteIdx);

      const endQuote = skipString(commentMasked, quoteIdx);
      const specifier = commentMasked.slice(quoteIdx + 1, endQuote - 1);
      if (!FRAMEWORK_SPECIFIER_RE.test(specifier)) continue;

      findings.push({
        code: 'module-framework-leak',
        severity: 'error',
        file: rel,
        line: lineNumberAt(commentMasked, match.index ?? 0),
        symbol: specifier,
        message: `Module code imports SvelteKit-specific "${specifier}"; module models and services must stay framework-independent.`,
        fix: 'Pass runtime/config values from src/routes/ or src/lib/server/ so the module remains graduation-ready.',
      });
    }
  }
}

function checkRetainedRequestCollection(
  rel: string,
  commentMasked: string,
  codeOnly: string,
  findings: DoctorCheckFinding[],
): void {
  if (!codeOnly.includes('runtime')) return;

  // Track brace depth across codeOnly; at depth 0, check if we are inside a
  // concise (braceless) arrow function body (`=> ...`).
  let braceDepth = 0;
  let inConciseArrow = false;
  let parenDepth = 0;
  let arrowParenDepth = 0;

  const callRe =
    /\b(?:[A-Za-z_$][\w$]*\.)?runtime\s*\.\s*(getCollection|classOptions)\s*(?:<[^()]*?>)?\s*\(/y;

  for (let i = 0; i < codeOnly.length; i++) {
    const c = codeOnly[i];
    if (c === '{') {
      if (inConciseArrow && braceDepth === 0) {
        inConciseArrow = false;
      }
      braceDepth++;
      continue;
    }
    if (c === '}') {
      braceDepth = Math.max(0, braceDepth - 1);
      continue;
    }
    if (c === '(') {
      parenDepth++;
      continue;
    }
    if (c === ')') {
      parenDepth = Math.max(0, parenDepth - 1);
      if (inConciseArrow && parenDepth < arrowParenDepth) {
        inConciseArrow = false;
      }
      continue;
    }
    if (c === ';') {
      if (braceDepth === 0) inConciseArrow = false;
      continue;
    }
    if (c === '=' && codeOnly[i + 1] === '>' && braceDepth === 0) {
      // Look ahead past whitespace to see if `{` follows (block arrow vs concise arrow).
      let j = i + 2;
      while (j < codeOnly.length && /\s/.test(codeOnly[j])) j++;
      if (codeOnly[j] !== '{') {
        inConciseArrow = true;
        arrowParenDepth = parenDepth;
      }
      i++;
      continue;
    }
    if (c === '\n' && inConciseArrow && braceDepth === 0 && parenDepth === 0) {
      // Newline ends a braceless arrow expression unless trailing continuation operator
      const prev = prevSignificant(codeOnly, i);
      const rest = codeOnly.slice(i + 1).trimStart();
      if (
        !'(.?:+-*/%&|<>=,'.includes(prev) &&
        !/^[.?:+\-*/%&|<>=]/.test(rest)
      ) {
        inConciseArrow = false;
      }
    }

    if (braceDepth === 0 && !inConciseArrow) {
      callRe.lastIndex = i;
      const hit = callRe.exec(codeOnly);
      if (hit) {
        const method = hit[1];
        findings.push({
          code: 'retained-request-collection',
          severity: 'error',
          file: rel,
          line: lineNumberAt(commentMasked, i),
          symbol: `runtime.${method}`,
          message: `Top-level module-scope call to runtime.${method}() retains a request-scoped (RLS) handle across requests.`,
          fix: `Call runtime.${method}() inside a request handler, service method, or transaction scope instead of at module top level.`,
        });
        i += hit[0].length - 1;
      }
    }
  }
}

// ============================================================================
// Public entry points
// ============================================================================

export function runDoctorStaticCheck(projectRoot: string): DoctorCheckReport {
  const cwd = resolve(projectRoot);
  const srcDir = join(cwd, 'src');
  if (!existsSync(srcDir)) {
    return {
      ok: true,
      findings: [],
      scannedFiles: 0,
      summary: { errors: 0, warnings: 0, info: 0 },
    };
  }

  const scanned: ScannedFile[] = [];
  for (const filePath of walkSourceFiles(srcDir)) {
    let raw: string;
    try {
      raw = readFileSync(filePath, 'utf-8');
    } catch {
      continue;
    }
    if (isGeneratedSource(filePath, raw)) continue;

    const effectiveSource = filePath.endsWith('.svelte')
      ? extractSvelteScripts(raw)
      : raw;
    const commentMasked = maskComments(effectiveSource);
    const codeOnly = blankLiterals(commentMasked);
    const decoratedModels = findDecoratedModelClasses(codeOnly);
    const declaredClasses = findDeclaredClasses(codeOnly);

    scanned.push({
      rel: toPosixRelative(cwd, filePath),
      abs: resolve(filePath),
      raw,
      commentMasked,
      codeOnly,
      decoratedModels,
      declaredClasses,
    });
  }

  const manifestModels = loadManifestModelNames(cwd);

  // Build Pass-1 model registry across project files (decorated + subclass closure)
  const allModelNames = new Set<string>();
  const modelFiles = new Map<string, Set<string>>();
  const addModel = (name: string, abs: string) => {
    allModelNames.add(name);
    let set = modelFiles.get(name);
    if (!set) {
      set = new Set();
      modelFiles.set(name, set);
    }
    set.add(abs);
  };

  const pendingSubclasses: Array<{
    name: string;
    parent: string;
    abs: string;
  }> = [];

  for (const item of scanned) {
    for (const [name, parent] of item.declaredClasses) {
      if (item.decoratedModels.has(name)) {
        addModel(name, item.abs);
      } else if (parent) {
        pendingSubclasses.push({ name, parent, abs: item.abs });
      }
    }
  }

  for (let changed = true; changed; ) {
    changed = false;
    for (const sub of pendingSubclasses) {
      if (
        (allModelNames.has(sub.parent) || manifestModels.has(sub.parent)) &&
        !modelFiles.get(sub.name)?.has(sub.abs)
      ) {
        addModel(sub.name, sub.abs);
        changed = true;
      }
    }
  }

  const findings: DoctorCheckFinding[] = [];

  for (const item of scanned) {
    checkHandWrittenDdl(item.rel, item.commentMasked, findings);
    checkModuleFrameworkLeak(
      item.rel,
      item.commentMasked,
      item.codeOnly,
      findings,
    );
    checkRetainedRequestCollection(
      item.rel,
      item.commentMasked,
      item.codeOnly,
      findings,
    );

    if (item.declaredClasses.size > 0) {
      const members = extractModelMembers(item, modelFiles);
      for (const member of members) {
        checkRequiredReasonsForMember(item.rel, member, findings);
        checkDecimalMoneyMember(item.rel, member, findings);
      }
    }
  }

  checkDirectModelConstruction(
    cwd,
    scanned,
    manifestModels,
    allModelNames,
    modelFiles,
    findings,
  );

  findings.sort(
    (a, b) =>
      a.file.localeCompare(b.file) ||
      a.line - b.line ||
      a.code.localeCompare(b.code),
  );

  const errors = findings.filter((f) => f.severity === 'error').length;
  const warnings = findings.filter((f) => f.severity === 'warning').length;
  const info = findings.filter((f) => f.severity === 'info').length;

  return {
    ok: errors === 0,
    findings,
    scannedFiles: scanned.length,
    summary: { errors, warnings, info },
  };
}

export function formatDoctorStaticCheckReport(
  report: DoctorCheckReport,
): string[] {
  const lines: string[] = [];
  if (report.findings.length === 0) {
    lines.push(
      `   ✅ Static source guardrails passed (${report.scannedFiles} file(s) scanned)`,
    );
    return lines;
  }
  for (const finding of report.findings) {
    const icon =
      finding.severity === 'error'
        ? '❌'
        : finding.severity === 'warning'
          ? '⚠️ '
          : 'ℹ️ ';
    const location = `${finding.file}:${finding.line}`;
    const symbolPart = finding.symbol ? ` (${finding.symbol})` : '';
    lines.push(
      `   ${icon} [${finding.code}] ${location}${symbolPart}: ${finding.message}`,
    );
    if (finding.fix) {
      lines.push(`      Fix: ${finding.fix}`);
    }
  }
  return lines;
}
