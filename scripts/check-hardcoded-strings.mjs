#!/usr/bin/env node
/** Hardcoded interface-copy ratchet. Scans component and route markup, including
 * single-word actions and accessible names. Exact legacy findings are budgeted
 * by file/kind/text/count; new text or an extra occurrence always fails. */
import { readFileSync, readdirSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { pathToFileURL } from 'node:url';

// Standards CI installs trusted validator dependencies outside the workspace.
const acornPath = process.env.SMRT_ACORN_PATH;
const { tokenizer } = acornPath
  ? await import(pathToFileURL(acornPath).href)
  : await import('acorn');

const ROOT = join(import.meta.dirname, '..');
const PACKAGES = join(ROOT, 'packages');

// Published smrt-playground/src/svelte is library UI. Its standalone host/
// application remains outside package src, like other local preview apps.

const USER_FACING_ATTRS = ['placeholder', 'title', 'alt', 'aria-label', 'aria-description', 'ariaLabel', 'ariaDescription', 'closeLabel', 'label', 'emptyMessage'];

function listSvelteFiles(dir) {
  const out = [];
  let entries;
  try {
    entries = readdirSync(dir, { withFileTypes: true });
  } catch {
    return out;
  }
  for (const entry of entries) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) {
      if (
        entry.name === 'node_modules' ||
        entry.name === 'dist' ||
        entry.name === '.svelte-kit' ||
        entry.name === '.turbo' ||
        // Test fixtures render no shipped UI; their copy is test data.
        entry.name === '__tests__'
      ) {
        continue;
      }
      out.push(...listSvelteFiles(full));
    } else if (entry.name.endsWith('.svelte')) {
      out.push(full);
    }
  }
  return out;
}

// Replace a matched region with same-length whitespace (newlines preserved) so
// every offset into the returned string still maps to the original source line.
const blank = (m) => m.replace(/[^\n]/g, ' ');

