/** English captions and sourced help for exposed stock Cookbook models. */
export const modelEnglishMessages = {
  'ledgers.models.Account.label': 'Account',
  'ledgers.models.Journal.label': 'Journal',
  'ledgers.models.JournalEntry.label': 'Journal Entry',
  'ledgers.models.Ledger.label': 'Ledger',
  'ledgers.models.Ledger.description':
    "A named accounting scope. Exact ledgers store one currency's minor units and reject fractional entries; legacy journals without a ledger retain the tolerant balance rule for backwards compatibility.",
} as const;
