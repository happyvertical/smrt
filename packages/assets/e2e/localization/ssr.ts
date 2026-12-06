import { render } from 'svelte/server';
import Surface from './Surface.svelte';
export function page(props: {locale: string; direction: string; expanded: boolean}) {
 const { body, head } = render(Surface, { props });
 const escaped = JSON.stringify(props).replaceAll('&','&amp;').replaceAll("'",'&#39;').replaceAll('<','&lt;');
 return `<!doctype html><html lang="${props.locale}" dir="${props.direction}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">${head}</head><body><div id="app" data-props='${escaped}'>${body}</div><script type="module" src="/e2e/localization/client.ts"></script></body></html>`;
}
