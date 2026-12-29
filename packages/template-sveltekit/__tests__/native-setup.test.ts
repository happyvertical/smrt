import { beforeEach, expect, it, vi } from 'vitest';
import { LocalRuntimeError } from '@happyvertical/smrt-app-runtime';
import { createOwnerSetupPage, DEFAULT_OWNER_SETUP_MESSAGES } from '@happyvertical/smrt-app-runtime/sveltekit';
import { english, spanish } from '../template/src/lib/i18n/messages.catalog.js';
const fakes=vi.hoisted(()=>({profile:'local',claim:vi.fn(),bootstrap:vi.fn(),status:'ready',resolved:vi.fn()}));
vi.mock('#lib/server/commerce.js',()=>({bootstrapCommerceTenant:fakes.bootstrap}));
vi.mock('#lib/server/smrt.js',()=>({runtime:{resolvedRuntime:async()=>{fakes.resolved();return{profile:fakes.profile};},localRuntime:async()=>({db:'same-verified-db',claimOwner:fakes.claim,diagnostics:async()=>({bootstrap:{status:fakes.status}})}),sessionCookie:{name:'sid',path:'/',sameSite:'lax',maxAgeSeconds:600},classOptions:()=>({})}}));
vi.mock('#lib/server/languages.js',()=>({languagePreferences:async()=>({getPreferences:async()=>({defaultLocale:'en',enabledLocales:['en','es']})})}));
vi.mock('@happyvertical/smrt-svelte/i18n/server',()=>({buildI18nSnapshot:async({locale}:{locale:string})=>({locale,messages:locale==='es'?spanish:english})}));
import { actions, load } from '../template/src/routes/setup/+page.server.js';
import { runtime } from '../template/src/lib/server/smrt.js';
function event(locale='en',valid=true){const url=new URL('http://127.0.0.1/setup?token=synthetic-invalid');return{url,request:new Request(url,{method:'POST',headers:{'accept-language':locale},body:new URLSearchParams({token:'synthetic-invalid',name:valid?'Raw {name}':'',email:'synthetic@example.test'})}),locals:{},cookies:{get:()=>undefined,set:vi.fn()},getClientAddress:()=> '127.0.0.1'};}
beforeEach(()=>{vi.clearAllMocks();fakes.profile='local';fakes.status='ready';fakes.claim.mockResolvedValue({sessionId:'synthetic-row-id',sessionToken:'synthetic-session',tenantId:'tenant',userId:'user'});fakes.bootstrap.mockResolvedValue(undefined);});
it.each(['en','es','en'])('keeps native setup400/409 codes and localizes only app-owned captions %s',async locale=>{
 const catalog=locale==='es'?spanish:english;
 expect(await actions.default(event(locale,false) as never)).toMatchObject({status:400,data:{code:'setup_invalid_input',message:catalog['app.setup.setup_invalid_input']}});expect(fakes.claim).not.toHaveBeenCalled();
 fakes.claim.mockRejectedValueOnce(new Error('Name, email, and a valid setup token are required. {raw}'));
 expect(await actions.default(event(locale) as never)).toMatchObject({status:400,data:{code:'setup_invalid',message:catalog['app.setup.setup_invalid']}});
 fakes.claim.mockRejectedValueOnce(new LocalRuntimeError('owner_tenant_conflict','private raw conflict'));
 expect(await actions.default(event(locale) as never)).toMatchObject({status:409,data:{code:'setup_conflict',message:catalog['app.setup.setup_conflict']}});
 fakes.profile='cloud';expect(await actions.default(event(locale) as never)).toMatchObject({status:404,data:{code:'setup_disabled',message:catalog['app.setup.setup_disabled']}});
 fakes.profile='local';const remote=event(locale);remote.getClientAddress=()=> '192.0.2.1';expect(await actions.default(remote as never)).toMatchObject({status:403,data:{code:'setup_unavailable',message:catalog['app.setup.setup_unavailable']}});
});
it('preserves SDK defaults, stock initialization/link states, signed-in redirect, successful claim inputs/cookie/commerce hook',async()=>{
 expect(await createOwnerSetupPage(runtime).actions.default(event('es',false) as never)).toMatchObject({status:400,data:{message:DEFAULT_OWNER_SETUP_MESSAGES.setup_invalid_input}});
 expect(await load(event('es') as never)).toMatchObject({available:true,link:'ready'});fakes.status='claimed';expect(await load(event('es') as never)).toMatchObject({available:false,link:'unavailable'});fakes.status='expired';expect(await load(event('es') as never)).toMatchObject({available:true,link:'expired'});fakes.status='ready';const signed={...event(),locals:{user:{id:'verified'}}};await expect(load(signed as never)).rejects.toMatchObject({status:303,location:'/'});
 const e=event('es');await expect(actions.default(e as never)).rejects.toMatchObject({status:303,location:'/'});expect(fakes.claim).toHaveBeenCalledWith(expect.objectContaining({token:'synthetic-invalid',name:'Raw {name}',email:'synthetic@example.test'}));expect(e.cookies.set).toHaveBeenCalledWith('sid','synthetic-session',expect.objectContaining({httpOnly:true,path:'/'}));expect(fakes.bootstrap).toHaveBeenCalledWith('same-verified-db','tenant');
});
