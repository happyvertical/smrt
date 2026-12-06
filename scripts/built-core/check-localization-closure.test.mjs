import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import test from 'node:test';
import { discoverInterfaceSources, isEmptyGeneratedTestManifestSource, requireNewCandidateReview, selectInterfaceSources, validateClosure } from '../check-localization-closure.mjs';
const source = 'export const example = "host value";';
const row = { path: 'packages/example/src/value.ts', owner: 'example', classification: 'host-data', rationale: 'Canonical host record value is supplied by the caller.', sourceTags: ['metadata-candidate'], evidence: ['source-review:example'], currentSourceSha256: createHash('sha256').update(source).digest('hex') };
test('closure requires one explicit current-source disposition for every candidate', () => {
  const check = (files, candidates = [row.path], text = source) => validateClosure({ schemaVersion: 1, files }, candidates, () => text);
  assert.equal(check([row]).files, 1);
  assert.throws(() => check([]), /Missing/);
  assert.throws(() => check([row, row]), /Duplicate/);
  assert.throws(() => check([row], []), /Unknown/);
  assert.throws(() => check([row], [row.path, row.path]), /Duplicate/);
  assert.throws(() => check([row], [row.path], 'changed'), /Unreviewed/);
  assert.throws(() => check([{ ...row, classification: 'approved' }]), /Incomplete/);
  assert.throws(() => check([{ ...row, evidence: [] }]), /Incomplete/);
  assert.throws(() => check([{ ...row, rationale: 'all host data' }]), /Incomplete/);
  assert.throws(() => check([{ ...row, path: '../outside.ts' }], ['../outside.ts']), /Invalid/);
});
test('new source candidates cannot disappear behind an unchanged baseline disposition set', () => {
  assert.doesNotThrow(() => requireNewCandidateReview(['existing.ts'], ['new.ts'], ['existing.ts', 'new.ts']));
  assert.throws(() => requireNewCandidateReview(['existing.ts'], [], ['existing.ts', 'new.ts']), /Unreviewed new/);
});
test('generated shipped inventories remain mandatory reviewed candidates', async () => {
  const {mkdtempSync,mkdirSync,writeFileSync,rmSync}=await import('node:fs');
  const {tmpdir}=await import('node:os'); const path=await import('node:path');
  const {generatedInventorySources}=await import('../check-localization-closure.mjs');
  const root=mkdtempSync(path.join(tmpdir(),'smrt-generated-closure-'));
  try {
    for(const name of ['packages/example/src/i18n/catalog.generated.ts','packages/example/src/lib/i18n/catalog.stock/owner.generated.ts','packages/example/template/src/i18n/catalog.generated.ts','packages/template-sveltekit/template/src/lib/i18n/packages.generated.ts','packages/example/src/fixtures/example.generated.ts','packages/example/template/src/fixtures/example.generated.ts']) {
      mkdirSync(path.dirname(path.join(root,name)),{recursive:true});writeFileSync(path.join(root,name),'export const value = 1;');
    }
    const current=generatedInventorySources(root);
    assert.deepEqual(current,['packages/example/src/i18n/catalog.generated.ts','packages/example/src/lib/i18n/catalog.stock/owner.generated.ts','packages/example/template/src/i18n/catalog.generated.ts','packages/template-sveltekit/template/src/lib/i18n/packages.generated.ts']);
    assert.throws(()=>requireNewCandidateReview([],[],current),/Unreviewed/);
    const template = 'packages/template-sveltekit/template/src/lib/i18n/packages.generated.ts';
    assert.throws(()=>requireNewCandidateReview([], current.filter((file)=>file!==template), current), /Unreviewed new.*template\/src\/lib\/i18n\/packages\.generated\.ts/);
    const disposition = {...row, path: template, classification: 'generated', currentSourceSha256: createHash('sha256').update('export const value = 1;').digest('hex')};
    assert.equal(validateClosure({schemaVersion:1, files:[disposition]},[template],()=> 'export const value = 1;').files, 1);
    assert.throws(()=>validateClosure({schemaVersion:1, files:[disposition]},[template],()=> 'export const value = 2;'), /Unreviewed localization source change/);
  } finally {rmSync(root,{recursive:true,force:true});}
});

