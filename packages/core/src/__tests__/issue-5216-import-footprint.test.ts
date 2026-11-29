import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { describe, expect, it } from 'vitest';

const coreDir = resolve(fileURLToPath(new URL('../..', import.meta.url)));
const distIndex = resolve(coreDir, 'dist/index.js');
const distStore = resolve(coreDir, 'dist/manifest/store.js');

const DEFERRED_SUFFIXES = [
  '/migrations/differ-impl.js',
  '/migrations/sqlite-rebuild.js',
  '/generators/mcp-impl.js',
  '/generators/rest-impl.js',
  '/generators/swagger.js',
  '/cookbook/tools.js',
  '/knowledge.js',
  '/manifest/generator-impl.js',
  '/schema/live-parity-impl.js',
  '/schema/foreign-key-orphan-report-impl.js',
  '/postgres-permissions-impl.js',
  '/testing/database.js',
  '/system/diagnostics-impl.js',
  '/system/retention-impl.js',
  '/system/ai-prompt-compare-impl.js',
  '/system/ai-usage-observability-impl.js',
];

describe.skipIf(!existsSync(distIndex))(
  'Issue #5216: smrt-core import footprint and lazy optional subsystems',
  () => {
    it('does not inline base64 manifest JSON into dist/manifest/store.js', () => {
      const storeSource = readFileSync(distStore, 'utf8');
      expect(storeSource).not.toContain('data:application/json;base64,');
      expect(Buffer.byteLength(storeSource, 'utf8')).toBeLessThan(40_000);
    });

    it('boots smrt-core and performs basic SQLite CRUD without loading deferred subsystems, then loads them on demand', () => {
      const distIndexHref = pathToFileURL(distIndex).href;
      const script = `
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { getDatabase } from '@happyvertical/sql';

const deferredSuffixes = ${JSON.stringify(DEFERRED_SUFFIXES)};
let allowDeferred = false;
const loadedDeferred = [];

registerHooks({
  load(url, context, next) {
    const clean = url.split('?')[0];
    const hit = deferredSuffixes.find((suffix) => clean.endsWith(suffix));
    if (hit) {
      loadedDeferred.push(hit);
      if (!allowDeferred) {
        throw new Error('Eagerly loaded deferred module during boot/CRUD: ' + clean);
      }
    }
    return next(url, context);
  },
});

const core = await import(${JSON.stringify(distIndexHref)});
const {
  SmrtObject,
  SmrtCollection,
  smrt,
  field,
  ObjectRegistry,
  SchemaComparer,
  MCPGenerator,
  APIGenerator,
  generateOpenAPISpec,
  buildDomainKnowledgeManifest,
  checkLiveSchemaParity,
} = core;

class ProbeNote extends SmrtObject {
  title = '';
}
field()(ProbeNote.prototype, 'title');
smrt({ name: 'ProbeNote5216', tableName: 'probe_notes_5216' })(ProbeNote);

class ProbeNotes extends SmrtCollection {
  static _itemClass = ProbeNote;
}
ObjectRegistry.registerCollection('ProbeNote5216', ProbeNotes);

const db = await getDatabase({ type: 'sqlite', url: ':memory:' });
await db.query(\`
  CREATE TABLE probe_notes_5216 (
    id TEXT PRIMARY KEY,
    slug TEXT NOT NULL DEFAULT '',
    context TEXT NOT NULL DEFAULT '',
    title TEXT NOT NULL DEFAULT '',
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    UNIQUE (slug, context)
  )
\`);

const notes = await ProbeNotes.create({ db });
const created = await notes.create({ title: 'lazy-boot-ok' });
await created.save();
const fetched = await notes.get({ id: created.id });
assert.equal(fetched?.title, 'lazy-boot-ok');
assert.deepEqual(loadedDeferred, []);

// Verify synchronous shells work without loading deferred implementations yet
const comparer = new SchemaComparer(db);
assert.equal(comparer.getLiveSchemaSnapshot().size, 0);
const mcp = new MCPGenerator({ name: 'probe-mcp' }, { db });
assert.equal(mcp.name, 'probe-mcp');
const api = new APIGenerator({}, { db });
const handler = api.generateHandler();
assert.equal(typeof handler, 'function');
assert.deepEqual(loadedDeferred, []);

// Now exercise deferred subsystems on demand
allowDeferred = true;
const diff = await comparer.compare({});
assert.equal(Array.isArray(diff.changes), true);

const tools = await mcp.generateTools();
assert.equal(Array.isArray(tools), true);

const res = await handler(new Request('http://127.0.0.1:3000/api/v1/__nonexistent__'));
assert.equal(res.status, 404);

const openApi = generateOpenAPISpec({ title: 'Probe' });
assert.equal(openApi.info.title, 'Probe');

const knowledge = buildDomainKnowledgeManifest({
  manifest: { version: '1.0.0', timestamp: 0, objects: {} },
  rootDir: process.cwd(),
});
assert.equal(typeof knowledge, 'object');

const parity = await checkLiveSchemaParity({
  db,
  includeSystemTables: false,
  reportExtraTables: false,
});
assert.equal(parity.ok, true);

for (const expected of [
  '/migrations/differ-impl.js',
  '/generators/mcp-impl.js',
  '/generators/rest-impl.js',
  '/generators/swagger.js',
  '/knowledge.js',
  '/schema/live-parity-impl.js',
]) {
  assert.ok(loadedDeferred.includes(expected), 'Expected lazy load of ' + expected);
}
`;

      const child = spawnSync(
        process.execPath,
        ['--input-type=module', '-e', script],
        {
          cwd: coreDir,
          encoding: 'utf8',
          timeout: 60_000,
        },
      );
      expect(child.status, child.stderr).toBe(0);
    });
  },
);
