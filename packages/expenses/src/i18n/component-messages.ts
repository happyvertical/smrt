import { defineMessages, type I18nStore } from '@happyvertical/smrt-ui/i18n';
import { enumEnglishMessages } from './enum-messages.js';

export function expenseEnumLabel(
  i18n: Pick<I18nStore, 'hasMessage' | 't'>,
  key: keyof typeof enumEnglishMessages,
): string {
  return i18n.hasMessage(key) ? i18n.t(key) : enumEnglishMessages[key];
}

export const M = defineMessages({
  'expenses.expense_workflow_preview.duplicate_label':
    'Possible matching expense',
  'expenses.expense_workflow_preview.duplicate_reason':
    'The server found matching receipt evidence. A reviewer must decide.',
  'expenses.expense_workflow_preview.history_label': 'Description corrected',
  'expenses.expense_workflow_preview.history_detail':
    'Caller-provided correction history',
  'expenses.expense_workflow_preview.may_edit_expense': 'May edit expense',
  'expenses.expense_workflow_preview.correction_workflow':
    'Correction workflow',
  'expenses.expense_workflow_preview.example_server_rejection_a_receipt_is_required_by_this_applicatio':
    'Example server rejection: a receipt is required by this application. Your entries and request token are retained.',
});
