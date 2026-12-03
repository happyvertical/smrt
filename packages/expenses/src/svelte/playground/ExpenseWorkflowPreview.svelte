<script lang="ts">
import { useI18n } from '@happyvertical/smrt-ui/i18n';
import { M as B } from '../../i18n/component-messages.js';

const { t } = useI18n();

import { Checkbox } from '@happyvertical/smrt-ui/forms';
import ExpenseForm from '../components/ExpenseForm.svelte';
import ExpenseList from '../components/ExpenseList.svelte';
import ExpenseReceiptCapture from '../components/ExpenseReceiptCapture.svelte';
import ExpenseReviewPanel from '../components/ExpenseReviewPanel.svelte';
import ExpenseReviewQueue from '../components/ExpenseReviewQueue.svelte';
import type { ExpenseDraftValues } from '../types.js';

const costObject = { type: '@example/jobs:Job', id: 'job-a' };
const expenses = [
  {
    id: 'expense-a',
    description: 'Supplier materials',
    amount: 12500,
    currency: 'CAD',
    incurredOn: '2026-10-03',
    statusLabel: 'Unreviewed',
    costObjectType: costObject.type,
    costObjectId: costObject.id,
  },
];
let canEdit = $state(true);
let correcting = $state(false);
let rejected = $state(false);
const message = $derived(
  rejected
    ? t(
        B[
          'expenses.expense_workflow_preview.example_server_rejection_a_receipt_is_required_by_this_applicatio'
        ],
      )
    : '',
);
let values = $state<ExpenseDraftValues>({
  amount: '125.00',
  currency: 'CAD',
  incurredOn: '2026-10-03',
  description: 'Supplier materials',
  category: 'materials',
  vendorId: 'vendor-a',
  commitmentId: '',
  paidBy: 'company',
  paidByProfileId: '',
  correctionReason: '',
});
function submit(event: SubmitEvent & { currentTarget: HTMLFormElement }) {
  event.preventDefault();
  const data = new FormData(event.currentTarget, event.submitter);
  values = Object.fromEntries(
    Object.keys(values).map((key) => [key, String(data.get(key) ?? '')]),
  ) as unknown as ExpenseDraftValues;
  rejected = true;
}
</script>
<div class="smrt-expense-workflow-preview__root" data-smrt-component="ExpenseWorkflowPreview">
  <Checkbox label={t(B["expenses.expense_workflow_preview.may_edit_expense"])} bind:checked={canEdit} />
  <Checkbox label={t(B["expenses.expense_workflow_preview.correction_workflow"])} bind:checked={correcting} />
  <ExpenseForm action="" {values} {costObject} {canEdit} {correcting} {message} vendors={[{ id: 'vendor-a', label: 'Supplier A' }]} hiddenFields={[{ name: 'requestId', value: 'demo-expense-request' }]} onsubmit={submit} />
  <ExpenseList {expenses} costObjectType={costObject.type} costObjectId={costObject.id} />
  <ExpenseReceiptCapture action="" canAttach={canEdit} hiddenFields={[{ name: 'expenseId', value: 'expense-a' }, { name: 'requestId', value: 'demo-receipt-request' }]} onsubmit={(event) => { event.preventDefault(); }} />
  <ExpenseReviewQueue expenses={expenses} />
  <ExpenseReviewPanel expense={{ description: 'Supplier materials', amount: 12500, currency: 'CAD', incurredOn: '2026-10-03', statusLabel: 'Unreviewed' }} duplicates={[{ id: 'expense-other', label: 'Possible matching expense', reason: 'The server found matching receipt evidence. A reviewer must decide.' }]} history={[{ id: 'correction', label: 'Description corrected', detail: 'Caller-provided correction history' }]} receipts={{ attachments: [{ id: 'receipt', name: 'Receipt.pdf', mimeType: 'application/pdf' }] }} />
</div>
<style>
@layer smrt.reset, smrt.structure, smrt.theme;
@layer smrt.structure {
  .smrt-expense-workflow-preview__root {
    display: grid;
    gap: var(--smrt-spacing-4);
  }
}

@layer smrt.theme {
}

</style>
