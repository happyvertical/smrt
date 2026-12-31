import assert from 'node:assert/strict';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import {
  SHIPPED_CAPABILITIES,
  SHIPPED_CATALOG,
  SHIPPED_INTENTS_DIR,
  SHIPPED_COMPONENT_PAGE,
  shipAllKnowledge,
  shipPackageKnowledge,
} from './ship-knowledge-pages.mjs';

function workspace(t) {
  const root = mkdtempSync(join(tmpdir(), 'smrt-ship-test-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  mkdirSync(join(root, 'docs/knowledge/components'), { recursive: true });
  mkdirSync(join(root, 'docs/knowledge/intents'), { recursive: true });
  writeFileSync(join(root, 'docs/knowledge/intents/index.md'), 'index');
  writeFileSync(join(root, 'docs/knowledge/intents/background-work.md'), 'bg');
  return root;
}

function pkg(root, dir, manifest, { dist = true } = {}) {
  const path = join(root, 'packages', dir);
  mkdirSync(dist ? join(path, 'dist') : path, { recursive: true });
  writeFileSync(join(path, 'package.json'), JSON.stringify(manifest));
  return path;
}

test('copies the committed page into dist, keyed by the unscoped package name', (t) => {
  const root = workspace(t);
  writeFileSync(join(root, 'docs/knowledge/components/smrt-jobs.md'), 'jobs page');
  const dir = pkg(root, 'jobs', { name: '@happyvertical/smrt-jobs' });

  assert.deepEqual(shipPackageKnowledge(dir, root), [
    join('dist', SHIPPED_COMPONENT_PAGE),
  ]);
  assert.equal(
    readFileSync(join(dir, 'dist', SHIPPED_COMPONENT_PAGE), 'utf8'),
    'jobs page',
  );
});

test('removes stale shared data from CLI dist and keeps the CLI component page', (t) => {
  const root = workspace(t);
  writeFileSync(join(root, 'docs/knowledge/components/smrt-cli.md'), 'cli page');
  const dir = pkg(root, 'cli', { name: '@happyvertical/smrt-cli', version: '1.2.3' });
  const intents = join(dir, 'dist', SHIPPED_INTENTS_DIR);
  mkdirSync(intents, { recursive: true });
  writeFileSync(join(intents, 'retired.md'), 'old');
  writeFileSync(join(dir, 'dist', SHIPPED_CATALOG), '{}');
  writeFileSync(join(dir, 'dist', SHIPPED_CAPABILITIES), '{}');

  assert.deepEqual(shipPackageKnowledge(dir, root), [
    join('dist', SHIPPED_COMPONENT_PAGE),
  ]);
  assert.equal(existsSync(intents), false);
  assert.equal(existsSync(join(dir, 'dist', SHIPPED_CATALOG)), false);
  assert.equal(existsSync(join(dir, 'dist', SHIPPED_CAPABILITIES)), false);
});

test('ships the full intent set only with smrt-dev-mcp, replacing stale pages', (t) => {
  const root = workspace(t);
  writeFileSync(join(root, 'docs/knowledge/components/smrt-dev-mcp.md'), 'mcp');
  writeFileSync(join(root, 'docs/knowledge/components/smrt-jobs.md'), 'jobs');
  const mcp = pkg(root, 'smrt-dev-mcp', { name: '@happyvertical/smrt-dev-mcp' });
  const jobs = pkg(root, 'jobs', { name: '@happyvertical/smrt-jobs' });

  const retired = join(mcp, 'dist', SHIPPED_INTENTS_DIR, 'retired.md');
  mkdirSync(join(mcp, 'dist', SHIPPED_INTENTS_DIR), { recursive: true });
  writeFileSync(retired, 'retired');
  shipPackageKnowledge(mcp, root);
  shipPackageKnowledge(jobs, root);

  assert.equal(existsSync(retired), false);
  assert.equal(
    readFileSync(join(mcp, 'dist/knowledge/intents/index.md'), 'utf8'),
    'index',
  );
  assert.equal(existsSync(join(jobs, 'dist/knowledge/intents')), false);
});

test('skips private and dist-less packages and warns, not fails, on a public package without a page (#5705)', (t) => {
  const root = workspace(t);
  const priv = pkg(root, 'priv', { name: '@happyvertical/smrt-priv', private: true });
  const noDist = pkg(root, 'tpl', { name: '@happyvertical/smrt-tpl' }, { dist: false });
  assert.deepEqual(shipPackageKnowledge(priv, root), []);
  assert.deepEqual(shipPackageKnowledge(noDist, root), []);

  const orphan = pkg(root, 'orphan', { name: '@happyvertical/smrt-orphan' });
  writeFileSync(join(orphan, 'dist', SHIPPED_COMPONENT_PAGE), 'left over');
  const warn = t.mock.method(console, 'warn', () => {});
  assert.deepEqual(shipPackageKnowledge(orphan, root), []);
  assert.match(String(warn.mock.calls[0].arguments[0]), /no knowledge page yet/);
  assert.equal(existsSync(join(orphan, 'dist', SHIPPED_COMPONENT_PAGE)), false);
});

test('ships only public release catalog metadata with Dev MCP', (t) => {
  const root = workspace(t);
  const dir = pkg(root, 'smrt-dev-mcp', { name: '@happyvertical/smrt-dev-mcp', version: '1.2.3' });
  const jobs = pkg(root, 'jobs', {
    name: '@happyvertical/smrt-jobs', version: '1.2.5', description: 'Queues and retries',
    exports: {
      '.': './dist/index.js',
      './smrt-knowledge.json': './dist/smrt-knowledge.json',
    },
  });
  pkg(root, 'private', { name: '@happyvertical/smrt-private', version: '1.2.4', private: true });
  pkg(root, 'missing', { name: '@happyvertical/smrt-missing', version: '1.2.5', exports: { './smrt-knowledge.json': './dist/smrt-knowledge.json' } });
  const smrter = pkg(root, 'smrter', {
    name: '@happyvertical/smrter',
    version: '1.2.5',
    description: 'Leaf orchestration package',
  });
  writeFileSync(join(smrter, 'srcIndex.ts'), '');
  writeFileSync(join(jobs, 'AGENTS.md'), '# Jobs\n\nBody text is not shipped in the catalog');
  mkdirSync(join(jobs, 'src'), { recursive: true });
  writeFileSync(
    join(jobs, 'src/index.ts'),
    'export class Job {};\nexport class TaskRunner {};\n',
  );
  writeFileSync(join(jobs, 'dist/smrt-knowledge.json'), JSON.stringify({
    schemaVersion: 1, packageName: '@happyvertical/smrt-jobs', packageVersion: '1.2.5',
    objects: [{ name: 'Job', description: 'A scheduled job', fields: [{ name: 'private-field' }] }],
    recipes: [{ id: 'jobs.queue', label: 'Queue Work', summary: 'Background tasks', synonyms: ['work queue'] }],
    surfaces: [{ kind: 'mcp', name: 'jobs_list', operation: 'list' }],
  }));
  const shippedFiles = shipPackageKnowledge(dir, root);
  assert.ok(shippedFiles.includes(join('dist/knowledge/catalog.json')));
  assert.ok(shippedFiles.includes(join('dist', SHIPPED_CAPABILITIES)));
  const path = join(dir, 'dist/knowledge/catalog.json');
  const content = readFileSync(path, 'utf8');
  const catalog = JSON.parse(content);
  assert.equal(catalog.cliVersion, '1.2.3');
  assert.deepEqual(catalog.diagnostics, ['@happyvertical/smrt-missing@1.2.5 did not provide its knowledge artifact.']);
  assert.ok(
    catalog.entries.some(
      (entry) =>
        entry.category === 'package' && entry.id === '@happyvertical/smrter',
    ),
  );
  const entries = catalog.entries.filter((entry) => entry.packageName === '@happyvertical/smrt-jobs');
  assert.deepEqual(entries.map((entry) => entry.category), ['package', 'component', 'recipe', 'surface']);
  assert.ok(entries.every((entry) => entry.version === '1.2.5' && entry.origin === 'release-catalog'));
  assert.equal(entries[0].keywords, '# Jobs');
  assert.equal(entries[3].exposure, 'unknown');
  assert.doesNotMatch(content, /private-field|Body text|smrt-private/);

  const caps = JSON.parse(
    readFileSync(join(dir, 'dist', SHIPPED_CAPABILITIES), 'utf8'),
  );
  assert.ok(
    caps.services.some(
      (svc) =>
        svc.packageName === '@happyvertical/smrt-jobs' &&
        svc.symbol === 'TaskRunner',
    ),
  );
  assert.equal(
    caps.services.some((svc) => svc.symbol === 'Job'),
    false,
  );
  shipPackageKnowledge(dir, root);
  assert.equal(readFileSync(path, 'utf8'), content);
});
