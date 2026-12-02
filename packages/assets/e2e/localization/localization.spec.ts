import { test, expect } from '@playwright/test';
test('SSR, hydration, mounted switching and Spanish RTL expansion keep live controls usable', async ({page,request})=>{
 const errors:string[]=[];page.on('pageerror',e=>errors.push(e.message));page.on('console',m=>{if(m.type()==='error')errors.push(m.text())});
 const es=await request.get('/proof?locale=es');const en=await request.get('/proof?locale=en');
 expect(await es.text()).toContain('Predeterminado (desactivado)');expect(await en.text()).toContain('Default (disabled)');expect(await en.text()).not.toContain('Predeterminado');
 await page.goto('/proof?locale=es&dir=rtl&expanded=1');await page.waitForFunction(()=> (globalThis as any).hydrated);
 expect(errors).toEqual([]);
 await expect(page.getByRole('button',{name:'Guardar todos los cambios pendientes de esta organización'})).toBeVisible();
 await page.screenshot({path:'/tmp/smrt-5813-media/spanish-rtl-debug.png',fullPage:true});
 const sizing = await page.locator('main').evaluate(el=>({width:el.clientWidth,scroll:el.scrollWidth}));
 expect(sizing.scroll).toBeLessThanOrEqual(sizing.width);
 const clippedControls = await page.locator('button,input,select').evaluateAll(elements=>elements.filter(el=>{const r=el.getBoundingClientRect();return r.width>0 && (r.left<0 || r.right>innerWidth);}).map(el=>el.tagName));
 expect(clippedControls).toEqual([]);
 await expect(page.getByRole('button',{name:'Abrir caso SUP-42: Customer record: invoice support'})).toBeVisible();
 await page.screenshot({path:'/tmp/smrt-5813-media/spanish-rtl-expansion.png',fullPage:true});
 await page.evaluate(()=>(globalThis as any).switchLocale('en'));await expect(page.getByRole('button',{name:'Open case SUP-42: Customer record: invoice support'})).toBeVisible();
 await page.setViewportSize({width:1280,height:900});await page.screenshot({path:'/tmp/smrt-5813-media/english-desktop.png',fullPage:true});
 expect(errors).toEqual([]);
});
