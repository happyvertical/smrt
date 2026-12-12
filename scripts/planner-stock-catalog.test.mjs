import assert from 'node:assert/strict';
import test from 'node:test';
import { plannerSnapshotOwners, selectedStockOwners } from './planner-stock-catalog.mjs';
import { snapshotSelection, snapshotSource } from './generate-planner-stock-catalog.mjs';

test('stock selection provenance survives release versions but detects a changed owner selection', async (context) => {
  const { mkdtempSync, mkdirSync, rmSync, writeFileSync } = await import('node:fs');
  const { tmpdir } = await import('node:os');
  const path = await import('node:path');
  const root = mkdtempSync(path.join(tmpdir(), 'smrt-stock-selection-'));
  context.after(() => rmSync(root, { recursive: true }));
  const catalogDirectory = path.join(root, 'packages/planner/src/lib/catalog');
  mkdirSync(catalogDirectory, { recursive: true });
  writeFileSync(path.join(root, 'packages/planner/package.json'), JSON.stringify({
    name: '@happyvertical/smrt-planner',
  }));

  function selection(packages) {
    writeFileSync(path.join(catalogDirectory, 'catalog.json'), JSON.stringify({ packages }));
    return snapshotSelection(plannerSnapshotOwners(root));
  }

  const owner = '@happyvertical/smrt-a';
  const initial = selection([{ packageName: owner, version: '0.78.5' }]);
  assert.deepEqual(selection([{ packageName: owner, version: '0.78.6' }]), initial);
  const changed = selection([
    { packageName: owner, version: '0.78.6' },
    { packageName: '@happyvertical/smrt-b', version: '0.78.6' },
  ]);
  assert.notEqual(changed.ownerSelectionSha256, initial.ownerSelectionSha256);
});
test('stock inventory accepts only exact selected canonical owners and rejects duplicates/self/foreign identities',()=>{
  assert.deepEqual(selectedStockOwners({packages:[{packageName:'@happyvertical/smrt-z'},{packageName:'@happyvertical/smrt-a'}]}),['@happyvertical/smrt-a','@happyvertical/smrt-z']);
  for(const names of [['@example/host'],['@happyvertical/smrt-planner'],['@happyvertical/smrt-a','@happyvertical/smrt-a']]) assert.throws(()=>selectedStockOwners({packages:names.map(packageName=>({packageName}))}));
});
test('snapshot preserves complete canonical owner payloads and conflicts fail rather than partially merging',()=>{
  const leaf={packageName:'@happyvertical/smrt-a',messages:[{key:'a.label',locale:'en',template:'A',packageName:'@happyvertical/smrt-a'},{key:'a.label',locale:'es',template:'Una'}]};
  const input=structuredClone(leaf); const source=snapshotSource([leaf,structuredClone(leaf)],[{packageName:leaf.packageName,sourceSha256:'witness'}]);
  assert.match(source,/stockPackageCatalogs/); assert.match(source,/sourceSha256/); assert.match(source,/@happyvertical\/smrt-a/); assert.deepEqual(leaf,input);
  assert.throws(()=>snapshotSource([leaf,{...leaf,messages:leaf.messages.slice(0,1)}],[]),/Conflicting/);
  assert.throws(()=>snapshotSource([leaf,{...leaf,messages:[{...leaf.messages[0],template:'Changed'}]}],[]),/Conflicting/);
});
test('selected stock package absence fails explicitly before any runtime or optional fallback', async()=>{
  const {mkdtempSync,mkdirSync,writeFileSync,rmSync}=await import('node:fs');
  const {tmpdir}=await import('node:os'); const path=await import('node:path');
  const {generatePlannerStockCatalog}=await import('./generate-planner-stock-catalog.mjs');
  const root=mkdtempSync(path.join(tmpdir(),'smrt-stock-missing-'));
  try {
    mkdirSync(path.join(root,'packages/planner/src/lib/catalog'),{recursive:true});
    writeFileSync(path.join(root,'packages/planner/package.json'),JSON.stringify({name:'@happyvertical/smrt-planner'}));
    writeFileSync(path.join(root,'packages/planner/src/lib/catalog/catalog.json'),JSON.stringify({packages:[{packageName:'@happyvertical/smrt-absent'}]}));
    await assert.rejects(()=>generatePlannerStockCatalog(false,root),/selected stock package is missing/);
  } finally {rmSync(root,{recursive:true,force:true});}
});
test('generated leaf evaluates to the complete public payload including explicit owner metadata',async()=>{
  const {snapshotFiles}=await import('./generate-planner-stock-catalog.mjs');
  const {stripTypeScriptTypes}=await import('node:module');
  const leaf={packageName:'@happyvertical/smrt-a',messages:[{key:'a.key',locale:'en',template:'A',packageName:'@happyvertical/smrt-a'},{key:'a.key',locale:'es',template:'Una'}]};
  const files=snapshotFiles([leaf],[{packageName:leaf.packageName}]);
  const entry=[...files].find(([name])=>name.endsWith('/a.generated.ts'));
  assert.ok(entry);
  const actual=await import(`data:text/javascript,${encodeURIComponent(stripTypeScriptTypes(entry[1]))}`);
  assert.deepEqual(actual.messageCatalog,leaf);
  const changed=snapshotFiles([{...leaf,messages:[{...leaf.messages[0],template:'Changed'},leaf.messages[1]]}],[{packageName:leaf.packageName}]);
  assert.notEqual(changed.get(entry[0]),entry[1]);
});
