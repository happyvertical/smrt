/** No-install supplemental consumer proof; final isolated release gate remains required. */
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {createServer} from 'node:http';
import {existsSync,mkdirSync,mkdtempSync,readFileSync,rmSync,statSync,writeFileSync} from 'node:fs';
import {dirname,resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {chromium} from 'playwright-core';
import {chromeExecutable} from './chrome.mjs';

const root=resolve(dirname(fileURLToPath(import.meta.url)),'..');
const supplied=process.argv.slice(2).find(value=>value!=='--');
if(!supplied)throw new Error('usage: node scripts/test-packed-captions.mjs <planner.tgz>');
const tarball=resolve(supplied);
mkdirSync(resolve(root,'.svelte-kit'),{recursive:true});
const consumer=mkdtempSync(resolve(root,'.svelte-kit/packed-captions-'));
let server,browser;
try{
 execFileSync('tar',['-xzf',tarball,'-C',consumer]);
 const packageRoot=resolve(consumer,'package');
 writeFileSync(resolve(packageRoot,'verify-captions.mjs'),`
  import assert from 'node:assert/strict';
  import {createRequire} from 'node:module';
  import {packageCatalogs} from '@happyvertical/smrt-planner/i18n/catalogs';
  import {loadPlannerCatalogs} from '@happyvertical/smrt-planner/i18n/compressed-catalogs';
  import {assembleApplicationCatalog} from '@happyvertical/smrt-ui/i18n/catalog';
  import {appDir} from '@happyvertical/smrt-planner/app';
  const require=createRequire(import.meta.url);
  const publicPath=require.resolve('@happyvertical/smrt-planner/i18n/catalogs');
  assert(publicPath.startsWith(${JSON.stringify(packageRoot)}));
  assert(appDir.startsWith(${JSON.stringify(packageRoot)}));
  const decoded=await loadPlannerCatalogs();
  const canonical=catalogs=>catalogs.map(owner=>[owner.packageName,owner.messages.map(message=>JSON.stringify([message.key,message.locale,message.template,message.packageName])).sort()]).sort((a,b)=>a[0]<b[0]?-1:a[0]>b[0]?1:0);
  assert.equal(JSON.stringify(canonical(decoded)),JSON.stringify(canonical(packageCatalogs)));
  const catalog=assembleApplicationCatalog(packageCatalogs);
  const snapshot=(locale,overrides={})=>({locale,messages:{...Object.fromEntries(catalog.messages.filter(m=>m.locale==='en').map(m=>[m.key,m.template])),...Object.fromEntries(catalog.messages.filter(m=>m.locale===locale).map(m=>[m.key,m.template])),...overrides}});
  const es=snapshot('es'),host=snapshot('es',{'commerce.package.label':'Commerce','commerce.package.description':''});
  assert.equal(es.messages['commerce.package.label'],'Comercio');
  assert.equal(es.messages['commerce.models.Invoice.plural_label'],'Facturas');
  assert.equal(es.messages['commerce.models.InvoiceLineItem.contexts.commerce.models.Invoice.label'],'Línea');
  assert.equal(host.messages['commerce.package.label'],'Commerce');
  assert.equal(host.messages['commerce.package.description'],'');
  assert.equal(snapshot('es').messages['commerce.package.label'],'Comercio');
  assert.equal(catalog.messages.find(m=>m.key==='commerce.package.label'&&m.locale==='es').packageName,'@happyvertical/smrt-commerce');
  console.log(JSON.stringify({publicPath,uiCatalogDependency:require.resolve('@happyvertical/smrt-ui/i18n/catalog'),catalogEntries:catalog.messages.length,decodedOwners:decoded.length,decodedRows:decoded.reduce((count,owner)=>count+owner.messages.length,0),appDir}));
 `);
 execFileSync(process.execPath,[resolve(packageRoot,'verify-captions.mjs')],{cwd:packageRoot,stdio:'inherit'});
 const app=resolve(packageRoot,'app');
 const contentType=file=>file.endsWith('.html')?'text/html':file.endsWith('.js')?'text/javascript':file.endsWith('.css')?'text/css':file.endsWith('.json')?'application/json':'application/octet-stream';
 server=createServer((request,response)=>{
  const path=new URL(request.url??'/','http://localhost').pathname;
  let file=resolve(app,`.${decodeURIComponent(path)}`);
  if(!file.startsWith(`${app}/`)&&file!==app){response.writeHead(404).end();return;}
  if(existsSync(file)&&statSync(file).isDirectory())file=resolve(file,'index.html');
  if(!existsSync(file)){response.writeHead(404).end();return;}
  response.writeHead(200,{'Content-Type':contentType(file)});response.end(readFileSync(file));
 });
 await new Promise(resolveListen=>server.listen(0,'127.0.0.1',resolveListen));
 const address=server.address();assert(address&&typeof address==='object');
 browser=await chromium.launch({executablePath:chromeExecutable('test:packed-captions'),headless:true});
 const page=await browser.newPage();
 await page.goto(`http://127.0.0.1:${address.port}/packages/commerce/`,{waitUntil:'networkidle'});
 await page.locator('[data-smrt-component="PackagePage"] h1').waitFor();
 assert.equal(await page.locator('[data-smrt-component="PackagePage"] h1').textContent(),'Commerce');
 assert.equal(await page.locator('[data-smrt-component="PackagePage"] a[href*="/m/commerce/TaxCode/"]').textContent(),'Tax Code');
 assert.equal(await page.locator('[data-smrt-component="ConnectTools"] h3').filter({hasText:/^Tax Code$/}).count(),1);
 console.log(JSON.stringify({tarball,sha256:createHash('sha256').update(readFileSync(tarball)).digest('hex'),standalone:'normal packaged route uses qualified stock captions',dependencyCustody:'Existing declared workspace dependencies; no install, aliases or symlinks. Supplemental to isolated release gate.'}));
}finally{
 await browser?.close();
 if(server)await new Promise(resolveClose=>server.close(resolveClose));
 rmSync(consumer,{recursive:true,force:true});
}
