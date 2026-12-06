<script lang="ts">
import { createI18nContext, setI18nContext } from '@happyvertical/smrt-ui/i18n';
import PlanPicker, { type PlanPickerPlan } from '../PlanPicker.svelte';

let {
  plans,
  locale = 'fr',
  messages = {},
}: {
  plans: PlanPickerPlan[];
  locale?: string;
  messages?: Record<string, string>;
} = $props();
setI18nContext(
  createI18nContext({
    locale,
    messages: {
      'subscriptions.picker.free': 'Gratuit',
      'subscriptions.picker.pay_what_you_can': 'Prix libre',
      'subscriptions.picker.minimum': 'Au moins {amount} par {interval}',
      'subscriptions.picker.suggested': 'Suggestion {amount} par {interval}',
      ...messages,
    },
  }),
);
</script>
<PlanPicker {plans} />
