import { createApplicationData } from '@happyvertical/smrt-web';
import { hydrate, unmount } from 'svelte';
import App from './App.svelte';
import type { Bootstrap } from './view.js';

const script = document.querySelector('#bootstrap');
const target = document.querySelector('#app');
if (!script || !target)
  throw new Error('Missing bootstrap or application root');
const initial: Bootstrap = JSON.parse(script.textContent ?? '');
script.remove();
const data = createApplicationData(initial.scope, {
  live: {
    eventsUrl: '/events',
    changesUrl: '/changes',
    tables: { notes: ['notes'] },
  },
});
const app = hydrate(App, {
  target,
  props: {
    data,
    initial,
    async leave() {
      await data.dispose();
      await unmount(app);
      location.replace('/');
    },
  },
});
