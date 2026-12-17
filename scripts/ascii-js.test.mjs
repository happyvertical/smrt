import assert from 'node:assert/strict';
import { test } from 'node:test';
import { asciiOnlyOutput, escapeNonAscii } from './ascii-js.mjs';

const evaluate = (code) => new Function(`return (${code});`)();

test('non-ASCII characters in strings, templates and regular expressions keep their value', () => {
  for (const source of [
    '"a — b → c"',
    '`x … ${1 + 1}`',
    '"📝 é"',
    '/[\u0080-￿]+/.exec("xé—y")[0]',
    '"\\é"',
    '"\\\\é"',
  ]) {
    const escaped = escapeNonAscii(source);
    assert.match(escaped, /^[\x00-\x7f]*$/);
    assert.equal(evaluate(escaped), evaluate(source), source);
  }
});

test('ASCII source is returned untouched and identifiers survive', () => {
  assert.equal(escapeNonAscii('const a = 1;'), 'const a = 1;');
  assert.equal(evaluate(escapeNonAscii('(() => { const café = 3; return café; })()')), 3);
});

test('annotations that are plain ASCII are preserved', () => {
  const code = 'import(/* @vite-ignore */ x); const y = /* @__PURE__ */ f("—");';
  const out = escapeNonAscii(code);
  assert.ok(out.includes('/* @vite-ignore */') && out.includes('/* @__PURE__ */'));
});

test('the plugin rewrites chunks and leaves assets alone', () => {
  const bundle = {
    'a.js': { type: 'chunk', code: 'let a="\u2014";' },
    'a.js.map': { type: 'asset', source: '\u2014' },
  };
  asciiOnlyOutput().generateBundle({}, bundle);
  assert.equal(bundle['a.js'].code, 'let a="\\u2014";');
  assert.equal(bundle['a.js.map'].source, '\u2014');
});
