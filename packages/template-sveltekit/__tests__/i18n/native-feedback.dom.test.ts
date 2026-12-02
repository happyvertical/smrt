import { createI18nContext } from '@happyvertical/smrt-ui/i18n';
import { mount, tick, unmount } from 'svelte';
import { expect, it, vi } from 'vitest';
import { english, spanish } from '../../template/src/lib/i18n/messages.catalog.js';
import { templateText } from '../../template/src/lib/i18n/messages.js';
import { spanishMessages } from '../../../app-shell/src/i18n/spanish.js';
import Harness from './NativeFeedbackHarness.svelte';
it('renders actual prompt, note and owner setup action feedback through EN/es/en',async()=>{
 vi.stubGlobal('matchMedia',()=>({matches:false,addEventListener(){},removeEventListener(){}}));
 const target=document.createElement('div');document.body.append(target);
 const store=createI18nContext({locale:'en',messages:english});
 const setupMessage=spanishMessages['app_shell.native.setup.setup_invalid_input'];
 const instance=mount(Harness,{target,props:{store,setupMessage}});
 try {for(const locale of ['en','es','en']){store.snapshot={locale,messages:locale==='es'?spanish:english};await tick();expect(target.querySelector('[data-feedback="prompt-saved"] [role="status"]')?.textContent).toContain(templateText(store.snapshot,'app.settings.promptSaved'));expect(target.querySelector('[data-feedback="prompt-denied"] [role="alert"]')?.textContent).toContain(templateText(store.snapshot,'app.settings.changeDenied'));expect(target.querySelector('[data-feedback="notes"] [role="alert"]')?.textContent).toContain(templateText(store.snapshot,'app.notes.titleRequired'));expect(target.querySelector('[data-feedback="setup"] [role="alert"]')?.textContent).toContain(setupMessage);expect(target.textContent).toContain('Raw {title}');expect(target.querySelector('[data-feedback="notes"] form')?.getAttribute('method')?.toLowerCase()).toBe('post');}}
 finally {await unmount(instance);target.remove();vi.unstubAllGlobals();}
});
