/** Exact Spanish field labels; stored values and protocol IDs are never translated. */
export const fieldSpanishMessages: Readonly<Record<string, string>> = {
  'expenses.fields.Expense.costObjectType.label': 'Tipo de objeto de coste',
  'expenses.fields.Expense.costObjectId.label': 'ID de objeto de coste',
  'expenses.fields.Expense.category.label': 'Categoría',
  'expenses.fields.Expense.description.label': 'Descripción',
  'expenses.fields.Expense.amount.label': 'Importe',
  'expenses.fields.Expense.currency.label': 'Moneda',
  'expenses.fields.Expense.financialBreakdown.label': 'Desglose financiero',
  'expenses.fields.Expense.supplierPayableJson.label':
    'Importe por pagar al proveedor (JSON)',
  'expenses.fields.Expense.paidByName.label': 'Nombre del pagador',
  'expenses.fields.Expense.refundOfId.label': 'Original reembolsado',
  'expenses.fields.Expense.refundRecipient.label': 'Destinatario del reembolso',
  'expenses.fields.Expense.incurredOn.label': 'Fecha del gasto',
  'expenses.fields.Expense.recordedAt.label': 'Fecha de registro',
  'expenses.fields.Expense.recordedByProfileId.label': 'Perfil que registró',
  'expenses.fields.Expense.paidBy.label': 'Pagado por',
  'expenses.fields.Expense.paidByProfileId.label': 'Perfil del pagador',
  'expenses.fields.Expense.vendorId.label': 'Proveedor',
  'expenses.fields.Expense.commitmentId.label': 'Compromiso',
  'expenses.fields.Expense.commitmentLineId.label': 'Línea de compromiso',
  'expenses.fields.Expense.reviewStatus.label': 'Estado de revisión',
  'expenses.fields.Expense.reviewedByProfileId.label': 'Perfil que revisó',
  'expenses.fields.Expense.reviewedAt.label': 'Fecha de revisión',
  'expenses.fields.Expense.reviewNote.label': 'Nota de revisión',
  'expenses.fields.Expense.duplicateOfId.label': 'Original duplicado',
  'expenses.fields.Expense.reimbursable.label': 'Reembolsable',
  'expenses.fields.Expense.reimbursedAmount.label': 'Importe reembolsado',
  'expenses.fields.Expense.reimbursedAt.label': 'Fecha de reembolso',
  'expenses.fields.Expense.reimbursementReference.label':
    'Referencia de reembolso',
  'expenses.fields.Expense.activeAllocationRevisionId.label':
    'Revisión de asignación activa',
  'expenses.fields.ExpenseAllocationRevision.kind.label': 'Tipo',
  'expenses.fields.ExpenseAllocationRevision.sourceCostObjectType.label':
    'Tipo del objeto de coste de origen',
  'expenses.fields.ExpenseAllocationRevision.sourceCostObjectId.label':
    'ID del objeto de coste de origen',
  'expenses.fields.ExpenseAllocationRevision.incurredOn.label':
    'Fecha del gasto',
  'expenses.fields.ExpenseAllocationRevision.paidBy.label': 'Pagado por',
  'expenses.fields.ExpenseAllocationRevision.reimbursable.label':
    'Reembolsable',
  'expenses.fields.ExpenseAllocationRevision.hasSupplierTax.label':
    'Con impuestos del proveedor',
  'expenses.fields.ExpenseAllocationRevision.basisEqualsGross.label':
    'Base igual al bruto',
  'expenses.fields.ExpenseAllocationRevision.sourceExpenseId.label':
    'Gasto de origen',
  'expenses.fields.ExpenseAllocationRevision.previousRevisionId.label':
    'Revisión anterior',
  'expenses.fields.ExpenseAllocationRevision.requestId.label':
    'ID de solicitud',
  'expenses.fields.ExpenseAllocationRevision.requestFingerprint.label':
    'Huella de solicitud',
  'expenses.fields.ExpenseAllocationRevision.sourceFingerprint.label':
    'Huella de origen',
  'expenses.fields.ExpenseAllocationRevision.sourceFingerprintNonce.label':
    'Valor único de la huella de origen',
  'expenses.fields.ExpenseAllocationRevision.sourceRevision.label':
    'Revisión de origen',
  'expenses.fields.ExpenseAllocationRevision.amountMinor.label':
    'Importe en unidades menores',
  'expenses.fields.ExpenseAllocationRevision.currency.label': 'Moneda',
  'expenses.fields.ExpenseAllocationRevision.reviewedByProfileId.label':
    'Perfil que revisó',
  'expenses.fields.ExpenseAllocationRevision.reviewedByUserId.label':
    'Usuario que revisó',
  'expenses.fields.ExpenseAllocationRevision.reviewEvidence.label':
    'Pruebas de revisión',
  'expenses.fields.ExpenseAllocationPortion.sourceExpenseId.label':
    'Gasto de origen',
  'expenses.fields.ExpenseAllocationPortion.revisionId.label': 'Revisión',
  'expenses.fields.ExpenseAllocationPortion.portionKey.label':
    'Clave de porción',
  'expenses.fields.ExpenseAllocationPortion.costObjectType.label':
    'Tipo de objeto de coste',
  'expenses.fields.ExpenseAllocationPortion.costObjectId.label':
    'ID de objeto de coste',
  'expenses.fields.ExpenseAllocationPortion.costCodeRef.label':
    'Referencia de código de coste',
  'expenses.fields.ExpenseAllocationPortion.amountMinor.label':
    'Importe en unidades menores',
  'expenses.fields.ExpenseAllocationPortion.currency.label': 'Moneda',
  'expenses.fields.ExpenseAllocationBilling.sourceExpenseId.label':
    'Gasto de origen',
  'expenses.fields.ExpenseAllocationBilling.portionId.label': 'Porción',
  'expenses.fields.ExpenseAllocationBilling.invoiceId.label': 'Factura',
  'expenses.fields.ExpenseAllocationBilling.draftType.label':
    'Tipo de borrador',
  'expenses.fields.ExpenseAllocationBilling.draftId.label': 'ID de borrador',
  'expenses.fields.ExpenseAllocationBilling.invoiceLineId.label':
    'Línea de factura',
  'expenses.fields.ExpenseAllocationBilling.requestId.label': 'ID de solicitud',
  'expenses.fields.ExpenseAllocationBilling.requestFingerprint.label':
    'Huella de solicitud',
  'expenses.fields.ExpenseAllocationBilling.relatedReservationId.label':
    'Reserva relacionada',
  'expenses.fields.ExpenseAllocationBilling.kind.label': 'Tipo',
  'expenses.fields.ExpenseReceipt.expenseId.label': 'Gasto',
  'expenses.fields.ExpenseReceipt.assetId.label': 'Archivo',
  'expenses.fields.ExpenseReceipt.uploadedByProfileId.label':
    'Perfil que subió',
  'expenses.fields.ExpenseReceipt.filename.label': 'Nombre de archivo',
  'expenses.fields.ExpenseReceipt.mimeType.label': 'Tipo MIME',
  'expenses.fields.ExpenseReceipt.byteCount.label': 'Número de bytes',
  'expenses.fields.ExpenseReceipt.contentSha256.label': 'SHA-256 del contenido',
};
