import { hydrate, mount } from 'svelte';
import Localization from './Localization.svelte';
const target = document.getElementById('app')!;
if (target.dataset.ssr === 'true') hydrate(Localization, {target});
else mount(Localization, {target});
