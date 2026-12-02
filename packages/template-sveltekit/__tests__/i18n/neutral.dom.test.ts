import { createI18nContext } from '@happyvertical/smrt-ui/i18n';
import { mount, tick, unmount } from 'svelte';
import { expect, it, vi } from 'vitest';
import { messageCatalog as shell } from '../../../app-shell/src/i18n/catalog.js';
import { messageCatalog as workbench } from '../../../smrt-workbench/src/i18n/catalog.js';
import type { SmrtWorkbenchProject } from '../../../smrt-workbench/src/types.js';
import Harness from './NeutralHarness.svelte';
// The playground is a separate inactive surface; the real workbench/API and shell renderers mount below.
vi.mock('@happyvertical/smrt-playground/svelte',()=>({PlaygroundHost:vi.fn()}));
const project: SmrtWorkbenchProject = {
 generatedAt:'2026-12-02T00:00:00Z',
 scope:{mode:'package',packageName:'@example/host',packageManager:'pnpm',cwd:'/host',projectRoot:'/host'},
 packages:[{
  name:'@example/host',source:'workspace',scripts:{},dependencies:{},devDependencies:{},peerDependencies:{},smrtDependencies:[],sdkDependencies:[],exportKeys:[],docs:[],examples:[],migrations:[],routeModuleCount:0,routeCount:0,playgroundEntryCount:0,recommendedCommands:[],
  knowledge:{objectCount:0,relationshipCount:0,promptCount:0,mcpToolCount:0,surfaceCount:0,tags:[],risks:[],objectNames:[]},
  api:{objectNames:['HostRecord'],objects:[{name:'HostRecord',typedocPath:'/host/docs/HostRecord.html',fields:[]}],restEndpoints:[],cliCommands:[],mcpTools:[],endpointCount:0,routeFiles:[]},
 }],
};
const messages=(locale:string)=>Object.fromEntries([...shell.messages,...workbench.messages].filter(m=>m.locale===locale).map(m=>[m.key,m.template]));
it('localizes captions while preserving example URLs, draft inputs, brand names, API IDs and TypeDoc paths',async()=>{
 vi.stubGlobal('matchMedia',()=>({matches:false,addEventListener(){},removeEventListener(){}}));
 const target=document.createElement('div');document.body.append(target);
 const store=createI18nContext({locale:'en',messages:messages('en')});
 const instance=mount(Harness,{target,props:{store,project}});
 try{
  await tick();
  const input=target.querySelector<HTMLInputElement>('[data-test="access"] input[type="text"]')!;
  expect(input.placeholder).toBe('https://example.com');
  input.value='https://my-customer.example';input.dispatchEvent(new Event('input',{bubbles:true}));
  expect(target.textContent).toContain('TypeDoc: docs/HostRecord.html');
  store.snapshot={locale:'es',messages:{...messages('es'),'workbench.api.typedoc_path':'Referencia TypeDoc: {path}'}};await tick();
  expect(input.placeholder).toBe('https://example.com');
  expect(input.value).toBe('https://my-customer.example');
  expect(target.querySelector('[data-test="access"] code')?.textContent).toBe('https://example.com');
  expect(target.textContent).toContain('https://host.example');
  expect(target.textContent).toContain('Referencia TypeDoc: docs/HostRecord.html');
  expect(target.querySelector('[aria-label="SMRT"]')).not.toBeNull();
  expect(target.textContent).toContain('s-m-r-t');
  for(const id of ['rest','mcp','cli']){
   const tab=target.querySelector<HTMLButtonElement>(`[data-testid="workbench-api-tabs"] [role="tab"][id$="${id}"]`) ?? [...target.querySelectorAll<HTMLButtonElement>('[data-testid="workbench-api-tabs"] [role="tab"]')].find(button=>button.querySelector('span')?.textContent===id.toUpperCase());
   expect(tab).toBeDefined();tab!.click();await tick();
   expect(target.querySelector(`[data-testid="workbench-api-${id}"] h3`)?.textContent).toBe(id.toUpperCase()+' 0');
  }
  expect(project.packages[0].api.objects[0].typedocPath).toBe('/host/docs/HostRecord.html');
 }finally{await unmount(instance);target.remove();vi.unstubAllGlobals();}
});
