import { EXPENSES_MODULE_META } from '../ui.js';
export default {
  packageName: '@happyvertical/smrt-expenses',
  displayName: 'Expenses',
  displayNameKey: 'expenses.metadata.expenses',
  description: 'Purchase entry, receipts and duplicate review',
  descriptionKey:
    'expenses.metadata.purchase_entry_receipts_and_duplicate_review',
  moduleMeta: EXPENSES_MODULE_META,
  entries: [
    {
      id: 'expense-workflow',
      title: 'Expense Workflow',
      titleKey: 'expenses.metadata.expense_workflow',
      description:
        'Native purchase entry with rejected-value retention and receipt review.',
      descriptionKey:
        'expenses.metadata.native_purchase_entry_with_rejected_value_retention_and_receipt_review',
      loadComponent: () => import('./playground/ExpenseWorkflowPreview.svelte'),
      order: 1,
      props: {},
      modes: { mock: { label: 'Mock', labelKey: 'expenses.metadata.mock' } },
    },
  ],
};
