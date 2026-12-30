/**
 * Literal-only AST/span editor for `smrt.config.{ts,mts,js,mjs,json}` (ADR 0003 / #6625).
 *
 * Parses the exported configuration object literal without executing code,
 * preserves untouched sections (such as `runtime: { profile }`, comments, and
 * imports) byte-for-byte, and fails closed with a pasteable snippet whenever a
 * mutated section (`consumer`, `assistant`, or `packages.<key>`) uses dynamic
 * expressions, spreads, or computed keys.
 */

import { existsSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type {
  SmrtAssistantConfig,
  SmrtConsumerConfig,
  SmrtConsumerMountEntry,
} from '@happyvertical/smrt-config';

export const SMRT_CONFIG_CANDIDATES = [
  'smrt.config.ts',
  'smrt.config.mts',
  'smrt.config.js',
  'smrt.config.mjs',
  'smrt.config.json',
] as const;

export class SmrtConfigEditError extends Error {
  constructor(
    message: string,
    public readonly snippet?: string,
  ) {
    super(snippet ? `${message}\n\nPaste manually:\n${snippet}` : message);
    this.name = 'SmrtConfigEditError';
  }
}

export interface DeclarativeSmrtConfigSnapshot {
  configPath: string | null;
  consumer: Required<Pick<SmrtConsumerConfig, 'packages' | 'routes' | 'mount'>>;
  assistant: Required<Pick<SmrtAssistantConfig, 'allowedTools'>>;
  packages: Record<string, Record<string, unknown>>;
  nonLiteralPaths: string[];
}

export interface SmrtConfigPatch {
  addConsumerPackages?: string[];
  removeConsumerPackages?: string[];
  addConsumerRoutes?: string[];
  removeConsumerRoutes?: string[];
  setConsumerMount?: Record<string, SmrtConsumerMountEntry>;
  removeConsumerMount?: string[];
  addAllowedTools?: string[];
  removeAllowedTools?: string[];
  setPackageDefaults?: Record<string, Record<string, unknown>>;
}

type TokenKind = 'ident' | 'string' | 'number' | 'punct' | 'eof';

interface Token {
  kind: TokenKind;
  value: string;
  raw: string;
  start: number;
  end: number;
}

type AstNode =
  | {
      kind: 'object';
      start: number;
      end: number;
      properties: AstObjectProperty[];
      hasSpread: boolean;
    }
  | {
      kind: 'array';
      start: number;
      end: number;
      elements: AstNode[];
      hasSpread: boolean;
    }
  | {
      kind: 'primitive';
      start: number;
      end: number;
      value: string | number | boolean | null;
    }
  | {
      kind: 'non-literal';
      start: number;
      end: number;
      raw: string;
    };

interface AstObjectProperty {
  key: string | null;
  computed: boolean;
  shorthand: boolean;
  start: number;
  end: number;
  keyStart: number;
  keyEnd: number;
  value: AstNode;
}

function unescapeStringLiteral(raw: string): string {
  const quote = raw[0];
  const inner = raw.slice(1, -1);
  if (quote === '"') {
    try {
      return JSON.parse(raw) as string;
    } catch {
      // fall through
    }
  }
  let out = '';
  for (let i = 0; i < inner.length; i += 1) {
    const ch = inner[i];
    if (ch !== '\\') {
      out += ch;
      continue;
    }
    i += 1;
    const next = inner[i] ?? '';
    switch (next) {
      case 'n':
        out += '\n';
        break;
      case 'r':
        out += '\r';
        break;
      case 't':
        out += '\t';
        break;
      case '\\':
      case "'":
      case '"':
      case '`':
        out += next;
        break;
      default:
        out += next;
        break;
    }
  }
  return out;
}

function tokenize(source: string): Token[] {
  const tokens: Token[] = [];
  let i = 0;
  const n = source.length;

  while (i < n) {
    const ch = source[i];
    if (/\s/.test(ch)) {
      i += 1;
      continue;
    }
    if (ch === '/' && source[i + 1] === '/') {
      i += 2;
      while (i < n && source[i] !== '\n') i += 1;
      continue;
    }
    if (ch === '/' && source[i + 1] === '*') {
      i += 2;
      while (i < n && !(source[i] === '*' && source[i + 1] === '/')) i += 1;
      i = Math.min(n, i + 2);
      continue;
    }
    if (ch === "'" || ch === '"' || ch === '`') {
      const start = i;
      const quote = ch;
      i += 1;
      let hasInterpolation = false;
      while (i < n && source[i] !== quote) {
        if (source[i] === '\\') {
          i += 2;
          continue;
        }
        if (quote === '`' && source[i] === '$' && source[i + 1] === '{') {
          hasInterpolation = true;
          // Consume balanced `${...}` naively
          i += 2;
          let depth = 1;
          while (i < n && depth > 0) {
            if (source[i] === '{') depth += 1;
            else if (source[i] === '}') depth -= 1;
            else if (source[i] === '\\') i += 1;
            i += 1;
          }
          continue;
        }
        i += 1;
      }
      if (i < n) i += 1;
      const raw = source.slice(start, i);
      tokens.push({
        kind: hasInterpolation ? 'ident' : 'string',
        value: hasInterpolation ? raw : unescapeStringLiteral(raw),
        raw,
        start,
        end: i,
      });
      continue;
    }
    if (/[0-9]/.test(ch) || (ch === '-' && /[0-9]/.test(source[i + 1] ?? ''))) {
      const start = i;
      if (ch === '-') i += 1;
      while (i < n && /[0-9._eE+-]/.test(source[i])) i += 1;
      const raw = source.slice(start, i);
      tokens.push({
        kind: 'number',
        value: raw.replaceAll('_', ''),
        raw,
        start,
        end: i,
      });
      continue;
    }
    if (/[A-Za-z_$]/.test(ch)) {
      const start = i;
      i += 1;
      while (i < n && /[A-Za-z0-9_$]/.test(source[i])) i += 1;
      const raw = source.slice(start, i);
      tokens.push({ kind: 'ident', value: raw, raw, start, end: i });
      continue;
    }
    if (source.slice(i, i + 3) === '...') {
      tokens.push({
        kind: 'punct',
        value: '...',
        raw: '...',
        start: i,
        end: i + 3,
      });
      i += 3;
      continue;
    }
    if (source.slice(i, i + 2) === '=>') {
      tokens.push({
        kind: 'punct',
        value: '=>',
        raw: '=>',
        start: i,
        end: i + 2,
      });
      i += 2;
      continue;
    }
    tokens.push({
      kind: 'punct',
      value: ch,
      raw: ch,
      start: i,
      end: i + 1,
    });
    i += 1;
  }

  tokens.push({ kind: 'eof', value: '', raw: '', start: n, end: n });
  return tokens;
}

class ConfigParser {
  private pos = 0;

  constructor(
    private readonly source: string,
    private readonly tokens: readonly Token[],
  ) {}

  private peek(offset = 0): Token {
    return this.tokens[Math.min(this.pos + offset, this.tokens.length - 1)];
  }

  private next(): Token {
    const tok = this.peek();
    if (tok.kind !== 'eof') this.pos += 1;
    return tok;
  }

  /** Locate `export default defineConfig({ ... })` or `export default { ... }`. */
  parseExportDefaultObject(): AstNode | null {
    while (this.peek().kind !== 'eof') {
      const tok = this.peek();
      // Only match top-level `export default`
      if (
        tok.kind === 'ident' &&
        tok.value === 'export' &&
        this.peek(1).kind === 'ident' &&
        this.peek(1).value === 'default'
      ) {
        this.next(); // export
        this.next(); // default
        return this.parseDefaultTarget();
      }
      this.next();
    }
    return null;
  }

  private parseDefaultTarget(): AstNode | null {
    while (this.peek().kind === 'punct' && this.peek().value === '(') {
      this.next();
    }
    if (this.peek().kind === 'ident' && this.peek().value === 'defineConfig') {
      this.next(); // defineConfig
      // Optional generic `defineConfig<SmrtConfig>(...)`
      if (this.peek().kind === 'punct' && this.peek().value === '<') {
        this.skipBalanced('<', '>');
      }
      if (this.peek().kind === 'punct' && this.peek().value === '(') {
        this.next();
        if (this.peek().kind === 'punct' && this.peek().value === '{') {
          return this.parseObjectLiteral();
        }
      }
      return null;
    }
    if (this.peek().kind === 'punct' && this.peek().value === '{') {
      return this.parseObjectLiteral();
    }
    return null;
  }

  private skipBalanced(open: string, close: string): void {
    if (this.peek().value !== open) return;
    this.next();
    let depth = 1;
    while (this.peek().kind !== 'eof' && depth > 0) {
      const v = this.next().value;
      if (v === open) depth += 1;
      else if (v === close) depth -= 1;
    }
  }

  private skipTrailingTypeAssertions(): void {
    while (
      this.peek().kind === 'ident' &&
      (this.peek().value === 'as' || this.peek().value === 'satisfies')
    ) {
      this.next();
      // Skip type tokens until `,`, `}`, `]`, `)`, or `;` at depth 0
      let brace = 0;
      let bracket = 0;
      let paren = 0;
      let angle = 0;
      while (this.peek().kind !== 'eof') {
        const t = this.peek();
        if (
          brace === 0 &&
          bracket === 0 &&
          paren === 0 &&
          angle === 0 &&
          t.kind === 'punct' &&
          (t.value === ',' ||
            t.value === '}' ||
            t.value === ']' ||
            t.value === ')' ||
            t.value === ';')
        ) {
          break;
        }
        if (t.kind === 'punct') {
          if (t.value === '{') brace += 1;
          else if (t.value === '}') brace = Math.max(0, brace - 1);
          else if (t.value === '[') bracket += 1;
          else if (t.value === ']') bracket = Math.max(0, bracket - 1);
          else if (t.value === '(') paren += 1;
          else if (t.value === ')') paren = Math.max(0, paren - 1);
          else if (t.value === '<') angle += 1;
          else if (t.value === '>') angle = Math.max(0, angle - 1);
        }
        this.next();
      }
    }
  }

  private skipArbitraryExpression(stopClosing: '}' | ']'): {
    start: number;
    end: number;
  } {
    const start = this.peek().start;
    let end = start;
    let brace = 0;
    let bracket = 0;
    let paren = 0;
    while (this.peek().kind !== 'eof') {
      const t = this.peek();
      if (
        brace === 0 &&
        bracket === 0 &&
        paren === 0 &&
        t.kind === 'punct' &&
        (t.value === ',' || t.value === stopClosing)
      ) {
        break;
      }
      if (t.kind === 'punct') {
        if (t.value === '{') brace += 1;
        else if (t.value === '}') brace = Math.max(0, brace - 1);
        else if (t.value === '[') bracket += 1;
        else if (t.value === ']') bracket = Math.max(0, bracket - 1);
        else if (t.value === '(') paren += 1;
        else if (t.value === ')') paren = Math.max(0, paren - 1);
      }
      end = this.next().end;
    }
    return { start, end };
  }

  private parseValue(stopClosing: '}' | ']'): AstNode {
    const tok = this.peek();
    if (tok.kind === 'punct' && tok.value === '{') {
      const obj = this.parseObjectLiteral();
      this.skipTrailingTypeAssertions();
      if (
        this.peek().kind === 'punct' &&
        this.peek().value !== ',' &&
        this.peek().value !== stopClosing
      ) {
        const rest = this.skipArbitraryExpression(stopClosing);
        return {
          kind: 'non-literal',
          start: obj.start,
          end: rest.end,
          raw: this.source.slice(obj.start, rest.end),
        };
      }
      return obj;
    }
    if (tok.kind === 'punct' && tok.value === '[') {
      const arr = this.parseArrayLiteral();
      this.skipTrailingTypeAssertions();
      if (
        this.peek().kind === 'punct' &&
        this.peek().value !== ',' &&
        this.peek().value !== stopClosing
      ) {
        const rest = this.skipArbitraryExpression(stopClosing);
        return {
          kind: 'non-literal',
          start: arr.start,
          end: rest.end,
          raw: this.source.slice(arr.start, rest.end),
        };
      }
      return arr;
    }
    if (tok.kind === 'string') {
      this.next();
      const end = tok.end;
      this.skipTrailingTypeAssertions();
      if (
        this.peek().kind === 'punct' &&
        (this.peek().value === ',' || this.peek().value === stopClosing)
      ) {
        return { kind: 'primitive', start: tok.start, end, value: tok.value };
      }
      const rest = this.skipArbitraryExpression(stopClosing);
      return {
        kind: 'non-literal',
        start: tok.start,
        end: Math.max(end, rest.end),
        raw: this.source.slice(tok.start, Math.max(end, rest.end)),
      };
    }
    if (tok.kind === 'number') {
      this.next();
      const num = Number(tok.value);
      const end = tok.end;
      this.skipTrailingTypeAssertions();
      if (
        Number.isFinite(num) &&
        this.peek().kind === 'punct' &&
        (this.peek().value === ',' || this.peek().value === stopClosing)
      ) {
        return { kind: 'primitive', start: tok.start, end, value: num };
      }
      const rest = this.skipArbitraryExpression(stopClosing);
      return {
        kind: 'non-literal',
        start: tok.start,
        end: Math.max(end, rest.end),
        raw: this.source.slice(tok.start, Math.max(end, rest.end)),
      };
    }
    if (
      tok.kind === 'ident' &&
      (tok.value === 'true' || tok.value === 'false' || tok.value === 'null')
    ) {
      this.next();
      const val =
        tok.value === 'true' ? true : tok.value === 'false' ? false : null;
      const end = tok.end;
      this.skipTrailingTypeAssertions();
      if (
        this.peek().kind === 'punct' &&
        (this.peek().value === ',' || this.peek().value === stopClosing)
      ) {
        return { kind: 'primitive', start: tok.start, end, value: val };
      }
      const rest = this.skipArbitraryExpression(stopClosing);
      return {
        kind: 'non-literal',
        start: tok.start,
        end: Math.max(end, rest.end),
        raw: this.source.slice(tok.start, Math.max(end, rest.end)),
      };
    }

    const span = this.skipArbitraryExpression(stopClosing);
    return {
      kind: 'non-literal',
      start: span.start,
      end: span.end,
      raw: this.source.slice(span.start, span.end),
    };
  }

  private parseArrayLiteral(): AstNode {
    const open = this.next(); // '['
    const elements: AstNode[] = [];
    let hasSpread = false;

    while (this.peek().kind !== 'eof') {
      if (this.peek().kind === 'punct' && this.peek().value === ']') {
        const close = this.next();
        return {
          kind: 'array',
          start: open.start,
          end: close.end,
          elements,
          hasSpread,
        };
      }
      if (this.peek().kind === 'punct' && this.peek().value === ',') {
        this.next();
        continue;
      }
      if (this.peek().kind === 'punct' && this.peek().value === '...') {
        hasSpread = true;
        const spreadTok = this.next();
        const rest = this.skipArbitraryExpression(']');
        elements.push({
          kind: 'non-literal',
          start: spreadTok.start,
          end: rest.end,
          raw: this.source.slice(spreadTok.start, rest.end),
        });
      } else {
        elements.push(this.parseValue(']'));
      }
      if (this.peek().kind === 'punct' && this.peek().value === ',') {
        this.next();
      }
    }
    return {
      kind: 'array',
      start: open.start,
      end: this.source.length,
      elements,
      hasSpread,
    };
  }

  parseObjectLiteral(): AstNode {
    const open = this.next(); // '{'
    const properties: AstObjectProperty[] = [];
    let hasSpread = false;

    while (this.peek().kind !== 'eof') {
      if (this.peek().kind === 'punct' && this.peek().value === '}') {
        const close = this.next();
        return {
          kind: 'object',
          start: open.start,
          end: close.end,
          properties,
          hasSpread,
        };
      }
      if (this.peek().kind === 'punct' && this.peek().value === ',') {
        this.next();
        continue;
      }
      if (this.peek().kind === 'punct' && this.peek().value === '...') {
        hasSpread = true;
        this.next();
        this.skipArbitraryExpression('}');
        if (this.peek().kind === 'punct' && this.peek().value === ',') {
          this.next();
        }
        continue;
      }

      const keyTok = this.peek();
      if (keyTok.kind === 'punct' && keyTok.value === '[') {
        // Computed property `[expr]: val`
        this.skipBalanced('[', ']');
        if (this.peek().kind === 'punct' && this.peek().value === ':') {
          this.next();
          const val = this.parseValue('}');
          properties.push({
            key: null,
            computed: true,
            shorthand: false,
            start: keyTok.start,
            end: val.end,
            keyStart: keyTok.start,
            keyEnd: keyTok.end,
            value: val,
          });
        } else {
          const rest = this.skipArbitraryExpression('}');
          properties.push({
            key: null,
            computed: true,
            shorthand: false,
            start: keyTok.start,
            end: rest.end,
            keyStart: keyTok.start,
            keyEnd: keyTok.end,
            value: {
              kind: 'non-literal',
              start: keyTok.start,
              end: rest.end,
              raw: this.source.slice(keyTok.start, rest.end),
            },
          });
        }
      } else if (
        keyTok.kind === 'ident' ||
        keyTok.kind === 'string' ||
        keyTok.kind === 'number'
      ) {
        this.next();
        const nextTok = this.peek();
        if (nextTok.kind === 'punct' && nextTok.value === ':') {
          this.next(); // ':'
          const val = this.parseValue('}');
          properties.push({
            key: keyTok.value,
            computed: false,
            shorthand: false,
            start: keyTok.start,
            end: val.end,
            keyStart: keyTok.start,
            keyEnd: keyTok.end,
            value: val,
          });
        } else if (
          keyTok.kind === 'ident' &&
          nextTok.kind === 'punct' &&
          (nextTok.value === ',' || nextTok.value === '}')
        ) {
          // Shorthand property `profile,` -> non-literal identifier reference!
          properties.push({
            key: keyTok.value,
            computed: false,
            shorthand: true,
            start: keyTok.start,
            end: keyTok.end,
            keyStart: keyTok.start,
            keyEnd: keyTok.end,
            value: {
              kind: 'non-literal',
              start: keyTok.start,
              end: keyTok.end,
              raw: keyTok.raw,
            },
          });
        } else {
          // Method shorthand `foo() {}`
          const rest = this.skipArbitraryExpression('}');
          properties.push({
            key: keyTok.value,
            computed: false,
            shorthand: false,
            start: keyTok.start,
            end: rest.end,
            keyStart: keyTok.start,
            keyEnd: keyTok.end,
            value: {
              kind: 'non-literal',
              start: keyTok.start,
              end: rest.end,
              raw: this.source.slice(keyTok.start, rest.end),
            },
          });
        }
      } else {
        this.skipArbitraryExpression('}');
      }

      if (this.peek().kind === 'punct' && this.peek().value === ',') {
        this.next();
      }
    }

    return {
      kind: 'object',
      start: open.start,
      end: this.source.length,
      properties,
      hasSpread,
    };
  }
}

export function findSmrtConfigFile(projectRoot: string): string | null {
  for (const name of SMRT_CONFIG_CANDIDATES) {
    const candidate = join(projectRoot, name);
    if (existsSync(candidate)) return candidate;
  }
  return null;
}

function astToPlainLiteral(
  node: AstNode,
  path: string,
  nonLiteralPaths: string[],
): unknown {
  if (node.kind === 'primitive') return node.value;
  if (node.kind === 'non-literal') {
    nonLiteralPaths.push(path);
    return undefined;
  }
  if (node.kind === 'array') {
    if (node.hasSpread) nonLiteralPaths.push(path);
    return node.elements
      .map((el, idx) =>
        astToPlainLiteral(el, `${path}[${idx}]`, nonLiteralPaths),
      )
      .filter((v) => v !== undefined);
  }
  if (node.hasSpread) nonLiteralPaths.push(path);
  const out: Record<string, unknown> = {};
  for (const prop of node.properties) {
    if (prop.computed || prop.key === null || prop.shorthand) {
      nonLiteralPaths.push(prop.key ? `${path}.${prop.key}` : path);
      continue;
    }
    const val = astToPlainLiteral(
      prop.value,
      path ? `${path}.${prop.key}` : prop.key,
      nonLiteralPaths,
    );
    if (val !== undefined) out[prop.key] = val;
  }
  return out;
}

export function readDeclarativeSmrtConfig(
  projectRoot: string,
): DeclarativeSmrtConfigSnapshot {
  const configPath = findSmrtConfigFile(projectRoot);
  const empty: DeclarativeSmrtConfigSnapshot = {
    configPath,
    consumer: { packages: [], routes: [], mount: {} },
    assistant: { allowedTools: [] },
    packages: {},
    nonLiteralPaths: [],
  };
  if (!configPath) return empty;

  const source = readFileSync(configPath, 'utf-8');
  let rawObj: Record<string, unknown> = {};
  const nonLiteralPaths: string[] = [];

  if (configPath.endsWith('.json')) {
    const parsed = JSON.parse(source);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      throw new SmrtConfigEditError(`${configPath} must export a JSON object`);
    }
    rawObj = parsed as Record<string, unknown>;
  } else {
    const tokens = tokenize(source);
    const rootNode = new ConfigParser(
      source,
      tokens,
    ).parseExportDefaultObject();
    if (rootNode?.kind !== 'object') {
      nonLiteralPaths.push('export default');
      return { ...empty, nonLiteralPaths };
    }
    rawObj = (astToPlainLiteral(rootNode, '', nonLiteralPaths) ?? {}) as Record<
      string,
      unknown
    >;
  }

  const consumerObj =
    rawObj.consumer && typeof rawObj.consumer === 'object'
      ? (rawObj.consumer as Record<string, unknown>)
      : {};
  const assistantObj =
    rawObj.assistant && typeof rawObj.assistant === 'object'
      ? (rawObj.assistant as Record<string, unknown>)
      : {};
  const packagesObj =
    rawObj.packages && typeof rawObj.packages === 'object'
      ? (rawObj.packages as Record<string, Record<string, unknown>>)
      : {};

  return {
    configPath,
    consumer: {
      packages: Array.isArray(consumerObj.packages)
        ? consumerObj.packages.filter((x): x is string => typeof x === 'string')
        : [],
      routes: Array.isArray(consumerObj.routes)
        ? consumerObj.routes.filter((x): x is string => typeof x === 'string')
        : [],
      mount:
        consumerObj.mount &&
        typeof consumerObj.mount === 'object' &&
        !Array.isArray(consumerObj.mount)
          ? (consumerObj.mount as Record<string, SmrtConsumerMountEntry>)
          : {},
    },
    assistant: {
      allowedTools: Array.isArray(assistantObj.allowedTools)
        ? assistantObj.allowedTools.filter(
            (x): x is string => typeof x === 'string',
          )
        : [],
    },
    packages: packagesObj,
    nonLiteralPaths,
  };
}

