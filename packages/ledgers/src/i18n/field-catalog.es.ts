/** Spanish labels and authored help for stock field-policy controls. */
export const fieldSpanishMessages = {
  'ledgers.fields.Account.number.label': 'Número',
  'ledgers.fields.Account.number.description':
    'El número de cuenta en su plan contable.',
  'ledgers.fields.Account.name.label': 'Nombre',
  'ledgers.fields.Account.name.description': 'Cómo se llama la cuenta.',
  'ledgers.fields.Account.description.label': 'Descripción',
  'ledgers.fields.Account.description.description':
    'Para qué se utiliza la cuenta.',
  'ledgers.fields.Account.type.label': 'Tipo',
  'ledgers.fields.Account.type.description':
    'asset (activo), liability (pasivo), equity (patrimonio), revenue (ingresos) o expense (gastos).',
  'ledgers.fields.Account.ledgerId.label': 'Libro contable',
  'ledgers.fields.Account.ledgerId.description':
    'La política del libro contable a la que pertenece esta cuenta.',
  'ledgers.fields.Account.active.label': 'Activo',
  'ledgers.fields.Account.active.description':
    'Si la cuenta está en uso; desactívela en lugar de eliminarla.',
  'ledgers.fields.Account.metadata.label': 'Metadatos',
  'ledgers.fields.Journal.number.label': 'Número',
  'ledgers.fields.Journal.number.description':
    'El número de referencia del asiento contable.',
  'ledgers.fields.Journal.date.label': 'Fecha',
  'ledgers.fields.Journal.date.description': 'La fecha de la transacción.',
  'ledgers.fields.Journal.description.label': 'Descripción',
  'ledgers.fields.Journal.description.description':
    'En qué consistió la transacción.',
  'ledgers.fields.Journal.sourceModule.label': 'Módulo de origen',
  'ledgers.fields.Journal.sourceRef.label': 'Referencia de origen',
  'ledgers.fields.Journal.ledgerId.label': 'Libro contable',
  'ledgers.fields.Journal.ledgerId.description':
    'La política del libro contable que rige este asiento.',
  'ledgers.fields.Journal.idempotencyKey.label': 'Clave de idempotencia',
  'ledgers.fields.Journal.requestDigest.label': 'Huella de solicitud',
  'ledgers.fields.Journal.status.label': 'Estado',
  'ledgers.fields.Journal.status.description':
    'draft (borrador) hasta su finalización; después, posted (contabilizado) o voided (anulado).',
  'ledgers.fields.Journal.postedAt.label': 'Fecha de contabilización',
  'ledgers.fields.Journal.postedAt.description': 'Cuándo se contabilizó.',
  'ledgers.fields.Journal.voidedAt.label': 'Fecha de anulación',
  'ledgers.fields.Journal.voidReason.label': 'Motivo de anulación',
  'ledgers.fields.Journal.metadata.label': 'Metadatos',
  'ledgers.fields.JournalEntry.journalId.label': 'Asiento contable',
  'ledgers.fields.JournalEntry.journalId.description':
    'El asiento contable al que pertenece esta entrada.',
  'ledgers.fields.JournalEntry.accountId.label': 'Cuenta',
  'ledgers.fields.JournalEntry.accountId.description':
    'La cuenta que modifica esta entrada.',
  'ledgers.fields.JournalEntry.counterpartyKind.label': 'Clase de contraparte',
  'ledgers.fields.JournalEntry.counterpartyKind.description':
    'Tipo genérico de contraparte.',
  'ledgers.fields.JournalEntry.counterpartyId.label': 'Contraparte',
  'ledgers.fields.JournalEntry.counterpartyId.description':
    'Identificador genérico de contraparte.',
  'ledgers.fields.JournalEntry.dueDate.label': 'Fecha de vencimiento',
  'ledgers.fields.JournalEntry.dueDate.description':
    'Cuándo vence esta cuenta pendiente de cobro o de pago.',
  'ledgers.fields.JournalEntry.settlesSourceRef.label':
    'Referencia de origen liquidada',
  'ledgers.fields.JournalEntry.debit.label': 'Debe',
  'ledgers.fields.JournalEntry.debit.description':
    'El importe del debe. Cero en una entrada del haber.',
  'ledgers.fields.JournalEntry.credit.label': 'Haber',
  'ledgers.fields.JournalEntry.credit.description':
    'El importe del haber. Cero en una entrada del debe.',
  'ledgers.fields.JournalEntry.currency.label': 'Moneda',
  'ledgers.fields.JournalEntry.currency.description':
    'La moneda de los importes.',
  'ledgers.fields.JournalEntry.exchangeRate.label': 'Tipo de cambio',
  'ledgers.fields.JournalEntry.memo.label': 'Nota',
  'ledgers.fields.JournalEntry.memo.description':
    'Una nota sobre esta entrada.',
  'ledgers.fields.JournalEntry.metadata.label': 'Metadatos',
  'ledgers.fields.Ledger.name.label': 'Nombre',
  'ledgers.fields.Ledger.name.description': 'El nombre del ámbito contable.',
  'ledgers.fields.Ledger.currency.label': 'Moneda',
  'ledgers.fields.Ledger.currency.description':
    'La moneda ISO 4217 utilizada por este libro contable.',
  'ledgers.fields.Ledger.balanceMode.label': 'Modo de balance',
  'ledgers.fields.Ledger.balanceMode.description':
    'El modo tolerant acepta unidades decimales; exact requiere unidades menores enteras.',
} as const;
