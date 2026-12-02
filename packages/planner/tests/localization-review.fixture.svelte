<script lang="ts">
import { untrack } from 'svelte';
import { Provider } from '@happyvertical/smrt-svelte';
import { type I18nStore, setI18nContext } from '@happyvertical/smrt-ui/i18n';
import { createDataSurfaceRegistry } from '@happyvertical/smrt-ui/data-surface';
import type { FeatureCard as Card } from '../src/lib/features/catalogue.ts';
import { provideDataSource } from '../src/lib/data/context.ts';
import { createPlannerDataSource } from '../src/lib/data/planner-source.ts';
import FeatureCard from '../src/lib/components/FeatureCard.svelte';
import RecordFeatures from '../src/lib/components/RecordFeatures.svelte';
import BrowserAssistant from '../src/lib/components/BrowserAssistant.svelte';
let {store,card,mode}: {store:I18nStore;card?:Card;mode:'feature'|'records'|'assistant'}=$props();
setI18nContext(untrack(()=>store));
provideDataSource(createPlannerDataSource());
const registry=createDataSurfaceRegistry();
</script>
<Provider>
  {#if mode === 'feature' && card}<ul><FeatureCard {card} on={false} lockedBy={[]} alsoAdds={[]} onchange={()=>{}} /></ul>
  {:else if mode === 'records'}<RecordFeatures />
  {:else if mode === 'assistant'}<BrowserAssistant {registry} />{/if}
</Provider>