function isSimpleIdent(key: string): boolean {
  return /^[A-Za-z_$][A-Za-z0-9_$]*$/.test(key);
}

function formatTsString(value: string): string {
  return `'${value.replaceAll('\\', '\\\\').replaceAll("'", "\\'")}'`;
}

function formatTsKey(key: string): string {
  return isSimpleIdent(key) ? key : formatTsString(key);
}

function renderTsValue(value: unknown, indentLevel: number): string {
  const pad = '  '.repeat(indentLevel);
  const childPad = '  '.repeat(indentLevel + 1);
  if (value === null) return 'null';
  if (typeof value === 'boolean' || typeof value === 'number') {
    return String(value);
  }
  if (typeof value === 'string') return formatTsString(value);
  if (Array.isArray(value)) {
    if (value.length === 0) return '[]';
    const items = value.map(
      (item) => `${childPad}${renderTsValue(item, indentLevel + 1)},`,
    );
    return `[\n${items.join('\n')}\n${pad}]`;
  }
  if (value && typeof value === 'object') {
    const entries = Object.entries(value as Record<string, unknown>).filter(
      ([, v]) => v !== undefined,
    );
    if (entries.length === 0) return '{}';
    const lines = entries.map(
      ([k, v]) =>
        `${childPad}${formatTsKey(k)}: ${renderTsValue(v, indentLevel + 1)},`,
    );
    return `{\n${lines.join('\n')}\n${pad}}`;
  }
  return 'null';
}

