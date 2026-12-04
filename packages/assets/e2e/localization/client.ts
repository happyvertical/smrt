import { hydrate, flushSync } from 'svelte';
import Surface from './Surface.svelte';
const target = document.querySelector('#app')!;
const props = JSON.parse(target.getAttribute('data-props')!);
const component = hydrate(Surface, { target, props });
flushSync();
(globalThis as any).switchLocale = (next: string) => component.switchLocale(next);
(globalThis as any).hydrated = true;
