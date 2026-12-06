<script lang="ts">
import { createI18nContext, setI18nContext } from '@happyvertical/smrt-ui/i18n';
import AttributionConflictQueue from '../../svelte/components/AttributionConflictQueue.svelte';
import LeadDetail from '../../svelte/components/LeadDetail.svelte';
import PayoutBatchReview from '../../svelte/components/PayoutBatchReview.svelte';
import PayoutHistoryList from '../../svelte/components/PayoutHistoryList.svelte';
import ReferralStatusList from '../../svelte/components/ReferralStatusList.svelte';
import type {
  AttributionExceptionView,
  PayoutView,
  ReferralStatusView,
  SalesActivityView,
} from '../../svelte/types.js';
import { messageCatalog } from '../catalog.js';

let {
  referrals = [],
  payouts = [],
  exceptions = [],
  activities,
  onApprove,
}: {
  referrals?: ReferralStatusView[];
  payouts?: PayoutView[];
  exceptions?: AttributionExceptionView[];
  activities?: SalesActivityView[];
  onApprove?: (id: string) => void;
} = $props();

function snapshot(locale: string) {
  return {
    locale,
    messages: Object.fromEntries(
      messageCatalog.messages
        .filter((message) => message.locale === locale)
        .map((message) => [message.key, message.template]),
    ),
  };
}
const store = setI18nContext(createI18nContext(snapshot('en')));
</script>

<button type="button" onclick={() => store.snapshot = snapshot(store.locale === 'en' ? 'es' : 'en')}>Switch locale</button>
<ReferralStatusList {referrals} />
<PayoutBatchReview {payouts} {onApprove} />
<PayoutHistoryList {payouts} />
<AttributionConflictQueue {exceptions} />
{#if activities}
  <LeadDetail lead={{ id: 'lead-one', name: 'Customer lead', status: 'new' }} {activities} />
{/if}
