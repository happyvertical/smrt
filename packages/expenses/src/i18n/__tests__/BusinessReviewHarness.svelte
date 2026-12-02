<script lang="ts">
import { createI18nContext, setI18nContext } from '@happyvertical/smrt-ui/i18n';
import ExpenseForm from '../../svelte/components/ExpenseForm.svelte';
import ExpenseWorkflowPreview from '../../svelte/playground/ExpenseWorkflowPreview.svelte';
import { messageCatalog } from '../catalog.js';

let { hostMessage }: { hostMessage?: string } = $props();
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
{#if hostMessage}<ExpenseForm action="" values={{amount:"1.00",currency:"USD",incurredOn:"2026-12-02",description:"Caller description",category:"caller",vendorId:"",commitmentId:"",paidBy:"company",paidByProfileId:"",correctionReason:""}} message={hostMessage}/>{:else}<ExpenseWorkflowPreview/>{/if}
