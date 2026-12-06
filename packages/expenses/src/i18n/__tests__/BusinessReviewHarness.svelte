<script lang="ts">
import { createI18nContext, setI18nContext } from '@happyvertical/smrt-ui/i18n';
import ExpenseForm from '../../svelte/components/ExpenseForm.svelte';
import ExpenseWorkflowPreview from '../../svelte/playground/ExpenseWorkflowPreview.svelte';
import type { ExpenseDraftValues } from '../../svelte/types.js';
import { messageCatalog } from '../catalog.js';

let {
  hostMessage,
  paidBy,
  onPayload,
  withCatalog = true,
}: {
  hostMessage?: string;
  paidBy?: string;
  onPayload?: (payload: FormData) => void;
  withCatalog?: boolean;
} = $props();

function snapshot(locale: string) {
  return {
    locale,
    messages: withCatalog
      ? Object.fromEntries(
          messageCatalog.messages
            .filter((m) => m.locale === locale)
            .map((m) => [m.key, m.template]),
        )
      : {},
  };
}
const store = setI18nContext(createI18nContext(snapshot('en')));
const draft = $derived<ExpenseDraftValues>({
  amount: '1.00',
  currency: 'USD',
  incurredOn: '2026-12-02',
  description: 'Caller description',
  category: 'caller',
  vendorId: '',
  commitmentId: '',
  paidBy: paidBy ?? 'company',
  paidByProfileId: '',
  correctionReason: '',
});
</script>

<button type="button" data-switch onclick={() => store.snapshot = snapshot(store.locale === 'en' ? 'es' : 'en')}>Switch locale</button>
{#if hostMessage !== undefined || paidBy !== undefined}
  <ExpenseForm
    action="?/save"
    values={draft}
    fields={{ paidBy: 'payer' }}
    hiddenFields={[{ name: 'requestId', value: 'caller-expense-request' }]}
    message={hostMessage}
    onsubmit={(event) => {
      event.preventDefault();
      onPayload?.(new FormData(event.currentTarget, event.submitter));
    }}
  />
{:else}
  <ExpenseWorkflowPreview />
{/if}
