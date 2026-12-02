import '../../../../../smrt-ui/src/styles/tokens.css';
import '../../../../../smrt-ui/src/themes/styles/base.css';
import '../../../../../smrt-ui/src/themes/styles/smrt.css';
import { hydrate } from 'svelte';
import Preview from './LocalizationPreview.svelte';

const preview = hydrate(Preview, { target: document.querySelector('#app')! });
Object.assign(window, { preview, ready: true });