function buildManualSnippet(patch: SmrtConfigPatch): string {
  const preview: Record<string, unknown> = {};
  const consumer: Record<string, unknown> = {};
  if (patch.addConsumerPackages?.length) {
    consumer.packages = patch.addConsumerPackages;
  }
  if (patch.addConsumerRoutes?.length) {
    consumer.routes = patch.addConsumerRoutes;
  }
  if (patch.setConsumerMount && Object.keys(patch.setConsumerMount).length) {
    consumer.mount = patch.setConsumerMount;
  }
  if (Object.keys(consumer).length) preview.consumer = consumer;
  if (patch.addAllowedTools?.length) {
    preview.assistant = { allowedTools: patch.addAllowedTools };
  }
  if (
    patch.setPackageDefaults &&
    Object.keys(patch.setPackageDefaults).length
  ) {
    preview.packages = patch.setPackageDefaults;
  }
  return renderTsValue(preview, 0);
}

function findObjectProp(
  node: Extract<AstNode, { kind: 'object' }>,
  key: string,
): AstObjectProperty | undefined {
  return node.properties.find((p) => !p.computed && p.key === key);
}

function assertLiteralNode(
  node: AstNode | undefined,
  path: string,
  expectedKind: 'object' | 'array',
  patch: SmrtConfigPatch,
): void {
  if (!node) return;
  if (node.kind !== expectedKind) {
    throw new SmrtConfigEditError(
      `Cannot edit non-literal "${path}" in smrt.config (expected a literal ${expectedKind}).`,
      buildManualSnippet(patch),
    );
  }
  if (node.hasSpread) {
    throw new SmrtConfigEditError(
      `Cannot edit "${path}" in smrt.config because it contains a spread (...) expression.`,
      buildManualSnippet(patch),
    );
  }
  const nonLiterals: string[] = [];
  astToPlainLiteral(node, path, nonLiterals);
  if (nonLiterals.length > 0) {
    throw new SmrtConfigEditError(
      `Cannot edit non-literal value at "${nonLiterals[0]}" in smrt.config.`,
      buildManualSnippet(patch),
    );
  }
}

