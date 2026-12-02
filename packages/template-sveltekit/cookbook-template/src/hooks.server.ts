import type {Handle} from '@sveltejs/kit';
import {host} from '$lib/server/smrt';
export const {init}=host;
export const handle:Handle=({event,resolve})=>host.handle({event,resolve:async(authorizedEvent,options)=>resolve(authorizedEvent,{...options,transformPageChunk:async(chunk)=>{const html=options?.transformPageChunk?(await options.transformPageChunk(chunk))??chunk.html:chunk.html;return html.replaceAll('%smrt.locale%',authorizedEvent.locals.i18n?.locale??'en').replaceAll('%smrt.direction%',authorizedEvent.locals.direction??'ltr');}})});
