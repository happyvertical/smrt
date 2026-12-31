/**
 * `smrt doctor --check` portable static source guardrails (#6633).
 *
 * Zero monorepo-root coupling: inspects `<projectRoot>/src` (plus optional
 * `.smrt/manifest.json`) in any downstream SMRT application.
 */

import { type Dirent, existsSync, readdirSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { basename, dirname, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

export type DoctorCheckSeverity = 'error' | 'warning' | 'info';

export type DoctorCheckCode =
  | 'hand-written-ddl'
  | 'direct-model-construction'
  | 'missing-required-for'
  | 'invalid-required-for'
  | 'decimal-money-field'
  | 'module-framework-leak'
  | 'retained-request-collection'
  | 'missing-objects-barrel-export';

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
  const scriptRe = /<script\b[^>]*>([\s\S]*?)<\/script(?:\s[^>]*)?>/gi;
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

type AstNode = Record<string, unknown> & {
  type: string;
  start?: number;
  end?: number;
};

type OxcParseFn = (
  filename: string,
  sourceText: string,
  options?: {
    lang?: 'js' | 'jsx' | 'ts' | 'tsx';
    sourceType?: 'module' | 'script' | 'unambiguous';
  },
) => { program: AstNode; errors: unknown[] };

let cachedOxcParseSync: OxcParseFn | undefined;

function getOxcParseSync(): OxcParseFn {
  if (!cachedOxcParseSync) {
    const scannerEntry = fileURLToPath(
      import.meta.resolve('@happyvertical/smrt-scanner'),
    );
    const scannerRequire = createRequire(scannerEntry);
    const oxc = scannerRequire('oxc-parser') as { parseSync: OxcParseFn };
    cachedOxcParseSync = oxc.parseSync;
  }
  return cachedOxcParseSync;
}

function parseProgramAst(filePath: string, sourceText: string): AstNode {
  const parseFilename = filePath.endsWith('.svelte')
    ? `${filePath}.ts`
    : filePath;
  return getOxcParseSync()(parseFilename, sourceText, {
    sourceType: 'module',
  }).program;
}

function isAstNode(value: unknown): value is AstNode {
  return (
    Boolean(value) &&
    typeof value === 'object' &&
    typeof (value as { type?: unknown }).type === 'string'
  );
}

function astIdentifierOrStringName(node: unknown): string | undefined {
  if (!isAstNode(node)) return undefined;
  if (node.type === 'Identifier' && typeof node.name === 'string') {
    return node.name;
  }
  if (node.type === 'Literal' && typeof node.value === 'string') {
    return node.value;
  }
  return undefined;
}

function unwrapAstExpression(node: unknown): AstNode | undefined {
  let cur = node;
  while (isAstNode(cur)) {
    if (
      cur.type === 'ParenthesizedExpression' ||
      cur.type === 'TSAsExpression' ||
      cur.type === 'TSSatisfiesExpression' ||
      cur.type === 'TSNonNullExpression' ||
      cur.type === 'TSTypeAssertion' ||
      cur.type === 'TSInstantiationExpression' ||
      cur.type === 'ChainExpression'
    ) {
      cur = cur.expression;
      continue;
    }
    return cur;
  }
  return undefined;
}

const TYPE_ONLY_AST_NODE_TYPES = new Set([
  'TSTypeAnnotation',
  'TSTypeAliasDeclaration',
  'TSInterfaceDeclaration',
  'TSTypeParameterDeclaration',
  'TSTypeParameterInstantiation',
  'TSDeclareFunction',
  'TSModuleDeclaration',
]);

interface ImportBinding {
  local: string;
  imported: string;
  specifier: string;
}

interface ReExportEntry {
  exported: string;
  imported: string;
  specifier: string;
}

interface NamespaceReExportEntry {
  exported: string;
  specifier: string;
}

interface ModuleGraphInfo {
  imports: ImportBinding[];
  staticImports: ImportBinding[];
  localExports: Map<string, string>;
  reExports: ReExportEntry[];
  starReExports: string[];
  namespaceReExports: NamespaceReExportEntry[];
  classLines: Map<string, number>;
  astDeclaredClasses: Map<string, string | undefined>;
}

interface ScannedFile {
  rel: string;
  abs: string;
  raw: string;
  effectiveSource: string;
  commentMasked: string;
  codeOnly: string;
  program: AstNode;
  moduleGraph: ModuleGraphInfo;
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
  const esc = (v: string) => v.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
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
// Module import/export graph, (b) Direct model construction & barrel checks
// ============================================================================

function extractDynamicImportBindingsFromDeclarator(
  decl: AstNode,
): ImportBinding[] {
  let init = unwrapAstExpression(decl.init);
  if (init?.type === 'AwaitExpression') {
    init = unwrapAstExpression(init.argument);
  }
  if (init?.type !== 'ImportExpression') return [];
  const specifier = astIdentifierOrStringName(init.source);
  if (!specifier) return [];

  const id = decl.id;
  if (!isAstNode(id)) return [];
  if (id.type === 'Identifier' && typeof id.name === 'string') {
    return [{ local: id.name, imported: '*', specifier }];
  }
  const out: ImportBinding[] = [];
  if (id.type === 'ObjectPattern' && Array.isArray(id.properties)) {
    for (const prop of id.properties) {
      if (!isAstNode(prop) || prop.type !== 'Property') continue;
      const imported = astIdentifierOrStringName(prop.key);
      const valueNode = isAstNode(prop.value)
        ? prop.value.type === 'AssignmentPattern'
          ? prop.value.left
          : prop.value
        : undefined;
      const local = astIdentifierOrStringName(valueNode);
      if (imported && local) {
        out.push({ local, imported, specifier });
      }
    }
  }
  return out;
}

function extractModuleGraphInfo(
  program: AstNode,
  sourceForLines: string,
): ModuleGraphInfo {
  const imports: ImportBinding[] = [];
  const staticImports: ImportBinding[] = [];
  const localExports = new Map<string, string>();
  const reExports: ReExportEntry[] = [];
  const starReExports: string[] = [];
  const namespaceReExports: NamespaceReExportEntry[] = [];
  const classLines = new Map<string, number>();
  const astDeclaredClasses = new Map<string, string | undefined>();

  const walkForDynamicImportsAndClasses = (node: unknown) => {
    if (!isAstNode(node) || TYPE_ONLY_AST_NODE_TYPES.has(node.type)) return;
    if (node.type === 'ClassDeclaration' && isAstNode(node.id)) {
      const name = astIdentifierOrStringName(node.id);
      if (name) {
        if (!classLines.has(name)) {
          classLines.set(name, lineNumberAt(sourceForLines, node.start ?? 0));
        }
        const superChain = isAstNode(node.superClass)
          ? extractCalleeChain(node.superClass)?.display
          : undefined;
        astDeclaredClasses.set(name, superChain);
      }
    } else if (node.type === 'VariableDeclarator') {
      imports.push(...extractDynamicImportBindingsFromDeclarator(node));
    }
    for (const val of Object.values(node)) {
      if (Array.isArray(val)) {
        for (const child of val) walkForDynamicImportsAndClasses(child);
      } else if (isAstNode(val)) {
        walkForDynamicImportsAndClasses(val);
      }
    }
  };

  walkForDynamicImportsAndClasses(program);

  const body = Array.isArray(program.body) ? program.body : [];
  for (const stmt of body) {
    if (!isAstNode(stmt)) continue;

    if (stmt.type === 'ImportDeclaration') {
      if (stmt.importKind === 'type') continue;
      const specifier = astIdentifierOrStringName(stmt.source);
      if (!specifier || !Array.isArray(stmt.specifiers)) continue;
      for (const spec of stmt.specifiers) {
        if (!isAstNode(spec)) continue;
        if (spec.type === 'ImportSpecifier') {
          if (spec.importKind === 'type') continue;
          const imported = astIdentifierOrStringName(spec.imported);
          const local = astIdentifierOrStringName(spec.local);
          if (imported && local) {
            const binding = { local, imported, specifier };
            imports.push(binding);
            staticImports.push(binding);
          }
        } else if (spec.type === 'ImportDefaultSpecifier') {
          const local = astIdentifierOrStringName(spec.local);
          if (local) {
            const binding = { local, imported: 'default', specifier };
            imports.push(binding);
            staticImports.push(binding);
          }
        } else if (spec.type === 'ImportNamespaceSpecifier') {
          const local = astIdentifierOrStringName(spec.local);
          if (local) {
            const binding = { local, imported: '*', specifier };
            imports.push(binding);
            staticImports.push(binding);
          }
        }
      }
      continue;
    }

    if (stmt.type === 'ExportNamedDeclaration') {
      if (stmt.exportKind === 'type') continue;
      const sourceSpecifier = astIdentifierOrStringName(stmt.source);
      const specifiers = Array.isArray(stmt.specifiers) ? stmt.specifiers : [];

      if (sourceSpecifier) {
        for (const spec of specifiers) {
          if (!isAstNode(spec) || spec.type !== 'ExportSpecifier') continue;
          if (spec.exportKind === 'type') continue;
          const imported = astIdentifierOrStringName(spec.local);
          const exported = astIdentifierOrStringName(spec.exported);
          if (imported && exported) {
            reExports.push({
              exported,
              imported,
              specifier: sourceSpecifier,
            });
          }
        }
        continue;
      }

      if (isAstNode(stmt.declaration)) {
        const decl = stmt.declaration;
        if (
          (decl.type === 'ClassDeclaration' ||
            decl.type === 'FunctionDeclaration') &&
          isAstNode(decl.id)
        ) {
          const name = astIdentifierOrStringName(decl.id);
          if (name) localExports.set(name, name);
        } else if (
          decl.type === 'VariableDeclaration' &&
          Array.isArray(decl.declarations)
        ) {
          for (const d of decl.declarations) {
            if (!isAstNode(d)) continue;
            const name = astIdentifierOrStringName(d.id);
            if (name) localExports.set(name, name);
          }
        }
      }

      for (const spec of specifiers) {
        if (!isAstNode(spec) || spec.type !== 'ExportSpecifier') continue;
        if (spec.exportKind === 'type') continue;
        const local = astIdentifierOrStringName(spec.local);
        const exported = astIdentifierOrStringName(spec.exported);
        if (local && exported) {
          localExports.set(exported, local);
        }
      }
      continue;
    }

    if (stmt.type === 'ExportDefaultDeclaration') {
      const decl = unwrapAstExpression(stmt.declaration);
      if (!decl) continue;
      if (decl.type === 'ClassDeclaration' && isAstNode(decl.id)) {
        const name = astIdentifierOrStringName(decl.id);
        if (name) localExports.set('default', name);
      } else if (decl.type === 'Identifier' && typeof decl.name === 'string') {
        localExports.set('default', decl.name);
      }
      continue;
    }

    if (stmt.type === 'ExportAllDeclaration') {
      if (stmt.exportKind === 'type') continue;
      const sourceSpecifier = astIdentifierOrStringName(stmt.source);
      if (!sourceSpecifier) continue;
      const exportedNs = astIdentifierOrStringName(stmt.exported);
      if (exportedNs) {
        namespaceReExports.push({
          exported: exportedNs,
          specifier: sourceSpecifier,
        });
      } else {
        starReExports.push(sourceSpecifier);
      }
    }
  }

  return {
    imports,
    staticImports,
    localExports,
    reExports,
    starReExports,
    namespaceReExports,
    classLines,
    astDeclaredClasses,
  };
}

interface ResolvedExportTarget {
  kind: 'local-decl' | 'external' | 'namespace';
  file?: ScannedFile;
  symbolName: string;
  specifier?: string;
}

function createProjectModuleResolver(
  projectRoot: string,
  scanned: ScannedFile[],
) {
  const byAbs = new Map<string, ScannedFile>();
  for (const item of scanned) byAbs.set(item.abs, item);

  const isLocalSpecifier = (specifier: string): boolean =>
    specifier.startsWith('.') ||
    specifier.startsWith('$lib/') ||
    specifier.startsWith('#lib/');

  const isExternalSmrtSpecifier = (specifier: string): boolean =>
    /^@happyvertical\/(?:smrt-|smrter(?:\/|$))/.test(specifier);

  const resolveLocalModule = (
    specifier: string,
    fromFile: string,
  ): ScannedFile | undefined => {
    if (!isLocalSpecifier(specifier)) return undefined;
    const stripped = specifier.replace(/\.[cm]?[jt]sx?$/, '');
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

  const resolveExportInFile = (
    file: ScannedFile,
    exportedName: string,
    visited = new Set<string>(),
  ): ResolvedExportTarget | undefined => {
    const visitKey = `${file.abs}::${exportedName}`;
    if (visited.has(visitKey)) return undefined;
    visited.add(visitKey);

    const localSym = file.moduleGraph.localExports.get(exportedName);
    if (localSym) {
      // A file may do `import { X } from '...'; export { X };`
      const forwardedImport = file.moduleGraph.imports.find(
        (b) => b.local === localSym,
      );
      if (forwardedImport) {
        return resolveSpecifierSymbol(
          forwardedImport.specifier,
          forwardedImport.imported,
          file.abs,
          visited,
        );
      }
      return { kind: 'local-decl', file, symbolName: localSym };
    }

    for (const re of file.moduleGraph.reExports) {
      if (re.exported === exportedName) {
        return resolveSpecifierSymbol(
          re.specifier,
          re.imported,
          file.abs,
          visited,
        );
      }
    }

    for (const nsRe of file.moduleGraph.namespaceReExports) {
      if (nsRe.exported === exportedName) {
        const target = resolveLocalModule(nsRe.specifier, file.abs);
        if (target) {
          return { kind: 'namespace', file: target, symbolName: exportedName };
        }
        return {
          kind: 'external',
          symbolName: '*',
          specifier: nsRe.specifier,
        };
      }
    }

    if (exportedName !== 'default') {
      for (const starSpec of file.moduleGraph.starReExports) {
        const resolved = resolveSpecifierSymbol(
          starSpec,
          exportedName,
          file.abs,
          visited,
        );
        if (resolved) return resolved;
      }
    }

    return undefined;
  };

  const resolveSpecifierSymbol = (
    specifier: string,
    importedName: string,
    fromFile: string,
    visited = new Set<string>(),
  ): ResolvedExportTarget | undefined => {
    if (isExternalSmrtSpecifier(specifier)) {
      return {
        kind: 'external',
        symbolName: importedName,
        specifier,
      };
    }

    if (isLocalSpecifier(specifier)) {
      const target = resolveLocalModule(specifier, fromFile);
      if (!target) return undefined;
      if (importedName === '*') {
        return { kind: 'namespace', file: target, symbolName: '*' };
      }
      return resolveExportInFile(target, importedName, visited);
    }

    return undefined;
  };

  const collectReachableLocalDeclarations = (
    entryFile: ScannedFile,
  ): Set<string> => {
    const reachable = new Set<string>();
    const visitedModules = new Set<string>();

    const recordTarget = (
      target: ResolvedExportTarget | undefined,
      seen = new Set<string>(),
    ) => {
      if (!target) return;
      if (target.kind === 'local-decl' && target.file) {
        reachable.add(`${target.file.abs}::${target.symbolName}`);
      } else if (target.kind === 'namespace' && target.file) {
        visitAllExports(target.file, seen, true);
      }
    };

    const visitAllExports = (
      file: ScannedFile,
      seen = new Set<string>(),
      includeDefault = true,
    ) => {
      const visitKey = `${file.abs}::${includeDefault ? 'all' : 'named'}`;
      if (visitedModules.has(visitKey)) return;
      visitedModules.add(visitKey);

      for (const exportedName of file.moduleGraph.localExports.keys()) {
        if (!includeDefault && exportedName === 'default') continue;
        recordTarget(
          resolveExportInFile(file, exportedName, new Set(seen)),
          seen,
        );
      }
      for (const re of file.moduleGraph.reExports) {
        if (!includeDefault && re.exported === 'default') continue;
        recordTarget(
          resolveSpecifierSymbol(
            re.specifier,
            re.imported,
            file.abs,
            new Set(seen),
          ),
          seen,
        );
      }
      for (const nsRe of file.moduleGraph.namespaceReExports) {
        const target = resolveLocalModule(nsRe.specifier, file.abs);
        if (target) visitAllExports(target, seen, true);
      }
      for (const starSpec of file.moduleGraph.starReExports) {
        const target = resolveLocalModule(starSpec, file.abs);
        // ESM `export * from '...'` never forwards `default` exports.
        if (target) visitAllExports(target, seen, false);
      }
    };

    visitAllExports(entryFile, new Set(), true);
    return reachable;
  };

  return {
    byAbs,
    isLocalSpecifier,
    isExternalSmrtSpecifier,
    resolveLocalModule,
    resolveExportInFile,
    resolveSpecifierSymbol,
    collectReachableLocalDeclarations,
  };
}

function extractCalleeChain(
  calleeNode: unknown,
): { chain: string[]; display: string } | undefined {
  const unwrapped = unwrapAstExpression(calleeNode);
  if (!unwrapped) return undefined;
  if (unwrapped.type === 'Identifier' && typeof unwrapped.name === 'string') {
    return { chain: [unwrapped.name], display: unwrapped.name };
  }
  if (unwrapped.type === 'MemberExpression') {
    const prop = unwrapped.computed
      ? astIdentifierOrStringName(unwrapped.property)
      : isAstNode(unwrapped.property) &&
          unwrapped.property.type === 'Identifier' &&
          typeof unwrapped.property.name === 'string'
        ? unwrapped.property.name
        : undefined;
    if (!prop) return undefined;
    const left = extractCalleeChain(unwrapped.object);
    if (!left) return undefined;
    return {
      chain: [...left.chain, prop],
      display: `${left.display}.${prop}`,
    };
  }
  return undefined;
}

function checkDirectModelConstruction(
  resolver: ReturnType<typeof createProjectModuleResolver>,
  scanned: ScannedFile[],
  manifestModels: Set<string>,
  allModelNames: Set<string>,
  modelFiles: Map<string, Set<string>>,
  collectionFiles: Map<string, Set<string>>,
  findings: DoctorCheckFinding[],
): void {
  const isKnownModelTarget = (
    target: ResolvedExportTarget | undefined,
    fallbackName: string,
    specifier?: string,
    fromFile?: string,
  ): string | undefined => {
    const candidateName =
      target && target.symbolName !== '*' && target.symbolName !== 'default'
        ? target.symbolName
        : fallbackName;
    if (NON_MODEL_SUFFIX_RE.test(candidateName)) return undefined;

    if (target?.kind === 'local-decl' && target.file) {
      if (
        collectionFiles.get(target.symbolName)?.has(target.file.abs) === true
      ) {
        return undefined;
      }
      return modelFiles.get(target.symbolName)?.has(target.file.abs) === true
        ? target.symbolName
        : undefined;
    }

    if (target?.kind === 'external') {
      const sym =
        target.symbolName === '*' || target.symbolName === 'default'
          ? fallbackName
          : target.symbolName;
      if (NON_MODEL_SUFFIX_RE.test(sym)) return undefined;
      return manifestModels.has(sym) || allModelNames.has(sym)
        ? sym
        : undefined;
    }

    // Fallback when a local file specifier does not exist on disk in partial fixtures
    if (
      specifier &&
      fromFile &&
      resolver.isLocalSpecifier(specifier) &&
      !resolver.resolveLocalModule(specifier, fromFile)
    ) {
      return allModelNames.has(candidateName) ||
        manifestModels.has(candidateName)
        ? candidateName
        : undefined;
    }

    return undefined;
  };

  const LEXICAL_SCOPE_TYPES = new Set([
    'Program',
    'BlockStatement',
    'FunctionDeclaration',
    'FunctionExpression',
    'ArrowFunctionExpression',
    'ForStatement',
    'ForInStatement',
    'ForOfStatement',
    'SwitchStatement',
    'CatchClause',
    'StaticBlock',
  ]);

  interface ScopeFrame {
    direct: Map<string, ImportBinding>;
    namespace: Map<string, ImportBinding>;
    shadowed: Set<string>;
  }

  const collectPatternIdentifiers = (node: unknown, out: Set<string>): void => {
    if (!isAstNode(node)) return;
    if (node.type === 'Identifier' && typeof node.name === 'string') {
      out.add(node.name);
      return;
    }
    if (node.type === 'RestElement') {
      collectPatternIdentifiers(node.argument, out);
      return;
    }
    if (node.type === 'AssignmentPattern') {
      collectPatternIdentifiers(node.left, out);
      return;
    }
    if (node.type === 'TSParameterProperty') {
      collectPatternIdentifiers(node.parameter, out);
      return;
    }
    if (node.type === 'ArrayPattern' && Array.isArray(node.elements)) {
      for (const el of node.elements) collectPatternIdentifiers(el, out);
      return;
    }
    if (node.type === 'ObjectPattern' && Array.isArray(node.properties)) {
      for (const prop of node.properties) {
        if (!isAstNode(prop)) continue;
        if (prop.type === 'RestElement') {
          collectPatternIdentifiers(prop.argument, out);
        } else if (prop.type === 'Property') {
          collectPatternIdentifiers(prop.value, out);
        }
      }
    }
  };

  const collectScopeBindings = (scopeNode: AstNode): ScopeFrame => {
    const direct = new Map<string, ImportBinding>();
    const namespace = new Map<string, ImportBinding>();
    const shadowed = new Set<string>();

    const recordStmtBindings = (stmt: unknown, isProgramScope: boolean) => {
      if (!isAstNode(stmt)) return;
      const declNode =
        stmt.type === 'ExportNamedDeclaration' ? stmt.declaration : stmt;
      if (!isAstNode(declNode)) return;

      if (
        !isProgramScope &&
        (declNode.type === 'FunctionDeclaration' ||
          declNode.type === 'ClassDeclaration') &&
        isAstNode(declNode.id) &&
        typeof declNode.id.name === 'string'
      ) {
        shadowed.add(declNode.id.name);
        return;
      }

      if (
        declNode.type !== 'VariableDeclaration' ||
        !Array.isArray(declNode.declarations)
      ) {
        return;
      }
      for (const d of declNode.declarations) {
        if (!isAstNode(d)) continue;
        const dynBindings = extractDynamicImportBindingsFromDeclarator(d);
        if (dynBindings.length > 0) {
          const dynLocals = new Set<string>();
          for (const b of dynBindings) {
            dynLocals.add(b.local);
            if (b.imported === '*') namespace.set(b.local, b);
            else direct.set(b.local, b);
          }
          const allBound = new Set<string>();
          collectPatternIdentifiers(d.id, allBound);
          for (const name of allBound) {
            if (!dynLocals.has(name)) shadowed.add(name);
          }
        } else {
          collectPatternIdentifiers(d.id, shadowed);
        }
      }
    };

    if (
      (scopeNode.type === 'FunctionDeclaration' ||
        scopeNode.type === 'FunctionExpression' ||
        scopeNode.type === 'ArrowFunctionExpression') &&
      Array.isArray(scopeNode.params)
    ) {
      for (const param of scopeNode.params) {
        collectPatternIdentifiers(param, shadowed);
      }
      if (
        scopeNode.type === 'FunctionExpression' &&
        isAstNode(scopeNode.id) &&
        typeof scopeNode.id.name === 'string'
      ) {
        shadowed.add(scopeNode.id.name);
      }
    } else if (scopeNode.type === 'CatchClause') {
      collectPatternIdentifiers(scopeNode.param, shadowed);
    }

    const isProgram = scopeNode.type === 'Program';
    if (
      (isProgram ||
        scopeNode.type === 'BlockStatement' ||
        scopeNode.type === 'StaticBlock') &&
      Array.isArray(scopeNode.body)
    ) {
      for (const stmt of scopeNode.body) recordStmtBindings(stmt, isProgram);
    } else if (
      scopeNode.type === 'SwitchStatement' &&
      Array.isArray(scopeNode.cases)
    ) {
      for (const c of scopeNode.cases) {
        if (isAstNode(c) && Array.isArray(c.consequent)) {
          for (const stmt of c.consequent) recordStmtBindings(stmt, false);
        }
      }
    } else if (
      scopeNode.type === 'ForStatement' ||
      scopeNode.type === 'ForInStatement' ||
      scopeNode.type === 'ForOfStatement'
    ) {
      recordStmtBindings(scopeNode.init ?? scopeNode.left, false);
    }

    // Hoist `var` declarations within function / static-block / program scopes
    if (
      isProgram ||
      scopeNode.type === 'StaticBlock' ||
      scopeNode.type === 'FunctionDeclaration' ||
      scopeNode.type === 'FunctionExpression' ||
      scopeNode.type === 'ArrowFunctionExpression'
    ) {
      const hoistVars = (node: unknown, root: boolean) => {
        if (!isAstNode(node) || TYPE_ONLY_AST_NODE_TYPES.has(node.type)) return;
        if (
          !root &&
          (node.type === 'FunctionDeclaration' ||
            node.type === 'FunctionExpression' ||
            node.type === 'ArrowFunctionExpression' ||
            node.type === 'ClassDeclaration' ||
            node.type === 'ClassExpression' ||
            node.type === 'StaticBlock')
        ) {
          return;
        }
        if (node.type === 'VariableDeclaration' && node.kind === 'var') {
          recordStmtBindings(node, isProgram);
        }
        for (const val of Object.values(node)) {
          if (Array.isArray(val)) {
            for (const child of val) hoistVars(child, false);
          } else if (isAstNode(val)) {
            hoistVars(val, false);
          }
        }
      };
      hoistVars(scopeNode, true);
    }

    return { direct, namespace, shadowed };
  };

  for (const item of scanned) {
    const moduleDirect = new Map<string, ImportBinding>();
    const moduleNamespace = new Map<string, ImportBinding>();

    for (const b of item.moduleGraph.staticImports) {
      if (b.imported === '*') {
        moduleNamespace.set(b.local, b);
      } else {
        moduleDirect.set(b.local, b);
      }
    }

    const scopeStack: ScopeFrame[] = [
      { direct: moduleDirect, namespace: moduleNamespace, shadowed: new Set() },
    ];

    const resolveScopedBinding = (
      name: string,
      minIdx = 0,
    ):
      | { kind: 'direct'; binding: ImportBinding }
      | { kind: 'namespace'; binding: ImportBinding }
      | { kind: 'shadowed' }
      | undefined => {
      for (let idx = scopeStack.length - 1; idx >= minIdx; idx--) {
        const frame = scopeStack[idx];
        const directHit = frame.direct.get(name);
        if (directHit) return { kind: 'direct', binding: directHit };
        const nsHit = frame.namespace.get(name);
        if (nsHit) return { kind: 'namespace', binding: nsHit };
        if (frame.shadowed.has(name)) return { kind: 'shadowed' };
      }
      return undefined;
    };

    const resolveNewChain = (chain: string[]): string | undefined => {
      if (chain.length === 1) {
        const localName = chain[0];
        if (NON_MODEL_SUFFIX_RE.test(localName)) return undefined;
        // Lexical scopes (idx >= 1) shadow file-level declared classes and static imports.
        const innerHit = resolveScopedBinding(localName, 1);
        let binding: ImportBinding | undefined;
        if (innerHit) {
          if (innerHit.kind !== 'direct') return undefined;
          binding = innerHit.binding;
        } else if (item.declaredClasses.has(localName)) {
          if (collectionFiles.get(localName)?.has(item.abs) === true) {
            return undefined;
          }
          return modelFiles.get(localName)?.has(item.abs) === true
            ? localName
            : undefined;
        } else {
          const moduleHit = resolveScopedBinding(localName, 0);
          if (moduleHit?.kind !== 'direct') return undefined;
          binding = moduleHit.binding;
        }
        const resolved = resolver.resolveSpecifierSymbol(
          binding.specifier,
          binding.imported,
          item.abs,
        );
        return isKnownModelTarget(
          resolved,
          binding.imported === 'default' ? localName : binding.imported,
          binding.specifier,
          item.abs,
        );
      }

      // Namespace / property-access construction: `new ns.Model()` or `new ns.sub.Model()`
      const [rootName, ...props] = chain;
      const rootHit = resolveScopedBinding(rootName, 0);
      if (rootHit?.kind !== 'namespace' || props.length === 0) {
        return undefined;
      }
      const nsBinding = rootHit.binding;
      const finalProp = props[props.length - 1];
      if (NON_MODEL_SUFFIX_RE.test(finalProp)) return undefined;

      if (resolver.isExternalSmrtSpecifier(nsBinding.specifier)) {
        return manifestModels.has(finalProp) || allModelNames.has(finalProp)
          ? finalProp
          : undefined;
      }

      if (resolver.isLocalSpecifier(nsBinding.specifier)) {
        let curModule = resolver.resolveLocalModule(
          nsBinding.specifier,
          item.abs,
        );
        if (!curModule) {
          return allModelNames.has(finalProp) || manifestModels.has(finalProp)
            ? finalProp
            : undefined;
        }

        for (let idx = 0; idx < props.length - 1; idx++) {
          const stepTarget = resolver.resolveExportInFile(
            curModule,
            props[idx],
          );
          if (stepTarget?.kind === 'namespace' && stepTarget.file) {
            curModule = stepTarget.file;
          } else if (stepTarget?.kind === 'external') {
            return manifestModels.has(finalProp) || allModelNames.has(finalProp)
              ? finalProp
              : undefined;
          } else {
            return undefined;
          }
        }

        const finalTarget = resolver.resolveExportInFile(curModule, finalProp);
        return isKnownModelTarget(finalTarget, finalProp);
      }

      return undefined;
    };

    const walkNewExpressions = (node: unknown) => {
      if (!isAstNode(node) || TYPE_ONLY_AST_NODE_TYPES.has(node.type)) return;
      const pushedScope = LEXICAL_SCOPE_TYPES.has(node.type);
      if (pushedScope) {
        scopeStack.push(collectScopeBindings(node));
      }
      try {
        if (node.type === 'NewExpression') {
          const extracted = extractCalleeChain(node.callee);
          if (extracted) {
            const resolvedModel = resolveNewChain(extracted.chain);
            if (resolvedModel) {
              findings.push({
                code: 'direct-model-construction',
                severity: 'error',
                file: item.rel,
                line: lineNumberAt(item.effectiveSource, node.start ?? 0),
                symbol: resolvedModel,
                message: `Direct construction \`new ${extracted.display}(...)\` bypasses SMRT subclass and hook resolution.`,
                fix: 'Use collection.create(...) or resolve the constructor via ObjectRegistry.getEffectiveClassByConstructor() / resolveEffectiveConstructor().',
              });
            }
          }
        }
        for (const val of Object.values(node)) {
          if (Array.isArray(val)) {
            for (const child of val) walkNewExpressions(child);
          } else if (isAstNode(val)) {
            walkNewExpressions(val);
          }
        }
      } finally {
        if (pushedScope) {
          scopeStack.pop();
        }
      }
    };

    walkNewExpressions(item.program);
  }
}

function checkObjectsBarrelReachability(
  projectRoot: string,
  resolver: ReturnType<typeof createProjectModuleResolver>,
  scanned: ScannedFile[],
  modelFiles: Map<string, Set<string>>,
  collectionFiles: Map<string, Set<string>>,
  findings: DoctorCheckFinding[],
): void {
  const hasAnyLocalModelsOrCollections =
    modelFiles.size > 0 || collectionFiles.size > 0;
  if (!hasAnyLocalModelsOrCollections) return;

  // Determine canonical barrel: standalone library packages without `src/lib/`
  // use `src/index.ts`; downstream applications use `src/lib/objects/index.ts`.
  const hasSrcLib = existsSync(join(projectRoot, 'src', 'lib'));
  const libIndexAbs = resolve(projectRoot, 'src', 'index.ts');
  const usePackageRootIndex = !hasSrcLib && resolver.byAbs.has(libIndexAbs);

  const expectedBarrelRel = usePackageRootIndex
    ? 'src/index.ts'
    : 'src/lib/objects/index.ts';
  const barrelFile = usePackageRootIndex
    ? resolver.byAbs.get(libIndexAbs)
    : (resolver.byAbs.get(
        resolve(projectRoot, 'src', 'lib', 'objects', 'index.ts'),
      ) ??
      resolver.byAbs.get(
        resolve(projectRoot, 'src', 'lib', 'objects', 'index.js'),
      ));

  // Cookbook-host scaffolds without `src/lib/objects/index.ts` scan
  // `src/lib/objects/**/*.ts` directly via `cookbookHostVite()`, whereas any
  // model outside `src/lib/objects/` still requires the barrel.
  const isCookbookHostWithoutBarrel =
    !barrelFile &&
    (existsSync(join(projectRoot, 'smrt.cookbook.json')) ||
      existsSync(join(projectRoot, 'smrt.application.json')));

  const reachable = barrelFile
    ? resolver.collectReachableLocalDeclarations(barrelFile)
    : new Set<string>();

  for (const item of scanned) {
    if (
      isCookbookHostWithoutBarrel &&
      item.rel.startsWith('src/lib/objects/')
    ) {
      continue;
    }

    for (const [className] of item.declaredClasses) {
      const isModel = modelFiles.get(className)?.has(item.abs) === true;
      const isCollection =
        collectionFiles.get(className)?.has(item.abs) === true;
      if (!isModel && !isCollection) continue;

      if (reachable.has(`${item.abs}::${className}`)) continue;

      const kindLabel = isCollection ? 'collection' : 'model';
      const line = item.moduleGraph.classLines.get(className) ?? 1;
      findings.push({
        code: 'missing-objects-barrel-export',
        severity: 'error',
        file: item.rel,
        line,
        symbol: className,
        message: `Local SMRT ${kindLabel} \`${className}\` is not exported through \`${expectedBarrelRel}\`, so the scanner entry point will not register it.`,
        fix: `Re-export \`${className}\` from \`${expectedBarrelRel}\` (directly or through your module's index.ts barrel).`,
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
  if (explicitType && explicitType !== 'decimal') return;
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

function isRuntimeObjectExpression(node: unknown): boolean {
  const cur = unwrapAstExpression(node);
  if (!cur) return false;
  if (cur.type === 'Identifier') return cur.name === 'runtime';
  if (cur.type === 'MemberExpression') {
    const prop = cur.computed
      ? astIdentifierOrStringName(cur.property)
      : isAstNode(cur.property) && cur.property.type === 'Identifier'
        ? (cur.property.name as string | undefined)
        : undefined;
    return prop === 'runtime';
  }
  return false;
}

function matchRuntimeRequestCall(
  callNode: AstNode,
): 'getCollection' | 'classOptions' | undefined {
  const callee = unwrapAstExpression(callNode.callee);
  if (!callee || callee.type !== 'MemberExpression') return undefined;
  const prop = callee.computed
    ? astIdentifierOrStringName(callee.property)
    : isAstNode(callee.property) && callee.property.type === 'Identifier'
      ? (callee.property.name as string | undefined)
      : undefined;
  if (prop !== 'getCollection' && prop !== 'classOptions') return undefined;
  return isRuntimeObjectExpression(callee.object) ? prop : undefined;
}

function extractEagerIifeFunction(calleeNode: unknown): AstNode | undefined {
  const unwrapped = unwrapAstExpression(calleeNode);
  if (!unwrapped) return undefined;
  if (
    unwrapped.type === 'FunctionExpression' ||
    unwrapped.type === 'ArrowFunctionExpression'
  ) {
    // Calling a generator function returns a suspended iterator without running its body.
    return unwrapped.generator === true ? undefined : unwrapped;
  }
  if (unwrapped.type === 'MemberExpression') {
    const prop = unwrapped.computed
      ? astIdentifierOrStringName(unwrapped.property)
      : isAstNode(unwrapped.property) &&
          unwrapped.property.type === 'Identifier'
        ? (unwrapped.property.name as string | undefined)
        : undefined;
    if (prop === 'call' || prop === 'apply') {
      const targetFn = unwrapAstExpression(unwrapped.object);
      if (
        targetFn &&
        (targetFn.type === 'FunctionExpression' ||
          targetFn.type === 'ArrowFunctionExpression') &&
        targetFn.generator !== true
      ) {
        return targetFn;
      }
    }
  }
  return undefined;
}

function checkRetainedRequestCollection(
  item: ScannedFile,
  findings: DoctorCheckFinding[],
): void {
  if (!item.codeOnly.includes('runtime')) return;

  const visit = (node: unknown, deferredDepth: number) => {
    if (!isAstNode(node) || TYPE_ONLY_AST_NODE_TYPES.has(node.type)) return;

    if (node.type === 'CallExpression') {
      if (deferredDepth === 0) {
        const method = matchRuntimeRequestCall(node);
        if (method) {
          findings.push({
            code: 'retained-request-collection',
            severity: 'error',
            file: item.rel,
            line: lineNumberAt(item.effectiveSource, node.start ?? 0),
            symbol: `runtime.${method}`,
            message: `Top-level module-scope call to runtime.${method}() retains a request-scoped (RLS) handle across requests.`,
            fix: `Call runtime.${method}() inside a request handler, service method, or transaction scope instead of at module top level.`,
          });
        }
      }

      const eagerIifeFn =
        deferredDepth === 0 ? extractEagerIifeFunction(node.callee) : undefined;

      if (eagerIifeFn) {
        if (Array.isArray(eagerIifeFn.params)) {
          for (const param of eagerIifeFn.params) visit(param, 0);
        }
        visit(eagerIifeFn.body, 0);
      } else {
        visit(node.callee, deferredDepth);
      }
      if (Array.isArray(node.arguments)) {
        for (const arg of node.arguments) visit(arg, deferredDepth);
      }
      return;
    }

    if (
      node.type === 'FunctionDeclaration' ||
      node.type === 'FunctionExpression' ||
      node.type === 'ArrowFunctionExpression'
    ) {
      if (Array.isArray(node.decorators)) {
        for (const dec of node.decorators) visit(dec, deferredDepth);
      }
      if (Array.isArray(node.params)) {
        for (const param of node.params) visit(param, deferredDepth + 1);
      }
      visit(node.body, deferredDepth + 1);
      return;
    }

    if (
      node.type === 'PropertyDefinition' ||
      node.type === 'AccessorProperty'
    ) {
      if (Array.isArray(node.decorators)) {
        for (const dec of node.decorators) visit(dec, deferredDepth);
      }
      if (node.computed === true) {
        visit(node.key, deferredDepth);
      }
      // Static field initializers run eagerly when the class is evaluated;
      // instance field initializers run when an instance is constructed.
      const valueDepth =
        node.static === true ? deferredDepth : deferredDepth + 1;
      visit(node.value, valueDepth);
      return;
    }

    if (node.type === 'MethodDefinition') {
      if (Array.isArray(node.decorators)) {
        for (const dec of node.decorators) visit(dec, deferredDepth);
      }
      if (node.computed === true) {
        visit(node.key, deferredDepth);
      }
      visit(node.value, deferredDepth);
      return;
    }

    for (const [key, val] of Object.entries(node)) {
      if (
        key === 'typeAnnotation' ||
        key === 'typeParameters' ||
        key === 'typeArguments' ||
        key === 'returnType' ||
        key === 'superTypeArguments' ||
        key === 'implements'
      ) {
        continue;
      }
      if (Array.isArray(val)) {
        for (const child of val) visit(child, deferredDepth);
      } else if (isAstNode(val)) {
        visit(val, deferredDepth);
      }
    }
  };

  visit(item.program, 0);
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
    const program = parseProgramAst(filePath, effectiveSource);
    const moduleGraph = extractModuleGraphInfo(program, effectiveSource);
    const decoratedModels = findDecoratedModelClasses(codeOnly);
    const declaredClasses = new Map(findDeclaredClasses(codeOnly));
    for (const [cls, superRef] of moduleGraph.astDeclaredClasses) {
      declaredClasses.set(cls, superRef);
    }

    scanned.push({
      rel: toPosixRelative(cwd, filePath),
      abs: resolve(filePath),
      raw,
      effectiveSource,
      commentMasked,
      codeOnly,
      program,
      moduleGraph,
      decoratedModels,
      declaredClasses,
    });
  }

  const manifestModels = loadManifestModelNames(cwd);
  const resolver = createProjectModuleResolver(cwd, scanned);

  // Build Pass-1 model & collection registries across project files
  const allModelNames = new Set<string>();
  const modelFiles = new Map<string, Set<string>>();
  const collectionFiles = new Map<string, Set<string>>();

  const addModel = (name: string, abs: string) => {
    allModelNames.add(name);
    let set = modelFiles.get(name);
    if (!set) {
      set = new Set();
      modelFiles.set(name, set);
    }
    set.add(abs);
  };

  const addCollection = (name: string, abs: string) => {
    let set = collectionFiles.get(name);
    if (!set) {
      set = new Set();
      collectionFiles.set(name, set);
    }
    set.add(abs);
  };

  const isExternalCollectionParent = (
    item: ScannedFile,
    parentRef: string,
  ): boolean => {
    if (parentRef === 'SmrtCollection') return true;
    if (parentRef.includes('.')) {
      const [nsLocal, ...rest] = parentRef.split('.');
      const finalName = rest[rest.length - 1];
      if (!finalName) return false;
      const nsBinding = item.moduleGraph.imports.find(
        (b) => b.local === nsLocal && b.imported === '*',
      );
      if (!nsBinding) return false;
      if (resolver.isExternalSmrtSpecifier(nsBinding.specifier)) {
        return (
          finalName === 'SmrtCollection' || finalName.endsWith('Collection')
        );
      }
      const resolved = resolver.resolveSpecifierSymbol(
        nsBinding.specifier,
        finalName,
        item.abs,
      );
      if (resolved?.kind === 'external') {
        return (
          resolved.symbolName === 'SmrtCollection' ||
          resolved.symbolName.endsWith('Collection')
        );
      }
      return false;
    }
    const binding = item.moduleGraph.imports.find(
      (b) => b.local === parentRef && b.imported !== '*',
    );
    if (!binding) return false;
    if (!resolver.isExternalSmrtSpecifier(binding.specifier)) return false;
    return (
      binding.imported === 'SmrtCollection' ||
      binding.imported.endsWith('Collection')
    );
  };

  const resolveParentSimpleName = (
    item: ScannedFile,
    parentRef: string,
  ): string => {
    if (!parentRef.includes('.')) return parentRef;
    const [nsLocal, ...rest] = parentRef.split('.');
    const finalName = rest[rest.length - 1] ?? parentRef;
    const nsBinding = item.moduleGraph.imports.find(
      (b) => b.local === nsLocal && b.imported === '*',
    );
    if (nsBinding && resolver.isLocalSpecifier(nsBinding.specifier)) {
      const target = resolver.resolveSpecifierSymbol(
        nsBinding.specifier,
        finalName,
        item.abs,
      );
      if (target?.kind === 'local-decl') return target.symbolName;
    }
    return finalName;
  };

  const pendingSubclasses: Array<{
    name: string;
    parent: string;
    item: ScannedFile;
  }> = [];

  for (const item of scanned) {
    for (const [name, parent] of item.declaredClasses) {
      if (parent && isExternalCollectionParent(item, parent)) {
        addCollection(name, item.abs);
      } else if (item.decoratedModels.has(name)) {
        addModel(name, item.abs);
      } else if (parent) {
        pendingSubclasses.push({ name, parent, item });
      }
    }
  }

  for (let changed = true; changed; ) {
    changed = false;
    for (const sub of pendingSubclasses) {
      const { name, parent, item } = sub;
      const simpleParent = resolveParentSimpleName(item, parent);
      if (
        collectionFiles.has(simpleParent) &&
        !collectionFiles.get(name)?.has(item.abs)
      ) {
        addCollection(name, item.abs);
        changed = true;
        continue;
      }
      if (
        (allModelNames.has(simpleParent) || manifestModels.has(simpleParent)) &&
        !modelFiles.get(name)?.has(item.abs)
      ) {
        addModel(name, item.abs);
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
    checkRetainedRequestCollection(item, findings);

    if (item.declaredClasses.size > 0) {
      const members = extractModelMembers(item, modelFiles);
      for (const member of members) {
        checkRequiredReasonsForMember(item.rel, member, findings);
        checkDecimalMoneyMember(item.rel, member, findings);
      }
    }
  }

  checkDirectModelConstruction(
    resolver,
    scanned,
    manifestModels,
    allModelNames,
    modelFiles,
    collectionFiles,
    findings,
  );

  checkObjectsBarrelReachability(
    cwd,
    resolver,
    scanned,
    modelFiles,
    collectionFiles,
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
