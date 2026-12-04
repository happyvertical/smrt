#!/usr/bin/env node
/** Actual Planner screen fields are a distinct surface from registry Settings fields. */
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { workspaceRoot } from './message-catalogs.mjs';
const root = workspaceRoot, read = file => JSON.parse(readFileSync(path.join(root,file),'utf8'));
const load = file => import(pathToFileURL(path.join(root,file)).href);
const {catalog,hasScreen} = await load('packages/planner/dist/catalog/index.js');
const {presentFieldLabel,presentFieldDescription} = await load('packages/planner/dist/i18n/fields.js');
const {fieldLabelMessageKey,fieldDescriptionMessageKey} = await load('packages/core/dist/ui-metadata.js');
const {packageCatalogs} = await load('packages/planner/dist/i18n/catalogs.js');
const dictionaries = new Map(['en','es'].map(locale => [locale,new Map()]));
for(const owner of packageCatalogs)for(const message of owner.messages){const dictionary=dictionaries.get(message.locale);if(!dictionary)continue;assert.ok(!dictionary.has(message.key)||dictionary.get(message.key)===message.template,`Conflicting ${message.locale} ${message.key}`);dictionary.set(message.key,message.template)}
const source=read('scripts/interface-field-localization.json').fields;
const inherited=read('scripts/interface-live-field-localization.json').fields;
const supplemental=read('scripts/interface-planner-field-localization.json').fields;
const all=new Set([...source,...inherited,...supplemental].map(row=>`${row.objectRef}.${row.field}`));
const expected=new Set(supplemental.map(row=>`${row.objectRef}.${row.field}`));
const seen=new Set(),evidence=[];let help=0;
for(const pkg of catalog.packages)for(const model of pkg.models.filter(hasScreen))for(const field of model.fields.filter(field=>!field.system)){
  const identity=`${model.id}.${field.name}`;
  assert.ok(all.has(identity),`Actual generated Planner field is absent from reviewed source/registry/Planner union: ${identity}`);
  if(!expected.has(identity))continue;
  seen.add(identity);
  const labelKey=field.labelKey===undefined?fieldLabelMessageKey(model.id,field.name):field.labelKey;
  const helpKey=field.descriptionKey===undefined&&field.descriptionSource==='code'?fieldDescriptionMessageKey(model.id,field.name):field.descriptionKey;
  const english=dictionaries.get('en'),spanish=dictionaries.get('es');
  const translator={t:key=>spanish.get(key)??key,hasMessage:key=>spanish.has(key)};
  assert.ok(typeof labelKey==='string'&&spanish.has(labelKey),`${identity}: missing exact owning Spanish label`);
  assert.equal(presentFieldLabel(field,model.id,translator),spanish.get(labelKey),`${identity}: actual current Planner label projection`);
  if(field.description){assert.ok(typeof helpKey==='string'&&spanish.has(helpKey),`${identity}: missing code help`);assert.equal(english.get(helpKey),field.description,`${identity}: original help must match the chosen canonical key`);assert.equal(presentFieldDescription(field,model.id,translator),spanish.get(helpKey));help++}
  const literal=presentFieldLabel(field,model.id,{t:key=>english.get(key)??key,hasMessage:key=>english.has(key)});
  assert.equal(presentFieldLabel({...field,labelKey:'unknown.caption'},model.id,translator),presentFieldLabel(field,model.id,{t:key=>key,hasMessage:()=>false}),`${identity}: unknown metadata keeps the native source fallback`);
  evidence.push({objectRef:model.id,field:field.name,labelKey,helpKey:field.description?helpKey:null,englishLabel:literal});
}
assert.deepEqual([...seen].sort(),[...expected].sort(),'Actual Planner supplemental field eligibility changed; review the exact producer predicates');
const file='scripts/interface-planner-field-projection.json';
const result={schemaVersion:1,fields:evidence.length,help,evidence};
if(process.argv.includes('--write-scope'))writeFileSync(path.join(root,file),JSON.stringify(result,null,2)+'\n');
else assert.deepEqual(result,read(file),'Actual Planner field projection changed');
const at=process.argv.indexOf('--evidence');if(at!==-1){const files=['packages/planner/dist/catalog/index.js','packages/planner/dist/catalog/catalog.json','packages/planner/dist/i18n/fields.js','packages/planner/dist/i18n/catalogs.js','packages/planner/src/lib/i18n/fields.ts'];writeFileSync(process.argv[at+1],JSON.stringify({head:execFileSync('git',['rev-parse','HEAD'],{encoding:'utf8'}).trim(),dirtyPaths:execFileSync('git',['status','--porcelain=v1'],{encoding:'utf8'}).split('\n').filter(Boolean),sourceAndPublicHashes:Object.fromEntries(files.map(file=>[file,createHash('sha256').update(readFileSync(path.join(root,file))).digest('hex')])),result},null,2)+'\n')}
console.log(`Planner supplemental field captions: ${evidence.length} actual source fields; ${help} exact sourced help values; all generated fields traced into the reviewed union`);
