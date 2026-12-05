<script lang="ts">
import { untrack } from 'svelte';
import { Provider } from '@happyvertical/smrt-svelte';
import { type I18nStore, setI18nContext } from '@happyvertical/smrt-ui/i18n';
import { createDataSurfaceRegistry } from '@happyvertical/smrt-ui/data-surface';
import type { FeatureCard as Card } from '../src/lib/features/catalogue.ts';
import { provideDataSource } from '../src/lib/data/context.ts';
import type { DataSource } from '../src/lib/data/source.ts';
import { createPlannerDataSource } from '../src/lib/data/planner-source.ts';
import FeatureCard from '../src/lib/components/FeatureCard.svelte';
import RecordFeatures from '../src/lib/components/RecordFeatures.svelte';
import BrowserAssistant from '../src/lib/components/BrowserAssistant.svelte';
import type { CatalogField, CatalogModel } from '../src/lib/catalog/types.ts';
import type { VoiceSession } from '../src/lib/assistant/voice.svelte.ts';
import FeaturesPanel from '../src/lib/components/FeaturesPanel.svelte';
import RecipeCards from '../src/lib/components/RecipeCards.svelte';
import ModelOptions from '../src/lib/components/ModelOptions.svelte';
import PackagePage from '../src/lib/components/PackagePage.svelte';
import RelationField from '../src/lib/components/RelationField.svelte';
import AiSetup from '../src/lib/components/AiSetup.svelte';
import AppSettings from '../src/lib/components/AppSettings.svelte';
import ChildRecords from '../src/lib/components/ChildRecords.svelte';
import ConnectTools from '../src/lib/components/ConnectTools.svelte';
import { DEFAULT_SETTINGS } from '../src/lib/settings/app-settings.ts';
import VoiceTyping from '../src/lib/components/VoiceTyping.svelte';
let { store, card, mode, voice, model, field, onpick, source, taxRate = 0, child }: {
  store: I18nStore;
  card?: Card;
  mode: 'feature' | 'records' | 'assistant' | 'features' | 'recipes' | 'captions' | 'numbers' | 'tax' | 'downloads' | 'counted-tools' | 'speech-advice';
  voice?: VoiceSession;
  model?: CatalogModel;
  field?: CatalogField;
  onpick?: (value: unknown) => void;
  source?: DataSource;
  child?: CatalogModel;
  taxRate?: number;
} = $props();
setI18nContext(untrack(()=>store));
provideDataSource(untrack(() => source) ?? createPlannerDataSource());
const registry=createDataSurfaceRegistry();
</script>
<Provider>
  {#if mode === 'feature' && card}<ul><FeatureCard {card} on={false} lockedBy={[]} alsoAdds={[]} onchange={()=>{}} /></ul>
  {:else if mode === 'records'}<RecordFeatures />
  {:else if mode === 'features'}<FeaturesPanel />
  {:else if mode === 'recipes'}<RecipeCards />
  {:else if mode === 'captions' && model && field && onpick}
    <ModelOptions {model} />
    <RelationField {field} value="" onchange={onpick} label="Buyer ID" name="buyer" required={false} />
  {:else if mode === 'numbers' && voice}
    <PackagePage id="commerce" />
    <VoiceTyping {voice} />
  {:else if mode === 'tax'}
    <AppSettings value={{ ...DEFAULT_SETTINGS, taxRate }} onchange={() => {}} />
  {:else if mode === 'downloads'}
    <AiSetup show={['think', 'hear']} />
  {:else if mode === 'speech-advice'}
    <AiSetup show={['hear']} />
  {:else if mode === 'counted-tools' && model && child}
    <ChildRecords model={child} fields={[]} fk="invoiceId" parentId="r101-parent" title="Invoice lines" />
    <ConnectTools models={[model]} />
  {:else if mode === 'assistant'}<BrowserAssistant {registry} />{/if}
</Provider>
