/**
 * Declared recipes for smrt-expenses (#3590, #3604): user-facing units of
 * functionality an app or agent can pick instead of the whole package.
 * The scanner reads these statics into the `recipes` array of `manifest.json`
 * and `smrt-knowledge.json`; nothing here runs at that point.
 *
 * @packageDocumentation
 */

import { SmrtRecipe } from '@happyvertical/smrt-core';
import { Expense } from './models/Expense.js';
import { ExpenseReceipt } from './models/ExpenseReceipt.js';

/** Expenses: Record what the business spends, with receipts, and review it. */
export class ExpensesRecipe extends SmrtRecipe {
  static id = 'expenses.tracking';
  static help = './tracking.recipe.md';
  static label = 'Expenses';
  static labelKey = 'expenses.recipes.expenses';
  static summary =
    'Record what the business spends, with receipts, and review it.';
  static summaryKey =
    'expenses.recipes.record_what_the_business_spends_with_receipts_and_review_it';
  static synonyms = ['costs', 'receipts', 'spending', 'reimbursements'];
  static section = {
    id: 'accounting',
    label: 'Accounting',
    labelKey: 'expenses.recipes.accounting',
    icon: 'bank',
    description: 'Your books: accounts, journals and balances.',
    descriptionKey:
      'expenses.recipes.your_books_accounts_journals_and_balances',
  };
  static models = [Expense, ExpenseReceipt];
  static nav = [
    {
      label: 'Expenses',
      labelKey: 'expenses.recipes.expenses',
      model: Expense,
      icon: 'receipt',
      description: 'Costs you have paid, with the receipt and who paid.',
      descriptionKey:
        'expenses.recipes.costs_you_have_paid_with_the_receipt_and_who_paid',
    },
  ];
  static options = {
    Expense: {
      fields: {
        description: { order: 1, required: true },
        amount: { order: 2 },
        currency: { order: 3 },
        incurredOn: {
          label: 'Date',
          labelKey: 'expenses.recipes.date',
          order: 4,
          help: 'The date on the receipt, as YYYY-MM-DD.',
          helpKey: 'expenses.recipes.the_date_on_the_receipt_as_yyyy_mm_dd',
        },
        category: {
          order: 5,
          help: 'One word, such as material, travel, freight or other.',
          helpKey:
            'expenses.recipes.one_word_such_as_material_travel_freight_or_other',
        },
        vendorId: {
          label: 'Vendor',
          labelKey: 'expenses.recipes.vendor',
          order: 6,
        },
        paidBy: { order: 7 },
        paidByProfileId: {
          label: 'Person who paid',
          labelKey: 'expenses.recipes.person_who_paid',
          order: 8,
          help: 'Who paid out of their own pocket, when a person paid.',
          helpKey:
            'expenses.recipes.who_paid_out_of_their_own_pocket_when_a_person_paid',
        },
        paidByName: { order: 9 },
        reimbursable: { order: 10 },
        costObjectId: {
          label: 'Charged to',
          labelKey: 'expenses.recipes.charged_to',
          order: 11,
          help: 'The job, project or client the cost belongs to.',
          helpKey:
            'expenses.recipes.the_job_project_or_client_the_cost_belongs_to',
        },
        costObjectType: { visibility: 'hidden' },
        activeAllocationRevisionId: { visibility: 'hidden' },
        financialBreakdown: { visibility: 'hidden' },
        supplierPayableJson: { visibility: 'hidden' },
        refundRecipient: { visibility: 'hidden' },
        reimbursedAmount: {
          help: 'The recorded amount paid back to the person who paid.',
          helpKey:
            'expenses.recipes.the_recorded_amount_paid_back_to_the_person_who_paid',
        },
        refundOfId: { visibility: 'hidden' },
        recordedByProfileId: { visibility: 'hidden' },
        commitmentId: { visibility: 'hidden' },
        commitmentLineId: { visibility: 'hidden' },
        reviewedByProfileId: { visibility: 'hidden' },
        duplicateOfId: { visibility: 'hidden' },
      },
    },
    ExpenseReceipt: {
      fields: {
        contentSha256: { visibility: 'hidden' },
        byteCount: { visibility: 'hidden' },
        uploadedByProfileId: { visibility: 'hidden' },
      },
    },
  } as const;
}
