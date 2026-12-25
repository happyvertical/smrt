import { svelte } from '@sveltejs/vite-plugin-svelte';
import { defineConfig } from 'vite';
import { smrtVitestPlugin } from '../../../vitest/src/index.ts';
export default defineConfig({
 plugins: [svelte(), smrtVitestPlugin({verbose:false}), {
  name:'localized-ssr-harness', configureServer(server) {
   server.middlewares.use(async(req,res,next)=>{
    if(!req.url?.startsWith('/proof')) return next();
    try { const url=new URL(req.url,'http://localhost'); const {page}=await server.ssrLoadModule('/e2e/localization/ssr.ts'); res.setHeader('Content-Type','text/html; charset=utf-8'); res.end(page({locale:url.searchParams.get('locale')==='es'?'es':'en',direction:url.searchParams.get('dir')==='rtl'?'rtl':'ltr',expanded:url.searchParams.get('expanded')==='1'})); } catch(error) { next(error as Error); }
   });
  }
 }], server: {fs:{allow:['../..']}} , ssr:{noExternal:['@happyvertical/smrt-ui']},
 // Found late on a cold cache, a second optimize pass loads two Svelte runtimes.
 optimizeDeps:{exclude:['svelte','@happyvertical/smrt-ui']},
});
