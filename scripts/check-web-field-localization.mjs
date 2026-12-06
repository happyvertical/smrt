#!/usr/bin/env node
/** Public generation snapshot -> Vite web module -> stock screen captions. */
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {mkdtempSync,readFileSync,readdirSync,rmSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {pathToFileURL} from 'node:url';
import {createServer} from 'vite';
import {workspaceRoot as root} from './message-catalogs.mjs';
const load=file=>import(pathToFileURL(path.join(root,file)).href);
const read=file=>JSON.parse(readFileSync(path.join(root,file),'utf8'));
const {serializeSmrtGenerationSnapshot,sha256SmrtGenerationSnapshot,smrtPlugin}=await load('packages/core/dist/vite-plugin.js');
const {smrtConsumer}=await load('packages/core/dist/consumer-plugin.js');
const {deriveScreenFields}=await load('packages/smrt-svelte/dist/components/screens/fields.js');
const {packageCatalogs}=await load('packages/planner/dist/i18n/catalogs.js');
const dictionaries=new Map(['en','es'].map(locale=>[locale,new Map()]));
for(const catalog of packageCatalogs)for(const message of catalog.messages){const dictionary=dictionaries.get(message.locale);if(!dictionary)continue;assert.ok(!dictionary.has(message.key)||dictionary.get(message.key)===message.template,`Conflicting caption ${message.key}`);dictionary.set(message.key,message.template);}
const expected=read('scripts/interface-screen-field-localization.json').fields;
const manifests=new Map(); const packageRoots=new Map(); const hashes={};
for(const directory of readdirSync(path.join(root,'packages')).sort()){
 const file=`packages/${directory}/package.json`;let pkg;try{pkg=read(file)}catch{continue}
 packageRoots.set(pkg.name,path.join(root,'packages',directory));
 const manifestPath=pkg.exports?.['./manifest.json'];if(typeof manifestPath!=='string'||pkg.private)continue;
 const manifestFile=path.posix.join('packages',directory,manifestPath);const manifest=read(manifestFile);
 hashes[manifestFile]=createHash('sha256').update(readFileSync(path.join(root,manifestFile))).digest('hex');
 manifests.set(directory,manifest);
}
const temp=mkdtempSync(path.join(tmpdir(),'smrt-public-web-caption-'));let server;const evidence=[];const synthetic=[];
try{
 for(const directory of [...new Set([...expected.map(row=>row.package),'commerce','inventory'])]){
 const manifest=structuredClone(manifests.get(directory));assert.ok(manifest,`Missing manifest ${directory}`);
 for(const object of Object.values(manifest.objects??{}))if(object.filePath&&!path.isAbsolute(object.filePath))object.filePath=path.resolve(packageRoots.get(object.packageName)??path.join(root,'packages',directory),object.filePath);
 const provenance='public-built-stock-caption-proof';const contents=serializeSmrtGenerationSnapshot(manifest,provenance,{sourceRoot:root});
 const snapshotPath=path.join(temp,'snapshot.json');writeFileSync(snapshotPath,contents);writeFileSync(path.join(temp,'package.json'),JSON.stringify({name:manifest.packageName,version:'0.0.0',type:'module'}));
 server=await createServer({root:temp,configFile:false,logLevel:'error',appType:'custom',plugins:[smrtConsumer({projectRoot:temp,generationSnapshot:{path:snapshotPath,sha256:sha256SmrtGenerationSnapshot(contents),provenance,sourceRoot:root}}),smrtPlugin({projectRoot:temp,generationSnapshot:{path:snapshotPath,sha256:sha256SmrtGenerationSnapshot(contents),provenance,sourceRoot:root},generateTypes:false,watch:false,hmr:false,knowledge:false,mode:'server'})],server:{middlewareMode:true}});
 const {collectionDefinitions}=await server.ssrLoadModule('@happyvertical/smrt-virt-web');
 const definitions=new Map(Object.values(collectionDefinitions).map(definition=>[definition.objectRef,definition]));
 for(const row of expected.filter(row=>row.package===directory)){
  const definition=definitions.get(row.objectRef);assert.ok(definition,`Missing actual public web collection ${row.objectRef}`);
  const bytes=JSON.stringify(definition);const options=locale=>({mode:'view',translate:key=>dictionaries.get(locale).get(key)??key,hasMessage:key=>dictionaries.get(locale).has(key)});
  const english=deriveScreenFields(definition,undefined,options('en')).find(field=>field.name===row.field);
  const spanish=deriveScreenFields(definition,undefined,options('es')).find(field=>field.name===row.field);
  assert.ok(english&&spanish,`Missing actual generated field ${row.objectRef}.${row.field}`);
  assert.ok(dictionaries.get('es').has(row.labelKey),`Missing known Spanish ${row.labelKey}`);
  assert.equal(spanish.label,dictionaries.get('es').get(row.labelKey),`${row.objectRef}.${row.field}: actual view label`);
  if(row.descriptionKey&&spanish.help!==null)assert.equal(spanish.help,dictionaries.get('es').get(row.descriptionKey),`${row.objectRef}.${row.field}: actual help`);
  if(row.descriptionKey&&spanish.help===null)assert.ok(['createdAt','created_at','updatedAt','updated_at'].includes(row.field),`${row.objectRef}.${row.field}: unexplained omitted help`);
  assert.equal(deriveScreenFields(definition,undefined,options('en')).find(field=>field.name===row.field)?.label,english.label,'Locale return preserves original caption');
  const literalDefinition={...definition,fields:{...definition.fields,[row.field]:{...definition.fields[row.field],label:english.label}}};
  assert.equal(deriveScreenFields(literalDefinition,undefined,options('es')).find(field=>field.name===row.field)?.label,english.label,`${row.objectRef}.${row.field}: same-looking explicit host label stays literal`);
  const unknownDefinition={...definition,fields:{...definition.fields,[row.field]:{...definition.fields[row.field],labelKey:'unknown.caption'}}};
  const absentOptions={mode:'view',translate:key=>key,hasMessage:()=>false};
  assert.equal(deriveScreenFields(unknownDefinition,undefined,options('es')).find(field=>field.name===row.field)?.label,deriveScreenFields(unknownDefinition,undefined,absentOptions).find(field=>field.name===row.field)?.label,`${row.objectRef}.${row.field}: unknown hint keeps native fallback`);
  assert.equal(JSON.stringify(definition),bytes,'Projection must preserve public definitions');
  evidence.push({objectRef:row.objectRef,field:row.field,labelKey:row.labelKey,english:english.label,spanish:spanish.label});
 }
 for(const id of ['@happyvertical/smrt-commerce:Customer','@happyvertical/smrt-inventory:StockLevel','@happyvertical/smrt-inventory:StockMovement']){
  const definition=definitions.get(id);if(!definition)continue;
  const name=definition.displayLabelField;assert.ok(name&&definition.displayLabelProjection,`${id}: actual synthetic display-label origin`);
  const bytes=JSON.stringify(definition);
  const project=locale=>deriveScreenFields(definition,undefined,{mode:'view',translate:key=>dictionaries.get(locale).get(key)??key,hasMessage:key=>dictionaries.get(locale).has(key)}).find(field=>field.name===name);
  assert.equal(project('en')?.label,dictionaries.get('en').get('ui.screens.name'),`${id}: synthetic English Name`);
  assert.equal(project('es')?.label,dictionaries.get('es').get('ui.screens.name'),`${id}: synthetic Spanish Nombre`);
  assert.equal(JSON.stringify(definition),bytes);
  synthetic.push({objectRef:id,field:name,labelKey:'ui.screens.name'});
 }
 await server.close();server=undefined;
 }
 assert.equal(synthetic.length,3,'Exact synthetic Name fixture set');
 const result={schemaVersion:1,fields:evidence.length,evidence,synthetic};const output='scripts/interface-web-field-projection.json';
 if(process.argv.includes('--write-scope'))writeFileSync(path.join(root,output),JSON.stringify(result,null,2)+'\n');else assert.deepEqual(result,read(output),'Public web caption selection changed');
 const at=process.argv.indexOf('--evidence');if(at!==-1)writeFileSync(process.argv[at+1],JSON.stringify({head:execFileSync('git',['rev-parse','HEAD'],{encoding:'utf8'}).trim(),dirtyPaths:execFileSync('git',['status','--porcelain=v1'],{encoding:'utf8'}).split('\n').filter(Boolean),publicManifestHashes:hashes,result},null,2)+'\n');
 console.log(`Public generated-web captions: ${evidence.length} actual field projections passed`);
}finally{await server?.close();rmSync(temp,{recursive:true,force:true});}