function computeNextConsumerAndAssistant(
  current: DeclarativeSmrtConfigSnapshot,
  patch: SmrtConfigPatch,
  hadConsumerRoutes: boolean,
  hadConsumerMount: boolean,
  hadAssistant: boolean,
) {
  const pkgSet = new Set(current.consumer.packages);
  for (const p of patch.removeConsumerPackages ?? []) pkgSet.delete(p);
  for (const p of patch.addConsumerPackages ?? []) pkgSet.add(p);
  // Preserve existing order, append newly added packages sorted
  const keptPkgs = current.consumer.packages.filter((p) => pkgSet.has(p));
  const newPkgs = [...pkgSet]
    .filter((p) => !keptPkgs.includes(p))
    .sort((a, b) => a.localeCompare(b));
  const packages = [...keptPkgs, ...newPkgs];

  const routeSet = new Set(current.consumer.routes);
  for (const r of patch.removeConsumerRoutes ?? []) routeSet.delete(r);
  for (const r of patch.addConsumerRoutes ?? []) routeSet.add(r);
  const routes = [...routeSet].sort((a, b) => a.localeCompare(b));

  const mount: Record<string, SmrtConsumerMountEntry> = structuredClone(
    current.consumer.mount,
  );
  for (const pkg of patch.removeConsumerMount ?? []) {
    delete mount[pkg];
  }
  for (const [pkg, entry] of Object.entries(patch.setConsumerMount ?? {})) {
    mount[pkg] = {
      ...(mount[pkg] ?? {}),
      ...entry,
    };
  }
  const sortedMount = Object.fromEntries(
    Object.keys(mount)
      .sort((a, b) => a.localeCompare(b))
      .map((k) => [k, mount[k]]),
  );

  const toolSet = new Set(current.assistant.allowedTools);
  for (const t of patch.removeAllowedTools ?? []) toolSet.delete(t);
  for (const t of patch.addAllowedTools ?? []) toolSet.add(t);
  const allowedTools = [...toolSet].sort((a, b) => a.localeCompare(b));

  const consumerOut: Record<string, unknown> = {
    packages,
  };
  if (
    routes.length > 0 ||
    (hadConsumerRoutes && !patch.removeConsumerRoutes?.length)
  ) {
    if (routes.length > 0) consumerOut.routes = routes;
  }
  if (
    Object.keys(sortedMount).length > 0 ||
    (hadConsumerMount && !patch.removeConsumerMount?.length)
  ) {
    if (Object.keys(sortedMount).length > 0) consumerOut.mount = sortedMount;
  }

  const assistantOut: Record<string, unknown> | undefined =
    allowedTools.length > 0
      ? { allowedTools }
      : hadAssistant && !patch.removeAllowedTools?.length
        ? undefined
        : undefined;

  return { consumerOut, assistantOut };
}

