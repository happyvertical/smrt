<script lang="ts">
import {
  createI18nContext,
  type I18nSnapshot,
  setI18nContext,
} from '@happyvertical/smrt-ui/i18n';
import type { InferenceBackend } from '@happyvertical/smrt-web/ai';
import { untrack } from 'svelte';
import ModelStatusControl from '../../browser-ai/svelte/components/ModelStatusControl.svelte';
import WidgetOptionsForm from '../../components/overview/WidgetOptionsForm.svelte';

let {
  snapshot,
  label,
  showOptions = false,
  loadError,
}: {
  snapshot: I18nSnapshot;
  label?: string;
  showOptions?: boolean;
  loadError?: Error;
} = $props();
const store = setI18nContext(createI18nContext(untrack(() => snapshot)));
$effect(() => {
  store.snapshot = snapshot;
});
export function changeSnapshot(next: I18nSnapshot) {
  snapshot = next;
}
const backend = {
  status: 'idle',
  load: async () => {
    if (loadError) throw loadError;
  },
} as InferenceBackend;
</script>
<section lang={snapshot.locale} dir={snapshot.locale === 'ar' ? 'rtl' : 'ltr'}>
  <ModelStatusControl {backend} {label} />
  {#if showOptions}
    <WidgetOptionsForm definition={{type:'test-options',title:'Options',version:1,minSpan:1,maxSpan:4,defaultSpan:1, options:[{key:'style',type:'enum',label:'Style',labelKey:'app.option.style',help:'Choose a chart style',helpKey:'app.option.help',default:'bar',choices:[{value:'bar',label:'Bar',labelKey:'app.option.bar'}]}]}} initial={{style:'bar'}} onsave={() => null} oncancel={() => {}} />
  {/if}
</section>
