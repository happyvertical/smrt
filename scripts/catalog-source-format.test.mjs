import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { formatCatalogSource } from './catalog-source-format.mjs';
import { workspaceRoot } from './message-catalogs.mjs';

test('generated output is a fixed point of the normal safe hook including imports', () => {
  const file = 'packages/core/src/i18n/catalogs.ts';
  const source = `// Generated fixture.\nimport { local } from './local.js';\nimport type { Catalog } from '@happyvertical/smrt-ui/i18n/catalog';\nimport { external } from '@happyvertical/smrt-core/i18n/catalogs';\nexport const rows: Catalog[] = [local,...external];\n`;
  const formatted = formatCatalogSource(file, source);
  const oldFormatOnly = execFileSync(path.join(workspaceRoot,'node_modules/.bin/biome'), ['format','--stdin-file-path',file], {cwd:workspaceRoot,input:source,encoding:'utf8'});
  assert.notEqual(oldFormatOnly,formatted,'format-only output must reproduce the prior hook mismatch');
  assert.ok(formatted.indexOf("from '@happyvertical/smrt-core") < formatted.indexOf("from './local"));
  assert.equal(formatCatalogSource(file, formatted), formatted);
  const hook = execFileSync(path.join(workspaceRoot,'node_modules/.bin/biome'), ['check','--write','--stdin-file-path',file], {cwd:workspaceRoot,input:formatted,encoding:'utf8'});
  assert.equal(hook,formatted);
  assert.match(formatted,/import type/);
});

test('actual large catalogs and Unicode, placeholders and PURE pragmas survive file stdin', () => {
  for (const name of ['reports', 'ui']) {
    const file = `packages/planner/src/lib/i18n/catalog.stock/${name}.generated.ts`;
    const source = readFileSync(path.join(workspaceRoot, file), 'utf8');
    assert.ok(Buffer.byteLength(source) > 64 * 1024, 'exercise the actual large chunk');
    assert.equal(formatCatalogSource(file, source), source);
  }
  const file = 'packages/core/src/i18n/catalog.generated.ts';
  const source = `declare function assemble(value: unknown): unknown;\nexport const messages = /* @__PURE__ */ assemble({ label: 'Árbol 🦉 {count}', literal: '<raw>&' });\n`;
  const result = formatCatalogSource(file, source);
  assert.ok(result.includes('/* @__PURE__ */'));
  assert.ok(result.includes('Árbol 🦉 {count}'));
  assert.ok(result.includes('<raw>&'));
  assert.equal(formatCatalogSource(file, result), result);
});

test('temporary formatter input is removed on success and real parser failure', () => {
  const scratch = mkdtempSync(path.join(tmpdir(), 'smrt-format-cleanup-proof-'));
  const keys = ['TMPDIR', 'TMP', 'TEMP'];
  const previous = Object.fromEntries(keys.map((key) => [key, process.env[key]]));
  try {
    for (const key of keys) process.env[key] = scratch;
    formatCatalogSource('packages/core/src/i18n/catalog.generated.ts', 'export const value = 1;\n');
    assert.deepEqual(readdirSync(scratch), []);
    assert.throws(() => formatCatalogSource('packages/core/src/i18n/catalog.generated.ts', 'export const = ;\n'));
    assert.deepEqual(readdirSync(scratch), []);
  } finally {
    for (const key of keys) {
      if (previous[key] === undefined) delete process.env[key];
      else process.env[key] = previous[key];
    }
    rmSync(scratch, { recursive: true, force: true });
  }
});
