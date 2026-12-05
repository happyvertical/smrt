import { expect, it, vi } from 'vitest';
vi.mock('#lib/server/smrt.js',()=>({runtime:{}}));
import { settingsFailure } from '../template/src/lib/server/settings.js';
it('localizes only known prompt refusal and safe non-Error fallback, retaining legacy/default and custom diagnostics',()=>{
 const presentation={denied:'No tienes permiso.',refused:'Cambio rechazado.'};
 const denial=Object.assign(new Error('do not show'),{name:'PromptOverrideAuthorizationError'});
 expect(settingsFailure(denial,presentation)).toEqual({status:403,error:presentation.denied});
 expect(settingsFailure(denial)).toEqual({status:403,error:'You are not allowed to change this setting.'});
 for(const raw of ['You are not allowed to change this setting.','The change was refused.','{raw} app.settings.changeDenied $'])expect(settingsFailure(new Error(raw),presentation)).toEqual({status:400,error:raw});
 expect(settingsFailure(false,presentation)).toEqual({status:400,error:presentation.refused});
 expect(settingsFailure(false)).toEqual({status:400,error:'The change was refused.'});
});
