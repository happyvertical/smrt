/** Exact Spanish defaults; named placeholders match the English catalog. */
export const spanishMessages: Readonly<Record<string, string>> = {
  'expenses.expense_workflow_preview.duplicate_label':
    'Posible gasto coincidente',
  'expenses.expense_workflow_preview.duplicate_reason':
    'El servidor encontró pruebas de que los recibos coinciden. La persona encargada de la revisión debe decidir.',
  'expenses.expense_workflow_preview.history_label': 'Descripción corregida',
  'expenses.expense_workflow_preview.history_detail':
    'Historial de correcciones proporcionado por la aplicación',
  'expenses.expense_workflow_preview.may_edit_expense': 'Permitir editar gasto',
  'expenses.expense_workflow_preview.correction_workflow':
    'Flujo de corrección',
  'expenses.expense_workflow_preview.example_server_rejection_a_receipt_is_required_by_this_applicatio':
    'Ejemplo de rechazo del servidor: esta aplicación requiere un recibo. Se conservan sus datos y el identificador de solicitud.',
  'expenses.form.costObjectType': 'Tipo de objeto de coste',
  'expenses.form.costObjectId': 'Referencia del objeto de coste',
  'expenses.keypad.open': 'Teclado de importe',
  'expenses.keypad.delete': 'Eliminar último carácter',
  'expenses.keypad.decimal': 'Separador decimal',
  'expenses.receipt.title': 'Adjuntar recibo',
  'expenses.receipt.camera': 'Usar cámara',
  'expenses.receipt.file': 'Archivo del recibo',
  'expenses.receipt.save': 'Adjuntar recibo',
  'expenses.receipt.reselect':
    'Tras un fallo de carga o una recarga de página, seleccione el archivo de nuevo. El servidor debe confirmar el adjunto para considerarlo guardado.',
  'expenses.list.title': 'Gastos',
  'expenses.list.empty': 'No hay gastos para este objeto de coste.',
  'expenses.queue.title': 'Cola de revisión de gastos',
  'expenses.queue.empty': 'No hay gastos pendientes de revisión.',
  'expenses.queue.reason': 'Motivo de rechazo',
  'expenses.queue.approve': 'Aprobar gasto',
  'expenses.queue.reject': 'Rechazar gasto',
  'expenses.form.title': 'Registrar gasto',
  'expenses.form.amount': 'Importe',
  'expenses.form.currency': 'Moneda',
  'expenses.form.incurredOn': 'Fecha del gasto',
  'expenses.form.description': 'Descripción',
  'expenses.form.category': 'Categoría',
  'expenses.form.vendorId': 'Proveedor',
  'expenses.form.commitmentId': 'Compromiso',
  'expenses.form.paidBy': 'Pagado por',
  'expenses.form.paidByProfileId': 'Referencia del perfil del pagador',
  'expenses.form.correctionReason': 'Motivo de corrección',
  'expenses.form.company': 'Empresa',
  'expenses.form.person': 'Persona',
  'expenses.form.choose': 'Ninguna referencia seleccionada',
  'expenses.form.retained': 'Referencia conservada: {reference}',
  'expenses.form.date_help': 'Fecha de calendario (YYYY-MM-DD).',
  'expenses.form.amount_help':
    'Introduzca importes monetarios habituales, por ejemplo 125.00 CAD. El servidor valida la precisión de la moneda.',
  'expenses.form.save': 'Guardar gasto',
  'expenses.form.correct': 'Guardar corrección',
  'expenses.form.readonly': 'Este gasto es de solo lectura.',
  'expenses.form.uncertain':
    'El resultado es incierto. Se conservan sus datos y la identidad de solicitud; siga las instrucciones de reintento de la aplicación.',
  'expenses.review.title': 'Revisión de gasto',
  'expenses.review.duplicates': 'Posibles duplicados',
  'expenses.review.no_duplicates': 'No se proporcionaron posibles duplicados.',
  'expenses.review.history': 'Historial de correcciones y revisiones',
  'expenses.review.no_history': 'No se proporcionó historial.',
  'expenses.metadata.expense_list': 'Lista de gastos',
  'expenses.metadata.authorized_expenses_per_cost_object':
    'Gastos autorizados por objeto de coste',
  'expenses.metadata.receipt_capture': 'Captura de recibo',
  'expenses.metadata.camera_and_native_multipart_receipt_attachment':
    'Cámara y adjunto de recibo multipartes nativo',
  'expenses.metadata.expense_review_queue': 'Cola de revisión de gastos',
  'expenses.metadata.native_approve_and_reject_with_retained_reason':
    'Aprobación y rechazo nativos con motivo conservado',
  'expenses.metadata.expense_entry': 'Entrada de gasto',
  'expenses.metadata.native_retained_value_purchase_and_expense_entry':
    'Entrada nativa de compras y gastos con valores conservados',
  'expenses.metadata.expense_review': 'Revisión de gasto',
  'expenses.metadata.duplicate_correction_review_and_private_receipt_composition':
    'Revisión de duplicados o correcciones y composición privada de recibos',
  'expenses.metadata.expenses': 'Gastos',
  'expenses.metadata.expense_entry_receipt_and_duplicate_review':
    'Entrada de gastos, recibos y revisión de duplicados',
  'expenses.metadata.purchase_entry_receipts_and_duplicate_review':
    'Entrada de compras, recibos y revisión de duplicados',
  'expenses.metadata.expense_workflow': 'Flujo de gastos',
  'expenses.metadata.native_purchase_entry_with_rejected_value_retention_and_receipt_review':
    'Entrada nativa de compras con conservación de valores rechazados y revisión de recibos.',
  'expenses.metadata.mock': 'Simulación',
  'expenses.recipes.expenses': 'Gastos',
  'expenses.recipes.record_what_the_business_spends_with_receipts_and_review_it':
    'Registre los gastos del negocio con sus recibos y revíselos.',
  'expenses.recipes.accounting': 'Contabilidad',
  'expenses.recipes.your_books_accounts_journals_and_balances':
    'Sus libros: cuentas, asientos y saldos.',
  'expenses.recipes.costs_you_have_paid_with_the_receipt_and_who_paid':
    'Gastos pagados, con el recibo y quién los pagó.',
  'expenses.recipes.date': 'Fecha',
  'expenses.recipes.the_date_on_the_receipt_as_yyyy_mm_dd':
    'La fecha del recibo, en formato YYYY-MM-DD.',
  'expenses.recipes.one_word_such_as_material_travel_freight_or_other':
    'Una palabra, como material, viaje, transporte u otro.',
  'expenses.recipes.vendor': 'Proveedor',
  'expenses.recipes.person_who_paid': 'Persona que pagó',
  'expenses.recipes.who_paid_out_of_their_own_pocket_when_a_person_paid':
    'Quién pagó de su bolsillo cuando pagó una persona.',
  'expenses.recipes.charged_to': 'Imputado a',
  'expenses.recipes.the_job_project_or_client_the_cost_belongs_to':
    'El trabajo, proyecto o cliente al que corresponde el gasto.',
  'expenses.recipes.the_recorded_amount_paid_back_to_the_person_who_paid':
    'El importe registrado reembolsado a la persona que pagó.',
};