/** Blank out `<script>` and `<style>` blocks, leaving only template markup. */
function extractMarkup(source) {
  return source
    .replace(/<script[\s\S]*?<\/script>/gi, blank)
    .replace(/<style[\s\S]*?<\/style>/gi, blank)
    // Explicit non-accessible icon parts are graphic glyphs, not copy. Hidden
    // ordinary prose remains in scope; neither text nor paths are allowlisted.
    .replace(/<([a-z][\w:-]*)\b(?=[^>]*\bdata-smrt-part\s*=\s*["']icon["'])(?=[^>]*\baria-hidden\s*=\s*(?:["']true["']|\{true\}))[^>]*>[\s\S]*?<\/\1\s*>/gi, blank);
}

/** Blank `{...}` expressions and HTML comments (kept offset-stable). */
function blankExpressions(markup) {
  let result = '';
  let cursor = 0;
  while (cursor < markup.length) {
    if (markup.startsWith('<!--', cursor)) {
      const close = markup.indexOf('-->', cursor + 4);
      const end = close < 0 ? markup.length : close + 3;
      result += blank(markup.slice(cursor, end));
      cursor = end;
      continue;
    }
    if (markup[cursor] !== '{') {
      result += markup[cursor++];
      continue;
    }

    // Tokenize, rather than parse: Svelte's each/as and snippet syntax is not
    // a JavaScript expression. Acorn still handles strings, regexes, comments
    // and nested template interpolations without mistaking their braces for
    // the Svelte delimiter. Mask only the Svelte directive prefix, not its body.
    const tail = markup.slice(cursor);
    const closing = tail.match(/^\{\/[a-z]+\s*\}/);
    let length = closing?.[0].length;
    if (!length) {
      const body = tail.slice(1).replace(/^[#:@](?:else\s+if|[a-z]+)\b/, blank);
      let depth = 1;
      try {
        for (const token of tokenizer(body, { ecmaVersion: 'latest' })) {
          const label = token.type.label;
          if (label === '{' || label === '${') depth++;
          if (label === '}' && --depth === 0) {
            length = token.end + 1;
            break;
          }
        }
      } catch {
        // Malformed input must not swallow subsequent real markup/prose.
      }
    }
    if (length) {
      result += blank(markup.slice(cursor, cursor + length));
      cursor += length;
    } else {
      result += markup[cursor++];
    }
  }
  return result;
}

const PROSE = /\p{L}/u;
const lineOf = (source, index) => source.slice(0, index).split('\n').length;

export function findViolations(source) {
  const markup = blankExpressions(extractMarkup(source));
  const violations = [];

  // 1. Text nodes: the gap after each `>` until the next `<` is a text node.
  let lastEnd = 0;
  const gaps = [];
  for (const tag of markup.matchAll(/<(?:"[^"]*"|'[^']*'|[^'">])*>/g)) {
    if (tag.index > lastEnd) gaps.push([lastEnd, tag.index]);
    lastEnd = tag.index + tag[0].length;
  }
  if (lastEnd < markup.length) gaps.push([lastEnd, markup.length]);
  for (const [start, end] of gaps) {
    const text = markup
      .slice(start, end)
      .replace(/&[a-z#0-9]+;/gi, ' ')
      .trim();
    if (text && PROSE.test(text)) {
      violations.push({ line: lineOf(source, start), kind: 'text', text });
    }
  }

  // 2. User-facing attributes with a static quoted value containing letters.
  for (const attr of USER_FACING_ATTRS) {
    const re = new RegExp(`(?<![\\w:-])${attr}\\s*=\\s*(?:"([^"{}]*)"|'([^'{}]*)')`, 'gu');
    for (const a of markup.matchAll(re)) {
      const value = a[1] ?? a[2];
      if (!PROSE.test(value)) continue;
      violations.push({
        line: lineOf(source, a.index),
        kind: attr,
        text: value.trim(),
      });
    }
  }

  return violations;
}

function packageNameOf(relPath) {
  const parts = relPath.split(sep);
  return parts[0] === 'packages' ? parts[1] : null;
}

/** Published component sources plus copied framework chrome (editorial pages are separately reviewed data). */
export function isInterfaceSource(relPath) {
  const parts = relPath.split(sep);
  if (parts[0] !== 'packages') return false;
  if (parts[2] === 'src') return true;
  if (parts[2] !== 'template' || parts[3] !== 'src') return false;
  if (parts[1] === 'template-sveltekit') return true;
  // template-site-static-json publishes template/**. These three sources own
  // its reusable shell; about/contact contain editable starter editorial copy.
  // Newly added copied sources also require semantic closure review before use.
  if (parts[1] === 'template-site-static-json') return [
    'lib/components/WeatherHeader.svelte',
    'routes/+layout.svelte',
    'routes/+page.svelte',
  ].includes(parts.slice(4).join('/'));
  return false;
}

export const findingKey = (hit) => JSON.stringify([hit.rel, hit.kind, hit.text]);

/** Consume exact legacy occurrence budgets; report stale budgets as gate errors. */
export function applyBaseline(hits, baseline) {
  const remaining = { ...baseline };
  const fresh = hits.filter((hit) => {
    const key = findingKey(hit);
    if (!(remaining[key] > 0)) return true;
    remaining[key]--;
    return false;
  });
  return { fresh, stale: Object.keys(remaining).filter((key) => remaining[key] > 0) };
}

function main() {
  const hits = [];

  for (const file of listSvelteFiles(PACKAGES)) {
    const rel = relative(ROOT, file);
    const pkg = packageNameOf(rel);
    if (!pkg || !isInterfaceSource(rel))
      continue;
    const violations = findViolations(readFileSync(file, 'utf8'));
    if (violations.length === 0) continue;
    for (const v of violations) hits.push({ rel, ...v });
  }

  const baseline = JSON.parse(readFileSync(join(ROOT, 'scripts/hardcoded-strings-baseline.json'), 'utf8'));
  const { fresh, stale } = applyBaseline(hits, baseline);
  if (stale.length) {
    console.error('Remove stale hardcoded-string baseline entries:', ...stale);
    process.exit(1);
  }

  const fmt = (h) =>
    `  ${h.rel}:${h.line}  [${h.kind}]  ${JSON.stringify(h.text)}`;
  const showList = process.argv.includes('--list');

  if (fresh.length > 0) {
    console.error(
      `\n❌ ${fresh.length} new hardcoded UI string(s) — route them through ` +
        `useI18n().t / <Trans> (see docs/content/architecture/i18n.md):`,
    );
    for (const h of fresh) console.error(fmt(h));
    process.exit(1);
  }

  if (showList) for (const hit of hits) console.log(fmt(hit));
  console.log(`✓ check-hardcoded-strings: no new hardcoded UI strings found (${hits.length} budgeted legacy occurrences).`);
  process.exit(0);
}

// Node resolves module URLs through symlinks, while argv preserves the invoked
// path. Use the entry-point flag so aliased paths cannot bypass enforcement.
if (import.meta.main) {
  main();
}
