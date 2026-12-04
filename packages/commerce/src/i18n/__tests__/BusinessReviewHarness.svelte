<script lang="ts">
import { createI18nContext, setI18nContext } from '@happyvertical/smrt-ui/i18n';
import InvoiceRecordScreen from '../../svelte/components/InvoiceRecordScreen.svelte';
import MoneyInvoiceEditor from '../../svelte/components/MoneyInvoiceEditor.svelte';
import PricingVersionDecision from '../../svelte/components/PricingVersionDecision.svelte';
import type { InvoiceRecordScreenProps } from '../../svelte/index.js';
import type { MoneyEditorProps } from '../../svelte/invoices/money-editor.js';
import PricingVersionPreview from '../../svelte/playground/PricingVersionPreview.svelte';
import { messageCatalog } from '../catalog.js';

let {
  money,
  hostError,
  invoiceRecord,
}: {
  money?: MoneyEditorProps;
  hostError?: string;
  invoiceRecord?: InvoiceRecordScreenProps;
} = $props();
function snapshot(locale: string) {
  return {
    locale,
    messages: Object.fromEntries(
      messageCatalog.messages
        .filter((m) => m.locale === locale)
        .map((m) => [m.key, m.template]),
    ),
  };
}
const store = setI18nContext(createI18nContext(snapshot('en')));
</script>
<button type="button" data-switch onclick={() => store.snapshot = snapshot(store.locale === 'en' ? 'es' : 'en')}>Switch locale</button>
{#if invoiceRecord}
  <InvoiceRecordScreen {...invoiceRecord} />
{:else if money}<MoneyInvoiceEditor action="" {money}/>{:else if hostError}<PricingVersionDecision version={{id:'caller-version',kind:'customer-estimate',label:'Caller label',status:'Caller status',counterparty:'Caller party',total:{currency:'USD',minorUnitDigits:2,amountMinor:100}}} action="" actions={[]} error={hostError}/>{:else}<PricingVersionPreview/>{/if}