function atomicWrite(filePath: string, text: string): void {
  const temp = `${filePath}.tmp-${process.pid}-${Date.now()}`;
  writeFileSync(temp, text, 'utf-8');
  renameSync(temp, filePath);
}

/**
 * Apply `patch` idempotently to the project's `smrt.config.*` file (creating
 * `smrt.config.ts` if absent and `options.createIfMissing` is true).
 * Returns `{ configPath, changed, content }`.
 */
export function applySmrtConfigPatch(
  projectRoot: string,
  patch: SmrtConfigPatch,
  options: { dryRun?: boolean; createIfMissing?: boolean } = {},
): { configPath: string; changed: boolean; content: string } {
  let configPath = findSmrtConfigFile(projectRoot);
  if (!configPath) {
    if (!options.createIfMissing) {
      throw new SmrtConfigEditError(
        `No smrt.config.{ts,js,json} found in ${projectRoot}. Run "smrt init" or create smrt.config.ts first.`,
        buildManualSnippet(patch),
      );
    }
    configPath = join(projectRoot, 'smrt.config.ts');
    const initial = `import { defineConfig } from '@happyvertical/smrt-config';\n\nexport default defineConfig({\n  consumer: {\n    packages: [],\n  },\n});\n`;
    if (!options.dryRun) atomicWrite(configPath, initial);
    // Continue using synthetic initial text when dryRun is true
    return applyPatchToSource(
      configPath,
      initial,
      patch,
      options.dryRun === true,
    );
  }

  const source = readFileSync(configPath, 'utf-8');
  return applyPatchToSource(configPath, source, patch, options.dryRun === true);
}

