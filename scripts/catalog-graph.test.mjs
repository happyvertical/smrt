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

test('default public roots include aggregate-only owners and preserve explicitly selected roots', () => {
  const manifests = new Map([
    ['wrapper', { dependencies: { leaf: '*' }, exports: { './i18n/catalogs': './catalogs.js' } }],
    ['leaf', { exports: { './i18n/catalog': './catalog.js' } }],
    ['optional-only', { optionalDependencies: { leaf: '*' }, exports: { './i18n/catalogs': './catalogs.js' } }],
  ]);
  assert.deepEqual([...requiredCatalogGraph(manifests)], [['leaf', []], ['wrapper', ['leaf']]]);
  assert.deepEqual([...requiredCatalogGraph(manifests, ['leaf'])], [['leaf', []]]);
  assert.deepEqual([...requiredCatalogGraph(manifests, [])], []);
});

async function aggregateOnlyFixture(run) {
  const { mkdtempSync, mkdirSync, writeFileSync, symlinkSync, realpathSync, rmSync } = await import('node:fs');
  const { tmpdir } = await import('node:os');
  const { join } = await import('node:path');
  const { workspaceRoot } = await import('./message-catalogs.mjs');
  const root = mkdtempSync(join(tmpdir(), 'smrt-aggregate-owner-'));
  function write(file, content) {
    const output = join(root, file); mkdirSync(join(output, '..'), { recursive: true }); writeFileSync(output, content);
  }
  const manifests = {
    leaf: { name: 'leaf', type: 'module', exports: { './i18n/catalog': './src/i18n/catalog.js', './i18n/catalogs': './src/i18n/catalogs.js' } },
    wrapper: { name: 'wrapper', type: 'module', dependencies: { leaf: '*' }, exports: { './i18n/catalogs': './src/i18n/catalogs.js' } },
    'app-shell': { name: 'host', dependencies: { wrapper: '*' } },
  };
  for (const [directory, manifest] of Object.entries(manifests)) write(`packages/${directory}/package.json`, JSON.stringify(manifest));
  write('packages/template-sveltekit/template/package.json', JSON.stringify({ name: 'copied-host', dependencies: { wrapper: '*' } }));
  write('packages/leaf/src/i18n/catalog.js', `export const messageCatalog = { packageName: 'leaf', messages: [{key:'leaf.title',locale:'en',template:'Leaf'}] };`);
  write('packages/leaf/src/i18n/catalogs.js', `import {messageCatalog} from './catalog.js'; export const packageCatalogs = [messageCatalog];`);
  write('packages/wrapper/src/i18n/catalogs.js', 'export const packageCatalogs = [];');
  mkdirSync(join(root, 'packages/wrapper/node_modules'), { recursive: true });
  symlinkSync(join(root, 'packages/leaf'), join(root, 'packages/wrapper/node_modules/leaf'), 'dir');
  mkdirSync(join(root, 'node_modules/.bin'), { recursive: true });
  symlinkSync(realpathSync(join(workspaceRoot, 'node_modules/.bin/biome')), join(root, 'node_modules/.bin/biome'));
  try { await run(root); } finally { rmSync(root, { recursive: true, force: true }); }
}

test('application producer retains required catalogs through a public aggregate-only intermediary', async () => {
  const { readFileSync } = await import('node:fs');
  const { join } = await import('node:path');
  const { generateApplicationCatalogs } = await import('./generate-application-catalogs.mjs');
  const { checkAggregatedCatalogs } = await import('./check-message-catalogs.mjs');
  await aggregateOnlyFixture(async root => {
    generateApplicationCatalogs(false, root);
    for (const file of ['packages/app-shell/src/i18n/packages.generated.ts', 'packages/template-sveltekit/template/src/lib/i18n/packages.generated.ts']) {
      assert.match(readFileSync(join(root, file), 'utf8'), /wrapper\/i18n\/catalogs/);
    }
    assert.match(readFileSync(join(root, 'packages/wrapper/src/i18n/catalogs.js'), 'utf8'), /leaf\/i18n\/catalogs/);
    generateApplicationCatalogs(true, root);
    assert.equal(await checkAggregatedCatalogs(root), 2);
  });
});

test('shared aggregate checker rejects a missing required catalog in an aggregate-only intermediary', async () => {
  const { checkAggregatedCatalogs } = await import('./check-message-catalogs.mjs');
  await aggregateOnlyFixture(async root => {
    await assert.rejects(checkAggregatedCatalogs(root), /wrapper: aggregate does not exactly close required production catalog dependencies/);
  });
});


