import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import test from 'node:test';
import { isEmptyGeneratedTestManifestSource, requireNewCandidateReview, validateClosure } from './check-localization-closure.mjs';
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
  const {generatedInventorySources}=await import('./check-localization-closure.mjs');
  const root=mkdtempSync(path.join(tmpdir(),'smrt-generated-closure-'));
  try {
    for(const name of ['packages/example/src/i18n/catalog.generated.ts','packages/example/src/lib/i18n/catalog.stock/owner.generated.ts','packages/example/src/fixtures/example.generated.ts']) {
      mkdirSync(path.dirname(path.join(root,name)),{recursive:true});writeFileSync(path.join(root,name),'export const value = 1;');
    }
    const current=generatedInventorySources(root);
    assert.deepEqual(current,['packages/example/src/i18n/catalog.generated.ts','packages/example/src/lib/i18n/catalog.stock/owner.generated.ts']);
    assert.throws(()=>requireNewCandidateReview([],[],current),/Unreviewed/);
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
  const fixture = new URL('./fixtures/generated-empty-test-manifest/', import.meta.url);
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
