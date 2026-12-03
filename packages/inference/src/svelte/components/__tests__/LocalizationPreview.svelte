<script lang="ts">
import { createI18nContext, setI18nContext } from '@happyvertical/smrt-ui/i18n';
import { messageCatalog as agents } from '../../../../../agents/src/i18n/catalog.js';
import AgentScheduleForm from '../../../../../agents/src/svelte/components/AgentScheduleForm.svelte';
import { messageCatalog as jobs } from '../../../../../jobs/src/i18n/catalog.js';
import JobStatusBadge from '../../../../../jobs/src/svelte/components/JobStatusBadge.svelte';
import { messageCatalog as personas } from '../../../../../personas/src/i18n/catalog.js';
import DirectiveReviewQueue from '../../../../../personas/src/svelte/components/DirectiveReviewQueue.svelte';
import { messageCatalog as prompts } from '../../../../../prompts/src/i18n/catalog.js';
import PromptSettingsPanel from '../../../../../prompts/src/svelte/components/PromptSettingsPanel.svelte';
import { messageCatalog as inference } from '../../../i18n/catalog.js';
import InferenceSettingsPanel from '../InferenceSettingsPanel.svelte';

const catalogs = [inference, prompts, agents, jobs, personas];
function snapshot(locale: string, expand = false) {
  return {
    locale,
    messages: Object.fromEntries(
      catalogs.flatMap((c) =>
        c.messages
          .filter((m) => m.locale === locale)
          .map((m) => [
            m.key,
            expand ? `${m.template} — ${m.template}` : m.template,
          ]),
      ),
    ),
  };
}
const store = setI18nContext(createI18nContext(snapshot('es')));
export function switchLocale(locale: string, expand = false) {
  store.snapshot = snapshot(locale, expand);
}
</script>
<main>
<InferenceSettingsPanel advancedOpen appEditable
  defaults={{ provider: 'openai' }} providers={[{ id: 'openai', label: 'OpenAI', kind: 'provider', requiresApiKey: true }]}
  tiers={[{tier:'good',effectiveLabel:'Same as default (configured client)',supplyingLevel:'config'}]}
  aliases={[{name:'customer-chain',source:'app',candidates:[{provider:'openai',model:'gpt-test'}]}]}
  transcripts={{enabled:true,sample:.125,maxBytes:8192,retentionDays:1,supplyingLevel:'config'}}
  onSaveDefaults={() => {}} onSaveTier={() => {}} onSaveAlias={() => {}} />
<PromptSettingsPanel showApp appEditable prompts={[{key:'billing.invoice',description:'User invoice prompt',effectiveTemplate:'Draft invoice for {customer}',supplyingLevel:'default'}]} onSave={() => {}} />
<AgentScheduleForm />
<JobStatusBadge status="running" />
<DirectiveReviewQueue proposals={[{id:'p',status:'pending',personaName:'User persona',rationale:'User rationale',currentInstructions:'User instructions',proposedInstructions:'User proposed instructions',confidence:.85}]} />
</main>
<style>
@layer smrt.reset, smrt.structure, smrt.theme;
@layer smrt.structure {
  main { max-width: 72rem; margin-inline: auto; display: grid; grid-template-columns: minmax(0, 1fr); gap: 2rem; padding: 1rem; }
  :global(body) { margin: 0; }
}
@layer smrt.theme {
  main { font-family: system-ui; color: #192331; background: white; }
  :global(body) { background: #f2f4f7; }
}
</style>