test('only the exact CLI-generated empty test manifest avoids a new UI candidate', async () => {
  const { mkdtempSync, mkdirSync, readFileSync, writeFileSync, rmSync } = await import('node:fs');
  const { tmpdir } = await import('node:os');
  const path = await import('node:path');
  const root = mkdtempSync(path.join(tmpdir(), 'smrt-empty-test-manifest-'));
  const directory = path.join(root, 'src/manifest');
  const file = path.join(directory, 'test-manifest-stub.ts');
  // Captured from the actual Gnode `smrt test --manifest-only` producer.
  const fixture = new URL('../fixtures/generated-empty-test-manifest/', import.meta.url);
  const manifest = JSON.parse(readFileSync(new URL('manifest.json', fixture), 'utf8'));
  const stub = readFileSync(new URL('stub.ts.txt', fixture), 'utf8');
  try {
    mkdirSync(directory, { recursive: true });
    writeFileSync(path.join(root, 'package.json'), JSON.stringify({ name: manifest.packageName, version: manifest.packageVersion, dependencies: Object.fromEntries(manifest.smrtDependencies.map((name) => [name, 'workspace:*'])) }));
    const publish = (value = manifest, text = stub) => {
      writeFileSync(path.join(directory, 'test-manifest.json'), JSON.stringify(value));
      writeFileSync(file, text);
    };
    const remaining = () => [file].filter((source) => !isEmptyGeneratedTestManifestSource(source));
    publish();
    assert.deepEqual(remaining(), []);
    assert.doesNotThrow(() => requireNewCandidateReview([], [], remaining()));
    for (const value of [
      { ...manifest, artifactPurpose: 'production' },
      { ...manifest, objects: { Example: { label: 'Unreviewed UI' } } },
      { ...manifest, objects: [] },
      { ...manifest, packageName: '@unknown/owner' },
      { ...manifest, schemaFingerprint: 'wrong' },
      { ...manifest, extraLabel: 'Unreviewed UI' },
    ]) {
      publish(value, stub.replace(JSON.stringify(manifest, null, 2), JSON.stringify(value, null, 2)));
      assert.throws(() => requireNewCandidateReview([], [], remaining()), /Unreviewed new/);
    }
    for (const text of [stub + '\nexport const label = "Unreviewed UI";\n', stub.replace('testManifest;', 'testManifest; // edited')]) {
      publish(manifest, text);
      assert.equal(isEmptyGeneratedTestManifestSource(file), false);
    }
    publish();
    rmSync(path.join(directory, 'test-manifest.json'));
    assert.equal(isEmptyGeneratedTestManifestSource(file), false);
    writeFileSync(path.join(directory, 'test-manifest.json'), '{invalid');
    assert.equal(isEmptyGeneratedTestManifestSource(file), false);
    publish();
    const ordinary = path.join(directory, 'ordinary.ts');
    writeFileSync(ordinary, stub);
    assert.equal(isEmptyGeneratedTestManifestSource(ordinary), false);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test('source ownership never hides tracked, authored, explicit generated UI or imported helpers', () => {
  const names = ['tracked.ts', 'new.ts', 'ignored.svelte', 'helper.ts', 'catalog.generated.ts', 'private.ts'];
  const found = selectInterfaceSources(names, {
    tracked: new Set(['tracked.ts']), ignored: new Set(names.filter((name) => name !== 'new.ts')),
    generatedUI: ['catalog.generated.ts'], referenced: new Set(['helper.ts']),
    producerOutput: () => ({ reason: 'fixture non-UI output', authority: ['fixture-producer'] }),
  });
  assert.deepEqual(found.included, names.filter((name) => name !== 'private.ts').sort());
  assert.deepEqual(found.excluded.map((row) => row.path), ['private.ts']);
});

test('ignored producer outputs require their data/REST contract and cannot hide UI or production data imports', async () => {
  const { execFileSync } = await import('node:child_process');
  const { mkdtempSync, mkdirSync, readFileSync, writeFileSync, rmSync } = await import('node:fs');
  const { tmpdir } = await import('node:os');
  const path = await import('node:path');
  const root = mkdtempSync(path.join(tmpdir(), 'smrt-source-ownership-'));
  const put = (file, text) => { mkdirSync(path.dirname(path.join(root, file)), { recursive: true }); writeFileSync(path.join(root, file), text); };
  const run = (...args) => execFileSync('git', args, { cwd: root, stdio: 'pipe' });
  const fixture = new URL('../fixtures/generated-empty-test-manifest/', import.meta.url);
  const manifest = JSON.parse(readFileSync(new URL('manifest.json', fixture), 'utf8'));
  const stub = readFileSync(new URL('stub.ts.txt', fixture), 'utf8');
  const prefix = 'packages/example/', data = prefix + 'src/manifest/test-manifest-stub.ts', route = prefix + 'src/routes/api/items/+server.ts';
  const generated = '// Auto-generated by @smrt/core vite plugin\n// DO NOT EDIT - changes will be overwritten\n';
  try {
    run('init', '-q');
    put('.gitignore', `${prefix}src/manifest/\n${prefix}src/routes/api/\n${prefix}src/ignored/\n${prefix}src/i18n/*.generated.ts\n`);
    put(prefix + 'package.json', JSON.stringify({ name: manifest.packageName, version: manifest.packageVersion, scripts: { pretest: 'node ../cli/dist/index.js test --manifest-only' } }));
    put(prefix + 'vite.config.ts', "import { smrtPlugin } from '@happyvertical/smrt-core/vite-plugin'; export default { plugins: [smrtPlugin({ svelteKit: { enabled: true, routesDir: 'src/routes/api' } })] };");
    put(prefix + 'src/Page.svelte', '<p>Tracked interface</p>');
    run('add', '.');
    const publishData = (text = stub, value = manifest) => { put(data, text); put(prefix + 'src/manifest/test-manifest.json', JSON.stringify(value)); };
    const publishRoute = (text = generated + 'export const GET = () => Response.json({ ok: true });') => put(route, text);
    publishData(); publishRoute();
    let found = await discoverInterfaceSources(root);
    assert.deepEqual(found.excluded.map((row) => row.path), [data, route]);
    assert.ok(found.included.includes(prefix + 'src/Page.svelte'));

    put(prefix + 'src/i18n/catalog.generated.ts', 'export const label = "Generated UI";');
    put(prefix + 'src/ignored/Custom.svelte', '<p>Unknown ignored UI</p>');
    put(prefix + 'src/ignored/label.ts', 'export const label = "Ignored helper UI";');
    put(prefix + 'src/Page.svelte', '<script>import { label } from "./ignored/label.js";</script><p>{label}</p>');
    found = await discoverInterfaceSources(root);
    for (const file of ['src/i18n/catalog.generated.ts', 'src/ignored/Custom.svelte', 'src/ignored/label.ts']) assert.ok(found.included.includes(prefix + file), file);

    for (const text of [generated + 'export const label = "Custom UI";', generated + 'export const GET = () => new Response("<h1>Custom UI</h1>");', generated + 'import Widget from "./Widget.svelte"; export const GET = () => Widget;']) {
      publishRoute(text); assert.ok((await discoverInterfaceSources(root)).included.includes(route));
    }
    publishRoute();
    put(prefix + 'src/Page.svelte', '<script>import { GET } from "./routes/api/items/+server.js";</script><p>{GET}</p>');
    assert.ok((await discoverInterfaceSources(root)).included.includes(route));
    put(prefix + 'src/Page.svelte', '<p>Tracked interface</p>');
    for (const text of [stub + '\nexport const label = "Extra UI";', stub.replace('testManifest;', 'testManifest; // edited')]) {
      publishData(text); assert.ok((await discoverInterfaceSources(root)).included.includes(data));
    }
    publishData(stub.replace('"artifactPurpose": "test"', '"artifactPurpose": "production"'), { ...manifest, artifactPurpose: 'production' });
    assert.ok((await discoverInterfaceSources(root)).included.includes(data));
    publishData();
    for (const text of ['import data from "./manifest/test-manifest-stub.js"; ObjectRegistry.registerManifest(data);', 'export { default } from "./manifest/test-manifest-stub.js";', 'import data from "./manifest/test-manifest.json"; export const label = data;']) {
      put(prefix + 'src/consumer.ts', text);
      assert.ok((await discoverInterfaceSources(root)).included.includes(data), text);
    }
    rmSync(path.join(root, prefix + 'src/consumer.ts'));
    const ownerFile = path.join(root, prefix + 'package.json');
    const owner = JSON.parse(readFileSync(ownerFile, 'utf8'));
    put(prefix + 'package.json', JSON.stringify({ ...owner, exports: { './fixture': './dist/manifest/test-manifest-stub.js' } }));
    assert.ok((await discoverInterfaceSources(root)).included.includes(data), 'a declared public data entry is not private test output');
    put(prefix + 'package.json', JSON.stringify(owner));
    run('add', '-f', data);
    assert.ok((await discoverInterfaceSources(root)).included.includes(data), 'tracked data remains owned source');
  } finally { rmSync(root, { recursive: true, force: true }); }
});

async function assertRetiredMatcherRequiresReview(owner, sourceRoot) {
  const { execFileSync } = await import('node:child_process');
  const { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } = await import('node:fs');
  const { tmpdir } = await import('node:os');
  const path = await import('node:path');
  const root = mkdtempSync(path.join(tmpdir(), 'smrt-retired-localization-source-'));
  const retired = `${sourceRoot}/params/settingsSection.ts`;
  const inherited = `${sourceRoot}/diagnostic.ts`;
  const sameBasename = `${sourceRoot}/other/settingsSection.ts`;
  const baseline = [inherited, retired, sameBasename];
  const source = 'export const message = "Review the settings.";\n';
  const put = (file, text) => {
    const absolute = path.join(root, file);
    mkdirSync(path.dirname(absolute), { recursive: true });
    writeFileSync(absolute, text);
  };
  const git = (...args) => execFileSync('git', args, { cwd: root, stdio: 'pipe' });
  const commit = (message) => git('-c', 'user.name=Closure Fixture', '-c', 'user.email=closure@example.test', '-c', 'commit.gpgsign=false', 'commit', '-qm', message);
  const check = async (candidates = [], files = []) => {
    const discovery = await discoverInterfaceSources(root);
    requireNewCandidateReview(baseline, candidates, discovery.included);
    return validateClosure({ schemaVersion: 1, files }, candidates, (file) => readFileSync(path.join(root, file)));
  };

  try {
    git('init', '-q');
    put(retired, 'export const match = (section: string) => section === "profile";\n');
    put(inherited, 'export const diagnostic = "Review the original settings.";\n');
    put(sameBasename, 'export const section = "profile";\n');
    git('add', '.');
    commit('Record historical matcher');
    git('rm', '-q', retired);
    commit('Retire matcher');
    assert.equal((await check()).files, 0);

    put(retired, source);
    put(inherited, 'export { message as diagnostic } from "./params/settingsSection.js";\n');
    git('add', '--', retired, inherited);
    assert.deepEqual((await discoverInterfaceSources(root)).included, [inherited, sameBasename, retired]);
    await assert.rejects(check(), new Error(`Unreviewed new localization candidate: ${retired}`));
    await assert.rejects(check([retired]), new Error(`Missing localization disposition: ${retired}`));

    const reviewedSource = 'export const message = (authoredLabel: string) => authoredLabel;\n';
    put(retired, reviewedSource);
    git('add', '--', retired);
    const current = {
      ...row,
      path: retired,
      owner,
      rationale: 'The restored helper passes through an authored diagnostic label.',
      currentSourceSha256: createHash('sha256').update(reviewedSource).digest('hex'),
    };
    assert.equal((await check([retired], [current])).files, 1);
    put(retired, source.replace('Review', 'Open'));
    await assert.rejects(check([retired], [current]), new Error(`Unreviewed localization source change: ${retired}`));
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

for (const [owner, sourceRoot] of [
  ['app-shell', 'packages/app-shell/src'],
  ['template-sveltekit', 'packages/template-sveltekit/template/src'],
]) {
  test(`a tracked reactivation of the retired ${owner} matcher requires fresh closure evidence`, () =>
    assertRetiredMatcherRequiresReview(owner, sourceRoot));
}