function applyPatchToSource(
  configPath: string,
  source: string,
  patch: SmrtConfigPatch,
  dryRun: boolean,
): { configPath: string; changed: boolean; content: string } {
  if (configPath.endsWith('.json')) {
    const parsed = JSON.parse(source) as Record<string, unknown>;
    const snapshot = readJsonSnapshot(configPath, parsed);
    const { consumerOut, assistantOut } = computeNextConsumerAndAssistant(
      snapshot,
      patch,
      Array.isArray(
        (parsed.consumer as Record<string, unknown> | undefined)?.routes,
      ),
      Boolean((parsed.consumer as Record<string, unknown> | undefined)?.mount),
      Boolean(parsed.assistant),
    );
    const next: Record<string, unknown> = { ...parsed, consumer: consumerOut };
    if (assistantOut) next.assistant = assistantOut;
    else delete next.assistant;
    if (
      patch.setPackageDefaults &&
      Object.keys(patch.setPackageDefaults).length
    ) {
      const pkgs = {
        ...((next.packages as
          | Record<string, Record<string, unknown>>
          | undefined) ?? {}),
      };
      for (const [k, defs] of Object.entries(patch.setPackageDefaults)) {
        pkgs[k] = { ...defs, ...(pkgs[k] ?? {}) };
      }
      next.packages = pkgs;
    }
    const content = `${JSON.stringify(next, null, 2)}\n`;
    const changed = content !== source;
    if (changed && !dryRun) atomicWrite(configPath, content);
    return { configPath, changed, content };
  }

  const tokens = tokenize(source);
  const rootNode = new ConfigParser(source, tokens).parseExportDefaultObject();
  if (rootNode?.kind !== 'object' || rootNode.hasSpread) {
    throw new SmrtConfigEditError(
      `Cannot edit ${configPath}: expected a literal "export default defineConfig({ ... })" or "export default { ... }" object without top-level spreads.`,
      buildManualSnippet(patch),
    );
  }

  const touchesConsumer = Boolean(
    patch.addConsumerPackages?.length ||
      patch.removeConsumerPackages?.length ||
      patch.addConsumerRoutes?.length ||
      patch.removeConsumerRoutes?.length ||
      (patch.setConsumerMount && Object.keys(patch.setConsumerMount).length) ||
      patch.removeConsumerMount?.length,
  );
  const touchesAssistant = Boolean(
    patch.addAllowedTools?.length || patch.removeAllowedTools?.length,
  );
  const touchesPackages = Boolean(
    patch.setPackageDefaults && Object.keys(patch.setPackageDefaults).length,
  );

  const consumerProp = findObjectProp(rootNode, 'consumer');
  const assistantProp = findObjectProp(rootNode, 'assistant');
  const packagesProp = findObjectProp(rootNode, 'packages');

  if (touchesConsumer && consumerProp) {
    assertLiteralNode(consumerProp.value, 'consumer', 'object', patch);
  }
  if (touchesAssistant && assistantProp) {
    assertLiteralNode(assistantProp.value, 'assistant', 'object', patch);
  }
  if (touchesPackages && packagesProp) {
    assertLiteralNode(packagesProp.value, 'packages', 'object', patch);
  }

  // Extract current literal slices directly from AST
  const nonLiterals: string[] = [];
  const consumerVal =
    consumerProp && consumerProp.value.kind === 'object'
      ? ((astToPlainLiteral(consumerProp.value, 'consumer', nonLiterals) ??
          {}) as Record<string, unknown>)
      : {};
  const assistantVal =
    assistantProp && assistantProp.value.kind === 'object'
      ? ((astToPlainLiteral(assistantProp.value, 'assistant', nonLiterals) ??
          {}) as Record<string, unknown>)
      : {};
  const packagesVal =
    packagesProp && packagesProp.value.kind === 'object'
      ? ((astToPlainLiteral(packagesProp.value, 'packages', nonLiterals) ??
          {}) as Record<string, Record<string, unknown>>)
      : {};

  const snapshot: DeclarativeSmrtConfigSnapshot = {
    configPath,
    consumer: {
      packages: Array.isArray(consumerVal.packages)
        ? (consumerVal.packages as string[])
        : [],
      routes: Array.isArray(consumerVal.routes)
        ? (consumerVal.routes as string[])
        : [],
      mount:
        consumerVal.mount && typeof consumerVal.mount === 'object'
          ? (consumerVal.mount as Record<string, SmrtConsumerMountEntry>)
          : {},
    },
    assistant: {
      allowedTools: Array.isArray(assistantVal.allowedTools)
        ? (assistantVal.allowedTools as string[])
        : [],
    },
    packages: packagesVal,
    nonLiteralPaths: nonLiterals,
  };

  const { consumerOut, assistantOut } = computeNextConsumerAndAssistant(
    snapshot,
    patch,
    Array.isArray(consumerVal.routes),
    Boolean(consumerVal.mount),
    Boolean(assistantProp),
  );
  // Preserve any extra literal keys user may have put under `consumer` or `assistant`
  for (const [k, v] of Object.entries(consumerVal)) {
    if (k !== 'packages' && k !== 'routes' && k !== 'mount') {
      consumerOut[k] = v;
    }
  }
  const mergedAssistant: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(assistantVal)) {
    if (k !== 'allowedTools') mergedAssistant[k] = v;
  }
  if (assistantOut?.allowedTools) {
    mergedAssistant.allowedTools = assistantOut.allowedTools;
  }

  const replacements: Array<{ start: number; end: number; text: string }> = [];
  const insertions: string[] = [];

  if (touchesConsumer) {
    const rendered = `consumer: ${renderTsValue(consumerOut, 1)}`;
    if (consumerProp) {
      if (JSON.stringify(consumerVal) !== JSON.stringify(consumerOut)) {
        replacements.push({
          start: consumerProp.start,
          end: consumerProp.end,
          text: rendered,
        });
      }
    } else {
      insertions.push(`  ${rendered},`);
    }
  }

  if (touchesAssistant) {
    const hasKeys = Object.keys(mergedAssistant).length > 0;
    if (assistantProp) {
      if (JSON.stringify(assistantVal) !== JSON.stringify(mergedAssistant)) {
        if (hasKeys) {
          replacements.push({
            start: assistantProp.start,
            end: assistantProp.end,
            text: `assistant: ${renderTsValue(mergedAssistant, 1)}`,
          });
        } else {
          // Remove property + trailing comma/whitespace on that line
          let removeEnd = assistantProp.end;
          while (
            removeEnd < rootNode.end - 1 &&
            /[ \t]/.test(source[removeEnd])
          ) {
            removeEnd += 1;
          }
          if (source[removeEnd] === ',') removeEnd += 1;
          if (source[removeEnd] === '\r') removeEnd += 1;
          if (source[removeEnd] === '\n') removeEnd += 1;
          let removeStart = assistantProp.start;
          while (
            removeStart > rootNode.start + 1 &&
            /[ \t]/.test(source[removeStart - 1])
          ) {
            removeStart -= 1;
          }
          replacements.push({ start: removeStart, end: removeEnd, text: '' });
        }
      }
    } else if (hasKeys) {
      insertions.push(`  assistant: ${renderTsValue(mergedAssistant, 1)},`);
    }
  }

  if (touchesPackages && patch.setPackageDefaults) {
    const nextPackages = structuredClone(packagesVal);
    for (const [k, defs] of Object.entries(patch.setPackageDefaults)) {
      nextPackages[k] = { ...defs, ...(nextPackages[k] ?? {}) };
    }
    if (JSON.stringify(packagesVal) !== JSON.stringify(nextPackages)) {
      const rendered = `packages: ${renderTsValue(nextPackages, 1)}`;
      if (packagesProp) {
        replacements.push({
          start: packagesProp.start,
          end: packagesProp.end,
          text: rendered,
        });
      } else {
        insertions.push(`  ${rendered},`);
      }
    }
  }

  if (replacements.length === 0 && insertions.length === 0) {
    return { configPath, changed: false, content: source };
  }

  let nextSource = source;
  // Apply replacements from back to front so offsets stay valid
  replacements.sort((a, b) => b.start - a.start);
  for (const rep of replacements) {
    nextSource =
      nextSource.slice(0, rep.start) + rep.text + nextSource.slice(rep.end);
  }

  if (insertions.length > 0) {
    // Re-parse nextSource to locate the closing `}` of rootNode accurately
    const updatedRoot = new ConfigParser(
      nextSource,
      tokenize(nextSource),
    ).parseExportDefaultObject();
    if (updatedRoot?.kind !== 'object') {
      throw new SmrtConfigEditError(`Failed to update ${configPath}`);
    }
    let closeBraceIdx = updatedRoot.end - 1;
    if (updatedRoot.properties.length > 0) {
      const lastProp =
        updatedRoot.properties[updatedRoot.properties.length - 1];
      if (lastProp) {
        // Use the AST's last property end offset and the lexer (which skips
        // comments) so any missing separator comma is inserted BEFORE trailing
        // `//` or `/* */` comments rather than appended after a comment.
        const between = nextSource.slice(lastProp.end, closeBraceIdx);
        const hasTrailingComma = tokenize(between).some(
          (tok) => tok.kind === 'punct' && tok.value === ',',
        );
        if (!hasTrailingComma) {
          nextSource = `${nextSource.slice(0, lastProp.end)},${nextSource.slice(lastProp.end)}`;
          closeBraceIdx += 1;
        }
      }
    }
    const beforeClose = nextSource.slice(0, closeBraceIdx);
    const afterClose = nextSource.slice(closeBraceIdx);
    const prefix = beforeClose.endsWith('\n')
      ? beforeClose
      : `${beforeClose}\n`;
    nextSource = `${prefix}${insertions.join('\n')}\n${afterClose}`;
  }

  const changed = nextSource !== source;
  if (changed && !dryRun) {
    atomicWrite(configPath, nextSource);
  }
  return { configPath, changed, content: nextSource };
}

function readJsonSnapshot(
  configPath: string,
  parsed: Record<string, unknown>,
): DeclarativeSmrtConfigSnapshot {
  const consumer =
    parsed.consumer && typeof parsed.consumer === 'object'
      ? (parsed.consumer as Record<string, unknown>)
      : {};
  const assistant =
    parsed.assistant && typeof parsed.assistant === 'object'
      ? (parsed.assistant as Record<string, unknown>)
      : {};
  const packages =
    parsed.packages && typeof parsed.packages === 'object'
      ? (parsed.packages as Record<string, Record<string, unknown>>)
      : {};
  return {
    configPath,
    consumer: {
      packages: Array.isArray(consumer.packages)
        ? (consumer.packages as string[])
        : [],
      routes: Array.isArray(consumer.routes)
        ? (consumer.routes as string[])
        : [],
      mount:
        consumer.mount && typeof consumer.mount === 'object'
          ? (consumer.mount as Record<string, SmrtConsumerMountEntry>)
          : {},
    },
    assistant: {
      allowedTools: Array.isArray(assistant.allowedTools)
        ? (assistant.allowedTools as string[])
        : [],
    },
    packages,
    nonLiteralPaths: [],
  };
}
