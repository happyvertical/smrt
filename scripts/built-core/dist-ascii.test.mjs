// #6350: runtime JavaScript in `dist` is ASCII-only (one-byte source in V8,
// per worker thread), carries no JSDoc, and keeps the annotations the bundlers
// and Vite act on; the declarations keep their JSDoc.
import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const repo = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const walk = (dir) =>
  readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    return statSync(path).isDirectory() ? walk(path) : [path];
  });
const runtimeJs = (dist) =>
  walk(dist).filter((f) => f.endsWith('.js') && !f.includes('__typechecks__'));
const nonAscii = (files) =>
  files.filter((f) => /[^\x00-\x7f]/.test(readFileSync(f, 'utf8')));
const jsdocIn = (files) =>
  files.filter((f) => /^\s*\/\*\*[^/]/m.test(readFileSync(f, 'utf8')));

const coreDist = join(repo, 'packages', 'core', 'dist');
const appShellDist = join(repo, 'packages', 'app-shell', 'dist');

test('core runtime JavaScript is ASCII-only and drops JSDoc', () => {
  const files = runtimeJs(coreDist);
  assert.ok(files.length > 100, 'core is built');
  assert.deepEqual(nonAscii(files).map((f) => relative(repo, f)), []);
  // Generator templates carry JSDoc as string content, so spot-check the
  // modules whose JSDoc is real comments.
  assert.deepEqual(
    jsdocIn(['object.js', 'collection.js', 'registry.js'].map((f) => join(coreDist, f))),
    [],
  );
});

test('core keeps @vite-ignore and __PURE__ annotations', () => {
  const text = runtimeJs(coreDist)
    .map((f) => readFileSync(f, 'utf8'))
    .join('\n');
  assert.match(text, /import\(\s*\/\* @vite-ignore \*\//);
  assert.match(text, /\/\* @__PURE__ \*\//);
});

test('core declarations keep their JSDoc', () => {
  assert.match(readFileSync(join(coreDist, 'object.d.ts'), 'utf8'), /\/\*\*/);
});

test(
  'app-shell runtime JavaScript is ASCII-only and has no comments',
  { skip: !existsSync(join(appShellDist, 'engine')) && 'app-shell is not built' },
  () => {
    const files = runtimeJs(appShellDist);
    assert.deepEqual(nonAscii(files).map((f) => relative(repo, f)), []);
    assert.deepEqual(jsdocIn(files).map((f) => relative(repo, f)), []);
    const decl = walk(join(appShellDist, 'engine')).filter((f) =>
      f.endsWith('.d.ts'),
    );
    assert.ok(decl.some((f) => /\/\*\*/.test(readFileSync(f, 'utf8'))));
  },
);
