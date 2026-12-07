/** English labels and authored help for stock field-policy controls. */
export const fieldEnglishMessages = {
  'budgets.fields.Budget.approvalRequestId.label': 'Approval request',
  'budgets.fields.Budget.approvalRequestId.description':
    'The approval request that backs the current revision.',
  'budgets.fields.Budget.approvedAt.label': 'Approved at',
  'budgets.fields.Budget.approvedAt.description':
    'When a person approved the current revision.',
  'budgets.fields.Budget.capMinor.label': 'Cap',
  'budgets.fields.Budget.capMinor.description':
    'The most that may ever be committed or spent across all periods, in cents; 0 means no extra limit.',
  'budgets.fields.Budget.currency.label': 'Currency',
  'budgets.fields.Budget.currency.description':
    'The currency every amount on this budget is in.',
  'budgets.fields.Budget.endsOn.label': 'Ends on',
  'budgets.fields.Budget.endsOn.description':
    'The last day a one-off budget applies, as YYYY-MM-DD.',
  'budgets.fields.Budget.interval.label': 'Interval',
  'budgets.fields.Budget.interval.description':
    'How often a recurring budget resets: day, week, month, quarter or year.',
  'budgets.fields.Budget.name.label': 'Name',
  'budgets.fields.Budget.name.description':
    'A short name for what this budget pays for.',
  'budgets.fields.Budget.notes.label': 'Notes',
  'budgets.fields.Budget.notes.description': 'Notes about this budget.',
  'budgets.fields.Budget.periodKind.label': 'Period kind',
  'budgets.fields.Budget.periodKind.description':
    'Whether the budget is for one window or repeats.',
  'budgets.fields.Budget.plannedMinor.label': 'Planned amount',
  'budgets.fields.Budget.plannedMinor.description':
    'The planned amount for one period, in cents.',
  'budgets.fields.Budget.revision.label': 'Revision',
  'budgets.fields.Budget.revision.description':
    'Which revision of the terms this is; starts at 1.',
  'budgets.fields.Budget.startsOn.label': 'Starts on',
  'budgets.fields.Budget.startsOn.description':
    'The first day the budget applies, as YYYY-MM-DD.',
  'budgets.fields.Budget.status.label': 'Status',
  'budgets.fields.Budget.status.description':
    'Where the current revision is in approval.',
  'budgets.fields.BudgetCommitment.budgetId.label': 'Budget',
  'budgets.fields.BudgetCommitment.budgetId.description':
    'The budget the commitment counts against.',
  'budgets.fields.BudgetCommitment.commitmentId.label': 'Commitment',
  'budgets.fields.BudgetCommitment.commitmentId.description':
    'The purchase commitment.',
  'budgets.fields.BudgetCommitment.note.label': 'Note',
  'budgets.fields.BudgetCommitment.note.description':
    'Why this commitment is linked.',
} as const;
