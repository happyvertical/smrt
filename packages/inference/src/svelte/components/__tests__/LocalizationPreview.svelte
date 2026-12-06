<script lang="ts">
import { messageCatalog as inference } from '@happyvertical/smrt-inference/i18n/catalog';
import {
  type InferenceCompareRequestView,
  type InferenceComparisonView,
  type InferenceHistoryRequestView,
  type InferenceHistoryView,
  InferenceSettingsPanel,
} from '@happyvertical/smrt-inference/svelte';
import { createI18nContext, setI18nContext } from '@happyvertical/smrt-ui/i18n';
import { messageCatalog as agents } from '../../../../../agents/src/i18n/catalog.js';
import AgentScheduleForm from '../../../../../agents/src/svelte/components/AgentScheduleForm.svelte';
import { messageCatalog as jobs } from '../../../../../jobs/src/i18n/catalog.js';
import JobStatusBadge from '../../../../../jobs/src/svelte/components/JobStatusBadge.svelte';
import { messageCatalog as personas } from '../../../../../personas/src/i18n/catalog.js';
import DirectiveReviewQueue from '../../../../../personas/src/svelte/components/DirectiveReviewQueue.svelte';
import { messageCatalog as prompts } from '../../../../../prompts/src/i18n/catalog.js';
import PromptSettingsPanel from '../../../../../prompts/src/svelte/components/PromptSettingsPanel.svelte';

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
// Presentation-only recorded responses; never call a provider or persist data.
const side = {
  selector: { templateHash: 'sha-a' },
  calls: 2,
  blocked: 1,
  promptTokens: 4,
  completionTokens: 2,
  totalTokens: 6,
  estimatedCost: 0.2,
  uncostedCalls: 1,
  meanCost: 0.2,
  latencyMs: { p50: 10, p90: 20, p95: 30, p99: 40 },
  fallbackRate: 0.5,
  degradedRate: null,
  meanScore: null,
  evaluations: { 'User outcome {name}': 1 },
  transcriptCount: 1,
  transcripts: [
    {
      id: 'User transcript {name}',
      callId: 'call-one',
      labels: ['User label {name}'],
      worstScore: 0,
    },
  ],
};
const comparison: InferenceComparisonView = {
  promptKey: 'User prompt {name}',
  since: null,
  until: null,
  costBasis: 'User cost note {name}',
  a: side,
  b: { ...side, selector: { templateHash: 'sha-b' } },
  rows: 4,
  unmatched: 0,
  inBoth: 0,
  excluded: { externalAgent: 1 },
};
const historyRequests: InferenceHistoryRequestView[] = [];
const compareRequests: InferenceCompareRequestView[] = [];
let holdNext = false;
let held:
  | {
      resolve: (value: InferenceHistoryView) => void;
      reject: (reason: Error) => void;
      value: InferenceHistoryView;
    }
  | undefined;
let stockCaption = $state(true);
async function onHistory(
  request: InferenceHistoryRequestView,
): Promise<InferenceHistoryView> {
  historyRequests.push(structuredClone(request));
  const value = {
    promptKey: request.promptKey,
    hashes: ['sha-a', 'sha-b'].map((templateHash) => ({
      templateHash,
      firstSeen: '2026-01-01T00:00:00.000Z',
      lastSeen: '2026-01-02T00:00:00.000Z',
      calls: 2,
      blocked: 1,
      layers: ['tenant'],
      models: ['provider:User model {name}'],
    })),
  };
  if (!holdNext) return value;
  holdNext = false;
  return new Promise((resolve, reject) => {
    held = { resolve, reject, value };
  });
}
async function onCompare(
  request: InferenceCompareRequestView,
): Promise<InferenceComparisonView> {
  compareRequests.push(structuredClone(request));
  return comparison;
}
export function holdNextHistory() {
  holdNext = true;
}
export function finishHistory(fail = false) {
  const current = held;
  if (!current) throw new Error('No fixture history read is pending');
  held = undefined;
  if (fail) current.reject(new Error('private fixture history failure'));
  else current.resolve(current.value);
}
export function useStockCostCaption(enabled: boolean) {
  stockCaption = enabled;
}
export function historyFixtureState() {
  return {
    historyRequests,
    compareRequests,
    comparison,
    held: held !== undefined,
  };
}
export function switchLocale(locale: string, expand = false) {
  store.snapshot = snapshot(locale, expand);
}
</script>
<main>
<InferenceSettingsPanel advancedOpen appEditable
  {onHistory} {onCompare}
  historyCostBasisCaption={stockCaption ? store.t('inference.prompt_history.recorded_cost_basis') : undefined}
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
