import assert from 'node:assert/strict';
import test from 'node:test';
import { aggregationSource, mergeCatalogInventories, requiredCatalogGraph } from './catalog-graph.mjs';
test('production diamond uses only direct required edges and ignores absent optional/dev/peer capabilities', () => {
  const manifests = new Map([
    ['host', { dependencies: { left: '*', right: '*' }, devDependencies: { test: '*' }, optionalDependencies: { optional: '*' }, peerDependencies: { peer: '*' } }],
    ['left', { dependencies: { leaf: '*' } }], ['right', { dependencies: { leaf: '*' } }],
    ['leaf', { exports: { './i18n/catalog': {} } }], ['test', { dependencies: { host: '*' }, exports: { './i18n/catalog': {} } }],
  ]);
  const graph = requiredCatalogGraph(manifests, ['host']);
  assert.deepEqual([...graph.keys()], ['host', 'leaf', 'left', 'right']);
  assert.deepEqual(graph.get('host'), ['left', 'right']);
  const source = aggregationSource(graph.get('host'));
  assert.match(source, /left\/i18n\/catalogs/); assert.doesNotMatch(source, /leaf\/|optional\/|peer\/|test\/|svelte|smrt-ui/);
  manifests.get('leaf').dependencies = { host: '*' }; assert.throws(() => requiredCatalogGraph(manifests, ['host']), /cycle/);
});
test('stable identities dedupe diamonds and reject conflicting catalogs', () => {
  const a = { packageName: 'a', messages: [{ key: 'a.key', locale: 'en', template: 'A' }] };
  const b = { packageName: 'b', messages: [{ key: 'b.key', locale: 'es', template: 'B' }] };
  assert.deepEqual(mergeCatalogInventories([b, a, structuredClone(a)]), [a, b]);
  assert.throws(() => mergeCatalogInventories([a, { ...a, messages: [{ key: 'a.key', locale: 'en', template: 'Changed' }] }]), /Conflicting/);
  assert.throws(() => mergeCatalogInventories([null]), /Invalid/);
});
test('explicit embedded stock leaves retain owners through production diamonds without runtime imports', async () => {
  const { dependencyCatalogs } = await import('./generate-application-catalogs.mjs');
  const manifests = new Map([
    ['host', { name:'host', dependencies:{left:'*',right:'*'} }],
    ['left', {name:'left',dependencies:{planner:'*'}}], ['right',{name:'right',dependencies:{planner:'*'}}],
    ['planner',{name:'planner',exports:{'./i18n/catalog':{}}}],
  ]);
  const embedded = new Map([['planner',['stock-a','stock-b']]]);
  assert.deepEqual(dependencyCatalogs(manifests.get('host'),manifests,embedded),['planner','stock-a','stock-b']);
  const source=aggregationSource([],true,false,[{name:'stockPackageCatalogs',source:'./catalog.stock.generated.js'}]);
  assert.match(source,/stockPackageCatalogs as embedded0/); assert.match(source,/\.\.\.embedded0/);
  assert.doesNotMatch(source,/stock-a\/|stock-b\/|smrt-core/);
});

test('native JavaScript inventories typecheck in strict generated consumers', async () => {
  const { mkdtempSync, writeFileSync, rmSync } = await import('node:fs');
  const { tmpdir } = await import('node:os');
  const { join } = await import('node:path');
  const { default: ts } = await import('typescript');
  const directory = mkdtempSync(join(tmpdir(), 'smrt-native-catalog-'));
  try {
    const inventory = join(directory, 'catalogs.js');
    writeFileSync(inventory, aggregationSource([], true, true));
    writeFileSync(join(directory, 'catalog.js'), `export const messageCatalog = {
      packageName: 'fixture', messages: [{ key: 'fixture.title', locale: 'en', template: 'Title' }]
    };`);
    const program = ts.createProgram([inventory], {
      allowJs: true, checkJs: true, strict: true, noEmit: true, types: [],
      target: ts.ScriptTarget.ESNext, module: ts.ModuleKind.NodeNext,
      moduleResolution: ts.ModuleResolutionKind.NodeNext,
    });
    const diagnostics = ts.getPreEmitDiagnostics(program);
    assert.deepEqual(diagnostics.map((entry) => ts.flattenDiagnosticMessageText(entry.messageText, '\n')), []);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});
