<script lang="ts">
import { createI18nContext, setI18nContext } from '@happyvertical/smrt-ui/i18n';
import CommercialOverview from '../../svelte/CommercialOverview.svelte';
import PlanPicker, {
  type PlanPickerPlan,
} from '../../svelte/PlanPicker.svelte';
import SubscriptionSummary from '../../svelte/SubscriptionSummary.svelte';
import UsageThresholds from '../../svelte/UsageThresholds.svelte';
import type { ThresholdEvaluation } from '../../types.js';
import { messageCatalog } from '../catalog.js';

let {
  values,
  plans = [],
  messages = {},
  onSelect,
}: {
  values: readonly number[];
  plans?: PlanPickerPlan[];
  messages?: Record<string, string>;
  onSelect?: (plan: PlanPickerPlan) => void;
} = $props();
let selectedPlanKey = $state<string | null>(null);

function selectPlan(plan: PlanPickerPlan) {
  selectedPlanKey = plan.planKey;
  onSelect?.(plan);
}
const metrics = $derived(
  values.map((usage, i) => ({
    metricKey: `caller-${i}`,
    usage,
    allowance: usage,
    forecast: usage,
    charge: 1999,
    currency: 'CAD',
  })),
);
const evaluations: ThresholdEvaluation[] = $derived(
  values.map((quantity, i) => ({
    threshold: {
      metricKey: `caller-${i}`,
      limit: quantity,
      window: 'month',
      enforcement: 'warn',
      label: 'Caller threshold',
    },
    usage: {
      tenantId: 'caller',
      metricKey: `caller-${i}`,
      quantity,
      windowStart: new Date('2026-01-01'),
      windowEnd: new Date('2026-02-01'),
    },
    ratio: 1,
    state: 'warn',
    allowed: true,
    remaining: 0,
  })),
);
function snapshot(locale: string) {
  return {
    locale,
    messages: {
      ...Object.fromEntries(
        messageCatalog.messages
          .filter((m) => m.locale === locale)
          .map((m) => [m.key, m.template]),
      ),
      ...messages,
    },
  };
}
const store = setI18nContext(createI18nContext(snapshot('en')));
</script>
<button type="button" data-switch onclick={() => store.snapshot = snapshot(store.locale === 'en' ? 'es' : 'en')}>Switch locale</button>
<CommercialOverview {metrics}/><UsageThresholds {evaluations}/>
{#if plans.length}
  <PlanPicker {plans} {selectedPlanKey} onSelect={selectPlan} />
  <SubscriptionSummary />
{/if}
