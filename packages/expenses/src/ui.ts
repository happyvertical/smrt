import type { ModuleUISlot, SmrtModuleMeta } from '@happyvertical/smrt-types';

/** Discoverable presentation slots owned by Expenses. */
export const EXPENSES_UI_SLOTS: Record<string, ModuleUISlot> = {
  'expense-list': {
    id: 'expense-list',
    label: 'Expense List',
    labelKey: 'expenses.metadata.expense_list',
    description: 'Authorized expenses per cost object',
    descriptionKey: 'expenses.metadata.authorized_expenses_per_cost_object',
    icon: 'file-text',
    category: 'list',
    order: 3,
    propsInterface: 'ExpenseListProps',
  },
  'expense-receipt-capture': {
    id: 'expense-receipt-capture',
    label: 'Receipt Capture',
    labelKey: 'expenses.metadata.receipt_capture',
    description: 'Camera and native multipart receipt attachment',
    descriptionKey:
      'expenses.metadata.camera_and_native_multipart_receipt_attachment',
    icon: 'file-text',
    category: 'form',
    order: 4,
    propsInterface: 'ExpenseReceiptCaptureProps',
  },
  'expense-review-queue': {
    id: 'expense-review-queue',
    label: 'Expense Review Queue',
    labelKey: 'expenses.metadata.expense_review_queue',
    description: 'Native approve and reject with retained reason',
    descriptionKey:
      'expenses.metadata.native_approve_and_reject_with_retained_reason',
    icon: 'file-text',
    category: 'list',
    order: 5,
    propsInterface: 'ExpenseReviewQueueProps',
  },
  'expense-form': {
    id: 'expense-form',
    label: 'Expense Entry',
    labelKey: 'expenses.metadata.expense_entry',
    description: 'Native retained-value purchase and expense entry',
    descriptionKey:
      'expenses.metadata.native_retained_value_purchase_and_expense_entry',
    icon: 'file-text',
    category: 'form',
    order: 1,
    propsInterface: 'ExpenseFormProps',
  },
  'expense-review': {
    id: 'expense-review',
    label: 'Expense Review',
    labelKey: 'expenses.metadata.expense_review',
    description: 'Duplicate/correction review and private receipt composition',
    descriptionKey:
      'expenses.metadata.duplicate_correction_review_and_private_receipt_composition',
    icon: 'file-text',
    category: 'detail',
    order: 2,
    propsInterface: 'ExpenseReviewPanelProps',
  },
};
/** Module metadata consumed without importing Svelte components. */
export const EXPENSES_MODULE_META: SmrtModuleMeta = {
  name: '@happyvertical/smrt-expenses',
  displayName: 'Expenses',
  displayNameKey: 'expenses.metadata.expenses',
  description: 'Expense entry, receipt and duplicate review',
  descriptionKey:
    'expenses.metadata.expense_entry_receipt_and_duplicate_review',
  uiSlots: EXPENSES_UI_SLOTS,
  models: ['Expense', 'ExpenseReceipt'],
  collections: ['ExpenseCollection', 'ExpenseReceiptCollection'],
};
