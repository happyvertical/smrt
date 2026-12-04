import type { AssistantWorkflowRun } from '@happyvertical/smrt-chat/svelte';
import type { WorkflowRunState } from '@happyvertical/smrt-workflows';
import { describe, expect, it } from 'vitest';
import { presentCookbookWorkflowRun } from '../host/workflow-runs.js';
import { messageCatalog } from '../src/i18n/catalog.js';
import { english, spanish } from '../template/src/lib/i18n/messages.catalog.js';

const state = (overrides: Partial<WorkflowRunState> = {}): WorkflowRunState => ({
 id:'run-1',ownerId:'owner-1',tenantId:null,definitionKey:'cookbook-host.change',definitionVersion:'v1',
 status:'running',stopReason:null,stoppedByRunId:null,stopDetail:null,retryOfRunId:null,budget:{},revision:1,
 step:{index:1,count:4,name:'Private model step'},phase:'call',input:{threadId:'thread-1',content:'Private user request',execution:{engine:'api',tier:'best',previewBeforeApply:true},permissions:[],fixedSteps:false,schema:{},schemaPin:'pin-1'},inputRef:null,
 outputs:[{note:'Private checkpoint note',error:'Private provider error'}],pending:{error:'Private pending error'},
 totals:{tokens:0,calls:0,costUsed:0,stepsUsed:0,inclusiveTokens:0,inclusiveCalls:0,inclusiveCost:0},...overrides,
});
const defaults = new Map(messageCatalog.messages.filter(m=>m.locale==='en').map(m=>[m.key,m.template]));
const translations = new Map(messageCatalog.messages.filter(m=>m.locale==='es').map(m=>[m.key,m.template]));
const cases = [
 ['running','call',false,'running','I’m working through your request.','running'],
 ['running','check',false,'checking','I’m checking the proposed changes.','checking'],
 ['waiting-approval','check',false,'waiting-approval','Your changes are ready for your review.','waiting_approval'],
 ['stopped','call',false,'stopped','This work is paused.','stopped'],
 ['cancelled','call',false,'stopped','This work is paused.','stopped'],
 ['failed','call',false,'failed','I couldn’t finish this request. Please try again.','failed'],
 ['failed','call',true,'failed','No changes were made. I need a little more information.','needs_information'],
 ['done','call',false,'done','This work is complete.','done'],
] as const;
describe('public cookbook workflow presentation hints',()=>{
 it.each(cases)('preserves %s/%s canonical progress and adds an exact reviewed note hint',(status,phase,needsInformation,publicStatus,note,suffix)=>{
  const original=state({status,phase});const before=structuredClone(original);
  // The real public shared transport type must accept the producer; no mirror contract or cast.
  const progress:AssistantWorkflowRun=presentCookbookWorkflowRun(original,needsInformation);
  expect(progress).toEqual({runId:'run-1',status:publicStatus,step:{index:1,count:1,name:'Planning your changes',nameKey:'template_sveltekit.workflow.step.plan'},note,noteKey:'template_sveltekit.workflow.note.'+suffix});
  expect(defaults.get(progress.noteKey!)).toBe(note);
  expect(translations.get(progress.noteKey!)).toBeTruthy();
  expect(english[progress.noteKey! as keyof typeof english]).toBe(note);
  expect(spanish[progress.noteKey! as keyof typeof spanish]).toBe(translations.get(progress.noteKey!));
  expect(original).toEqual(before);
  expect(JSON.stringify(progress)).not.toMatch(/Private|pin-1|provider|checkpoint|pending/);
 });
 it('uses the canonical checking name and preserves adaptive/fixed counts independently of private/custom input names',()=>{
  const original=state({step:{index:2,count:4,name:'Custom untranslated secret'},input:{...state().input as object,fixedSteps:true}});
  const progress=presentCookbookWorkflowRun(original);
  expect(progress.step).toEqual({index:2,count:4,name:'Checking the proposed changes',nameKey:'template_sveltekit.workflow.step.check'});
  expect(defaults.get(progress.step.nameKey!)).toBe(progress.step.name);
  expect(english[progress.step.nameKey! as keyof typeof english]).toBe(progress.step.name);
  expect(spanish[progress.step.nameKey! as keyof typeof spanish]).toBe(translations.get(progress.step.nameKey!));
  expect(original.step.name).toBe('Custom untranslated secret');
 });
 it('keeps raw copied snapshots and SDK catalogs in exact key/placeholder parity for every hint',()=>{
  const placeholders=(text:string)=>[...text.matchAll(/\{([^{}]+)\}/g)].map(m=>m[1]).sort();
  expect(Object.keys(spanish).sort()).toEqual(Object.keys(english).sort());
  const keys=[...defaults.keys()].filter(key=>key.startsWith('template_sveltekit.workflow.'));
  expect(keys).toHaveLength(9);
  for(const key of keys){
   expect(english[key as keyof typeof english]).toBe(defaults.get(key));
   expect(spanish[key as keyof typeof spanish]).toBe(translations.get(key));
   expect(placeholders(translations.get(key)!)).toEqual(placeholders(defaults.get(key)!));
  }
 });
});
