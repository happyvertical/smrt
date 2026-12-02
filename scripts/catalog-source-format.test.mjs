import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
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
