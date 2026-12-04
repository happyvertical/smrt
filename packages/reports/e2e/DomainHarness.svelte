<script lang="ts">
import { createI18nContext, setI18nContext } from '@happyvertical/smrt-ui/i18n';
import Intake from '../../ingestion/src/svelte/__tests__/locale-harness.svelte';
import Manufacturing from '../../manufacturing/src/svelte/__tests__/locale-harness.svelte';
import HumanResources from '../../human-resources/src/svelte/components/__tests__/locale-harness.svelte';
import PlaygroundHost from '../../smrt-playground/src/svelte/PlaygroundHost.svelte';
import { messageCatalog as playground } from '../../smrt-playground/src/i18n/catalog.js';
import Reports from '../../reports/src/svelte/__tests__/locale-harness.svelte';
import { messageCatalog as intake } from '../../ingestion/src/i18n/catalog.js';
import { messageCatalog as manufacturing } from '../../manufacturing/src/i18n/catalog.js';
import { messageCatalog as hr } from '../../human-resources/src/i18n/catalog.js';
import { messageCatalog as reports } from '../../reports/src/i18n/catalog.js';
let { locale = 'es' }: { locale?: string } = $props();
const messages = [...intake.messages, ...manufacturing.messages, ...hr.messages, ...reports.messages, ...playground.messages];
function snapshot(next: string) { return { locale: next, messages: Object.fromEntries(messages.filter((entry) => entry.locale === (next === 'ar' ? 'es' : next)).map((entry) => [entry.key, entry.template])) }; }
const store = createI18nContext(snapshot(locale));
setI18nContext(store);
const host = { list: async () => ({ items: [] }), upload: async () => ({ itemId: 'new' }), load: async () => { throw new Error('fixture load is not enabled'); }, preview: async () => { throw new Error('fixture preview is not enabled'); }, decide: async () => {}, apply: async () => {}, candidates: async () => [], assign: async () => {}, split: async () => {}, feedback: async () => {} };
</script>
<svelte:head><title>Domain locale verification</title></svelte:head>
<div lang={store.locale} dir={store.locale === 'ar' ? 'rtl' : 'ltr'}>
  <nav aria-label="Verification controls">
    <button onclick={() => store.snapshot = snapshot('en')}>English</button>
    <button onclick={() => store.snapshot = snapshot('es')}>Español</button>
    <button onclick={() => store.snapshot = snapshot('ar')}>RTL</button>
  </nav>
  <section aria-label="Ingestion"><Intake {store} {host} /></section>
  <section aria-label="Manufacturing"><Manufacturing {store} oncomplete={() => false} /></section>
  <section aria-label="Human resources"><HumanResources {store} onsubmit={() => {}} /></section>
  <section aria-label="Reports"><Reports {store} /></section>
  <section aria-label="Playground"><PlaygroundHost title="Host supplied title" subtitle="Host supplied subtitle" modules={[{ packageName: 'fixture', displayName: 'Host supplied module', entries: [{ id: 'missing', title: 'Host supplied preview', modes: { mock: true, live: true } }] }]} /></section>
</div>
<style>
  :global(body) { margin: 0; font-family: system-ui, sans-serif; }
  nav { display: flex; gap: .5rem; padding: 1rem; flex-wrap: wrap; }
  section { padding: .75rem; min-inline-size: 0; }
</style>
