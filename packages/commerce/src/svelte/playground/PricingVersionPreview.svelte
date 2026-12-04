<script lang="ts">
import { useI18n } from '@happyvertical/smrt-ui/i18n';
import { M as B } from '../../i18n/component-messages.js';

const { t } = useI18n();

import { Button } from '@happyvertical/smrt-ui/ui';
import PricingVersionDecision from '../components/PricingVersionDecision.svelte';
import QuoteRevisionComparison from '../components/QuoteRevisionComparison.svelte';
import type { PricingVersionData } from '../pricing-types.js';

let readOnly = $state(false);
let rejected = $state(false);
const error = $derived(
  rejected
    ? t(
        B[
          'commerce.pricing_version_preview.the_source_changed_your_reason_and_request_identity_are_retained_'
        ],
      )
    : '',
);
let reason = $state('Retain the revised source scope.');
let outcomeIntent = $state<string | null>(null);
const outcome = $derived(
  outcomeIntent === null
    ? ''
    : t(B['commerce.pricing_version_preview.decision_outcome'], {
        intent: outcomeIntent,
      }),
);
const previous: PricingVersionData = $derived({
  id: 'estimate-v1',
  kind: 'customer-estimate',
  label: 'Estimate 1',
  status: 'Superseded',
  counterparty: 'Riverstone Newsroom',
  total: { currency: 'CAD', minorUnitDigits: 2, amountMinor: 125000 },
});
const version: PricingVersionData = $derived({
  id: 'estimate-v2',
  kind: 'customer-estimate',
  label: 'Estimate 2',
  status: 'Awaiting decision',
  counterparty: 'Riverstone Newsroom',
  total: { currency: 'CAD', minorUnitDigits: 2, amountMinor: 145000 },
  reason: 'Additional agreed scope',
  sources: [
    {
      id: 'source-1',
      label: 'Editorial systems quote',
      amountMinor: 145000,
      description: 'Implementation and training; hosting excluded.',
    },
  ],
});
function submit(event: SubmitEvent & { currentTarget: HTMLFormElement }) {
  event.preventDefault();
  const data = new FormData(event.currentTarget, event.submitter);
  reason = String(data.get('reason') ?? '');
  if (data.get('intent') === 'simulate-rejection') {
    rejected = true;
    outcomeIntent = null;
  } else {
    rejected = false;
    outcomeIntent = String(data.get('intent'));
  }
}
</script>
<Button variant="secondary" onclick={() => { readOnly = !readOnly; }}>{readOnly ? t(B["commerce.pricing_version_preview.show_decision_controls"]) : t(B["commerce.pricing_version_preview.show_read_only_view"])}</Button>
<QuoteRevisionComparison {previous} current={version} />
<PricingVersionDecision {version} action="?pricing-preview" {readOnly} {reason} {error} onsubmit={submit}
  hiddenFields={[{ name: 'requestId', value: 'preview-retained-request' }, { name: 'versionId', value: version.id }]}
  actions={[{ label: t(B['commerce.pricing.preview_acceptance']), name: 'intent', value: 'accept' }, { label: t(B['commerce.pricing.preview_rejection']), name: 'intent', value: 'simulate-rejection' }]} />
{#if outcome}<p role="status">{outcome}</p>{/if}