for (const application of ['packages/app-shell/package.json', 'packages/template-sveltekit/template/package.json'])
test(`${application} production roots refuse an undeclared intermediary instead of silently dropping it`, async () => {
  const { writeFileSync } = await import('node:fs');
  const { join } = await import('node:path');
  const { generateApplicationCatalogs } = await import('./generate-application-catalogs.mjs');
  const { checkAggregatedCatalogs } = await import('./check-message-catalogs.mjs');
  await aggregateOnlyFixture(async root => {
    writeFileSync(join(root, 'packages/wrapper/package.json'), JSON.stringify({name:'wrapper',type:'module',dependencies:{leaf:'*'}}));
    for (const file of ['packages/app-shell/package.json', 'packages/template-sveltekit/template/package.json']) writeFileSync(join(root, file), JSON.stringify({name:'host'}));
    writeFileSync(join(root, application), JSON.stringify({name:'host',dependencies:{wrapper:'*'}}));
    assert.throws(() => generateApplicationCatalogs(false, root), /wrapper: declare the pure \.\/i18n\/catalogs public export/);
    await assert.rejects(checkAggregatedCatalogs(root), /wrapper: missing public aggregate catalog/);
  });
});

test('overlapping optional declarations override required catalog edges without changing explicit roots', async () => {
  const { dependencyCatalogs } = await import('./generate-application-catalogs.mjs');
  const manifests = new Map([
    ['host', { name:'host', dependencies:{required:'*',optional:'*'}, optionalDependencies:{optional:'*'}, exports:{'./i18n/catalog':{}} }],
    ['required', {name:'required',exports:{'./i18n/catalog':{}}}],
    ['optional', {name:'optional',exports:{'./i18n/catalog':{}},dependencies:{host:'*'}}],
  ]);
  assert.deepEqual([...requiredCatalogGraph(manifests,['host'])], [['host',['required']],['required',[]]]);
  assert.deepEqual(dependencyCatalogs(manifests.get('host'),manifests), ['required']);
  assert.deepEqual([...requiredCatalogGraph(new Map([['optional',manifests.get('optional')]]),['optional'])], [['optional',[]]]);
});

for (const installed of [false,true])
test(`application aggregate excludes optional overlap when its install is ${installed?'present':'missing'}`, async () => {
  const {readFileSync,writeFileSync,rmSync} = await import('node:fs');
  const {join} = await import('node:path');
  const {generateApplicationCatalogs} = await import('./generate-application-catalogs.mjs');
  const {checkAggregatedCatalogs} = await import('./check-message-catalogs.mjs');
  await aggregateOnlyFixture(async root => {
    writeFileSync(join(root,'packages/wrapper/package.json'),JSON.stringify({name:'wrapper',type:'module',dependencies:{leaf:'*'},optionalDependencies:{leaf:'*'},exports:{'./i18n/catalogs':'./src/i18n/catalogs.js'}}));
    if(!installed) rmSync(join(root,'packages/wrapper/node_modules/leaf'));
    generateApplicationCatalogs(false,root);
    for(const file of ['packages/app-shell/src/i18n/packages.generated.ts','packages/template-sveltekit/template/src/lib/i18n/packages.generated.ts']) assert.doesNotMatch(readFileSync(join(root,file),'utf8'),/wrapper\/i18n\/catalogs/);
    assert.equal(await checkAggregatedCatalogs(root),1);
    generateApplicationCatalogs(true,root);
  });
});

test('ordinary required catalog imports still fail when their install is missing', async () => {
  const {readFileSync,rmSync} = await import('node:fs');
  const {join} = await import('node:path');
  const {generateApplicationCatalogs} = await import('./generate-application-catalogs.mjs');
  const {checkAggregatedCatalogs} = await import('./check-message-catalogs.mjs');
  await aggregateOnlyFixture(async root => {
    rmSync(join(root,'packages/wrapper/node_modules/leaf'));
    generateApplicationCatalogs(false,root);
    assert.match(readFileSync(join(root,'packages/wrapper/src/i18n/catalogs.js'),'utf8'),/leaf\/i18n\/catalogs/);
    await assert.rejects(checkAggregatedCatalogs(root),error=>error.code==='ERR_MODULE_NOT_FOUND');
  });
});

for(const application of ['packages/app-shell/package.json','packages/template-sveltekit/template/package.json'])
test(`${application} does not auto-adopt a directly overlapping optional catalog`, async () => {
  const {readFileSync,writeFileSync} = await import('node:fs');
  const {join} = await import('node:path');
  const {applicationCatalogTargets,generateApplicationCatalogs} = await import('./generate-application-catalogs.mjs');
  await aggregateOnlyFixture(async root => {
    writeFileSync(join(root,application),JSON.stringify({name:'host',dependencies:{leaf:'*'},optionalDependencies:{leaf:'*'}}));
    generateApplicationCatalogs(false,root);
    const output=applicationCatalogTargets.find(([file])=>file===application)[1];
    assert.doesNotMatch(readFileSync(join(root,output),'utf8'),/leaf\/i18n\/catalogs/);
  });
});
