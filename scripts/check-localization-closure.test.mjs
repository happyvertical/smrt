import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import test from 'node:test';
import { requireNewCandidateReview, validateClosure } from './check-localization-closure.mjs';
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
