/** English labels and authored help for stock field-policy controls. */
export const fieldEnglishMessages = {
  'ledgers.fields.Account.number.label': 'Number',
  'ledgers.fields.Account.number.description':
    'The account number in your chart of accounts.',
  'ledgers.fields.Account.name.label': 'Name',
  'ledgers.fields.Account.name.description': 'What the account is called.',
  'ledgers.fields.Account.description.label': 'Description',
  'ledgers.fields.Account.description.description':
    'What the account is used for.',
  'ledgers.fields.Account.type.label': 'Type',
  'ledgers.fields.Account.type.description':
    'asset, liability, equity, revenue or expense.',
  'ledgers.fields.Account.ledgerId.label': 'Ledger',
  'ledgers.fields.Account.ledgerId.description':
    'The ledger policy this account belongs to.',
  'ledgers.fields.Account.active.label': 'Active',
  'ledgers.fields.Account.active.description':
    'Whether the account is in use; deactivate it instead of deleting it.',
  'ledgers.fields.Account.metadata.label': 'Metadata',
  'ledgers.fields.Journal.number.label': 'Number',
  'ledgers.fields.Journal.number.description':
    "The journal's reference number.",
  'ledgers.fields.Journal.date.label': 'Date',
  'ledgers.fields.Journal.date.description': 'The date of the transaction.',
  'ledgers.fields.Journal.description.label': 'Description',
  'ledgers.fields.Journal.description.description': 'What the transaction was.',
  'ledgers.fields.Journal.sourceModule.label': 'Source module',
  'ledgers.fields.Journal.sourceRef.label': 'Source reference',
  'ledgers.fields.Journal.ledgerId.label': 'Ledger',
  'ledgers.fields.Journal.ledgerId.description':
    'The ledger policy that governs this journal.',
  'ledgers.fields.Journal.idempotencyKey.label': 'Idempotency key',
  'ledgers.fields.Journal.requestDigest.label': 'Request fingerprint',
  'ledgers.fields.Journal.status.label': 'Status',
  'ledgers.fields.Journal.status.description':
    'draft until final, then posted, or voided.',
  'ledgers.fields.Journal.postedAt.label': 'Posted at',
  'ledgers.fields.Journal.postedAt.description': 'When it was posted.',
  'ledgers.fields.Journal.voidedAt.label': 'Voided at',
  'ledgers.fields.Journal.voidReason.label': 'Void reason',
  'ledgers.fields.Journal.metadata.label': 'Metadata',
  'ledgers.fields.JournalEntry.journalId.label': 'Journal',
  'ledgers.fields.JournalEntry.journalId.description':
    'The journal this entry belongs to.',
  'ledgers.fields.JournalEntry.accountId.label': 'Account',
  'ledgers.fields.JournalEntry.accountId.description':
    'The account this entry changes.',
  'ledgers.fields.JournalEntry.counterpartyKind.label': 'Counterparty kind',
  'ledgers.fields.JournalEntry.counterpartyKind.description':
    'Generic counterparty type.',
  'ledgers.fields.JournalEntry.counterpartyId.label': 'Counterparty',
  'ledgers.fields.JournalEntry.counterpartyId.description':
    'Generic counterparty identifier.',
  'ledgers.fields.JournalEntry.dueDate.label': 'Due date',
  'ledgers.fields.JournalEntry.dueDate.description':
    'When this open receivable or payable is due.',
  'ledgers.fields.JournalEntry.settlesSourceRef.label':
    'Settled source reference',
  'ledgers.fields.JournalEntry.debit.label': 'Debit',
  'ledgers.fields.JournalEntry.debit.description':
    'The amount debited. Zero on a credit entry.',
  'ledgers.fields.JournalEntry.credit.label': 'Credit',
  'ledgers.fields.JournalEntry.credit.description':
    'The amount credited. Zero on a debit entry.',
  'ledgers.fields.JournalEntry.currency.label': 'Currency',
  'ledgers.fields.JournalEntry.currency.description':
    'The currency of the amounts.',
  'ledgers.fields.JournalEntry.exchangeRate.label': 'Exchange rate',
  'ledgers.fields.JournalEntry.memo.label': 'Memo',
  'ledgers.fields.JournalEntry.memo.description': 'A note on this entry.',
  'ledgers.fields.JournalEntry.metadata.label': 'Metadata',
  'ledgers.fields.Ledger.name.label': 'Name',
  'ledgers.fields.Ledger.name.description': 'The accounting scope name.',
  'ledgers.fields.Ledger.currency.label': 'Currency',
  'ledgers.fields.Ledger.currency.description':
    'ISO 4217 currency used by this ledger.',
  'ledgers.fields.Ledger.balanceMode.label': 'Balance mode',
  'ledgers.fields.Ledger.balanceMode.description':
    'tolerant accepts decimal units; exact requires integer minor units.',
} as const;
