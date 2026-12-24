/** Spanish translations preserve identifiers and user-provided values. */
export const spanishMessages = {
  'app_shell.business_settings.title': 'Configuración de la empresa',
  'app_shell.business_settings.description':
    'Elige los datos y las políticas para los documentos nuevos.',
  'app_shell.business_settings.organizationName': 'Nombre de la empresa',
  'app_shell.business_settings.organizationAddress': 'Dirección de la empresa',
  'app_shell.business_settings.contactEmail':
    'Correo electrónico de la empresa',
  'app_shell.business_settings.invoiceTerms':
    'Condiciones de pago de las facturas',
  'app_shell.business_settings.invoiceDueDays':
    'Días hasta el vencimiento de la factura',
  'app_shell.business_settings.invoiceTax': 'Política fiscal de las facturas',
  'app_shell.business_settings.invoiceNumbering': 'Numeración de facturas',
  'app_shell.business_settings.purchaseOrderNumbering':
    'Numeración de órdenes de compra',
  'app_shell.business_settings.explicit_no_tax': 'No se aplica ningún impuesto',
  'app_shell.business_settings.explicit_tax_rate':
    'Aplicar una tasa de impuesto fija',
  'app_shell.business_settings.tax_percent': 'Tasa de impuesto (%)',
  'app_shell.business_settings.prefix': 'Prefijo',
  'app_shell.business_settings.include_year': 'Incluir el año de emisión',
  'app_shell.business_settings.padding': 'Cantidad de dígitos',
  'app_shell.business_settings.start': 'Primer número',
  'app_shell.business_settings.manual':
    'Permitir al propietario introducir un número',
  'app_shell.business_settings.deferred': 'Decidir más tarde',
  'app_shell.business_settings.confirmed': 'Confirmado anteriormente',
  'app_shell.business_settings.workbook_suggestion':
    'Sugerencia del libro: {value} ({sheet}, {cell})',
  'app_shell.business_settings.use_workbook_suggestion':
    'Usar la sugerencia del libro para {field}',
  'app_shell.business_settings.workbook_title':
    'Confirma los datos de la empresa',
  'app_shell.business_settings.workbook_description':
    'Estos datos estarán disponibles en futuros documentos. Al aplicar el libro se guardan con la aplicación.',
  'app_shell.business_settings.workbook_blocker':
    'Confirma los datos de la empresa en la revisión del libro antes de aplicarlo.',
  'app_shell.business_settings.workbook_required':
    'Introduce los datos de la empresa que requiere este libro.',
  'app_shell.business_settings.settings_changed':
    'La configuración de la empresa cambió. Revisa los datos actuales e inténtalo de nuevo.',
  'app_shell.business_settings.settings_invalid':
    'Introduce datos válidos de la empresa para revisar.',
  'app_shell.business_settings.submit_confirmation': 'Confirmar datos',
  'app_shell.business_settings.submit_review':
    'Revisar la configuración de la empresa',
  'app_shell.business_settings.summary':
    'Cambiar la configuración de la empresa',
  'app_shell.business_settings.set_policy': 'Definir la política de numeración',
  'app_shell.invoice_preparation.save': 'Guardar borrador de factura',
  'app_shell.invoice_preparation.saving': 'Guardando borrador…',
  'app_shell.invoice_preparation.destination': 'Lista de facturas',
  'app_shell.invoice_preparation.no_customer_link':
    'Conservar el nombre del comprador de la venta',
  'app_shell.invoice_preparation.tax_basis':
    'Impuesto predeterminado de la empresa, {rate} del subtotal de los artículos',
  'app_shell.invoice_preparation.save_failed':
    'No se pudo guardar el borrador. Inténtalo de nuevo.',
  'app_shell.invoice_preparation.existing':
    'Esta venta ya tiene una factura en esta lista.',
  'app_shell.invoice_preparation.recovered':
    'Ya se guardó una factura. Tus datos siguen aquí si quieres crear otro borrador.',
  'app_shell.invoice_preparation.open_existing': 'Abrir la factura existente',
  'app_shell.invoice_preparation.create_another': 'Crear otro borrador',
  'app_shell.invoice_preparation.origin_removed':
    'Se eliminó la factura anterior. Revisa estos datos antes de guardar una factura de reemplazo.',
  'app_shell.invoice_preparation.save_stale':
    'Los datos del borrador cambiaron. Vuelve a cargar la página y revísalos.',
  'app_shell.invoice_preparation.review_saved':
    'Revisa el comprador, la dirección de facturación, los datos de la empresa, las fechas y las condiciones de pago antes de guardar. El borrador usa los artículos y precios registrados en la venta.',
  'app_shell.transaction_print.preview': 'Vista previa de impresión',
  'app_shell.transaction_print.back': 'Volver al registro',
  'app_shell.transaction_print.action': 'Imprimir o guardar PDF',
  'app_shell.transaction_print.paper': 'Tamaño de papel',
  'app_shell.transaction_print.a4': 'A4',
  'app_shell.transaction_print.letter': 'Carta',
  'app_shell.transaction_print.unavailable': 'Transacción no disponible.',
  'app_shell.transaction_print.blocked':
    'Aún no se puede imprimir este documento',
  'app_shell.transaction_print.browser_failure':
    'Esta ventana no pudo abrir el cuadro de impresión. Inicia sesión en la aplicación desde un navegador compatible.',
  'app_shell.transaction_print.native_action':
    'Usa Archivo → Imprimir (⌘P) si está disponible en la aplicación de escritorio.',
  'app_shell.transaction_print.sale': 'Resumen de venta',
  'app_shell.transaction_print.order': 'Pedido',
  'app_shell.transaction_print.invoice': 'Borrador de factura',
  'app_shell.transaction_print.issued-invoice': 'Factura',
  'app_shell.transaction_print.issued-purchase-order': 'Orden de compra',
  'app_shell.transaction_print.purchase-order': 'Borrador de orden de compra',
  'app_shell.transaction_print.sale_note':
    'Registro de venta · Pago sin verificar',
  'app_shell.transaction_print.order_note':
    'Registro de pedido · Pago sin verificar',
  'app_shell.transaction_print.archived': 'Registro archivado',
  'app_shell.transaction_print.reference': 'Referencia',
  'app_shell.transaction_print.date': 'Fecha',
  'app_shell.transaction_print.from': 'De',
  'app_shell.transaction_print.to': 'Para',
  'app_shell.transaction_print.buyer': 'Comprador',
  'app_shell.transaction_print.supplier': 'Proveedor',
  'app_shell.transaction_print.status': 'Estado del registro',
  'app_shell.transaction_print.due': 'Fecha de vencimiento',
  'app_shell.transaction_print.delivery': 'Fecha de entrega',
  'app_shell.transaction_print.terms': 'Condiciones',
  'app_shell.transaction_print.missing': 'Sin registrar',
  'app_shell.transaction_print.description': 'Descripción',
  'app_shell.transaction_print.lines': 'Partidas de la transacción',
  'app_shell.transaction_print.quantity': 'Cantidad',
  'app_shell.transaction_print.unit_price': 'Precio unitario',
  'app_shell.transaction_print.amount': 'Importe',
  'app_shell.transaction_print.subtotal': 'Subtotal',
  'app_shell.transaction_print.tax': 'Impuestos',
  'app_shell.transaction_print.discount': 'Descuento',
  'app_shell.transaction_print.total': 'Total',
  'app_shell.transaction_print.lines-unavailable':
    'Tu cuenta no tiene acceso a la lista completa de partidas.',
  'app_shell.transaction_print.too-many-lines':
    'Esta transacción supera el límite de partidas para imprimir.',
  'app_shell.transaction_print.no-lines': 'Añade las partidas al registro.',
  'app_shell.transaction_print.missing-line-details':
    'A algunas partidas les faltan descripciones o cantidades.',
  'app_shell.transaction_print.missing-amounts':
    'A algunas partidas les faltan importes válidos.',
  'app_shell.transaction_print.currency-unavailable':
    'La moneda falta o no está clara.',
  'app_shell.transaction_print.total-unavailable':
    'El registro no tiene un total verificado.',
  'app_shell.transaction_print.totals-mismatch':
    'El total registrado y los importes de las partidas no coinciden.',
  'app_shell.transaction_print.missing-header-details':
    'Faltan las partes, la fecha o la referencia en el registro.',
  'app_shell.workbook_design.title': 'Aplicación propuesta',
  'app_shell.workbook_design.keep_history_rows':
    'Mantener separadas las filas históricas',
  'app_shell.workbook_design.currency_missing':
    'Añade un código de moneda explícito, como (CAD) o (USD), al encabezado del precio o importe de venta, o usa un formato de celda con el código de moneda. Sube el archivo corregido. Tu hoja de cálculo actual está guardada.',
  'app_shell.workbook_design.operation_choices': 'Tareas que puedes añadir',
  'app_shell.workbook_design.currency_conflict':
    'El libro indica monedas contradictorias para importes que se usan juntos. Corrige los códigos en las columnas de moneda, los encabezados de importe o los formatos de celda y sube el archivo corregido.',
  'app_shell.workbook_design.currency_required':
    'El libro necesita un código de moneda para estos importes. Indica la moneda en la que ya están expresados para continuar con el libro guardado.',
  'app_shell.workbook_design.currency_label': 'Código de moneda del libro',
  'app_shell.workbook_design.currency_help':
    'Introduce un código de tres letras, como CAD, para identificar la moneda de los importes seleccionados tal como se ingresaron.',
  'app_shell.workbook_design.currency_question': '¿Qué moneda usa tu libro?',
  'app_shell.workbook_design.currency_submit': 'Confirmar moneda',
  'app_shell.workbook_design.sale_setup_title': 'Configurar ventas',
  'app_shell.workbook_design.sale_setup_help':
    'Cada fila de ventas del libro se conserva por separado. Las existencias iniciales se toman del libro. Una vez que revises y apliques la propuesta, contabilizar una venta nueva deducirá sus artículos de las existencias.',
  'app_shell.workbook_design.sale_setup_pair': 'Tablas de ventas y existencias',
  'app_shell.workbook_design.sale_setup_pair_name': '{source} con {target}',
  'app_shell.workbook_design.sale_setup_pick_pair':
    'Elige las tablas de ventas y existencias',
  'app_shell.workbook_design.sale_setup_balance':
    'Columna de existencias actuales',
  'app_shell.workbook_design.sale_setup_pick_balance': 'Elige una columna',
  'app_shell.workbook_design.sale_setup_submit': 'Reconstruir con ventas',
  'app_shell.workbook_design.invalid_format':
    'El asistente devolvió una respuesta que la importación no pudo leer.',
  'app_shell.workbook_design.unsupported_source':
    'La importación no pudo usar los datos del libro indicados en la propuesta. Identifica la hoja y las columnas que debería usar la aplicación.',
  'app_shell.workbook_design.unverified_design':
    'La importación no pudo verificar la aplicación propuesta con los datos del libro. Describe qué registras en el libro y qué debe hacer la aplicación.',
  'app_shell.workbook_design.unverified_tasks':
    'La importación no pudo verificar que el libro permita una tarea sugerida. Describe lo que haces a diario y qué hoja o columnas utilizas.',
  'app_shell.workbook_design.unverified_binding':
    'La importación no pudo verificar la correspondencia entre la aplicación propuesta y el libro. Indica las hojas y columnas de origen de los registros y sus vínculos.',
  'app_shell.workbook_design.clarification_label': 'Aclara lo que necesitas',
  'app_shell.workbook_design.clarification_help':
    'Tu libro está guardado. Dile al asistente qué necesitas e indica los nombres de las hojas o columnas si ayudan a aclararlo.',
  'app_shell.workbook_design.clarification_submit':
    'Planificar con la aclaración',
  'app_shell.workbook_design.operation_help':
    'Elige una tarea para reconstruir la propuesta y revisarla.',
  'app_shell.workbook_design.operation_sale': 'Registrar una venta',
  'app_shell.workbook_design.operation_sale_sources':
    'Configura las ventas futuras con {source} y {target}.',
  'app_shell.workbook_design.operation_related': 'Añadir {source} a {target}',
  'app_shell.workbook_design.revising': 'Reconstruyendo la propuesta…',
  'app_shell.workbook_design.designing': 'Diseñando tu aplicación',
  'app_shell.workbook_design.binding': 'Asignando datos del libro de cálculo',
  'app_shell.workbook_design.previous':
    'Esta es tu propuesta anterior. La aplicación revisada aún debe pasar las comprobaciones.',
  'app_shell.workbook_design.activities': 'Lo que entendió el asistente',
  'app_shell.workbook_design.observed': 'Del libro de cálculo',
  'app_shell.workbook_design.inferred': 'Deducción',
  'app_shell.workbook_design.tasks': 'Qué puedes hacer',
  'app_shell.workbook_design.data': 'Cómo se organizan tus datos',
  'app_shell.workbook_design.visible': 'En la navegación',
  'app_shell.workbook_design.supporting': 'Datos de apoyo',
  'app_shell.workbook_design.questions': 'Preguntas a considerar',
  'app_shell.workbook_design.source_captions': 'Títulos de las hojas',
  'app_shell.workbook_design.source_captions_help':
    'Estas celdas de título están encima de las tablas de datos y quedarán fuera de la importación.',
  'app_shell.workbook_design.receipt_history':
    'El libro de cálculo respalda {headers} recibos históricos con {lines} artículos.',
  'app_shell.workbook_design.revision_label': 'Pedir una revisión',
  'app_shell.workbook_design.revision_help':
    'Dile al asistente qué cambiar. Podrás revisar la propuesta cuando vuelva a comprobar la aplicación y la importación.',
  'app_shell.workbook_design.revision_submit': 'Reconstruir propuesta',
  'app_shell.workbook_design.revision_changed':
    'La propuesta cambió. Revisa la última versión y vuelve a enviar tu solicitud.',
  'app_shell.workbook_design.revision_failed':
    'No se pudo confirmar la solicitud de revisión. Comprueba el estado de la importación antes de reintentar.',
  'app_shell.command_summary.set_app_experience':
    'Configurar las tareas y la navegación de inicio',
  'app_shell.command_summary.remove_transaction':
    'Quitar la vista de transacciones de {modelName}',
  'app_shell.command_summary.define_transaction':
    'Configurar la vista de transacciones de {modelName}',
  'app_shell.command_summary.define_transaction_roles':
    'Configurar la vista de transacciones de {modelName} con {lineModel}, vinculada por {parentField}, con {quantity} y {unitPrice} para los importes',
  'app_shell.command_summary.remove_transaction_roles':
    'Quitar la vista de transacciones de {modelName} vinculada a {lineModel} por {parentField}, con {quantity} y {unitPrice} para los importes. Conservar los registros guardados.',
  'app_shell.reducer.removing_transaction':
    'Quitando una vista de transacciones',
  'app_shell.document_draft.invoice': 'Preparar factura',
  'app_shell.document_draft.purchase_order': 'Preparar orden de compra',
  'app_shell.invoice_preparation.title': 'Preparar una factura',
  'app_shell.invoice_preparation.back_to_sale': 'Volver a la venta',
  'app_shell.invoice_preparation.sale_date': 'Fecha de venta',
  'app_shell.invoice_preparation.sale_customer': 'Cliente de la venta',
  'app_shell.invoice_preparation.missing': 'Sin registrar',
  'app_shell.invoice_preparation.review_title':
    'Datos de la factura por revisar',
  'app_shell.invoice_preparation.review_fields':
    'Confirma el cliente y la dirección de facturación, los datos de tu empresa, el número y la fecha de la factura y las condiciones de pago, los impuestos o descuentos que correspondan.',
  'app_shell.invoice_preparation.transfer':
    'Abre un borrador de factura, introduce los datos confirmados y añade las líneas usando la venta anterior como referencia.',
  'app_shell.invoice_preparation.add_template':
    'Añade la plantilla {template} desde Plantillas y aplica el cambio para habilitar los borradores de factura.',
  'app_shell.invoice_preparation.incompatible_currency':
    'Esta aplicación no tiene un editor de facturas con la moneda y los decimales de la venta ({currency}).',
  'app_shell.invoice_preparation.currency_missing':
    'Esta venta no tiene una moneda registrada para usar en un editor de facturas.',
  'app_shell.invoice_preparation.templates': 'Abrir plantillas',
  'app_shell.invoice_preparation.unavailable':
    'Abre una venta guardada y accesible con todos los artículos para preparar una factura.',
  'app_shell.invoice_preparation.draft': 'Borrador',
  'app_shell.invoice_preparation.organization': 'Tu empresa',
  'app_shell.invoice_preparation.organization_address':
    'Dirección de tu empresa',
  'app_shell.invoice_preparation.customer': 'Facturar a',
  'app_shell.invoice_preparation.customer_address': 'Dirección de facturación',
  'app_shell.invoice_preparation.reference': 'Número de factura',
  'app_shell.invoice_preparation.invoice_date': 'Fecha de factura',
  'app_shell.invoice_preparation.due_date': 'Fecha de vencimiento',
  'app_shell.invoice_preparation.terms': 'Condiciones de pago',
  'app_shell.invoice_preparation.tax': 'Impuesto',
  'app_shell.invoice_preparation.discount': 'Descuento',
  'app_shell.invoice_preparation.preview':
    'Vista previa del borrador de factura',
  'app_shell.invoice_preparation.edit_draft': 'Editar datos del borrador',
  'app_shell.invoice_preparation.keep_records':
    'Guardar un registro de la factura',
  'app_shell.invoice_preparation.item_subtotal':
    'Subtotal de los artículos de la venta',
  'app_shell.invoice_preparation.source_items':
    'La vista previa incluye todos los artículos de esta venta con sus precios registrados.',
  'app_shell.invoice_preparation.amount_help':
    'Introduce el impuesto y el descuento en {currency} y usa un punto para los decimales. Escribe cero cuando hayas confirmado que un importe no aplica. La vista previa muestra el total cuando introduces ambos.',
  'app_shell.invoice_preparation.invalid_money':
    'Para el impuesto y el descuento, introduce un importe no negativo con los decimales de la venta.',
  'app_shell.invoice_preparation.invalid_date':
    'Comprueba ambas fechas. La fecha de vencimiento debe ser igual o posterior a la fecha de factura.',
  'app_shell.invoice_preparation.unsaved_preview':
    'Los datos de la vista previa son temporales. Usa el editor de facturas para guardar un registro.',
  'app_shell.home.other_records': 'Otros registros',
  'app_shell.experience.choose_parent':
    'Elige un registro de {model} para continuar.',
  'app_shell.experience.choose_record': 'Elegir {record}',
  'app_shell.sale.add_later': 'Añadir artículos más tarde',
  'app_shell.sale.add_now': 'Añadir artículos ahora',
  'app_shell.sale.draft_hint':
    'Guarda la venta y ábrela para añadir artículos y registrarla.',
  'app_shell.sale.add_item': 'Añadir artículo',
  'app_shell.sale.post': 'Registrar venta',
  'app_shell.sale.posting': 'Registrando venta…',
  'app_shell.sale.line': 'Artículo {number}',
  'app_shell.sale.remove': 'Quitar artículo',
  'app_shell.sale.total': 'Total de la venta',
  'app_shell.sale.invalid':
    'Elige un producto e introduce una cantidad entera positiva y un precio unitario positivo para cada artículo.',
  'app_shell.sale.retry':
    'La aplicación no pudo confirmar el resultado. Inténtalo de nuevo para comprobar y finalizar esta misma venta.',
  'app_shell.sale.no_stock':
    'Añade un producto a Existencias antes de registrar una venta.',
  'app_shell.sale.stock_limit':
    'Este selector muestra los primeros {count} productos.',
  'app_shell.sale.posted': 'Venta registrada',
  'app_shell.stock.add_product': 'Añadir producto',
  'app_shell.stock.workbook_note':
    'Las existencias se actualizan al registrar una venta. Otras columnas del libro pueden mostrar valores guardados al importar.',
  'app_shell.sale.changes_waiting':
    'Aplica o descarta los cambios pendientes antes de registrar esta venta.',
  'app_shell.sale.review_changes': 'Revisar cambios pendientes',
  'app_shell.sale.back_to_sale': 'Volver a la venta',
  'app_shell.transaction_detail.draft_sale': 'Venta en borrador',
  'app_shell.transaction_detail.organization': 'Organización',
  'app_shell.transaction_detail.address': 'Dirección',
  'app_shell.transaction_detail.due_date': 'Fecha de vencimiento',
  'app_shell.transaction_detail.terms': 'Condiciones',
  'app_shell.transaction_detail.items': 'Artículos',
  'app_shell.transaction_detail.item_unit': 'Artículo / unidad',
  'app_shell.transaction_detail.quantity': 'Cant.',
  'app_shell.transaction_detail.unit_price': 'Precio unitario',
  'app_shell.transaction_detail.amount': 'Importe',
  'app_shell.transaction_detail.product': 'Ver producto',
  'app_shell.transaction_detail.product_for': 'Ver producto para {item}',
  'app_shell.transaction_detail.line': 'Ver detalles de la línea',
  'app_shell.transaction_detail.line_for': 'Ver detalles de la línea de {item}',
  'app_shell.transaction_detail.lines_unavailable':
    'Los artículos no están disponibles.',
  'app_shell.transaction_detail.too_many_lines':
    'Hay demasiados artículos para mostrar la lista completa aquí.',
  'app_shell.transaction_detail.no_items': 'Todavía no hay artículos.',
  'app_shell.transaction_detail.subtotal': 'Subtotal',
  'app_shell.transaction_detail.discount': 'Descuento',
  'app_shell.transaction_detail.tax': 'Impuestos',
  'app_shell.transaction_detail.total': 'Total',
  'app_shell.transaction_detail.totals_mismatch':
    'El total registrado difiere de los importes mostrados.',
  'app_shell.transaction_detail.meta_posted': 'Registrada',
  'app_shell.transaction_detail.meta_imported': 'Importada',
  'app_shell.transaction_detail.archived_sale': 'Venta histórica importada.',
  'app_shell.transaction_detail.open_editable_parent':
    'Abre una transacción editable para añadir un artículo.',
  'app_shell.transaction_detail.back': 'Volver a {model}',
  'app_shell.transaction_detail.open_sale': 'Abrir resumen de venta imprimible',
  'app_shell.transaction_detail.open_invoice': 'Abrir factura imprimible',
  'app_shell.transaction_detail.open_purchase_order':
    'Abrir orden de compra imprimible',
  'app_shell.transaction_detail.open_order': 'Abrir pedido imprimible',
  'app_shell.legacy_number.title': 'Revisar la referencia histórica',
  'app_shell.legacy_number.reference': 'Referencia histórica',
  'app_shell.legacy_number.source_date': 'Fecha de origen',
  'app_shell.legacy_number.series': 'Serie oficial',
  'app_shell.legacy_number.invoice': 'Factura',
  'app_shell.legacy_number.purchase_order': 'Orden de compra',
  'app_shell.legacy_number.official_number': 'Número oficial',
  'app_shell.legacy_number.reserve_note':
    'Al reservar este número, se añade a la serie oficial. El documento importado no cambia.',
  'app_shell.legacy_number.reserve': 'Reservar número oficial',
  'app_shell.legacy_number.keep': 'Conservar como referencia histórica',
  'app_shell.legacy_number.pattern_conflict':
    'Esta referencia no coincide con el formato de numeración actual.',
  'app_shell.legacy_number.number_conflict':
    'Este número ya está reservado en la serie oficial.',
  'app_shell.legacy_number.source_conflict':
    'Este registro ya tiene una reserva en la serie oficial.',
  'app_shell.legacy_number.changed':
    'El registro o la configuración de numeración cambió. Revisa los datos actuales antes de volver a intentarlo.',
  'app_shell.legacy_number.invalid':
    'No se pudo leer la confirmación. Recarga la página y vuelve a intentarlo.',
  'app_shell.transaction_issue.invoice': 'Emitir factura',
  'app_shell.transaction_issue.purchase_order': 'Emitir orden de compra',
  'app_shell.transaction_issue.back': 'Volver al borrador',
  'app_shell.transaction_issue.explanation':
    'Al emitir el documento, se asigna el número oficial y se conserva una copia. No se envía el documento ni se registra ningún pago.',
  'app_shell.transaction_issue.manual_number':
    'Número oficial alternativo (opcional)',
  'app_shell.transaction_issue.missing_details':
    'Confirma los datos de la empresa y de la contraparte, los importes de las líneas y el impuesto antes de emitir el documento.',
  'app_shell.transaction_issue.settings': 'Configuración de la empresa',
  'app_shell.transaction_issue.unavailable':
    'No se puede emitir este borrador.',
  'app_shell.transaction_issue.invalid':
    'La solicitud de emisión está incompleta. Vuelve a cargar el borrador e inténtalo de nuevo.',
  'app_shell.transaction_issue.retry':
    'No se pudo emitir el documento. Revisa el borrador, la configuración y el número oficial, y vuelve a intentarlo.',
  'app_shell.transaction_detail.prepare_invoice': 'Preparar factura',
  'app_shell.workbook_sales.title': 'Ventas e inventario',
  'app_shell.workbook_sales.summary':
    'La aplicación comenzará con {stock} registros de existencias y {history} filas de ventas históricas por un total de {total}.',
  'app_shell.workbook_sales.posting':
    'Las ventas históricas conservan los saldos de existencias del libro. Las ventas nuevas pueden incluir varios artículos y actualizan las existencias al registrarse.',
  'app_shell.workbook_sales.unified_title': 'Ventas',
  'app_shell.workbook_sales.unified_items': 'Artículos de venta',
  'app_shell.workbook_sales.unified_totals':
    'Ventas importadas: {sales} · Artículos de venta importados: {items}',
  'app_shell.workbook_sales.unified_revenue':
    'Ingresos por ventas importadas: {total}',
  'app_shell.workbook_sales.unified_rows':
    'Cada fila de ventas del libro se convierte en una venta con un artículo.',
  'app_shell.workbook_sales.unified_customer_date':
    'Los clientes que seleccionaste se agrupan por fecha. Las demás filas se mantienen como ventas individuales.',
  'app_shell.workbook_sales.unified_receipts':
    'Los identificadores de recibo verificados agrupan las filas del libro en ventas con sus artículos.',
  'app_shell.workbook_decisions.history_title': 'Ventas históricas',
  'app_shell.workbook_decisions.history_evidence':
    '{source} no tiene números de recibo verificados para estas filas. Inicialmente cada fila se trata como una venta para conservar las compras por separado.',
  'app_shell.workbook_decisions.history_policy':
    '¿Cómo se deben importar estas ventas?',
  'app_shell.workbook_decisions.rows_choice':
    'Mantener una venta por fila del libro',
  'app_shell.workbook_decisions.group_choice':
    'Agrupar ventas por cliente y fecha',
  'app_shell.workbook_decisions.rows_preview':
    'Una venta por fila: {rows} ventas.',
  'app_shell.workbook_decisions.buyer_column': 'Columna del cliente',
  'app_shell.workbook_decisions.date_column': 'Columna de la fecha de venta',
  'app_shell.workbook_decisions.exceptions': 'Clientes que se agruparán',
  'app_shell.workbook_decisions.exceptions_help':
    'Selecciona un cliente solo si sus filas de la misma fecha pertenecen a un solo pedido. Deja sin marcar a los clientes cuyas compras del mismo día puedan ser pedidos distintos.',
  'app_shell.workbook_decisions.channel_exceptions':
    'Las filas de {channels} se mantienen separadas porque estos nombres corresponden a canales de venta.',
  'app_shell.workbook_decisions.group_preview':
    'Ventas previstas: {sales} · Ventas agrupadas: {groups} · Filas individuales: {rows}',
  'app_shell.workbook_decisions.group_examples': 'Ejemplos del libro',
  'app_shell.workbook_decisions.group_example':
    '{buyer} · {date} · {items} artículos',
  'app_shell.workbook_decisions.update_proposal':
    'Actualizar propuesta de ventas',
  'app_shell.workbook_sales.source_evidence': 'Datos de origen del libro',
  'app_shell.workbook_sales.source_evidence_help':
    'Consulta las filas de las hojas y las comprobaciones que verificaron las ventas importadas.',
  'app_shell.record_list.reset_fields': 'Restablecer campos',
  'app_shell.model_review.review': 'Revisar el cambio de modelo',
  'app_shell.model_review.current': 'Modelo actual',
  'app_shell.model_review.proposed': 'Modelo propuesto',
  'app_shell.model_review.confirm': 'Confirmar el cambio de modelo',
  'app_shell.model_review.cancel': 'Cancelar',
  'app_shell.model_review.confirmed':
    'Se guardó el cambio de modelo. El asistente usará el modelo nuevo en el siguiente turno.',
  'app_shell.model_review.cancelled': 'Se canceló el cambio de modelo.',
  'app_shell.model_review.failed':
    'No se pudo guardar el cambio. Inténtalo de nuevo.',
  'app_shell.model_review.stale':
    'Cambió la configuración de inferencia. Pide al asistente una propuesta nueva.',
  'app_shell.model_review.unavailable':
    'Esta propuesta de modelo no está disponible. Pide al asistente una propuesta nueva.',
  'app_shell.model_review.saved_api': 'Conexión API guardada',
  'app_shell.model_review.local': 'Conexión local',
  'app_shell.model_review.deployment': 'Configuración del entorno',
  'app_shell.model_review.app_tier': 'Configuración del nivel de la aplicación',
  'app_shell.model_review.tenant_tier':
    'Configuración del nivel del espacio de trabajo',
  'app_shell.record_search.field': 'Campo de búsqueda',
  'app_shell.record_search.query': 'Valor de búsqueda',
  'app_shell.record_search.choose': 'Elige un valor',
  'app_shell.record_search.submit': 'Buscar',
  'app_shell.record_search.clear': 'Borrar búsqueda',
  'app_shell.record_search.browse_limit':
    'La lista muestra hasta 500 registros. La búsqueda abarca todos los registros que puedes leer.',
  'app_shell.record_search.no_matches':
    'Ningún registro coincide con esta búsqueda.',
  'app_shell.record_search.invalid':
    'Elige un campo que admita búsquedas e introduce un valor válido.',
  'app_shell.record_search.failed':
    'No se pudo completar la búsqueda. Prueba con una búsqueda más específica o inténtalo de nuevo.',
  'app_shell.report.failure.filter_comparison':
    'Un filtro de ese informe usaba una comparación que la aplicación no admite. No se ejecutó el informe.',
  'app_shell.report.failure.filter':
    'Un filtro de ese informe no era válido. No se ejecutó el informe.',
  'app_shell.report.failure.having':
    'Una condición sobre los totales de ese informe no era válida. No se ejecutó el informe.',
  'app_shell.report.failure.sort':
    'El criterio de ordenación de ese informe no era válido. No se ejecutó el informe.',
  'app_shell.report.failure.dimension':
    'Una agrupación de ese informe no era válida. No se ejecutó el informe.',
  'app_shell.report.failure.measure':
    'Un total o recuento de ese informe no era válido. No se ejecutó el informe.',
  'app_shell.report.failure.spec':
    'Ese informe no se configuró correctamente. No se ejecutó el informe.',
  'app_shell.report.failure.timeout':
    'El informe tardó demasiado. Prueba con un período más corto o con menos grupos.',
  'app_shell.report.failure.changed':
    'No se pudo ejecutar el informe. Es posible que hayan cambiado sus campos. Pide al asistente que lo actualice.',
  'app_shell.report.failure.invalid_result':
    'Un valor del informe es demasiado grande para mostrarlo con exactitud. Comprueba los valores que usa el informe.',
  'app_shell.report.failure.alias':
    'Ponle un nombre distinto a cada resultado del informe con palabras en minúscula separadas por guiones bajos, u omite esos nombres. Conserva los nombres de los campos de origen de la aplicación.',
  'app_shell.report.failure.forbidden': 'No tienes acceso a este informe.',
  'app_shell.import.restart_failed':
    'No se pudo reiniciar la importación. Tu libro de trabajo está guardado. Comprueba que el seguimiento del uso de IA esté activado y que el asistente esté conectado. Luego vuelve a intentarlo o descarta la importación.',
  'app_shell.import.recovery_failed':
    'No se pudo recuperar la importación guardada. Descarta esta importación y vuelve a elegir el libro de trabajo.',
  'app_shell.import.engine_unknown_failure':
    'La IA no pudo terminar de planificar esta importación. Vuelve a intentarlo. Tu libro de trabajo está guardado.',
  'app_shell.import.engine_auth_failure':
    'Se denegó el acceso a la IA. Comprueba tu sesión o tu clave de API en los ajustes y vuelve a intentarlo. Tu libro de trabajo está guardado.',
  'app_shell.import.engine_limit_failure':
    'Tu IA alcanzó un límite de uso o de solicitudes. Vuelve a intentarlo más tarde o revisa tu plan de IA. Tu libro de trabajo está guardado.',
  'app_shell.import.engine_setup_failure':
    'Conecta una IA en los ajustes y vuelve a intentarlo. Tu libro de trabajo está guardado.',
  'app_shell.import.engine_timeout_failure':
    'La IA no respondió a tiempo. Vuelve a intentarlo. Tu libro de trabajo está guardado.',
  'app_shell.import.engine_transport_failure':
    'La aplicación no pudo conectarse a la IA. Comprueba tu conexión a la red y vuelve a intentarlo. Tu libro de trabajo está guardado.',
  'app_shell.changes.workbook_hold':
    'Aún se está comprobando la importación del libro. Vuelve a Importar para terminarla o descartarla.',
  'app_shell.changes.workbook_table_one':
    '{label}: tabla nueva con {fields} campo',
  'app_shell.changes.workbook_table_other':
    '{label}: tabla nueva con {fields} campos',
  'app_shell.changes.workbook_table_one_one':
    '{label}: tabla nueva con {fields} campo y {rows} registro',
  'app_shell.changes.workbook_table_one_other':
    '{label}: tabla nueva con {fields} campo y {rows} registros',
  'app_shell.changes.workbook_table_other_one':
    '{label}: tabla nueva con {fields} campos y {rows} registro',
  'app_shell.changes.workbook_table_other_other':
    '{label}: tabla nueva con {fields} campos y {rows} registros',
  'app_shell.home.pending_approval_one': 'Tienes {count} cambio pendiente',
  'app_shell.home.pending_approval_other': 'Tienes {count} cambios pendientes',
  'app_shell.home.local_setup':
    'Abre esta app desde la aplicación de escritorio para iniciar sesión. La primera vez, desde este ordenador, {setupLink}.',
  'app_shell.native.record.invalid_id': 'El ID del registro no es válido.',
  'app_shell.limit.guest_rate_detail':
    'Las solicitudes a tu aplicación superaron el límite de frecuencia y algunas se rechazaron. Se pueden volver a intentar en breve.',
  'app_shell.limit.period_renewal_detail':
    'Esta aplicación ha usado {used} de las {limit} solicitudes que permite el plan en este período. El contador se restablece el {date}.',
  'app_shell.limit.period_rolling_detail':
    'Esta aplicación ha usado {used} de las {limit} solicitudes que permite el plan en cualquier período de 30 días.',
  'app_shell.access.guest_model_unknown': 'modelo desconocido',
  'app_shell.access.guest_model_shared_table':
    'Comparte su tabla con otro tipo de registro, por lo que no se puede compartir públicamente.',
  'app_shell.access.guest_model_profile':
    'Los registros de perfil integrados no se pueden compartir públicamente.',
  'app_shell.access.guest_field_system': 'Campo del sistema',
  'app_shell.access.guest_field_calculated': 'Campo calculado (solo lectura)',
  'app_shell.access.guest_field_reference': 'Enlaza con otro registro',
  'app_shell.assistant_panel.turn_busy':
    'El asistente ya está procesando una solicitud',
  'app_shell.record_list.empty': 'Aún no hay {label}.',
  'app_shell.model.create_record': 'Añadir un registro en {model}',
  'app_shell.model.filtered_records':
    'Se muestran los registros de {model} para {reference}.',
  'app_shell.model.read_only':
    'Puedes consultar los registros de {model}. Si necesitas añadir un registro, pídeselo al propietario.',
  'app_shell.appearance.colour': 'Color',
  'app_shell.appearance.colour_default': 'Predeterminado',
  'app_shell.appearance.colour_default_help':
    'La opción predeterminada usa el color del producto.',
  'app_shell.appearance.palette_blue': 'Azul',
  'app_shell.appearance.palette_violet': 'Violeta',
  'app_shell.appearance.palette_teal': 'Verde azulado',
  'app_shell.appearance.palette_green': 'Verde',
  'app_shell.appearance.palette_orange': 'Naranja',
  'app_shell.appearance.palette_rose': 'Rosa',
  'app_shell.appearance.colour_fixed':
    'El aspecto HappyVertical mantiene sus propios colores.',
  'app_shell.appearance.theme': 'Aspecto',
  'app_shell.appearance.scheme': 'Claro u oscuro',
  'app_shell.appearance.theme_label': 'Tema',
  'app_shell.appearance.mode_label': 'Modo',
  'app_shell.appearance.light': 'Claro',
  'app_shell.appearance.dark': 'Oscuro',
  'app_shell.appearance.system': 'Igual que mi equipo',
  'app_shell.appearance.intro':
    'Elige un aspecto. Puedes cambiarlo cuando quieras en Ajustes.',
  'app_shell.appearance.title': 'Apariencia',
  'app_shell.appearance.density': 'Densidad',
  'app_shell.appearance.density_comfortable': 'Cómoda',
  'app_shell.appearance.density_compact': 'Compacta',
  'app_shell.page.choose_a_look': 'Elige un aspecto',
  'app_shell.welcome.continue': 'Continuar',
  'app_shell.welcome.steps': 'Pasos de bienvenida',
  'app_shell.welcome.drop_zone_label': 'Zona para soltar hojas de cálculo',
  'app_shell.welcome.drop_a_spreadsheet':
    'Suelta una hoja de cálculo aquí o elige un archivo',
  'app_shell.welcome.drop_to_import': 'Suelta para importar',
  'app_shell.welcome.choose_file': 'Elegir archivo',
  'app_shell.welcome.starting_import_file':
    'Iniciando la importación de {name}',
  'app_shell.welcome.import_file_accepted': 'Se aceptó {name}.',
  'app_shell.welcome.open_import': 'Abrir importación',
  'app_shell.welcome.import_later':
    'Puedes importar hojas de cálculo en cualquier momento, desde Importar libro en el menú.',
  'app_shell.assistant_panel.setup.label': 'Configuración de la app',
  'app_shell.assistant_panel.setup.question': '¿Qué te gustaría crear?',
  'app_shell.welcome.option_import_title': 'Importar datos',
  'app_shell.welcome.option_import_line':
    'Trae una hoja de cálculo que ya tengas.',
  'app_shell.welcome.option_template_title': 'Elegir una plantilla',
  'app_shell.welcome.option_template_line': 'Empieza con una app ya preparada.',
  'app_shell.welcome.option_blank_title':
    'Empezar en blanco y conversar con el asistente',
  'app_shell.welcome.option_blank_line':
    'Cuéntale lo que necesitas y lo crea contigo.',
  'app_shell.welcome.need_ai':
    'Conecta primero una IA. Todas las formas de empezar usan al asistente.',
  'app_shell.welcome.go_connect': 'Conectar una IA',
  'app_shell.welcome.options_label': 'Formas de empezar',
  'app_shell.welcome.template_intro': 'Elige una plantilla para empezar.',
  'app_shell.welcome.template_profiles_title': 'Personas y contactos',
  'app_shell.welcome.template_profiles_line':
    'Mantén una lista de las personas y organizaciones con las que trabajas.',
  'app_shell.welcome.template_failed':
    'No se pudo aplicar esa plantilla. Inténtalo de nuevo.',
  'app_shell.welcome.skipped': 'omitido',
  'app_shell.templates.title': 'Nuevo desde una plantilla',
  'app_shell.templates.intro':
    'Empieza con un conjunto de listas ya preparado. Después puedes cambiar lo que quieras pidiéndoselo al asistente.',
  'app_shell.templates.creates': 'Qué crea',
  'app_shell.templates.relationship': '{field} enlaza con {target}.',
  'app_shell.templates.add': 'Añadir a mi app',
  'app_shell.templates.adding': 'Añadiendo…',
  'app_shell.templates.empty': 'No hay plantillas disponibles.',
  'app_shell.menu.new_from_template': 'Nuevo desde una plantilla',
  'app_shell.welcome.step_start': 'Cómo quieres empezar',
  'app_shell.welcome.step_connect': 'Conecta tu IA',
  'app_shell.welcome.step_look': 'Elige un aspecto',
  'app_shell.welcome.progress': 'Paso {current} de {total}',
  'app_shell.related_records.empty': 'No hay {label} todavía',
  'app_shell.related_records.empty_for':
    'No hay {label} para {record} todavía.',
  'app_shell.assistant_panel.repeated_step':
    '{label} (intentado {count} veces)',
  'app_shell.native.policy.sign_in': 'inicia sesión primero',
  'app_shell.native.policy.owner_only': 'solo el propietario puede hacer esto',
  'app_shell.native.policy.not_member': 'no eres miembro de esta aplicación',
  'app_shell.native.report.missing': 'Este informe ya no está disponible.',
  'app_shell.native.report.owner_required':
    'Inicia sesión como propietario para ver este informe.',
  'app_shell.native.report.failed':
    'No se ha podido ejecutar este informe. Inténtalo de nuevo.',
  'app_shell.native.setup.not_found': 'No se ha encontrado',
  'app_shell.native.setup.setup_disabled':
    'La configuración local del propietario está desactivada.',
  'app_shell.native.setup.setup_unavailable':
    'La configuración local del propietario solo está disponible desde este dispositivo.',
  'app_shell.native.setup.setup_invalid_input':
    'Se requieren un nombre, un correo electrónico y un token de configuración válido.',
  'app_shell.native.setup.setup_invalid':
    'La invitación de configuración no es válida, ha caducado o ya se ha utilizado. Vuelve a abrir la aplicación de escritorio, o ejecuta smrt app stop antes de smrt app recover, smrt app start y smrt app open desde la carpeta de la aplicación.',
  'app_shell.native.setup.setup_conflict':
    'Ya existe un espacio de trabajo con el identificador de propietario configurado. Configura ownerTenant con otro identificador o adoptExisting.',

  'app_shell.access.origin_example': 'https://example.com',
  'app_shell.brand.application_title': 'Aplicación s-m-r-t',
  'app_shell.assistant_panel.send': 'Enviar',
  'app_shell.assistant_panel.stop': 'Detener',
  'app_shell.assistant_panel.ask_me_to_build_or_change_something':
    'Pregunta al asistente',
  'app_shell.assistant_panel.the_assistant_is_off':
    'El asistente está desactivado.',
  'app_shell.assistant_panel.message_the_assistant':
    'Enviar un mensaje al asistente',
  'app_shell.assistant_panel.this_was_asked_earlier_approve_it_to_apply_it_now':
    'Esto se solicitó antes. Apruébalo para aplicarlo ahora.',
  'app_shell.assistant_panel.review': 'Revisar',
  'app_shell.assistant_panel.apply': 'Aplicar',
  'app_shell.assistant_panel.apply_now': 'Aplicar ahora',
  'app_shell.assistant_panel.answer_in_review': 'Responder en la revisión',
  'app_shell.assistant_panel.more': 'más',
  'app_shell.assistant_panel.and': 'y',
  'app_shell.assistant_panel.waiting': 'pendientes',
  'app_shell.assistant_panel.open_report': 'Abrir informe',
  'app_shell.assistant_panel.more_column': 'columna más',
  'app_shell.assistant_panel.try_again': 'Volver a intentar',
  'app_shell.assistant_panel.something_didnt_work': 'Algo no ha funcionado.',
  'app_shell.assistant_panel.did_not_work': 'no funcionó',
  'app_shell.assistant_panel.times': 'veces.',
  'app_shell.assistant_panel.tried': 'Intentado',
  'app_shell.assistant_panel.show_less': 'Mostrar menos',
  'app_shell.assistant_panel.show_more': 'Mostrar más',
  'app_shell.assistant_panel.assistant': 'Asistente',
  'app_shell.assistant_panel.you': 'Tú:',
  'app_shell.assistant_panel.tell_me_what_you_want_to_keep_track_of_or_what_to_change_in_your_app':
    'Dime qué quieres registrar o qué quieres cambiar en tu aplicación.',
  'app_shell.assistant_panel.open_inference_settings':
    'Abrir la configuración de inferencia',
  'app_shell.assistant_panel.conversation': 'Conversación',
  'app_shell.assistant_panel.new_chat': 'Nueva conversación',
  'app_shell.assistant_panel.could_not_send_your_answer':
    'No se ha podido enviar tu respuesta.',
  'app_shell.assistant_panel.it_could_not_be_applied':
    'No se ha podido aplicar.',
  'app_shell.assistant_panel.stopped': 'Detenido.',
  'app_shell.assistant_panel.something_went_wrong': 'Se ha producido un error.',
  'app_shell.assistant_panel.could_not_apply_try_again':
    'No se ha podido aplicar. Vuelve a intentarlo.',
  'app_shell.approval_card.review_again': 'Volver a revisar',
  'app_shell.approval_card.deny': 'Rechazar',
  'app_shell.approval_card.asked': 'Solicitado',
  'app_shell.approval_card.code_for': 'Código para',
  'app_shell.approval_card.records_removed': 'Registros eliminados:',
  'app_shell.approval_card.kept_record': 'Registro conservado:',
  'app_shell.approval_card.working': 'Procesando…',
  'app_shell.change_card.save': 'Guardar',
  'app_shell.change_card.cancel': 'Cancelar',
  'app_shell.change_card.add_a_choice': 'Añadir una opción',
  'app_shell.change_card.remove_those_too': 'Quitar esos también',
  'app_shell.change_card.put_it_back': 'Restaurarlo',
  'app_shell.change_card.remove_this_change': 'Quitar este cambio',
  'app_shell.change_card.comment': 'Comentar',
  'app_shell.change_card.quick_edit': 'Edición rápida',
  'app_shell.change_card.made_before_changes_waiting':
    'Creado antes de los cambios pendientes',
  'app_shell.change_card.checking': 'Comprobando…',
  'app_shell.change_card.a_change_to_your_app': 'Un cambio en tu aplicación',
  'app_shell.change_card_extras.an_option': 'una opción',
  'app_shell.change_card_extras.you_chose': 'Has elegido:',
  'app_shell.change_card_extras.adds': 'Añade:',
  'app_shell.change_card_extras.send': 'Enviar',
  'app_shell.change_card_extras.cancel': 'Cancelar',
  'app_shell.change_card_extras.tell_the_assistant_what_to_change':
    'Dile al asistente qué cambiar',
  'app_shell.change_card_extras.changing_this': 'Cambiando esto…',
  'app_shell.change_card_extras.assistant': 'Asistente',
  'app_shell.change_card_extras.you': 'Tú',
  'app_shell.change_card_extras.comments_on_this_change':
    'Comentarios sobre este cambio',
  'app_shell.confirm_dialog.working': 'Procesando…',
  'app_shell.confirm_dialog.cancel': 'Cancelar',
  'app_shell.field_input.not_found': '(no encontrado)',
  'app_shell.field_input.none': 'Ninguno',
  'app_shell.field_input.choose': 'Elegir…',
  'app_shell.field_input.required': '(obligatorio)',
  'app_shell.field_input.json_for_example_a_1': 'JSON, por ejemplo {"a": 1}',
  'app_shell.import_review.found': '· encontrado',
  'app_shell.import_review.expected': '· esperado',
  'app_shell.import_review.up_to_20_examples_are_shown_for_each_check_table_and_field_each_example_inc':
    'Se muestran hasta 20 ejemplos por comprobación, tabla y campo. Cada ejemplo incluye el recuento total.',
  'app_shell.import_review.findings': 'Resultados',
  'app_shell.import_review.column': ', columna',
  'app_shell.import_review.these_fields_keep_the_workbooks_saved_results_they_will_not_recalculate_whe':
    'Estos campos conservan los resultados guardados del libro. No se recalcularán al cambiar un registro.',
  'app_shell.import_review.formulas_not_translated': 'Fórmulas sin traducir',
  'app_shell.import_review.reports': 'Informes',
  'app_shell.import_review.the_loaded_data_did_not_pass_every_check':
    'Los datos cargados no han superado todas las comprobaciones.',
  'app_shell.import_review.row_counts_and_source_column_checks_match_the_workbook':
    'Los recuentos de filas y las comprobaciones de columnas coinciden con el libro.',
  'app_shell.import_review.totals_proof': 'Comprobación de totales',
  'app_shell.import_review.are_shown': 'filas',
  'app_shell.import_review.the_first': '· Se muestran las primeras',
  'app_shell.import_review.rows': 'filas',
  'app_shell.import_review.show_all': 'Mostrar todo',
  'app_shell.import_review.of': 'de',
  'app_shell.import_review.showing': 'Mostrando',
  'app_shell.import_review.detected': 'detectados',
  'app_shell.import_review.totals_match': 'Los totales coinciden',
  'app_shell.import_review.loaded': 'cargadas',
  'app_shell.import_review.skipped': 'omitidas ·',
  'app_shell.import_review.rows_read': 'filas leídas ·',
  'app_shell.import_review.not_yet_proven': 'todavía sin comprobar',
  'app_shell.import_review.matches_the_workbook': 'coincide con el libro',
  'app_shell.limit_notices.could_not_dismiss_try_again':
    'No se ha podido descartar. Vuelve a intentarlo.',
  'app_shell.limit_notices.dismiss': 'Descartar',
  'app_shell.limit_notices.refused': 'Rechazado',
  'app_shell.limit_notices.your_app_reached_a_limit':
    'Tu aplicación ha alcanzado un límite',
  'app_shell.limit_notices.your_plans_request_limit_is_used_up':
    'Se ha agotado el límite de solicitudes de tu plan',
  'app_shell.limit_notices.requests_to_your_app_are_being_limited':
    'Se están limitando las solicitudes a tu aplicación',
  'app_shell.method_runner.saved': 'guardados',
  'app_shell.method_runner.done': 'Hecho',
  'app_shell.method_runner.running': 'Ejecutando…',
  'app_shell.method_runner.the_method_failed': 'El método ha fallado.',
  'app_shell.record_form.will_not_be_deleted_right_away_the_request_goes_to_your_approvals_page_and_':
    'no se eliminará inmediatamente. La solicitud irá a la página de aprobaciones y el registro se conservará hasta que la apruebes.',
  'app_shell.record_form.from_the_draft_your_live_record_stays_unchanged':
    'del borrador? Tu registro publicado no cambiará.',
  'app_shell.record_form.delete': 'Eliminar',
  'app_shell.record_form.ask_to_delete': 'Solicitar eliminación',
  'app_shell.record_form.actions': 'Acciones',
  'app_shell.record_form.review_it_on_the_approvals_page':
    'Revisarlo en la página de aprobaciones',
  'app_shell.record_form.nothing_is_deleted_yet':
    '. Todavía no se ha eliminado nada.',
  'app_shell.record_form.waiting_for_your_approval': 'Esperando tu aprobación:',
  'app_shell.record_form.saved': 'Guardado.',
  'app_shell.record_form.cancel': 'Cancelar',
  'app_shell.record_dictation.settings': 'Dictado en el dispositivo',
  'app_shell.record_dictation.choose_fields':
    'Elige los campos que quieres mantener pulsados para dictar.',
  'app_shell.record_dictation.download':
    'Descargar el paquete de voz para el dispositivo ({language})',
  'app_shell.record_dictation.downloading':
    'Descargando el paquete de voz para el dispositivo…',
  'app_shell.record_dictation.download_failed':
    'No se pudo descargar el paquete de voz. Puedes intentarlo de nuevo o escribir.',
  'app_shell.record_form.create': 'Crear',
  'app_shell.record_form.save_changes': 'Guardar cambios',
  'app_shell.record_form.saving': 'Guardando…',
  'app_shell.record_form.this_model_has_no_fields_yet_ask_the_assistant_to_add_some':
    'Este modelo todavía no tiene campos. Pídele al asistente que añada algunos.',
  'app_shell.record_form.available_after_saving':
    '· Disponible después de guardar.',
  'app_shell.record_form.calculated': 'calculado',
  'app_shell.record_form.back_to_list': 'Volver a la lista',
  'app_shell.record_form.edit': 'Editar',
  'app_shell.record_form.could_not_delete': 'No se ha podido eliminar.',
  'app_shell.record_form.fix_the_highlighted_fields':
    'Corrige los campos resaltados.',
  'app_shell.record_form.could_not_save': 'No se ha podido guardar.',
  'app_shell.record_list.will_not_be_deleted_right_away_the_request_goes_to_your_approvals_page_and_':
    'no se eliminará inmediatamente. La solicitud irá a la página de aprobaciones y el registro se conservará hasta que la apruebes.',
  'app_shell.record_list.from_the_draft_your_live_record_stays_unchanged':
    'del borrador? Tu registro publicado no cambiará.',
  'app_shell.record_list.delete': 'Eliminar',
  'app_shell.record_list.ask_to_delete': 'Solicitar eliminación',
  'app_shell.record_list.actions': 'Acciones',
  'app_shell.record_list.items': 'Artículos',
  'app_shell.record_list.more_items': '+ más',
  'app_shell.record_list.bag_one': '{count} bolsa',
  'app_shell.record_list.bag_other': '{count} bolsas',
  'app_shell.record_list.bunch_one': '{count} manojo',
  'app_shell.record_list.bunch_other': '{count} manojos',
  'app_shell.record_list.dozen_one': '{count} docena',
  'app_shell.record_list.dozen_other': '{count} docenas',
  'app_shell.record_list.head_one': '{count} cabeza',
  'app_shell.record_list.head_other': '{count} cabezas',
  'app_shell.record_list.each_one': '{count} unidad',
  'app_shell.record_list.each_other': '{count} unidades',
  'app_shell.record_list.more_item_count': '+{count} más',
  'app_shell.record_search.by_field': 'Buscar por {field}',
  'app_shell.record_list.parent_entry':
    'Añade artículos desde el registro principal.',
  'app_shell.record_list.edit': 'Editar',
  'app_shell.record_list.view': 'Ver',
  'app_shell.record_list.newest_first': 'más recientes primero',
  'app_shell.record_list.new': 'Nuevo',
  'app_shell.record_list.add_the_first_one_to_get_started':
    'Añade el primero para empezar.',
  'app_shell.record_list.yet': 'todavía',
  'app_shell.record_list.no': 'No hay',
  'app_shell.record_list.review_it_on_the_approvals_page':
    'Revisarlo en la página de aprobaciones',
  'app_shell.record_list.nothing_is_deleted_yet':
    '. Todavía no se ha eliminado nada.',
  'app_shell.record_list.waiting_for_your_approval': 'Esperando tu aprobación:',
  'app_shell.record_list.could_not_delete': 'No se ha podido eliminar.',
  'app_shell.related_records.more': 'Más',
  'app_shell.related_records.related_records': 'Registros relacionados',
  'app_shell.related_records.add': 'Añadir',
  'app_shell.related_records.yet': 'todavía',
  'app_shell.related_records.no': 'No hay',
  'app_shell.related_records.for': 'para',
  'app_shell.related_records.see_all': 'Ver todo',
  'app_shell.related_records.of': 'de',
  'app_shell.related_records.showing': 'Mostrando',
  'app_shell.layout.reconnecting_to_your_app':
    'Reconectando con tu aplicación…',
  'app_shell.layout.dictate_message': 'Dictar mensaje',
  'app_shell.layout.local_dictation_unavailable':
    'Dictado no disponible: el reconocimiento en el dispositivo no está disponible para este idioma',
  'app_shell.layout.dictation_unavailable_browser':
    'Dictado no disponible: este navegador no admite el dictado en el dispositivo',
  'app_shell.layout.dictation_unavailable_pack':
    'Dictado no disponible: se necesita un paquete de idioma en el dispositivo',
  'app_shell.layout.dictation_unavailable_capture':
    'Dictado no disponible: no se pudo abrir ningún micrófono',
  'app_shell.layout.dictation_unavailable_page':
    'Dictado no disponible: esta página bloquea el reconocimiento en el dispositivo',
  'app_shell.layout.microphone_access_denied':
    'Dictado no disponible: se denegó el acceso al micrófono',
  'app_shell.layout.speak_replies': 'Leer las respuestas en voz alta',
  'app_shell.layout.local_playback_unavailable':
    'Lectura en voz alta no disponible: el dispositivo no tiene una voz para este idioma',
  'app_shell.layout.assistant': 'Asistente',
  'app_shell.layout.skip_to_main': 'Saltar al contenido principal',
  'app_shell.layout.my_app': 'Mi aplicación',
  'app_shell.layout.see_history': 'Ver historial',
  'app_shell.layout.applied_your_app_is_live':
    'Aplicado. Tu aplicación está publicada',
  'app_shell.layout.these_changes_were_different_when_you_last_looked_review_them_then_apply':
    'Estos cambios eran diferentes la última vez que los viste. Revísalos y pulsa Aplicar.',
  'app_shell.page.your_data': 'Tus datos',
  'app_shell.page.ask_the_assistant_to_build_something_for_example_track_my_chores_with_a_due':
    'Pídele al asistente que cree algo, por ejemplo «registra mis tareas con una fecha límite y quién las hace». El menú y los formularios aparecerán aquí a medida que los cree.',
  'app_shell.page.import_a_workbook': 'Importar un libro de cálculo',
  'app_shell.page.your_app_is_empty': 'Tu aplicación está vacía',
  'app_shell.page.nothing_has_been_shared_with_you_yet':
    'Todavía no se ha compartido nada contigo.',
  'app_shell.page.for_you': 'para ti',
  'app_shell.page.changes_wait': 'cambios pendientes',
  'app_shell.page.change_waits': 'cambio pendiente',
  'app_shell.page.only_the_owner_of_this_app_can_see_its_data':
    'Solo el propietario de esta aplicación puede ver sus datos.',
  'app_shell.page.my_app': 'Mi aplicación',
  'app_shell.page.from_this_computer': 'desde este ordenador.',
  'app_shell.page.set_up_the_owner': 'configura al propietario',
  'app_shell.page.open_this_app_from_your_desktop_app_to_sign_in_on_a_first_run':
    'Abre esta aplicación desde la aplicación de escritorio para iniciar sesión. La primera vez,',
  'app_shell.page.quit_and_reopen_the_app_to_sign_back_in':
    'Cierra y vuelve a abrir la aplicación para iniciar sesión de nuevo.',
  'app_shell.page.signin_is_not_set_up_for_this_app_yet':
    'El inicio de sesión todavía no está configurado para esta aplicación.',
  'app_shell.page.sign_in': 'Iniciar sesión',
  'app_shell.page.that_signin_did_not_work_try_again':
    'No se ha podido iniciar sesión. Vuelve a intentarlo.',
  'app_shell.page.you_are_signed_out': 'Has cerrado la sesión.',
  'app_shell.page.decided': 'Decididos',
  'app_shell.page.nothing_is_waiting_for_a_decision':
    'No hay decisiones pendientes.',
  'app_shell.page.waiting_for_you': 'Esperando tu decisión',
  'app_shell.page.risky_changes_wait_here_until_you_decide':
    'Los cambios de riesgo esperan aquí hasta que decidas.',
  'app_shell.page.approvals': 'Aprobaciones',
  'app_shell.page.could_not_send_your_decision':
    'No se ha podido enviar tu decisión.',
  'app_shell.page.this_request_no_longer_exists':
    'Esta solicitud ya no existe.',
  'app_shell.page.denied': 'Rechazado',
  'app_shell.page.approved': 'Aprobado',
  'app_shell.page.the_change_was_approved_but_could_not_be_applied':
    'El cambio se ha aprobado, pero no se ha podido aplicar.',
  'app_shell.page.whether_the_change_was_applied_is_not_known_yet_reopen_the_app_and_check':
    'Todavía no se sabe si se ha aplicado el cambio; vuelve a abrir la aplicación y compruébalo.',
  'app_shell.page.discard_all': 'Descartar todo',
  'app_shell.page.changes_discarded': 'Cambios descartados.',
  'app_shell.page.apply': 'Aplicar',
  'app_shell.page.ready': 'Listo',
  'app_shell.page.fix_the_changes_marked_above_first':
    'Corrige primero los cambios marcados arriba.',
  'app_shell.page.cant_apply_yet': 'Todavía no se puede aplicar',
  'app_shell.page.checking': 'Comprobando…',
  'app_shell.page.what_will_change': 'Qué cambiará',
  'app_shell.page.removed_those_too': 'Esos también se han quitado.',
  'app_shell.page.put_it_back': 'Restaurado.',
  'app_shell.page.needs_a_look': '· requiere revisión',
  'app_shell.page.changes_waiting_in_the_order_they_were_made':
    'Cambios pendientes, en el orden en que se crearon',
  'app_shell.page.put_them_back': 'Restaurarlos (',
  'app_shell.page.your_changes_are_back': 'Tus cambios se han restaurado.',
  'app_shell.page.your_app_is_as_you_left_it':
    'Tu aplicación está como la dejaste.',
  'app_shell.page.nothing_waiting': 'No hay nada pendiente',
  'app_shell.page.put_back': 'Restaurar',
  'app_shell.page.removed': 'Quitados:',
  'app_shell.page.removed_changes': 'Cambios quitados',
  'app_shell.page.things_set_up_for_you_they_are_not_in_your_app_until_you_click_apply':
    'Elementos preparados para ti. No estarán en tu aplicación hasta que pulses Aplicar.',
  'app_shell.page.changes_waiting': 'Cambios pendientes',
  'app_shell.page.see_history': 'Ver historial',
  'app_shell.page.applied_your_app_is_live':
    'Aplicado. Tu aplicación está publicada',
  'app_shell.page.these_changes_were_different_when_you_last_looked_review_them_again_then_ap':
    'Estos cambios eran diferentes la última vez que los viste. Revísalos de nuevo y pulsa Aplicar.',
  'app_shell.page.saved': 'Guardado.',
  'app_shell.page.rebuilding_your_changes_a_large_import_can_take_a_minute':
    'Reconstruyendo tus cambios. Una importación grande puede tardar un minuto.',
  'app_shell.page.something_went_wrong_try_again':
    'Se ha producido un error. Vuelve a intentarlo.',
  'app_shell.page.will_be_taken_back_and_your_app_returns_to_the_version_before_it_later_chan':
    'se deshará y tu aplicación volverá a la versión anterior. Los cambios posteriores también se desharán. Se restaurarán los datos archivados.',
  'app_shell.page.change_to_your_app': 'Cambio en tu aplicación',
  'app_shell.page.of_these_changes_will_be_taken_back_together_records_you_added_or_edited_si':
    'estos cambios se desharán juntos. Los registros añadidos o editados después se conservarán y se recuperará todo lo que los cambios apartaron.',
  'app_shell.page.all': 'Todos',
  'app_shell.page.undo': 'Deshacer',
  'app_shell.page.undo_this_change': 'Deshacer este cambio',
  'app_shell.page.undo_these_changes': 'Deshacer estos cambios',
  'app_shell.page.its_saved_data_was_cleaned_up_so_going_back_past_this_change_is_no_longer_p':
    'Sus datos guardados se han limpiado, por lo que ya no es posible volver a un punto anterior a este cambio.',
  'app_shell.page.cannot_be_undone': 'No se puede deshacer',
  'app_shell.page.current': 'Actual',
  'app_shell.page.changes_to_your_app_will_be_listed_here_and_you_can_undo_the_latest_one':
    'Los cambios de tu aplicación aparecerán aquí y podrás deshacer el más reciente.',
  'app_shell.page.no_changes_yet': 'Todavía no hay cambios',
  'app_shell.page.see_the_waiting_changes': 'Ver los cambios pendientes',
  'app_shell.page.review_it_on_the_approvals_page':
    'Revisarlo en la página de aprobaciones',
  'app_shell.page.every_change_to_your_app_newest_first':
    'Todos los cambios de tu aplicación, del más reciente al más antiguo.',
  'app_shell.page.history': 'Historial',
  'app_shell.page.could_not_undo': 'No se ha podido deshacer.',
  'app_shell.page.the_selected_change': 'el cambio seleccionado',
  'app_shell.page.waiting_for_your_approval_before_this_is_undone':
    'Esperando tu aprobación antes de deshacer esto.',
  'app_shell.page.undone_records_you_added_since_are_kept_and_anything_the_changes_set_aside_':
    'Deshecho. Se conservan los registros añadidos después y se ha recuperado todo lo que los cambios apartaron.',
  'app_shell.page.applied_changes': 'Cambios aplicados',
  'app_shell.page.import_settings': 'Configuración de importación',
  'app_shell.page.up_to_25_mb_change_the_cell_limit_in':
    'Hasta 25 MB. Cambia el límite de celdas en',
  'app_shell.page.choose_a_workbook': 'Elegir un libro',
  'app_shell.page.drop_an_xlsx_workbook_here_or_choose_a_file':
    'Suelta un libro .xlsx aquí o elige un archivo.',
  'app_shell.page.drop_your_workbook_here': 'Suelta tu libro aquí',
  'app_shell.page.workbook_drop_zone': 'Zona para soltar el libro',
  'app_shell.page.correct_the_workbook_using_the_findings_below_then_choose_the_corrected_fil':
    'Corrige el libro con los resultados siguientes y elige el archivo corregido.',
  'app_shell.page.discard_import': 'Descartar importación',
  'app_shell.page.try_again': 'Volver a intentar',
  'app_shell.page.assistant_settings': 'Configuración del asistente',
  'app_shell.page.your_ai_engine': 'Tu motor de IA',
  'app_shell.page.the_assistant_could_not_work_out_a_plan_for_this_workbook_your_workbook_is_':
    'El asistente no ha podido preparar un plan para este libro. Tu libro está guardado.',
  'app_shell.page.the_import_could_not_finish':
    'No se ha podido finalizar la importación',
  'app_shell.page.review_them': 'Revisarlos',
  'app_shell.page.before_importing_a_workbook': 'antes de importar un libro.',
  'app_shell.page.waiting_apply_or_discard':
    'pendientes. Aplícalos o descártalos',
  'app_shell.page.you_have': 'Tienes',
  'app_shell.page.cancel_import': 'Cancelar importación',
  'app_shell.page.pause_import': 'Pausar importación',
  'app_shell.page.resume_import': 'Reanudar importación',
  'app_shell.page.the_import': 'la importación',
  'app_shell.page.review': 'Revisar',
  'app_shell.page.the_workbook_passed_its_proof_review_it_then_apply_it_in_one_step':
    'El libro ha superado las comprobaciones. Revísalo y aplícalo en un solo paso.',
  'app_shell.page.your_progress_is_saved_resume_to_continue':
    'Tu progreso está guardado. Reanuda para continuar.',
  'app_shell.page.this_import_reached_its_time_or_work_limit_resume_to_give_it_more_time_and_':
    'Esta importación ha alcanzado su límite de tiempo o trabajo. Reanúdala para darle más tiempo y continuar, o descártala e intenta importar un libro más pequeño.',
  'app_shell.page.import_progress': 'Progreso de la importación',
  'app_shell.page.elapsed': 'transcurridos',
  'app_shell.page.still_working': 'Todavía procesando ·',
  'app_shell.page.pick_one_to_get_started': 'Elige una para empezar.',
  'app_shell.page.preparing_the_import': 'Preparando la importación',
  'app_shell.page.import_paused': 'Importación en pausa',
  'app_shell.page.reading_the_workbook': 'Leyendo el libro',
  'app_shell.page.a_large_workbook_can_take_about_a_minute_to_import_reviewing_and_applying_a':
    'La importación de un libro grande puede tardar alrededor de un minuto. Revisar y aplicar una importación grande también puede llevar tiempo.',
  'app_shell.page.load_an_excel_workbook_check_the_proof_then_review_and_apply_it_in_one_step':
    'Carga un libro de Excel. Comprueba los resultados, revísalo y aplícalo en un solo paso.',
  'app_shell.page.the_import_could_not_be_changed':
    'No se ha podido cambiar la importación.',
  'app_shell.page.the_import_could_not_start_please_try_again':
    'No se ha podido iniciar la importación. Vuelve a intentarlo.',
  'app_shell.page.the_import_could_not_start':
    'No se ha podido iniciar la importación.',
  'app_shell.page.this_workbook_is_larger_than_25_mb_save_a_smaller_workbook_and_try_again':
    'Este libro supera los 25 MB. Guarda un libro más pequeño y vuelve a intentarlo.',
  'app_shell.page.choose_an_excel_workbook_saved_as_xlsx':
    'Elige un libro de Excel guardado como .xlsx.',
  'app_shell.page.the_import_status_could_not_be_read_check_your_connection_and_refresh':
    'No se ha podido leer el estado de la importación. Comprueba la conexión y actualiza la página.',
  'app_shell.page.the_import_status_could_not_be_read':
    'No se ha podido leer el estado de la importación.',
  'app_shell.page.the_import_could_not_be_applied_try_again':
    'No se ha podido aplicar la importación. Vuelve a intentarlo.',
  'app_shell.page.calculated': 'calculado',
  'app_shell.page.fields': 'Campos',
  'app_shell.page.show_all': 'Mostrar todo',
  'app_shell.page.for': 'para',
  'app_shell.page.showing': 'Mostrando',
  'app_shell.page.new': 'Nuevo',
  'app_shell.page.but_not_add_to_them_ask_the_owner_if_you_need_to':
    'pero no añadir registros. Pídeselo al propietario si lo necesitas.',
  'app_shell.page.you_can_look_at': 'Puedes consultar',
  'app_shell.page.remove_the_saved_report_definition_the_source_records_stay_in_your_app':
    '¿Quitar la definición guardada del informe? Los registros de origen se conservarán en tu aplicación.',
  'app_shell.page.remove_report': 'Quitar informe',
  'app_shell.page.remove_this_report': '¿Quitar este informe?',
  'app_shell.page.cancel': 'Cancelar',
  'app_shell.page.save_label': 'Guardar nombre',
  'app_shell.page.report_label': 'Nombre del informe',
  'app_shell.page.remove': 'Quitar',
  'app_shell.page.rename': 'Cambiar nombre',
  'app_shell.page.run_report': 'Ejecutar informe',
  'app_shell.page.removed_model': 'Modelo eliminado',
  'app_shell.page.source': 'Origen:',
  'app_shell.page.no_reports_yet_ask_the_assistant_for_a_total_or_a_breakdown':
    'Todavía no hay informes. Pídele al asistente un total o un desglose.',
  'app_shell.page.review_the_change': 'Revisar el cambio',
  'app_shell.page.waiting_for_your_approval': 'Esperando tu aprobación.',
  'app_shell.page.ask_the_assistant_to_make_or_change_a_report_run_a_report_here_to_see_the_l':
    'Pídele al asistente que cree o cambie un informe. Ejecuta un informe aquí para ver los resultados actuales.',
  'app_shell.page.reports': 'Informes',
  'app_shell.page.could_not_change_this_report':
    'No se ha podido cambiar este informe.',
  'app_shell.page.back_to_reports': 'Volver a los informes',
  'app_shell.page.the_csv_has_only_the_rows_shown_here_not_every_matching_record':
    'El CSV solo contiene las filas mostradas aquí, no todos los registros coincidentes.',
  'app_shell.page.all_reports': 'Todos los informes',
  'app_shell.page.download_csv': 'Descargar CSV',
  'app_shell.page.download_the_rows_shown_as_csv':
    'Descargar las filas mostradas como CSV',
  'app_shell.page.run_again': 'Volver a ejecutar',
  'app_shell.page.settings': 'Configuración',
  'app_shell.page.finetune_the_api_provider_model_and_key_the_assistant_uses_when_you_chose_a':
    'Ajusta el proveedor de API, el modelo y la clave que usa el asistente cuando eliges una clave de API.',
  'app_shell.page.inference_advanced': 'Inferencia (avanzado)',
  'app_shell.page.choose_what_your_staff_and_public_visitors_may_see_or_submit_and_which_exte':
    'Elige qué pueden ver o enviar el personal y los visitantes públicos, y qué sitios externos pueden llamar a los formularios públicos.',
  'app_shell.page.staff_access': 'Acceso del personal',
  'app_shell.page.choose_what_runs_the_assistant_claude_code_codex_or_an_api_key':
    'Elige qué ejecuta el asistente: Claude Code, Codex o una clave de API.',
  'app_shell.page.assistant': 'Asistente',
  'app_shell.page.choose_the_maximum_workbook_size_in_cells':
    'Elige el tamaño máximo del libro en celdas.',
  'app_shell.page.import': 'Importación',
  'app_shell.page.no_external_origins_allowed_sameorigin_only':
    'No se permiten orígenes externos (solo el mismo origen).',
  'app_shell.page.add_origin': 'Añadir origen',
  'app_shell.page.add_allowed_origin': 'Añadir origen permitido',
  'app_shell.page.allowed_to_read_public_records_or_submit_public_forms_without_a_session_coo':
    ') autorizados para leer registros públicos o enviar formularios públicos sin una cookie de sesión. Déjalo vacío para permitir solo el mismo origen.',
  'app_shell.page.exact_website_origins_such_as':
    'Orígenes exactos de sitios web (como',
  'app_shell.page.allowed_crosssite_origins': 'Orígenes externos permitidos',
  'app_shell.page.cannot_be_shared_publicly':
    'No se puede compartir públicamente.',
  'app_shell.page.required': '(obligatorio)',
  'app_shell.page.allow_submissions': 'Permitir envíos',
  'app_shell.page.accept_public_submissions': 'Aceptar envíos públicos',
  'app_shell.page.visible_to_the_public': 'Visible para el público',
  'app_shell.page.records': 'Registros',
  'app_shell.page.public_guest_access_runs_only_on_a_hosted_cloud_workspace_with_postgresql_r':
    'El acceso público de invitados solo funciona en un espacio alojado en la nube con seguridad por filas de PostgreSQL y un dominio del espacio. Aquí las solicitudes anónimas permanecen cerradas.',
  'app_shell.page.visitors_without_an_account_can_never_edit_or_delete_records_public_submiss':
    'Los visitantes sin cuenta nunca pueden editar ni eliminar registros. Los envíos públicos solo escriben los campos que eliges y nunca devuelven registros existentes.',
  'app_shell.page.public_guest_access': 'Acceso público (invitados)',
  'app_shell.page.shares_its_table_with_another_kind_of_record_so_it_cannot_be_shared':
    'Comparte su tabla con otro tipo de registro, por lo que no se puede compartir.',
  'app_shell.page.your_app_has_nothing_to_share_yet':
    'Tu aplicación todavía no tiene nada que compartir.',
  'app_shell.page.choose_what_the_people_you_have_added_and_visitors_without_an_account_may_d':
    'Elige qué pueden hacer con cada tipo de registro las personas que has añadido y los visitantes sin cuenta. Todo empieza cerrado. Las eliminaciones siempre esperan tu aprobación.',
  'app_shell.page.staff_public_access': 'Acceso del personal y público',
  'app_shell.page.the_origin_was_not_removed': 'No se ha quitado el origen.',
  'app_shell.page.the_origin_was_not_saved': 'No se ha guardado el origen.',
  'app_shell.page.the_change_was_not_saved': 'No se ha guardado el cambio.',
  'app_shell.page.change': 'Cambiar',
  'app_shell.page.add': 'Añadir',
  'app_shell.page.see': 'Ver',
  'app_shell.page.run_the_welcome_steps_again':
    'Repetir los pasos de bienvenida',
  'app_shell.page.choose_what_runs_the_assistant':
    'Elige qué ejecuta el asistente.',
  'app_shell.page.the_assistant_runs_on_your_own_api_key':
    'El asistente usa tu propia clave de API.',
  'app_shell.page.save_import_limit': 'Guardar límite de importación',
  'app_shell.page.a_cell_is_one_box_in_the_spreadsheet_the_default_is_250000_choose_a_whole_n':
    'Una celda es una casilla de la hoja de cálculo. El valor predeterminado es 250.000. Elige un número entero entre 1.000 y 2.000.000. El límite del archivo es de 25 MB.',
  'app_shell.page.maximum_cells_in_a_workbook': 'Máximo de celdas en un libro',
  'app_shell.page.the_setting_could_not_be_saved_please_try_again':
    'No se ha podido guardar la configuración. Vuelve a intentarlo.',
  'app_shell.page.the_setting_could_not_be_saved':
    'No se ha podido guardar la configuración.',
  'app_shell.page.import_limit_saved': 'Límite de importación guardado.',
  'app_shell.page.advanced_finetune_the_api_provider_model_and_key_the_assistant_uses_when_yo':
    'Avanzado. Ajusta el proveedor de API, el modelo y la clave que usa el asistente cuando eliges una clave de API. Para elegir qué ejecuta el asistente, usa',
  'app_shell.page.back_to_the_welcome_steps':
    'Volver a los pasos de bienvenida',
  'app_shell.page.inference': 'Inferencia',
  'app_shell.page.inference_settings': 'Inferencia · Configuración',
  'app_shell.page.the_probe_failed': 'La prueba ha fallado.',
  'app_shell.page.the_change_was_refused': 'Se ha rechazado el cambio.',
  'app_shell.page.the_desktop_app_signs_you_in_on_its_own_if_you_see_this_page_quit_the_app_a':
    'La aplicación de escritorio inicia sesión automáticamente. Si ves esta página, cierra la aplicación y vuelve a abrirla.',
  'app_shell.page.quit_and_reopen_the_app':
    'Cierra y vuelve a abrir la aplicación',
  'app_shell.page.set_up_your_local_application':
    'Configura tu aplicación local',
  'app_shell.page.start': 'Empezar',
  'app_shell.page.starting': 'Iniciando…',
  'app_shell.page.back': 'Atrás',
  'app_shell.page.bring_an_excel_workbook_in_then_review_and_apply_it':
    'Importa un libro de Excel, revísalo y aplícalo.',
  'app_shell.page.from_a_spreadsheet': 'Desde una hoja de cálculo',
  'app_shell.page.start_with_an_empty_app_tell_the_assistant_what_to_build':
    'Empieza con una aplicación vacía. Dile al asistente qué crear.',
  'app_shell.page.fresh': 'Desde cero',
  'app_shell.page.starting_point': 'Punto de partida',
  'app_shell.page.connect_an_ai_to_continue': 'Conecta una IA para continuar.',
  'app_shell.page.next': 'Siguiente',
  'app_shell.page.the_assistant_builds_and_changes_your_app_for_you_it_runs_on_your_own_claud':
    'El asistente crea y cambia tu aplicación por ti. Usa tu propio Claude Code o tu plan de ChatGPT.',
  'app_shell.page.the_assistant_builds_and_changes_your_app_for_you_it_runs_on_your_own_api_k':
    'El asistente crea y cambia tu aplicación por ti. Usa tu propia clave de API.',
  'app_shell.page.skip_for_now': 'Omitir por ahora',
  'app_shell.page.how_do_you_want_to_start': '¿Cómo quieres empezar?',
  'app_shell.page.connect_your_ai': 'Conecta tu IA',
  'app_shell.page.of_2': 'de 2',
  'app_shell.page.step': 'Paso',
  'app_shell.page.welcome': 'Bienvenido',
  'app_shell.page.something_went_wrong': 'Se ha producido un error.',
  'app_shell.approvals.whole_numbers_2b3ec6': 'números enteros',
  'app_shell.approvals.structured_data_e808e4': 'datos estructurados',
  'app_shell.approvals.the_selected_type_037f75': 'el tipo seleccionado',
  'app_shell.approvals.delete_record_ca3ee2': 'Eliminar registro',
  'app_shell.approvals.run_action_6df427': 'Ejecutar acción',
  'app_shell.approvals.in_935a17': ' en {value1}',
  'app_shell.approvals.the_field_0a59e3': 'el campo',
  'app_shell.approvals.the_selected_record_ed63d0': 'el registro seleccionado',
  'app_shell.approvals.merges_in_into_the_kept_record_7bd6ba':
    'Combina {value1} en {model} con el registro conservado.',
  'app_shell.approvals.in_will_point_to_the_kept_record_96db08':
    'Referencias que apuntarán al registro conservado en {value2}: {value1}.',
  'app_shell.approvals.removes_in_total_6fb9e8': 'Elimina {value1} en total.',
  'app_shell.approvals.the_merged_records_are_removed_undo_restores_them_until_old_archives_a_5066f0':
    'Los registros combinados se eliminan. Deshacer los restaura hasta que se limpien los archivos antiguos. Las ediciones posteriores pueden impedir deshacer.',
  'app_shell.approvals.turns_in_into_links_to_526b13':
    'Convierte {field} en {model} en enlaces a {value3}.',
  'app_shell.approvals.will_be_linked_created_and_matched_f902cd':
    'Registros que se enlazarán: {value1}; nuevos: {value2}; coincidencias: {value3}.',
  'app_shell.approvals.combined_by_normalization_undo_restores_the_original_values_until_old__ecadbc':
    '{value1}; combinación por normalización: {value2}. Deshacer restaura los valores originales hasta que se limpien los archivos antiguos.',
  'app_shell.approvals.loads_records_into_inserted_updated_unchanged_rejected_ec8867':
    'Carga registros en {model}: inserciones: {value2}, actualizaciones: {value3}, sin cambios: {value4}, rechazos: {value5}.',
  'app_shell.approvals.updates_overwrite_stored_values_undo_restores_the_originals_until_old__cf95da':
    'Las actualizaciones sobrescriben los valores guardados. Deshacer restaura los originales hasta que se limpien los archivos antiguos. Las ediciones posteriores pueden impedir deshacer.',
  'app_shell.approvals.undo_removes_the_loaded_records_until_old_archives_are_cleaned_up_late_c71e1e':
    'Deshacer elimina los registros cargados hasta que se limpien los archivos antiguos. Las ediciones posteriores pueden impedir deshacer.',
  'app_shell.approvals.removes_the_calculation_from_in_f87c1c':
    'Quita el cálculo de {field} en {model}{value3}.',
  'app_shell.approvals.current_future_edits_can_set_this_field_directly_58739f':
    '{value1} {value2} {value3} actuales. Las futuras ediciones pueden establecer este campo directamente.',
  'app_shell.approvals.undo_restores_the_calculation_until_old_archives_are_cleaned_up_195f36':
    'Deshacer restaura el cálculo hasta que se limpien los archivos antiguos.',
  'app_shell.approvals.changes_the_calculation_for_in_from_to_e7ead8':
    'Cambia el cálculo de {field} en {model} de {value3} a {value4}.',
  'app_shell.approvals.calculates_in_41b403':
    'Calcula {field} en {model}{value3}.',
  'app_shell.approvals.will_be_recalculated_10af58':
    'Se recalculará lo siguiente: {value1}.',
  'app_shell.approvals.will_be_overwritten_with_calculated_values_10cf46':
    'Se sobrescribirá lo siguiente con valores calculados: {value1}.',
  'app_shell.approvals.future_edits_cannot_set_this_field_directly_undo_restores_the_previous_2ea21c':
    'Las futuras ediciones no pueden establecer este campo directamente. Deshacer restaura el cálculo anterior hasta que se limpien los archivos antiguos.',
  'app_shell.approvals.future_edits_cannot_set_this_field_directly_undo_restores_the_original_c26b52':
    'Las futuras ediciones no pueden establecer este campo directamente. Deshacer restaura los valores originales hasta que se limpien los archivos antiguos.',
  'app_shell.approvals.removes_from_ffc204': 'Quita {field} de {model}.',
  'app_shell.approvals.will_be_archived_undo_restores_until_old_archives_are_cleaned_up_cf6740':
    'Se archivará lo siguiente: {value1}. Deshacer permite recuperar{value2} hasta que se limpien los archivos antiguos.',
  'app_shell.approvals.removes_the_model_a4d0a3': 'Quita el modelo {model}.',
  'app_shell.approvals.will_be_moved_aside_undo_restores_until_old_archives_are_cleaned_up_56c427':
    'Se apartará lo siguiente: {value1}. Deshacer permite recuperar{value2} hasta que se limpien los archivos antiguos.',
  'app_shell.approvals.changes_in_from_to_81dca9':
    'Cambia {field} en {model} de {value3} a {value4}.',
  'app_shell.approvals.a_value_cleanly_94b98d':
    '{value1} {value2} un valor; {value3} {value4} sin problemas.',
  'app_shell.approvals.cannot_convert_and_will_become_empty_the_originals_are_archived_so_und_317a8f':
    'Lo siguiente no se puede convertir y quedará vacío: {value1}. Los originales se archivan para que Deshacer los restaure.',
  'app_shell.approvals.adds_code_to_94aaff':
    'Añade código de {value1} a {model}.',
  'app_shell.approvals.it_runs_in_a_sandbox_and_can_only_propose_changes_to_your_records_read_c9b5e8':
    'Se ejecuta en un entorno aislado y solo puede proponer cambios en tus registros. Léelo antes de aprobarlo.',
  'app_shell.approvals.in_abf9a3': '{value1} en {model}',
  'app_shell.approvals.can_no_longer_be_undone_228160':
    'Ya no se podrá deshacer lo siguiente: {value1}.',
  'app_shell.approvals.and_will_be_deleted_for_good_eaae37':
    'Se eliminarán definitivamente {value1} y {value2}.',
  'app_shell.approvals.builds_the_app_from_a_template_b4effa':
    'Crea la aplicación desde una plantilla: {value1}, {value2}, {value3}.',
  'app_shell.approvals.the_template_carries_code_that_will_run_on_your_data_read_all_of_it_be_d4afcb':
    'La plantilla contiene código que se ejecutará sobre tus datos. Léelo todo antes de aprobarla.',
  'app_shell.approvals.in_42fb97': '{value1} en {value2}{value3}',
  'app_shell.approvals.the_model_36cc7e': 'el modelo',
  'app_shell.approvals.undoes_the_load_in_removes_and_restores_other_fields_keep_later_edits_5a51ef':
    'Deshace la carga en {model}: elimina {value2} y restaura {value3}. Los demás campos conservan las ediciones posteriores.',
  'app_shell.approvals.undoes_the_merge_in_recreates_and_points_back_to_those_records_43e58e':
    'Deshace la combinación en {model}: vuelve a crear {value2} y redirige {value3} a esos registros.',
  'app_shell.approvals.undoes_the_extraction_of_in_restores_and_removes_6197f9':
    'Deshace la extracción de {field} en {model}: restaura {value3} y elimina {value4}.',
  'app_shell.approvals.restores_the_previous_calculation_for_in_afd4c5':
    'Restaura el cálculo anterior de {field} en {model}.',
  'app_shell.approvals.removes_the_calculation_for_in_and_restores_d3fbb7':
    'Quita el cálculo de {field} en {model} y restaura {value3}.',
  'app_shell.approvals.undoes_the_type_change_for_in_restores_values_written_since_the_type_c_42a327':
    'Deshace el cambio de tipo de {field} en {model}: restaura {value3}. Los valores escritos desde el cambio de tipo pueden sobrescribirse.',
  'app_shell.approvals.undoes_the_selected_change_d3ed50':
    'Deshace el cambio seleccionado.',
  'app_shell.approvals.undo_checks_again_and_refuses_conflicts_that_would_discard_later_edits_9cfd53':
    'Deshacer vuelve a comprobar y rechaza los conflictos que descartarían ediciones posteriores.',
  'app_shell.approvals.publishes_b4fd51': 'Publica «{value1}».',
  'app_shell.approvals.this_approval_is_pinned_to_the_reviewed_changes_draft_records_are_thro_fb701a':
    'Esta aprobación está vinculada a los cambios revisados. Los registros del borrador se descartan.',
  'app_shell.approvals.discards_and_its_test_records_your_live_app_stays_unchanged_193682':
    'Descarta «{value1}» y sus registros de prueba. Tu aplicación publicada no cambia.',
  'app_shell.approvals.deletes_this_cannot_be_undone_from_history_6056dd':
    'Elimina {value1}. Esto no se puede deshacer desde el historial.',
  'app_shell.approvals.deletes_e8e430': 'Elimina {value1}{value2}',
  'app_shell.approvals.runs_83ea03': 'Ejecuta {value1}{value2}',
  'app_shell.approvals.this_cannot_be_undone_from_history_5c0edb':
    '{kind}. Esto no se puede deshacer desde el historial.',
  'app_shell.approvals.deletes_this_cannot_be_undone_from_history_d80115':
    'Elimina {value1}{value2}. Esto no se puede deshacer desde el historial.',
  'app_shell.approvals.runs_the_selected_request_e657ad':
    'Ejecuta la solicitud seleccionada.',
  'app_shell.approvals.approved_87b42e': 'Aprobado',
  'app_shell.approvals.denied_da404d': 'Rechazado',
  'app_shell.approvals.failed_031a8f': 'Fallido',
  'app_shell.approvals.outcome_unknown_164557': 'Resultado desconocido',
  'app_shell.approvals.waiting_6e293a': 'Esperando',
  'app_shell.approvals.whether_this_was_applied_is_not_known_yet_reopen_the_app_and_check_bef_096e8d':
    'Todavía no se sabe si se ha aplicado. Vuelve a abrir la aplicación y compruébalo antes de pedirlo de nuevo.',
  'app_shell.changes.waiting_2395f7': '{value1} pendientes',
  'app_shell.changes.needs_a_look_7c7e1f': '{waiting} · requiere revisión',
  'app_shell.changes.needs_a_look_5ce96f': 'Requiere revisión',
  'app_shell.changes.waiting_15c46d': '{count} pendientes',
  'app_shell.changes.needs_a_look_review_e3ead4':
    '{waiting}. Requiere revisión. Revisar.',
  'app_shell.changes.checking_review_c90978':
    '{waiting}. Comprobando. Revisar.',
  'app_shell.changes.review_2ed2e4': '{waiting}. Revisar.',
  'app_shell.changes.name_dcd1d5': 'Nombre',
  'app_shell.changes.choices_2f75b6': 'Opciones',
  'app_shell.changes.choices_93e9b7': 'Opciones de {label}',
  'app_shell.changes.no_existing_records_are_replaced_6d57d2':
    'No se sustituyen registros existentes',
  'app_shell.changes.replaced_8219d8': '{value1} sustituidos',
  'app_shell.changes.kept_aside_so_undo_can_bring_them_back_7eb7e4':
    '{value1} apartados para poder recuperarlos con Deshacer',
  'app_shell.changes.imported_from_your_workbook_a0d96a':
    'Importado desde tu libro',
  'app_shell.changes.changes_bbd4b6': 'Cambios',
  'app_shell.changes.cant_apply_yet_923996': 'Todavía no se puede aplicar',
  'app_shell.changes.checking_your_changes_05dedc': 'Comprobando tus cambios…',
  'app_shell.changes.these_changes_are_not_ready_to_apply_yet_454ddf':
    'Estos cambios todavía no están listos para aplicarse.',
  'app_shell.changes.apply_or_discard_your_first_e57d9b':
    'Aplica o descarta primero tus {value1}.',
  'app_shell.changes.a_change_207f6b': 'Un cambio',
  'app_shell.command_summary.the_selected_report_79487f':
    'el informe seleccionado',
  'app_shell.command_summary.add_model_99b940': 'Añadir modelo: {value1}',
  'app_shell.command_summary.remove_model_246b40': 'Quitar modelo: {modelName}',
  'app_shell.command_summary.add_field_in_a8bbe2':
    'Añadir campo: {value1} en {modelName}',
  'app_shell.command_summary.remove_field_in_d5e6ac':
    'Quitar campo: {fieldName} en {modelName}',
  'app_shell.command_summary.hide_field_in_f1c71b':
    'Ocultar campo: {fieldName} en {modelName}',
  'app_shell.command_summary.change_field_link_in_5355bf':
    'Cambiar enlace de campo: {from} en {modelName}',
  'app_shell.command_summary.rename_field_to_in_61ad8f':
    'Cambiar nombre del campo {from} a {to} en {modelName}',
  'app_shell.command_summary.change_field_type_in_460ceb':
    'Cambiar tipo de campo: {fieldName} en {modelName}',
  'app_shell.command_summary.calculation_in_daa6d1':
    '{value1} cálculo: {fieldName} en {modelName}{value4}',
  'app_shell.command_summary.load_into_53a34c':
    'Cargar {value1} en {modelName}',
  'app_shell.command_summary.merge_in_ef679e':
    'Combinar {value1} en {modelName}',
  'app_shell.command_summary.make_linked_records_from_in_e6c210':
    'Crear registros enlazados desde {fieldName} en {modelName}',
  'app_shell.command_summary.report_6265f8': '{value1} informe: {reportName}',
  'app_shell.command_summary.change_report_link_c97a92':
    'Cambiar enlace del informe: {reportName}',
  'app_shell.command_summary.remove_report_5fdab4':
    'Quitar informe: {reportName}',
  'app_shell.command_summary.change_code_in_d53f7e':
    'Cambiar código en {modelName}',
  'app_shell.command_summary.add_code_to_860a93': 'Añadir código a {modelName}',
  'app_shell.command_summary.enable_recipe_af7384': 'Activar receta: {value1}',
  'app_shell.command_summary.import_app_template_a5ade0':
    'Importar plantilla de aplicación',
  'app_shell.command_summary.export_app_template_fa91a1':
    'Exportar plantilla de aplicación',
  'app_shell.command_summary.clean_up_older_changes_86ec84':
    'Limpiar cambios antiguos',
  'app_shell.command_summary.undo_changes_ba0624': 'Deshacer cambios',
  'app_shell.command_summary.undo_the_latest_change_4a32e3':
    'Deshacer el último cambio',
  'app_shell.command_summary.load_into_e581f5': 'carga en',
  'app_shell.command_summary.merge_in_8cca1f': 'combinación en',
  'app_shell.command_summary.linked_records_in_319a27':
    'registros enlazados en',
  'app_shell.command_summary.calculation_in_9fec51': 'cálculo en',
  'app_shell.command_summary.field_type_change_in_4871e1':
    'cambio de tipo de campo en',
  'app_shell.command_summary.change_in_9dbb0f': 'cambio en',
  'app_shell.command_summary.undo_d515e3': 'Deshacer: {action} {value2}',
  'app_shell.command_summary.change_your_app_e0964b': 'Cambiar tu aplicación',
  'app_shell.command_summary.undo_76898b': 'Deshacer: {value1}{value2}',
  'app_shell.command_summary.change_code_in_7e1805':
    'Cambiar código en {value1}',
  'app_shell.command_summary.new_app_747f14': 'Nueva aplicación',
  'app_shell.command_summary.publish_draft_b59a5e': 'Publicar borrador',
  'app_shell.command_summary.added_6b02e0': 'Añadido',
  'app_shell.command_summary.removed_4118fb': 'Quitado',
  'app_shell.command_summary.changed_2a6141': 'Cambiado',
  'app_shell.command_summary.hid_9f28b6': 'Ocultado',
  'app_shell.command_summary.renamed_05487a': 'Renombrado',
  'app_shell.command_summary.loaded_d01476': 'Cargado',
  'app_shell.command_summary.merged_bd0a06': 'Combinado',
  'app_shell.command_summary.a_field_to_04cf34':
    '{value1} un campo {value2} a {value3}',
  'app_shell.command_summary.the_field_in_1a5143':
    '{value1} el campo {value2} en {value3}',
  'app_shell.command_summary.set_up_38331c': 'Configurado {value1}',
  'app_shell.command_summary.add_9fd728': 'Añadir',
  'app_shell.fields.this_field_is_required_6876f1': 'Este campo es obligatorio',
  'app_shell.fields.choose_one_of_the_listed_options_6c26c9':
    'Elige una de las opciones indicadas',
  'app_shell.fields.enter_a_number_8bc122': 'Introduce un número',
  'app_shell.fields.enter_a_whole_number_fe2bee': 'Introduce un número entero',
  'app_shell.fields.enter_an_amount_like_29f5d4':
    'Introduce un importe como {value1}',
  'app_shell.fields.enter_valid_json_1b5c15': 'Introduce JSON válido',
  'app_shell.publish.in_c5b318': '{value1} en {value2}',
  'app_shell.publish.rename_field_in_1ba12c':
    'Cambiar nombre del campo {from}{value2} en {value3}.',
  'app_shell.publish.undo_history_saved_ad5a91':
    'historial para deshacer guardado',
  'app_shell.publish.archived_values_a7ce61':
    'Valores archivados: {value1}{value2}.',
  'app_shell.publish.archived_tables_f302cc':
    'Tablas archivadas: {value1}{value2}.',
  'app_shell.publish.change_calculated_as_b7dd88':
    'Cambiar {value1}: calculado como {value2}.',
  'app_shell.publish.change_remove_calculation_use_values_62fddf':
    'Cambiar {value1}: quitar cálculo; usar valores {value2}.',
  'app_shell.publish.change_to_2a937d':
    'Cambiar {value1}: de {value2} a {value3}.',
  'app_shell.publish.add_field_0534b9': 'Añadir campo {value1}{value2}.',
  'app_shell.publish.load_records_into_inserted_updated_unchanged_rejected_b4bb42':
    'Cargar registros en {model} ({value2}): {value3} insertados, {value4} actualizados, {value5} sin cambios, {value6} rechazados.',
  'app_shell.publish.extract_from_records_distinct_values_folded_created_matched_cbc4f1':
    'Extraer de {model}: {value2} registros, {value3} valores distintos, {value4} normalizados, {value5} creados, {value6} asociados.',
  'app_shell.publish.in_44c095': '{count} {value2} en {value3}',
  'app_shell.publish.merge_in_references_repointed_eb735b':
    'Combinar {value1} {value2} en {model}; referencias redirigidas ({references}).',
  'app_shell.publish.added_421e1f': '{value1} añadidos',
  'app_shell.publish.updated_d8d2f0': '{value1} actualizados',
  'app_shell.publish.unchanged_bbbd95': '{value1} sin cambios',
  'app_shell.publish.skipped_9dc024': '{value1} omitidos',
  'app_shell.publish.added_6b02e0': 'Añadidos',
  'app_shell.publish.removed_4118fb': 'Quitados',
  'app_shell.publish.changed_2a6141': 'Cambiados',
  'app_shell.publish.archived_bdb865': 'Archivados',
  'app_shell.publish.no_other_changes_635a8e': 'No hay otros cambios.',
  'app_shell.publish.no_changes_to_publish_01985e':
    'No hay cambios que publicar.',
  'app_shell.publish.nothing_f54497': 'Nada {value1}.',
  'app_shell.publish.models_added_fields_added_e9d2bb':
    'Modelos añadidos: {value1}. Campos añadidos: {added}.',
  'app_shell.publish.models_removed_fields_removed_228649':
    'Modelos quitados: {value1}. Campos quitados: {removed}.',
  'app_shell.publish.add_model_54ee56': 'Añadir modelo {value1}.',
  'app_shell.publish.add_recipe_847804': 'Añadir receta {value1}.',
  'app_shell.publish.remove_model_b291a4': 'Quitar modelo {value1}.',
  'app_shell.publish.remove_recipe_518169': 'Quitar receta {value1}.',
  'app_shell.publish.remove_field_726486': 'Quitar campo {value1}.',
  'app_shell.publish.add_method_e1b848': 'Añadir método {value1}.',
  'app_shell.publish.change_method_d1e67e': 'Cambiar método {value1}.',
  'app_shell.publish.data_cec3a9': 'Datos',
  'app_shell.publish.replayed_against_current_live_records_c642fe':
    'Reejecutado sobre los registros publicados actuales.',
  'app_shell.publish.field_type_changes_5f73c3':
    'Cambios de tipo de campo: {conversions}.',
  'app_shell.publish.change_to_your_app_7e6cfa': 'Cambio en tu aplicación',
  'app_shell.import.reading_the_workbook_150216': 'Leyendo el libro',
  'app_shell.import.planning_the_import_fc1dbf': 'Planificando la importación',
  'app_shell.import.checking_the_plan_7d4291': 'Comprobando el plan',
  'app_shell.import.loading_your_data_110af8': 'Cargando tus datos',
  'app_shell.import.proving_the_loaded_data_6f0f4f':
    'Comprobando los datos cargados',
  'app_shell.import.your_import_is_ready_to_review_6b433a':
    'Tu importación está lista para revisar',
  'app_shell.import.the_import_could_not_finish_28f4eb':
    'No se ha podido finalizar la importación',
  'app_shell.import.import_cancelled_d71af6': 'Importación cancelada',
  'app_shell.import.import_discarded_642406': 'Importación descartada',
  'app_shell.import.import_applied_fbf423': 'Importación aplicada',
  'app_shell.import.a_source_sheet_is_missing_9caebd':
    'Falta una hoja de origen',
  'app_shell.import.a_source_range_is_invalid_6183b0':
    'Un rango de origen no es válido',
  'app_shell.import.the_header_is_outside_the_selected_range_0c65bb':
    'El encabezado está fuera del rango seleccionado',
  'app_shell.import.a_source_column_is_outside_the_selected_range_4507f5':
    'Una columna de origen está fuera del rango seleccionado',
  'app_shell.import.a_cell_does_not_fit_the_proposed_field_type_649606':
    'Una celda no corresponde al tipo de campo propuesto',
  'app_shell.import.a_required_value_is_blank_04dd68':
    'Un valor obligatorio está vacío',
  'app_shell.import.an_identifier_was_proposed_as_a_number_184c6c':
    'Se ha propuesto un identificador como número',
  'app_shell.import.a_lookup_value_appears_more_than_once_4983d7':
    'Un valor de búsqueda aparece más de una vez',
  'app_shell.import.a_lookup_value_is_blank_49749a':
    'Un valor de búsqueda está vacío',
  'app_shell.import.a_link_could_not_find_its_matching_record_798eb1':
    'Un enlace no ha encontrado su registro correspondiente',
  'app_shell.import.a_source_column_has_not_been_mapped_00c87a':
    'Una columna de origen no se ha asociado',
  'app_shell.import.a_total_is_too_large_to_prove_exactly_d8d658':
    'Un total es demasiado grande para comprobarlo con exactitud',
  'app_shell.import.the_loaded_row_count_does_not_match_the_workbook_873e92':
    'El recuento de filas cargadas no coincide con el libro',
  'app_shell.import.a_loaded_total_does_not_match_the_workbook_933a10':
    'Un total cargado no coincide con el libro',
  'app_shell.import.a_calculated_value_is_invalid_87ba45':
    'Un valor calculado no es válido',
  'app_shell.import.a_calculation_does_not_match_the_workbooks_cached_result_e2aade':
    'Un cálculo no coincide con el resultado guardado del libro',
  'app_shell.import.the_workbook_needs_a_correction_d180dc':
    'El libro necesita una corrección',
  'app_shell.import.field_f45fc1': 'Campo',
  'app_shell.import.table_16d1c9': 'Tabla',
  'app_shell.import.money_e4978a': 'dinero · {value1}',
  'app_shell.import.link_a15a43': 'enlace · {value1}',
  'app_shell.import.whole_number_24c327': 'número entero',
  'app_shell.import.yes_or_no_82b005': 'sí o no',
  'app_shell.import.yes_85a39a': 'Sí',
  'app_shell.import.no_1ea442': 'No',
  'app_shell.greeting.hello_c1e302': 'Hola, {name}.',
  'app_shell.greeting.hello_2d8bd7': 'Hola.',
  'app_shell.menu.home_3a7869': 'Inicio',
  'app_shell.menu.reports_dacca3': 'Informes',
  'app_shell.menu.approvals_2bfc34': 'Aprobaciones',
  'app_shell.menu.waiting_for_your_decision_2ad69e':
    '{waiting} esperando tu decisión',
  'app_shell.menu.history_0e7696': 'Historial',
  'app_shell.menu.import_workbook_690023': 'Importar libro',
  'app_shell.menu.attention': 'Requiere tu atención',
  'app_shell.menu.attention_waiting': 'Esperándote: {count}',
  'app_shell.menu.help': 'Ayuda',
  'app_shell.attention.title': 'Requiere tu atención',
  'app_shell.attention.intro':
    'Decisiones que esperan por ti y cambios pendientes de aplicar.',
  'app_shell.attention.empty': 'Nada requiere tu atención.',
  'app_shell.attention.unavailable':
    'Tu lista de atención no está disponible ahora. Inténtalo de nuevo en un momento.',
  'app_shell.attention.count_label': 'Requiere tu atención: {count}',
  'app_shell.attention.link': 'Requiere atención',
  'app_shell.attention.kind_approval': 'Esperando tu decisión',
  'app_shell.attention.kind_change': 'Cambio pendiente de aplicar',
  'app_shell.help.context.open': 'Ayuda con esta página',
  'app_shell.help.context.close': 'Cerrar la ayuda de la página',
  'app_shell.help.context.loading': 'Cargando la ayuda de la página…',
  'app_shell.help.context.unavailable':
    'La ayuda para esta página no está disponible.',
  'app_shell.help.context.home':
    'Elige una tarea para ir directamente a los registros que necesitas.',
  'app_shell.help.context.list':
    'Busca u ordena la lista y abre un registro para ver sus detalles. Usa Campos para elegir las columnas que se muestran.',
  'app_shell.help.context.detail':
    'Revisa los valores guardados y los registros relacionados de esta página. Usa Editar cuando esa acción esté disponible.',
  'app_shell.help.context.new':
    'Rellena los campos obligatorios antes de guardar. Comprueba si faltan valores o si hay errores en el formulario.',
  'app_shell.help.context.reports':
    'Abre un informe para ver cómo resume tus registros.',
  'app_shell.help.context.report':
    'Este informe resume los registros de la fuente que se indica a continuación.',
  'app_shell.help.context.fields': 'Campos',
  'app_shell.help.context.required': 'Obligatorio',
  'app_shell.help.context.calculated': 'Calculado',
  'app_shell.help.context.tasks': 'Tareas relacionadas',
  'app_shell.help.context.source': 'Registros de origen',
  'app_shell.help.context.grouped': 'Agrupado por',
  'app_shell.help.context.summary': 'Qué resume',
  'app_shell.help.context.filtered': 'El informe aplica filtros.',
  'app_shell.help.context.count': 'Recuento',
  'app_shell.help.context.count_distinct': 'Recuento de valores distintos',
  'app_shell.help.context.sum': 'Suma',
  'app_shell.help.context.average': 'Promedio',
  'app_shell.help.context.minimum': 'Mínimo',
  'app_shell.help.context.maximum': 'Máximo',
  'app_shell.help.context.bucket.minute': 'Por minuto',
  'app_shell.help.context.bucket.hour': 'Por hora',
  'app_shell.help.context.bucket.day': 'Por día',
  'app_shell.help.context.bucket.week': 'Por semana',
  'app_shell.help.context.bucket.month': 'Por mes',
  'app_shell.help.context.bucket.quarter': 'Por trimestre',
  'app_shell.help.context.bucket.year': 'Por año',
  'app_shell.help.context.full_manual': 'Abrir el manual completo',
  'app_shell.help.context.search': 'Buscar en el manual',
  'app_shell.help.context.search_action': 'Buscar',
  'app_shell.help.context.results': 'Resultados de búsqueda en el manual',
  'app_shell.help.context.no_results':
    'Ninguna sección del manual coincide con esa búsqueda.',
  'app_shell.help.title': 'Ayuda',
  'app_shell.help.chapters': 'Capítulos de ayuda',
  'app_shell.help.model': 'Modelo en el dispositivo',
  'app_shell.help.qualification_required': 'Requiere pruebas en el dispositivo',
  'app_shell.help.models_failed':
    'No se pudieron cargar los modelos del dispositivo. Vuelve a cargar la página o consulta los capítulos.',
  'app_shell.help.models_loading': 'Buscando modelos en el dispositivo…',
  'app_shell.help.question': 'Pregunta sobre cómo usar esta aplicación',
  'app_shell.help.ask': 'Preguntar a Ayuda',
  'app_shell.help.cancel': 'Cancelar',
  'app_shell.help.searching': 'Buscando una respuesta en Ayuda…',
  'app_shell.help.no_coverage':
    'Ayuda no cubre esa pregunta. Prueba a formularla de otra manera o consulta los capítulos.',
  'app_shell.help.failed':
    'Ayuda no pudo responder. Inténtalo de nuevo o consulta los capítulos.',
  'app_shell.help.incomplete':
    'La respuesta quedó incompleta. Prueba con una pregunta más corta o consulta los capítulos.',
  'app_shell.help.timeout':
    'El modelo local tardó demasiado. Inténtalo de nuevo o consulta los capítulos.',
  'app_shell.help.cancelled': 'Pregunta cancelada.',
  'app_shell.help.browse_help':
    'Preguntar a Ayuda requiere un modelo disponible en el dispositivo. Puedes consultar los capítulos.',
  'app_shell.help.install_model':
    'Termina de configurar el modelo local en la aplicación de escritorio o consulta los capítulos.',
  'app_shell.help.wait':
    'El modelo local se está preparando. Vuelve a intentarlo en un momento o consulta los capítulos.',
  'app_shell.help.enable_apple_intelligence':
    'Activa Apple Intelligence en Ajustes del Sistema o consulta los capítulos.',
  'app_shell.reports.is_not_e1bf15': 'no es',
  'app_shell.reports.is_more_than_cc0e5f': 'es mayor que',
  'app_shell.reports.is_at_least_d65b49': 'es al menos',
  'app_shell.reports.is_less_than_ebc99a': 'es menor que',
  'app_shell.reports.is_at_most_476639': 'es como máximo',
  'app_shell.reports.is_one_of_4b1120': 'es uno de',
  'app_shell.reports.is_not_one_of_21fe99': 'no es uno de',
  'app_shell.reports.is_empty_86aaa0': 'está vacío',
  'app_shell.reports.is_not_empty_5a78c3': 'no está vacío',
  'app_shell.reports.count_37bac4': 'Recuento',
  'app_shell.reports.distinct_count_33bee9': 'Recuento distinto',
  'app_shell.reports.sum_a21d7d': 'Suma',
  'app_shell.reports.average_b38ae2': 'Promedio',
  'app_shell.reports.lowest_5c5909': 'Mínimo',
  'app_shell.reports.highest_d402ef': 'Máximo',
  'app_shell.reports.removed_field_09e9e7': 'Campo quitado',
  'app_shell.reports.the_selected_record_ed63d0': 'el registro seleccionado',
  'app_shell.reports.of_c09641': ' de {value1}',
  'app_shell.reports.of_records_e24c9e': ' de registros',
  'app_shell.reports.removed_measure_7a7b42': 'Medida quitada',
  'app_shell.reports.from_6459ba': '{value1} de {value2}{value3}{value4}.',
  'app_shell.reports.is_284bd5': '{value1} es {value2}.',
  'app_shell.reports.untitled_report_96b574': 'Informe sin título',
  'app_shell.reports.changed_the_link_of_report_7b3bef':
    'Se ha cambiado el enlace del informe {value1}.',
  'app_shell.reports.renamed_report_to_abe520':
    'Se ha cambiado el nombre del informe {value1} a {value2}.',
  'app_shell.reports.added_report_dad525': 'Se ha añadido el informe {value1}.',
  'app_shell.reports.removed_report_94cb06':
    'Se ha quitado el informe {value1}.',
  'app_shell.reports.changed_report_608bc8':
    'Se ha cambiado el informe {value1}.',
  'app_shell.tool_summary.that_search_used_a_comparison_the_app_cannot_do_so_nothing_was_looked__cb4228':
    'Esa búsqueda usaba una comparación que la aplicación no admite, por lo que no se ha consultado nada.',
  'app_shell.tool_summary.that_used_a_field_this_list_does_not_have_6a259d':
    'Se ha usado un campo que esta lista no tiene.',
  'app_shell.tool_summary.that_field_is_private_so_it_cannot_be_used_to_search_60e39d':
    'Ese campo es privado y no se puede usar para buscar.',
  'app_shell.tool_summary.a_record_with_those_details_already_exists_47d475':
    'Ya existe un registro con esos datos.',
  'app_shell.tool_summary.a_required_value_was_missing_93be08':
    'Faltaba un valor obligatorio.',
  'app_shell.tool_summary.that_could_not_be_found_it_may_have_been_removed_2e483e':
    'No se ha encontrado. Puede que se haya eliminado.',
  'app_shell.tool_summary.you_do_not_have_permission_to_do_that_5d6c52':
    'No tienes permiso para hacer eso.',
  'app_shell.tool_summary.that_took_too_long_and_was_stopped_7e053b':
    'Ha tardado demasiado y se ha detenido.',
  'app_shell.tool_summary.some_of_the_values_were_not_in_a_form_the_app_accepts_437253':
    'Algunos valores no tienen un formato que la aplicación admita.',
  'app_shell.reducer.the_assistant_is_not_available_088d7f':
    'El asistente no está disponible.',
  'app_shell.reducer.making_a_report_5d73a2': 'Creando un informe',
  'app_shell.reducer.renaming_a_report_5cd35a':
    'Cambiando el nombre de un informe',
  'app_shell.reducer.removing_a_report_7ab462': 'Quitando un informe',
  'app_shell.reducer.running_a_report_ae9884': 'Ejecutando un informe',
  'app_shell.reducer.looking_at_your_app_eaabc7': 'Consultando tu aplicación',
  'app_shell.reducer.checking_recent_changes_d92d42':
    'Comprobando los cambios recientes',
  'app_shell.reducer.checking_what_needs_your_approval_823e18':
    'Comprobando qué necesita tu aprobación',
  'app_shell.reducer.setting_up_a_calculated_field_8a15ad':
    'Configurando un campo calculado',
  'app_shell.reducer.loading_records_262b94': 'Cargando registros',
  'app_shell.reducer.splitting_out_linked_records_8eed70':
    'Separando registros enlazados',
  'app_shell.reducer.merging_records_abf355': 'Combinando registros',
  'app_shell.reducer.working_on_it_d55b6d': 'Procesando',
  'app_shell.reducer.i_stopped_to_keep_things_short_ask_me_to_continue_if_you_want_more_53518c':
    'Me he detenido para no alargarme. Pídeme que continúe si quieres más.',
  'app_shell.reducer.that_took_too_long_so_i_stopped_5d8f85':
    'He tardado demasiado y me he detenido.',
  'app_shell.reducer.waiting_for_your_decision_nothing_has_changed_yet_0d5bc3':
    'Esperando tu decisión. Todavía no ha cambiado nada.',
  'app_shell.reducer.stopped_f8ec77': 'Detenido.',
  'app_shell.reducer.the_assistant_is_working_f375cb':
    'El asistente está trabajando.',
  'app_shell.reducer.the_assistant_replied_a62ab0':
    'El asistente ha respondido.',
  'app_shell.reducer.waiting_for_your_decision_027404': 'Esperando tu decisión',
  'app_shell.reducer.writing_a_reply_28ab68': 'Redactando una respuesta',
  'app_shell.reducer.thinking_a20d12': 'Pensando',
  'app_shell.reducer.added_6b02e0': 'Añadido',
  'app_shell.reducer.updated_3a5ecc': 'Actualizado',
  'app_shell.reducer.deleted_b48ff3': 'Eliminado',
  'app_shell.reducer.this_did_not_work_001a2b': 'Esto no ha funcionado.',
  'app_shell.reducer.something_didnt_work_217fd6': 'Algo no ha funcionado',
  'app_shell.reducer.and_more_aa4ef3': '{shown} y {more} más',
  'app_shell.settings_client.the_app_could_not_be_reached_30fdcd':
    'No se ha podido conectar con la aplicación.',
  'app_shell.settings_client.the_change_was_refused_fa8fe8':
    'Se ha rechazado el cambio.',
  'app_shell.settings_client.the_change_failed_a1894a': 'El cambio ha fallado.',
  'app_shell.onboarding_client.could_not_reach_the_app_b3c305':
    'No se ha podido conectar con la aplicación.',
  'app_shell.onboarding_client.request_failed_02ce5f':
    'La solicitud ha fallado ({value1}).',
  'app_shell.onboarding_client.something_went_wrong_0c953a':
    'Se ha producido un error.',
  'app_shell.count.record_one': '{count} registro',
  'app_shell.count.record_other': '{count} registros',
  'app_shell.count.reference_one': '{count} referencia',
  'app_shell.count.reference_other': '{count} referencias',
  'app_shell.count.linked_record_one': '{count} registro enlazado',
  'app_shell.count.linked_record_other': '{count} registros enlazados',
  'app_shell.count.existing_record_one': '{count} registro existente',
  'app_shell.count.existing_record_other': '{count} registros existentes',
  'app_shell.count.distinct_value_one': '{count} valor distinto',
  'app_shell.count.distinct_value_other': '{count} valores distintos',
  'app_shell.count.value_one': '{count} valor',
  'app_shell.count.value_other': '{count} valores',
  'app_shell.count.stored_value_one': '{count} valor guardado',
  'app_shell.count.stored_value_other': '{count} valores guardados',
  'app_shell.count.older_change_one': '{count} cambio antiguo',
  'app_shell.count.older_change_other': '{count} cambios antiguos',
  'app_shell.count.archived_value_one': '{count} valor archivado',
  'app_shell.count.archived_value_other': '{count} valores archivados',
  'app_shell.count.archived_table_one': '{count} tabla archivada',
  'app_shell.count.archived_table_other': '{count} tablas archivadas',
  'app_shell.count.model_one': '{count} modelo',
  'app_shell.count.model_other': '{count} modelos',
  'app_shell.count.code_method_one': '{count} método de código',
  'app_shell.count.code_method_other': '{count} métodos de código',
  'app_shell.count.starter_record_one': '{count} registro inicial',
  'app_shell.count.starter_record_other': '{count} registros iniciales',
  'app_shell.count.inserted_record_one': '{count} registro insertado',
  'app_shell.count.inserted_record_other': '{count} registros insertados',
  'app_shell.count.updated_value_one': '{count} valor actualizado',
  'app_shell.count.updated_value_other': '{count} valores actualizados',
  'app_shell.count.removed_record_one': '{count} registro eliminado',
  'app_shell.count.removed_record_other': '{count} registros eliminados',
  'app_shell.count.created_linked_record_one':
    '{count} registro enlazado creado',
  'app_shell.count.created_linked_record_other':
    '{count} registros enlazados creados',
  'app_shell.count.change_one': '{count} cambio',
  'app_shell.count.change_other': '{count} cambios',
  'app_shell.count.waiting_change_one': '{count} cambio pendiente',
  'app_shell.count.waiting_change_other': '{count} cambios pendientes',
  'app_shell.count.question_one': '{count} pregunta',
  'app_shell.count.question_other': '{count} preguntas',
  'app_shell.history.batch_undo_one':
    'Este {count} cambio se deshará. Los registros añadidos o editados después se conservarán y se recuperará todo lo que los cambios apartaron.',
  'app_shell.history.batch_undo_other':
    'Estos {count} cambios se desharán juntos. Los registros añadidos o editados después se conservarán y se recuperará todo lo que los cambios apartaron.',
  'app_shell.count.more_column_one': '{count} columna más',
  'app_shell.count.more_column_other': '{count} columnas más',
  'app_shell.format.now': 'ahora mismo',
  'app_shell.format.engine': 'motor',
  'app_shell.format.assistant': 'el asistente',
  'app_shell.format.owner': 'el propietario',
  'app_shell.count.waiting_one': '{count} cambio pendiente',
  'app_shell.count.waiting_other': '{count} cambios pendientes',
  'app_shell.count.waiting_label_one': 'cambio pendiente',
  'app_shell.count.waiting_label_other': 'cambios pendientes',
  'app_shell.count.waiting_short': 'pendientes',
  'app_shell.report_problem_placeholder':
    'Importe en {currency}, por ejemplo {example}',
  'app_shell.values.yes': 'Sí',
  'app_shell.values.no': 'No',
  'app_shell.formula.removed': 'Campo quitado',
  'app_shell.formula.nothing': 'nada',
  'app_shell.formula.yes': 'Sí',
  'app_shell.formula.no': 'No',
  'app_shell.formula.mod': 'resto al dividir entre',
  'app_shell.formula.eq': 'es igual a',
  'app_shell.formula.ne': 'no es igual a',
  'app_shell.formula.lt': 'es menor que',
  'app_shell.formula.lte': 'es como máximo',
  'app_shell.formula.gt': 'es mayor que',
  'app_shell.formula.gte': 'es al menos',
  'app_shell.formula.least': 'Mínimo de {values}',
  'app_shell.formula.greatest': 'Máximo de {values}',
  'app_shell.formula.join': 'Unir {values}',
  'app_shell.formula.coalesce': 'Primer valor disponible de {values}',
  'app_shell.formula.and': ' y ',
  'app_shell.formula.or': ' o ',
  'app_shell.formula.if':
    'si {condition}, entonces {yes}; en caso contrario, {no}',
  'app_shell.formula.branch': 'si {condition}, entonces {result}',
  'app_shell.formula.otherwiseBranch':
    'en caso contrario, si {condition}, entonces {result}',
  'app_shell.formula.case': '{branches}; en caso contrario, {fallback}',
  'app_shell.formula.seconds': 'Segundos desde {earlier} hasta {later}',
  'app_shell.formula.days': 'Días desde {earlier} hasta {later}',
  'app_shell.formula.round': '{value} redondeado a {digits} decimales',
  'app_shell.formula.abs': 'Valor absoluto de {value}',
  'app_shell.formula.floor': '{value} redondeado hacia abajo',
  'app_shell.formula.ceil': '{value} redondeado hacia arriba',
  'app_shell.formula.lower': '{value} en minúsculas',
  'app_shell.formula.upper': '{value} en mayúsculas',
  'app_shell.formula.trim': '{value} sin espacios alrededor',
  'app_shell.formula.length': 'Longitud de {value}',
  'app_shell.formula.substring':
    '{value} desde el carácter {start} durante {length} caracteres',
  'app_shell.formula.year': 'Año de {value}',
  'app_shell.formula.month': 'Mes de {value}',
  'app_shell.formula.day': 'Día de {value}',
  'app_shell.formula.addDays': '{value} más {days} días',
  'app_shell.formula.not': 'No {value}',
  'app_shell.formula.isNull': '{value} está vacío',
  'app_shell.formula.isNotNull': '{value} no está vacío',
  'app_shell.formula.asText': '{value} como texto',
  'app_shell.formula.unknown': 'Fórmula desconocida',
  'app_shell.assistantpanel.report_9378d5': 'Informe: {value1}',
  'app_shell.approvalcard.deny_ec3620': 'Rechazar: {value1}',
  'app_shell.changecard.remove_choice_d36f79': 'Quitar opción {c}',
  'app_shell.changecard.remove_this_change_632a47':
    'Quitar este cambio: {value1}',
  'app_shell.changecard.comment_on_810e6e': 'Comentar: {value1}',
  'app_shell.changecard.quick_edit_6bf27c': 'Edición rápida: {value1}',
  'app_shell.fieldinput.amount_for_example_9d1083':
    'Importe{value1}, por ejemplo {value2}',
  'app_shell.importreview.row_preview_107a1a':
    'Vista previa de filas de {value1}',
  'app_shell.importreview.workbook_result_in_column_db69c3':
    'resultado del libro en la columna {value1} · {value2}',
  'app_shell.importreview.calculated_7b0aaa': 'calculado: {value1}',
  'app_shell.importreview.column_f20745': 'columna {value1}',
  'app_shell.limitnotices.times_0dffdd': '{n} veces',
  'app_shell.methodrunner.run_a7307d': 'Ejecutar {value1}',
  'app_shell.recordform.delete_this_41c868': '¿Eliminar este {singular}?',
  'app_shell.recordform.details_6b07a0': 'Detalles de {value1}',
  'app_shell.recordlist.delete_this_3eab72': '¿Eliminar este {value1}?',
  'app_shell.recordlist.actions_for_90b2bf': 'Acciones para {value1}',
  'app_shell.relatedrecords.only_the_newest_were_searched_98cd21':
    ' (solo se han buscado los {FILTER_SCAN_LIMIT} {lower} más recientes)',
  'app_shell.page.the_list_has_been_refreshed_eb6c9d':
    '{value1}. La lista se ha actualizado.',
  'app_shell.page.approved_but_it_failed_3dc51b':
    'Aprobado, pero ha fallado: {summary}',
  'app_shell.page.approved_but_the_outcome_is_unknown_3cd558':
    'Aprobado, pero se desconoce el resultado: {summary}',
  'app_shell.page.put_back_857f4d': 'Restaurar: {value1}',
  'app_shell.page.removed_47641d': 'Quitado: {summary}',
  'app_shell.page.changes_c7563b': '{value1} cambios',
  'app_shell.page.undone_08e472': 'Deshecho: {value1}',
  'app_shell.page.applied_2c6dab': 'Aplicados {value1}',
  'app_shell.page.could_not_plan_this_import_your_workbook_is_saved_64e250':
    '{value1} no ha podido planificar esta importación. Tu libro está guardado.',
  'app_shell.page.remove_0ab4d0': 'Quitar {value1}',
  'app_shell.page.rename_6cb4f3': 'Cambiar nombre de {value1}',
  'app_shell.page.remove_origin_93f8bc': 'Quitar origen {origin}',
  'app_shell.page.allow_public_field_on_f1b9d6':
    'Permitir campo público {value1} en {value2}',
  'app_shell.page.accept_public_submissions_dc895b':
    'Aceptar envíos públicos: {value1}',
  'app_shell.page.visible_to_the_public_721f7e':
    'Visible para el público: {value1}',
  'app_shell.vocabulary.numbers': 'números',
  'app_shell.vocabulary.text': 'texto',
  'app_shell.vocabulary.yes_no': 'sí/no',
  'app_shell.vocabulary.dates': 'fechas',
  'app_shell.vocabulary.links': 'enlaces',
  'app_shell.vocabulary.choices': 'opciones',
  'app_shell.vocabulary.records': 'registros',
  'app_shell.vocabulary.linked_records': 'registros enlazados',
  'app_shell.vocabulary.the_selected_model': 'el modelo seleccionado',
  'app_shell.vocabulary.the_selected_record': 'el registro seleccionado',
  'app_shell.vocabulary.the_selected_action': 'la acción seleccionada',
  'app_shell.vocabulary.the_method': 'el método',
  'app_shell.vocabulary.keeps_its': 'conserva sus',
  'app_shell.vocabulary.keep_their': 'conservan sus',
  'app_shell.vocabulary.value': 'valor',
  'app_shell.vocabulary.values': 'valores',
  'app_shell.vocabulary.it': 'lo',
  'app_shell.vocabulary.them': 'los',
  'app_shell.vocabulary.holds': 'contiene',
  'app_shell.vocabulary.hold': 'contienen',
  'app_shell.vocabulary.converts': 'se convierte',
  'app_shell.vocabulary.convert': 'se convierten',
  'app_shell.vocabulary.remove': 'Quitar',
  'app_shell.vocabulary.change': 'Cambiar',
  'app_shell.vocabulary.add': 'Añadir',
  'app_shell.vocabulary.added': 'añadido',
  'app_shell.vocabulary.removed': 'quitado',
  'app_shell.vocabulary.changed': 'cambiado',
  'app_shell.vocabulary.archived': 'archivado',
  'app_shell.vocabulary.none': 'ninguno',
  'app_shell.vocabulary.money': 'dinero',
  'app_shell.vocabulary.link': 'enlace',
  'app_shell.vocabulary.is': 'es',
  'app_shell.vocabulary.contains': 'contiene',
  'app_shell.vocabulary.a_removed_model': 'un modelo quitado',
  'app_shell.vocabulary.of_records': ' de registros',
  'app_shell.vocabulary.and': ' y ',
  'app_shell.vocabulary.or': ' o ',
  'app_shell.vocabulary._original_values_retained_for_undo_':
    ' (valores originales conservados para deshacer)',
  'app_shell.vocabulary._removed_tables_retained_for_undo_':
    ' (tablas quitadas conservadas para deshacer)',
  'app_shell.count.original_text_value_one': '{count} valor de texto original',
  'app_shell.count.original_text_value_other':
    '{count} valores de texto originales',
  'app_shell.count.original_stored_value_one':
    '{count} valor guardado original',
  'app_shell.count.original_stored_value_other':
    '{count} valores guardados originales',
  'app_shell.count.archived_original_value_one':
    '{count} valor original archivado',
  'app_shell.count.archived_original_value_other':
    '{count} valores originales archivados',
  'app_shell.attribution.by': ' por ',
  'app_shell.table.caption': '{model}, {field}, {direction}',
  'app_shell.table.ascending': 'ascendente',
  'app_shell.table.descending': 'descendente',
  'app_shell.method.done_one': 'Hecho · {count} cambio guardado.',
  'app_shell.method.done_other': 'Hecho · {count} cambios guardados.',
  'app_shell.import.columns_one': '{count} columna detectada',
  'app_shell.import.columns_other': '{count} columnas detectadas',
  'app_shell.import.formulas_one': '{count} fórmula',
  'app_shell.import.formulas_other': '{count} fórmulas',
  'app_shell.import.findings_one': '{count} resultado',
  'app_shell.import.findings_other': '{count} resultados',
  'app_shell.import.elapsed_one': 'Procesando · {count} segundo transcurrido',
  'app_shell.import.elapsed_other':
    'Procesando · {count} segundos transcurridos',
  'app_shell.import_progress.title_file': 'Importando {name}',
  'app_shell.import_progress.ai_planning':
    'La IA está planificando la importación',
  'app_shell.import_progress.title': 'Importando tu libro',
  'app_shell.import_progress.paused': 'Importación en pausa',
  'app_shell.import_progress.ready':
    'Listo para revisar: superó sus comprobaciones',
  'app_shell.import_progress.failed': 'La importación no pudo terminar',
  'app_shell.import_progress.sheets_rows': 'Hojas: {sheets} · Filas: {rows}',
  'app_shell.import_progress.plan_counts':
    'Tablas: {tables} · Registros: {planned}',
  'app_shell.import_progress.loaded':
    'Registros cargados: {loaded} de {planned}',
  'app_shell.import_progress.proved':
    'Tablas comprobadas: {proved} de {tables}',
  'app_shell.import_progress.reason_engine': 'La planificación con IA falló.',
  'app_shell.import_progress.reason_plan':
    'El asistente no pudo planificar este libro.',
  'app_shell.import_progress.reason_workbook':
    'El libro necesita una corrección.',
  'app_shell.import_progress.reason_other': 'Algo salió mal en este paso.',
  'app_shell.import.waiting_one':
    'Tienes {count} cambio pendiente. Aplícalo o descártalo antes de importar un libro.',
  'app_shell.import.waiting_other':
    'Tienes {count} cambios pendientes. Aplícalos o descártalos antes de importar un libro.',
  'app_shell.events.changed_summary': 'Aplicación modificada: {summary}',
  'app_shell.events.changed': 'Aplicación modificada',
  'app_shell.events.applied': 'Aplicado. Tu aplicación está publicada.',
  'app_shell.events.undone':
    'Deshecho. Tu aplicación vuelve a estar como antes.',
  'app_shell.events.discarded': 'Cambios descartados.',
  'app_shell.events.approval_pending': 'Requiere aprobación: {summary}',
  'app_shell.events.approval_approved': 'Aprobación concedida: {summary}',
  'app_shell.events.approval_denied': 'Aprobación denegada: {summary}',
  'app_shell.events.approval_failed': 'La aprobación ha fallado: {summary}',
  'app_shell.events.approval_unknown':
    'Se desconoce el resultado de la aprobación: {summary}',
  'app_shell.assistant_panel.assistant_label': 'Asistente',
  'app_shell.assistant_panel.the_assistant_is_off_sentence':
    'El asistente está desactivado.',
  'app_shell.change_card.add_a_choice_label': 'Añadir una opción',
  'app_shell.related_records.yet_sentence': 'todavía.',
  'app_shell.page.undo_these_changes_label': 'Deshacer estos cambios',
  'app_shell.page.undo_this_change_label': 'Deshacer este cambio',
  'app_shell.page.assistant_settings_label': 'Configuración del asistente',
  'app_shell.import.type_text': 'texto',
  'app_shell.import.type_decimal': 'número',
  'app_shell.import.type_date': 'fecha',
  'app_shell.import.type_json': 'datos estructurados',
  'app_shell.import.type_unknown': 'Tipo desconocido',
  'app_shell.client.offline': 'No se ha podido conectar con la aplicación.',
  'app_shell.client.offline_hint':
    'No se ha podido conectar con la aplicación. Comprueba tu conexión.',
  'app_shell.client.request_failed': 'La solicitud ha fallado ({status})',
  'app_shell.client.connection_dropped': 'Se ha perdido la conexión.',
  'app_shell.client.unavailable': 'El asistente no está disponible.',
  'app_shell.client.sign_out_failed':
    'No se ha podido cerrar la sesión (estado {status})',
  'app_shell.owner.save_failed':
    'No se ha podido completar la solicitud: no se ha podido guardar el cambio. Vuelve a intentarlo.',
  'app_shell.owner.database_unavailable':
    'No se ha podido completar la solicitud: la base de datos no está disponible. Vuelve a intentarlo.',
  'app_shell.assistant.sign_in': 'Iniciar sesión con ChatGPT',
  'app_shell.assistant.set_up': 'Configurar el asistente',
  'app_shell.assistant.open_inference': 'Abrir la configuración de inferencia',
  'app_shell.assistant.currently_unavailable':
    'El asistente no está disponible en este momento.',
  'app_shell.assistant.sign_in_message':
    'Inicia sesión con ChatGPT para usar el asistente.',
  'app_shell.assistant.configure_message':
    'El asistente necesita una clave de API. Añade una en Configuración para activarlo.',
  'app_shell.assistant.problem':
    'El asistente ha encontrado un problema. Vuelve a intentarlo.',
  'app_shell.assistant.timeout': 'El asistente ha tardado demasiado.',
  'app_shell.assistant.model_unreachable':
    'El asistente no ha podido conectar con su modelo. Vuelve a intentarlo.',
  'app_shell.home.records_one': 'registro',
  'app_shell.home.records_other': 'registros',
  'app_shell.assistant.running': 'en curso',
  'app_shell.fields.amount_example': 'Importe, por ejemplo {example}',
  'app_shell.fields.currency_example':
    'Importe en {currency}, por ejemplo {example}',
  'app_shell.limit.refused_one': 'Rechazado una vez.',
  'app_shell.limit.refused_other': 'Rechazado {count} veces.',
  'app_shell.approvals.calculates_as':
    'Calcula {field} en {model} como {expression}.',
  'app_shell.approvals.record_in': '“{record}” en {model}',
  'app_shell.approvals.one_record_in': 'un registro en {model}',
  'app_shell.publish.rename_field_to':
    'Cambiar nombre del campo {from} a {to} en {model}.',
  'app_shell.publish.add_calculated_field':
    'Añadir campo {field}: calculado como {expression}.',
  'app_shell.publish.references_in': '{references} en {model}',
  'app_shell.publish.merge_records_references':
    'Combinar {records} en {model}; referencias redirigidas ({references}).',
  'app_shell.publish.disjunction': '{head} o {last}',
  'app_shell.reports.grouped_by': ', agrupado por {dimensions}',
  'app_shell.reports.by_bucket': ' por {bucket}',
  'app_shell.reports.where': ', donde {conditions}',
  'app_shell.import.blank': 'en blanco',
  'app_shell.workbook_refresh.title': 'Actualizar las ventas del libro',
  'app_shell.workbook_refresh.source': 'Libro aprobado',
  'app_shell.workbook_refresh.source_placeholder': 'Elige un libro',
  'app_shell.workbook_refresh.source_label': '{label} (hoja {sheet})',
  'app_shell.workbook_refresh.updated_workbook': 'Libro actualizado',
  'app_shell.workbook_refresh.append_help':
    'Mantén las filas originales en el mismo orden y añade las ventas nuevas debajo.',
  'app_shell.workbook_refresh.checking': 'Comprobando el libro…',
  'app_shell.workbook_refresh.check': 'Buscar ventas nuevas',
  'app_shell.workbook_refresh.review_changes':
    'Revisar los cambios antes de aplicarlos',
  'app_shell.workbook_refresh.no_sources':
    'Aquí aparecerán las importaciones de ventas aprobadas que se puedan actualizar.',
  'app_shell.workbook_refresh.unchanged':
    'Este libro no contiene ventas nuevas.',
  'app_shell.workbook_refresh.failed':
    'No se pudo actualizar el libro. Inténtalo de nuevo.',
  'app_shell.workbook_refresh.incompatible':
    'Este libro no coincide con la importación aprobada. Conserva los encabezados, la moneda y las filas existentes, y añade las filas de ventas nuevas debajo. Revisa y vuelve a confirmar los demás cambios mediante una nueva importación.',
  'app_shell.workbook_refresh.late_line':
    'Una fila nueva del libro pertenece a una venta que ya está en la aplicación. Revisa esa venta antes de actualizar.',
  'app_shell.workbook_refresh.source_unavailable':
    'Ese libro aprobado no está disponible.',
  'app_shell.workbook_refresh.changes_waiting':
    'Tienes cambios pendientes. Aplícalos o descártalos antes de actualizar el libro.',
  'app_shell.workbook_refresh.upload_too_large':
    'El libro supera los límites de importación. Elige un libro más pequeño.',
  'app_shell.workbook_refresh.upload_invalid':
    'Elige un libro de Excel legible guardado en formato .xlsx.',
  'app_shell.workbook_refresh.review_summary':
    '{sales}, {items} e ingresos adicionales por {revenue}.',
  'app_shell.workbook_refresh.change_summary':
    'Actualizar el libro: {sales}, {items}',
  'app_shell.count.new_workbook_sale_one': '{count} venta nueva',
  'app_shell.count.new_workbook_sale_other': '{count} ventas nuevas',
  'app_shell.count.workbook_sale_item_one': '{count} artículo',
  'app_shell.count.workbook_sale_item_other': '{count} artículos',
  'app_shell.transaction_detail.record_fields': 'Campos del registro',
  'app_shell.transaction_print.invoice_note': 'Emisión y pago sin verificar',
  'app_shell.transaction_print.purchase_order_note': 'Emisión sin verificar',
  'app_shell.transaction_detail.remove_view':
    'Quitar la vista de transacción de {model}',
  'app_shell.transaction_detail.configure':
    'Configurar la vista de transacciones para {model}',
  'app_shell.backup.title': 'Copia de seguridad',
  'app_shell.backup.description':
    'Guarda una copia de todo lo que hay en la aplicación y restáurala.',
  'app_shell.backup.intro':
    'Guarda en otro lugar una copia cifrada de todo lo que hay en la aplicación. Las copias se hacen solas mientras la aplicación está abierta.',
  'app_shell.backup.where_title': 'Dónde y cuándo',
  'app_shell.backup.target': 'Guardar en',
  'app_shell.backup.target_none': 'Ningún lugar',
  'app_shell.backup.target_folder': 'Una carpeta',
  'app_shell.backup.target_vault': 'Bóveda',
  'app_shell.backup.folder': 'Carpeta',
  'app_shell.backup.folder_help':
    'La ruta completa de una carpeta en otra unidad, o de una que un programa de sincronización como Google Drive guarda en la nube. Las copias se cifran antes de escribirse.',
  'app_shell.backup.schedule': 'Frecuencia',
  'app_shell.backup.schedule_daily': 'Cada día',
  'app_shell.backup.schedule_weekly': 'Cada semana',
  'app_shell.backup.schedule_off': 'Solo cuando lo pida',
  'app_shell.backup.save': 'Guardar',
  'app_shell.backup.saved': 'Guardado.',
  'app_shell.backup.code_title': 'Código de recuperación',
  'app_shell.backup.code_why':
    'El código de recuperación abre tus copias en otro equipo. Sin él nadie puede abrirlas allí, y no se puede volver a mostrar. Guárdalo en papel o en un gestor de contraseñas, no en este equipo.',
  'app_shell.backup.code_create': 'Crear un código de recuperación',
  'app_shell.backup.code_new': 'Crear otro código',
  'app_shell.backup.code_shown':
    'Tu código de recuperación. Solo se muestra esta vez:',
  'app_shell.backup.code_type':
    'Escribe el código para confirmar que lo has guardado',
  'app_shell.backup.code_enter_why':
    'Esta bóveda ya tiene copias. Introduce su código de recuperación para usarlas en este equipo.',
  'app_shell.backup.code_enter': 'Código de recuperación',
  'app_shell.backup.code_confirm': 'Confirmar',
  'app_shell.backup.code_kept': 'El código de recuperación está confirmado.',
  'app_shell.backup.status_title': 'Estado',
  'app_shell.backup.last': 'Última copia',
  'app_shell.backup.last_value': '{when}, {size} en total',
  'app_shell.backup.never': 'Nunca',
  'app_shell.backup.next': 'Próxima copia',
  'app_shell.backup.next_none': 'Sin programar',
  'app_shell.backup.next_soon': 'En breve',
  'app_shell.backup.running': 'Haciendo la copia…',
  'app_shell.backup.run': 'Hacer una copia ahora',
  'app_shell.backup.failed_at': 'La última copia no se hizo ({when}).',
  'app_shell.backup.retries': 'Se vuelve a intentar automáticamente.',
  'app_shell.backup.chain_unfollowed':
    'Todavía no se ha guardado nada en la bóveda desde este equipo.',
  'app_shell.backup.chain_unreadable':
    'No se pudo leer el registro de este equipo sobre el historial de la bóveda. Restaura desde la bóveda para repararlo.',
  'app_shell.backup.fingerprint': 'Huella de la última copia',
  'app_shell.backup.fingerprint_help':
    'Otro dispositivo que muestre la misma huella tiene el mismo historial.',
  'app_shell.backup.pending': 'Hay cambios que aún no están en la bóveda.',
  'app_shell.backup.read_only':
    'Otro dispositivo tiene datos más recientes en la bóveda, así que los cambios hechos en este equipo no se pueden guardar en ella.',
  'app_shell.backup.action_restore':
    'Restaura la última copia más abajo para seguir aquí.',
  'app_shell.backup.action_leave':
    'Para dejar de usar la bóveda en este equipo, elige otro lugar, o ninguno, en «Dónde y cuándo» y guarda. Tus datos se quedan como están.',
  'app_shell.backup.issue_lapsed':
    'El plan ya no incluye la bóveda. La aplicación funciona como siempre y los cambios se quedan en este equipo. Renueva el plan o elige una carpeta.',
  'app_shell.backup.issue_unavailable':
    'Ahora no se puede acceder a la bóveda. La aplicación funciona como siempre y hará la copia cuando responda. Revisa la conexión a internet si persiste.',
  'app_shell.backup.issue_position':
    'No se pudo leer la posición de este equipo en el historial de la bóveda. Restaura desde la bóveda para repararla.',
  'app_shell.backup.restore_title': 'Restaurar',
  'app_shell.backup.restore_help':
    'Sustituye todo lo que hay en la aplicación de este equipo por una copia. Lo sustituido se conserva al lado.',
  'app_shell.backup.restore_from': 'Restaurar desde',
  'app_shell.backup.find': 'Buscar copias',
  'app_shell.backup.which': 'Copia',
  'app_shell.backup.expect':
    'Huella que muestra tu otro dispositivo (opcional)',
  'app_shell.backup.retired':
    'El equipo que hizo esta copia ya no se usa con esta aplicación',
  'app_shell.backup.accept':
    'Restaurarla aunque no se pueda demostrar que es la última',
  'app_shell.backup.restore': 'Restaurar…',
  'app_shell.backup.restore_confirm': '¿Sustituir todo por esta copia?',
  'app_shell.backup.restore_confirm_body':
    'Los cambios posteriores a la copia no están en ella. Los datos sustituidos se conservan en este equipo.',
  'app_shell.backup.restore_do': 'Restaurar',
  'app_shell.backup.restarting':
    'La copia está lista. La aplicación se está reiniciando…',
  'app_shell.backup.reopen':
    'La copia está lista. Cierra la aplicación y vuelve a abrirla para terminar.',
  'app_shell.backup.cancel': 'No restaurar',
  'app_shell.backup.restored': 'Restaurada ({when}).',
  'app_shell.backup.previous':
    'Los datos sustituidos están en {path}. Elimínalos cuando ya no los necesites.',
  'app_shell.backup.not_restored':
    'La restauración no se hizo ({when}) y no se cambió nada.',
  'app_shell.backup.from_backup': 'Restaurar desde una copia',
  'app_shell.backup.refused': 'No ha funcionado. Inténtalo de nuevo.',
  'app_shell.backup.p_settings':
    'No se pudieron leer los ajustes guardados, así que no se hace ninguna copia. Elige de nuevo y guarda.',
  'app_shell.backup.p_folder':
    'No se puede usar esta carpeta. Comprueba que la unidad esté conectada, que solo tú puedas escribir en la carpeta y que no sea la de la propia aplicación.',
  'app_shell.backup.p_sign_in':
    'Nadie ha iniciado sesión en la cuenta de la bóveda. Inicia sesión e inténtalo de nuevo.',
  'app_shell.backup.p_busy':
    'Hay una copia o una restauración en curso. Inténtalo cuando termine.',
  'app_shell.backup.p_vault_busy':
    'Otro dispositivo está usando la bóveda. Inténtalo en unos momentos.',
  'app_shell.backup.p_refused':
    'La respuesta de la bóveda no es fiable, así que no se cambió nada. Si persiste, contacta con el soporte.',
  'app_shell.backup.p_not_offered': 'La bóveda no está disponible.',
  'app_shell.backup.p_code_needed':
    'Estas copias necesitan su código de recuperación.',
  'app_shell.backup.p_code_wrong':
    'Este código de recuperación no coincide. Revísalo e inténtalo de nuevo.',
  'app_shell.backup.p_code_not_kept':
    'Primero crea un código de recuperación y confírmalo.',
  'app_shell.backup.p_code_exists': 'El código de recuperación ya se confirmó.',
  'app_shell.backup.p_no_target': 'Primero elige dónde guardar la copia.',
  'app_shell.backup.p_damaged':
    'Esta copia está dañada o incompleta. Elige otra.',
  'app_shell.backup.p_none': 'No se encontró ninguna copia de esta aplicación.',
  'app_shell.backup.p_other':
    'Esta copia es de otro equipo. Si ese ya no se usa con esta aplicación, indícalo abajo y vuelve a restaurar.',
  'app_shell.backup.p_other_kind':
    'Esta copia la hizo otro tipo de aplicación, así que no se puede abrir aquí. No se cambió nada.',
  'app_shell.backup.p_newer':
    'Existía una copia más reciente y falta. Compara la huella con otro dispositivo o acepta esta abajo.',
  'app_shell.backup.p_unverified':
    'No se puede demostrar que esta copia sea la última. Compara la huella con otro dispositivo o acéptala abajo.',
  'app_shell.backup.p_mismatch':
    'La última copia de la bóveda tiene otra huella, así que no se restauró.',
  'app_shell.backup.p_rolled_back':
    'La bóveda ofrece una copia más antigua que la que este equipo ya vio, así que no se usó. Contacta con el soporte.',
  'app_shell.backup.p_forked':
    'El historial de la bóveda no es el que seguía este equipo, así que no se usó. Contacta con el soporte.',
  'app_shell.phone_access.title': 'Acceso desde el teléfono',
  'app_shell.phone_access.description':
    'Usa la aplicación desde tu teléfono, en casa o fuera.',
  'app_shell.phone_access.intro':
    'Permite que tu teléfono acceda a la aplicación de este equipo. Un teléfono vinculado sigue vinculado hasta que lo revoques.',
  'app_shell.phone_access.switch':
    'Permitir que los teléfonos vinculados se conecten a este equipo',
  'app_shell.phone_access.unavailable':
    'Este servidor no puede atender teléfonos.',
  'app_shell.phone_access.now_on': 'El acceso desde el teléfono está activado.',
  'app_shell.phone_access.now_off':
    'El acceso desde el teléfono está desactivado.',
  'app_shell.phone_access.saved': 'Guardado.',
  'app_shell.phone_access.save': 'Guardar dirección',
  'app_shell.phone_access.retry': 'Reintentar',
  'app_shell.phone_access.refused': 'No ha funcionado. Inténtalo de nuevo.',
  'app_shell.phone_access.problem_settings':
    'No se ha podido leer la configuración guardada, así que el acceso desde el teléfono está desactivado. Actívalo para volver a elegir.',
  'app_shell.phone_access.problem_phones':
    'No se ha podido leer la lista de teléfonos vinculados, así que ningún teléfono puede conectarse. El resto de la aplicación funciona con normalidad.',
  'app_shell.phone_access.problem_identity':
    'No se ha podido leer la clave de acceso de este equipo, así que ningún teléfono puede conectarse. El resto de la aplicación funciona con normalidad.',
  'app_shell.phone_access.problem_port':
    'Otro programa usa el puerto al que se conectan tus teléfonos vinculados. Ciérralo y vuelve a intentarlo.',
  'app_shell.phone_access.problem_start':
    'El acceso desde el teléfono no está en funcionamiento.',
  'app_shell.phone_access.pair_title': 'Vincular un teléfono',
  'app_shell.phone_access.pair_help':
    'Escanea este código con la aplicación de tu teléfono. Cada código vincula un teléfono y el siguiente aparece solo. Muéstralo únicamente a quien pueda usar esta aplicación.',
  'app_shell.phone_access.qr_label': 'Código de vinculación para tu teléfono',
  'app_shell.phone_access.no_address':
    'Este equipo no está en una red a la que pueda llegar un teléfono. Conéctalo a tu red y vuelve a intentarlo.',
  'app_shell.phone_access.ways_title': 'Cómo se conectan los teléfonos',
  'app_shell.phone_access.home_title': 'Red doméstica',
  'app_shell.phone_access.home_none':
    'Este equipo no tiene ahora ninguna dirección en una red doméstica.',
  'app_shell.phone_access.tailnet_title': 'Tu tailnet',
  'app_shell.phone_access.tailnet_none':
    'No se ha encontrado ninguna dirección de tailnet.',
  'app_shell.phone_access.tailnet_label':
    'Nombre o dirección de este equipo en la tailnet',
  'app_shell.phone_access.tailnet_help':
    'Opcional. Solo hace falta para usar un nombre o cuando no se encuentra la dirección. Los teléfonos ya vinculados deben vincularse otra vez para conocerla.',
  'app_shell.phone_access.tailnet_link': 'Cómo configurar una tailnet',
  'app_shell.phone_access.tailnet_invalid':
    'Escribe solo un nombre o una dirección, como my-mac o 100.64.0.7.',
  'app_shell.phone_access.relay_title': 'Fuera de casa',
  'app_shell.phone_access.relay_help':
    'Un servicio de retransmisión transmite la conexión cifrada entre tu teléfono y este equipo. No puede leerla.',
  'app_shell.phone_access.relay_switch':
    'Conectar mediante el servicio de retransmisión',
  'app_shell.phone_access.relay_not_offered':
    'El servicio de retransmisión no está disponible para tu cuenta.',
  'app_shell.phone_access.relay_off':
    'El servicio de retransmisión no se está usando.',
  'app_shell.phone_access.relay_connecting':
    'Conectando con el servicio de retransmisión…',
  'app_shell.phone_access.relay_connected':
    'Conectado al servicio de retransmisión.',
  'app_shell.phone_access.relay_waiting':
    'No se puede acceder al servicio de retransmisión. Se volverá a intentar automáticamente.',
  'app_shell.phone_access.relay_failed':
    'No se ha podido configurar el servicio de retransmisión.',
  'app_shell.phone_access.relay_refused_entitlement':
    'El servicio de retransmisión indica que tu cuenta no lo incluye.',
  'app_shell.phone_access.relay_refused_limit':
    'El servicio de retransmisión ha alcanzado el límite de tu cuenta.',
  'app_shell.phone_access.relay_refused_replaced':
    'Otra copia de esta aplicación ha ocupado la conexión de retransmisión.',
  'app_shell.phone_access.relay_refused_unauthorized':
    'El servicio de retransmisión no ha aceptado este equipo.',
  'app_shell.phone_access.phones_title': 'Teléfonos vinculados',
  'app_shell.phone_access.phones_none': 'Todavía no hay teléfonos vinculados.',
  'app_shell.phone_access.phone': 'Teléfono',
  'app_shell.phone_access.paired': 'Vinculado',
  'app_shell.phone_access.last_seen': 'Última conexión',
  'app_shell.phone_access.never': 'Nunca',
  'app_shell.phone_access.actions': 'Acciones',
  'app_shell.phone_access.revoke': 'Revocar',
  'app_shell.phone_access.revoke_named': 'Revocar {name}',
  'app_shell.phone_access.revoke_title': '¿Revocar {name}?',
  'app_shell.phone_access.revoke_body':
    'Se desconecta de inmediato y debe vincularse otra vez para conectarse.',
  'app_shell.phone_access.revoked': 'Se ha revocado {name}.',
  'app_shell.phone_access.phone_gone': 'Este teléfono ya no está vinculado.',
};
