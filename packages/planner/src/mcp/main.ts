import '@happyvertical/smrt-ui/styles/tokens.css';
import '@happyvertical/smrt-ui/themes/styles/all.css';
import '@happyvertical/smrt-ui/themes/styles/base.css';
import '@happyvertical/smrt-ui/themes/styles/fonts.css';
import { assembleApplicationCatalog } from '@happyvertical/smrt-ui/i18n/catalog-tools';
import { mount, unmount } from 'svelte';
import { loadPlannerCatalogs } from '../lib/i18n/compressed-catalogs.js';
import { resolveCatalogSnapshot } from '../lib/i18n/snapshot-data.js';
import type {
  CallKitchenTool,
  HostSession,
} from '../lib/planner/host/session.svelte.ts';
import PlannerFrame from './PlannerFrame.svelte';

declare global {
  interface Window {
    smrtKitchen: {
      callTool: CallKitchenTool;
      subscribe: (listener: (value: unknown) => void) => () => void;
    };
    smrtKitchenUnmount?: () => Promise<void>;
  }
}
let session: HostSession | undefined;
let latest: unknown;
let disposed = false;
const bridge = window.smrtKitchen;
if (!bridge) throw new Error('The Kitchen MCP Apps bridge is required.');
const unsubscribe = bridge.subscribe((value) => {
  if (disposed) return;
  if (
    !value ||
    typeof value !== 'object' ||
    !('state' in value) ||
    !('planId' in value)
  )
    return;
  latest = value;
  if (session) session.receive(value);
});
const target = document.getElementById('planner');
if (!target) throw new Error('The Kitchen Planner mount point is missing.');
let app: ReturnType<typeof mount> | undefined;
const loading = new AbortController();
const bootstrap = (async () => {
  const catalogs = await loadPlannerCatalogs({ signal: loading.signal });
  if (disposed) return;
  // The public bridge has no locale input. This iframe owns its default context.
  const snapshot = resolveCatalogSnapshot(
    assembleApplicationCatalog(catalogs),
    'en',
  );
  app = mount(PlannerFrame, {
    target,
    props: {
      snapshot,
      callTool: bridge.callTool,
      onready: (ready: HostSession) => {
        session = ready;
        if (latest) ready.receive(latest);
      },
    },
  });
})();
void bootstrap.catch((error) => {
  if (!disposed)
    setTimeout(() => {
      throw error;
    }, 0);
});
let disposing: Promise<void> | undefined;
window.smrtKitchenUnmount = () =>
  (disposing ??= (async () => {
    disposed = true;
    loading.abort();
    unsubscribe();
    latest = undefined;
    try {
      await bootstrap;
    } catch (error) {
      if (!loading.signal.aborted) throw error;
    }
    const current = app;
    app = undefined;
    try {
      if (current) await unmount(current);
    } finally {
      session = undefined;
    }
  })());
