import {
  type ApplicationDataScope,
  createApplicationCollectionSeed,
  createApplicationData,
  createApplicationViewSeed,
  type SmrtWebRow,
} from '@happyvertical/smrt-web';
import { render } from 'svelte/server';
import type { Summary } from '../../src/web/__tests__/application-data/service.js';
import App from './App.svelte';
import { type Bootstrap, list, notes } from './view.js';

export async function renderPage(
  scope: ApplicationDataScope,
  folder: string,
  summary: { value: Summary; revision: string },
  rows: SmrtWebRow<{ title: string }>[],
  revision: string,
  preload: boolean,
) {
  const data = createApplicationData(scope);
  try {
    const initial: Bootstrap = {
      scope,
      folder,
      preload,
      summary: createApplicationViewSeed(scope, list, folder, {
        value: summary.value,
        revision: summary.revision,
      }),
      collection: createApplicationCollectionSeed(scope, notes, rows, revision),
    };
    const { body, head } = render(App, { props: { data, initial } });
    const json = JSON.stringify(initial).replaceAll('<', '\\u003c');
    return `<!doctype html><html lang="en"><head>${head}</head><body>
    <div id="app">${body}</div>
    <script type="application/json" id="bootstrap">${json}</script>
    <script type="module" src="/client.js"></script>
    </body></html>`;
  } finally {
    await data.dispose();
  }
}
