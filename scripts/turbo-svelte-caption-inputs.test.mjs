import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const repository = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const consumer = '@happyvertical/smrt-svelte#test';
// These are actual sibling inputs read/imported by the Svelte caption suites.
const producers = [
  ['commerce', 'src/i18n/model-messages.ts'],
  ['events', 'src/i18n/model-messages.ts'],
  ['products', 'src/lib/models/Sku.ts'],
  ['inventory', 'src/models/StockLevel.ts'],
];

test('Svelte caption cache binds sibling producers without hashing unrelated source', { timeout: 60000 }, async (t) => {
  const root = mkdtempSync(join(tmpdir(), 'smrt-svelte-caption-inputs-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const write = (file, source) => {
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, source);
  };
  // A metadata-only workspace: reuse the real graph/lock/config, but no
  // node_modules, builds or install. Turbo --dry is the supported hash oracle.
  for (const file of ['package.json', 'pnpm-lock.yaml', 'pnpm-workspace.yaml', 'turbo.json', '.gitignore'])
    copyFileSync(join(repository, file), join(root, file));
  for (const entry of readdirSync(join(repository, 'packages'), { withFileTypes: true })) {
    if (!entry.isDirectory()) continue;
    for (const sub of ['', 'host']) {
      const relative = join('packages', entry.name, sub);
      const manifest = join(repository, relative, 'package.json');
      if (!existsSync(manifest)) continue;
      write(join(root, relative, 'package.json'), readFileSync(manifest));
      const config = join(repository, relative, 'turbo.json');
      if (existsSync(config)) write(join(root, relative, 'turbo.json'), readFileSync(config));
    }
  }
  for (const [name, relative] of producers)
    write(join(root, 'packages', name, relative), readFileSync(join(repository, 'packages', name, relative)));
  write(join(root, 'packages/smrt-svelte/src/caption-cache-control.ts'), 'export const caption = "consumer";\n');
  execFileSync('git', ['init', '-q', root]);

  function plan() {
    const stdout = execFileSync(process.execPath, [
      join(repository, 'node_modules/turbo/bin/turbo'), 'run', 'test',
      '--filter=@happyvertical/smrt-svelte', '--dry=json',
      `--cache-dir=${join(root, '.turbo/cache')}`, '--cache=local:rw',
    ], {
      cwd: root,
      encoding: 'utf8',
      timeout: 15000,
      maxBuffer: 8 * 1024 * 1024,
      env: { ...process.env, CI: 'true', NODE_ENV: 'test', TURBO_TOKEN: '', TURBO_TEAM: '', TURBO_API: '', TURBO_TELEMETRY_DISABLED: '1' },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    const value = JSON.parse(stdout.slice(stdout.indexOf('{')));
    return new Map(value.tasks.map((task) => [task.taskId, task]));
  }

  const baseline = plan();
  const originalHash = baseline.get(consumer).hash;
  await t.test('all four producer builds finish first, generic test settings survive, and there is no cycle', () => {
    const seen = new Set();
    const visiting = new Set();
    function visit(id) {
      assert.ok(!visiting.has(id), `cycle at ${id}`);
      if (seen.has(id)) return;
      visiting.add(id);
      for (const dependency of baseline.get(id)?.dependencies ?? []) visit(dependency);
      visiting.delete(id);
      seen.add(id);
    }
    visit(consumer);
    for (const [name] of producers)
      assert.ok(seen.has(`@happyvertical/smrt-${name}#build`), `${name} producer is not ready before Svelte tests`);
    // The rejected Profiles allegation must stay covered through existing Chat.
    assert.ok(seen.has('@happyvertical/smrt-profiles#build'));
    const generic = JSON.parse(readFileSync(join(root, 'turbo.json'), 'utf8')).tasks.test;
    const resolved = baseline.get(consumer).resolvedTaskDefinition;
    for (const field of ['env', 'inputs', 'outputs'])
      assert.deepEqual([...resolved[field]].sort(), [...generic[field]].sort(), field);
    assert.equal(resolved.cache, generic.cache);
    for (const dependency of generic.dependsOn) assert.ok(resolved.dependsOn.includes(dependency));
  });

  for (const [name, relative] of producers) {
    await t.test(`${name} input changes invalidate the cached Svelte test`, () => {
      const file = join(root, 'packages', name, relative);
      const source = readFileSync(file, 'utf8');
      let changed;
      try {
        writeFileSync(file, `${source}\nexport const captionCacheControl = "changed caption";\n`);
        changed = plan().get(consumer).hash;
        assert.notEqual(changed, originalHash, `${name} source changed but consumer cache hash did not`);
      } finally {
        writeFileSync(file, source);
      }
      assert.equal(plan().get(consumer).hash, originalHash, `${name} source restoration`);
      t.diagnostic(JSON.stringify({ producer: name, baseline: originalHash, changed }));
    });
  }

  await t.test('an unrelated workspace source change leaves the consumer hash stable', () => {
    const unrelated = readdirSync(join(root, 'packages'), { withFileTypes: true }).find((entry) => {
      const file = join(root, 'packages', entry.name, 'package.json');
      if (!entry.isDirectory() || !existsSync(file)) return false;
      const owner = JSON.parse(readFileSync(file, 'utf8'));
      return owner.scripts?.build && !baseline.has(`${owner.name}#build`);
    });
    assert.ok(unrelated, 'fixture needs an unrelated workspace package');
    const file = join(root, 'packages', unrelated.name, 'src/caption-cache-control.ts');
    write(file, 'export const caption = "unrelated caption";\n');
    assert.equal(plan().get(consumer).hash, originalHash);
    writeFileSync(file, 'export const caption = "different unrelated caption";\n');
    assert.equal(plan().get(consumer).hash, originalHash);
    t.diagnostic(`Unrelated stable control: packages/${unrelated.name}/src/caption-cache-control.ts`);
  });
  for (const [name] of producers)
    assert.equal(existsSync(join(root, 'packages', name, 'dist')), false, 'dry hash checks must not build publishers');
});
