/** Exact Spanish defaults; named placeholders match the English catalog. */
export const spanishMessages: Readonly<Record<string, string>> = {
  'commerce.money_invoice_editor.tax_source_exempt_customer': 'cliente exento',
  'commerce.money_invoice_editor.tax_source_customer': 'del cliente',
  'commerce.money_invoice_editor.tax_source_product': 'del producto',
  'commerce.money_invoice_editor.tax_source_app':
    'valor predeterminado de la aplicación',
  'commerce.pricing_version_preview.decision_outcome':
    'Decisión de vista previa: {intent}. Este ejemplo no guarda ni autoriza una acción financiera.',
  'commerce.display.unnamed_customer': 'Cliente sin nombre',
  'commerce.invoice_actions.edit': 'Editar',
  'commerce.invoice_actions.print': 'Imprimir',
  'commerce.invoice_actions.export': 'Exportar',
  'commerce.invoice_actions.delete': 'Eliminar',
  'commerce.invoice_card.overdue': 'Vencido',
  'commerce.invoice_card.due': 'Vence',
  'commerce.invoice_header.overdue': 'Vencido',
  'commerce.invoice_line_items.description': 'Descripción',
  'commerce.invoice_line_items.source': 'Origen',
  'commerce.invoice_line_items.qty': 'Cant.',
  'commerce.invoice_line_items.amount': 'Importe',
  'commerce.invoice_line_items.subtotal': 'Subtotal',
  'commerce.invoice_line_items.manual': 'manual',
  'commerce.invoice_totals.subtotal': 'Subtotal',
  'commerce.invoice_totals.discount': 'Descuento',
  'commerce.invoice_totals.holdback': 'Retención',
  'commerce.invoice_totals.total': 'Total',
  'commerce.invoice_totals.payable': 'Pagadero',
  'commerce.money_invoice_editor.frozen': 'Bloqueado',
  'commerce.money_invoice_editor.description': 'Descripción',
  'commerce.money_invoice_editor.quantity': 'Cantidad',
  'commerce.money_invoice_editor.none': 'Ninguno',
  'commerce.money_invoice_editor.discount': 'Descuento',
  'commerce.money_invoice_editor.stored_totals_are_required_for_a_frozen_document':
    'Se requieren los totales guardados para un documento bloqueado.',
  'commerce.money_invoice_editor.subtotal': 'Subtotal',
  'commerce.money_invoice_editor.total': 'Total',
  'commerce.money_invoice_editor.subtotal_excl_tax': 'Subtotal (sin impuestos)',
  'commerce.invoice_preparation_preview.may_edit_invoice':
    'Permitir editar factura',
  'commerce.invoice_preparation_preview.issued_frozen_snapshot':
    'Emitida (instantánea bloqueada)',
  'commerce.party_select_preview.posts': 'Envíos',
  'commerce.party_select_preview.customerid': 'customerId=',
  'commerce.party_select_preview.empty': '(vacío)',
  'commerce.party_select_preview.vendorid': 'vendorId=',
  'commerce.pricing_version_preview.show_decision_controls':
    'Mostrar controles de decisión',
  'commerce.pricing_version_preview.show_read_only_view':
    'Mostrar vista de solo lectura',
  'commerce.invoice_header.draft': 'Borrador',
  'commerce.invoice_header.sent': 'Enviada',
  'commerce.invoice_header.viewed': 'Vista',
  'commerce.invoice_header.paid': 'Pagado',
  'commerce.invoice_header.cancelled': 'Cancelada',
  'commerce.money_invoice_editor.no_tax_code': 'Sin código fiscal',
  'commerce.money_invoice_editor.keep_the_prices_as_typed_and_recompute_tax':
    '¿Conservar los precios introducidos y recalcular los impuestos?',
  'commerce.pricing_version_preview.the_source_changed_your_reason_and_request_identity_are_retained_':
    'El origen cambió. Se conservan su motivo y la identidad de solicitud para revisarlos.',
  'commerce.labels.tax_must_match_calculated_line_tax':
    'El impuesto debe coincidir con el calculado en las líneas.',
  'commerce.defaults.no_unbilled_items': 'No hay artículos sin facturar',
  'commerce.labels.credit_notes_are_not_available_yet':
    'Las notas de crédito aún no están disponibles',
  'commerce.defaults.save_invoice_draft': 'Guardar borrador de factura',
  'commerce.labels.no_line_items': 'No hay líneas',
  'commerce.status.draft': 'Borrador',
  'commerce.status.paid': 'Pagado',
  'commerce.status.cancelled': 'Cancelada',
  'commerce.status.sent': 'Enviada',
  'commerce.status.viewed': 'Vista',
  'commerce.money_invoice_editor.includes_name_percent_of':
    'Incluye {name} {percent} de',
  'commerce.money_invoice_editor.name_percent_on': '{name} {percent} sobre',
  'commerce.party.identity': 'Identidad',
  'commerce.party.identity_business': 'Empresa',
  'commerce.party.identity_person': 'Persona',
  'commerce.party.select_identity': 'Seleccionar identidad',
  'commerce.party.profile_email': 'Correo del perfil',
  'commerce.party.description': 'Descripción',
  'commerce.party.status': 'Estado',
  'commerce.party.status_all': 'Todos los estados',
  'commerce.party.status_active': 'Activo',
  'commerce.party.status_inactive': 'Inactivo',
  'commerce.party.status_suspended': 'Suspendido',
  'commerce.party.type': 'Tipo',
  'commerce.party.email': 'Correo electrónico',
  'commerce.party.phone': 'Teléfono',
  'commerce.party.notes': 'Notas',
  'commerce.party.name': 'Nombre de {singular}',
  'commerce.party.add_named': 'Añadir {singular}',
  'commerce.party.edit_named': 'Editar {singular}',
  'commerce.party.save_named': 'Guardar {singular}',
  'commerce.party.manage_named': 'Buscar y gestionar {plural}.',
  'commerce.party.search_named': 'Buscar {plural}',
  'commerce.party.pagination': 'Páginas de {singular}',
  'commerce.party.commercial_terms': 'Condiciones comerciales',
  'commerce.party.payment_terms': 'Condiciones de pago',
  'commerce.party.internal_notes': 'Notas internas',
  'commerce.party.not_recorded': 'Sin registrar',
  'commerce.party.amount_unavailable': 'Importe no disponible',
  'commerce.party.no_contact_details': 'No hay datos de contacto registrados',
  'commerce.party.try_filters': 'Pruebe a cambiar la búsqueda o los filtros.',
  'commerce.party.empty_initial': 'Aún no se han añadido {plural}.',
  'commerce.party.empty_initial_create':
    'Añada el primer {singular} para comenzar.',
  'commerce.party.search': 'Buscar',
  'commerce.party.cancel': 'Cancelar',
  'commerce.party.previous': 'Anterior',
  'commerce.party.next': 'Siguiente',
  'commerce.party.form_actions': 'Acciones del formulario de {singular}',
  'commerce.party.page': 'Página {page}',
  'commerce.party.back_to': 'Volver a {plural}',
  'commerce.party.showing': 'Mostrando {first}–{last} de {total}',
  'commerce.party.showing_count': 'Mostrando {count} de {total}',
  'commerce.party.contacts': 'Contactos',
  'commerce.party.no_contacts': 'No hay contactos registrados.',
  'commerce.party.contact': 'Contacto',
  'commerce.party.contact_name': 'Nombre',
  'commerce.party.contact_role': 'Cargo o etiqueta',
  'commerce.party.contact_email': 'Correo electrónico',
  'commerce.party.contact_phone': 'Teléfono',
  'commerce.party.contact_address': 'Dirección',
  'commerce.party.add_contact': 'Añadir contacto',
  'commerce.party.remove_contact': 'Eliminar contacto',
  'commerce.party.demo_contact_added': 'Contacto de demostración añadido.',
  'commerce.party.demo_contact_removed': 'Contacto de demostración eliminado.',
  'commerce.party.demo_rejected':
    'La validación de demostración rechazó el guardado; se conservaron los valores introducidos.',
  'commerce.party.demo_invalid_amount': 'Revise este importe de demostración.',
  'commerce.party.shipping_address': 'Dirección de envío',
  'commerce.party.billing_address': 'Dirección de facturación',
  'commerce.party.street_address': 'Dirección postal',
  'commerce.party.address_line_2': 'Segunda línea de dirección',
  'commerce.party.city': 'Ciudad',
  'commerce.party.state': 'Estado o provincia',
  'commerce.party.postal_code': 'Código postal',
  'commerce.party.country': 'País',
  'commerce.party.yes': 'Sí',
  'commerce.party.no': 'No',
  'commerce.customer.type': 'Tipo de cliente',
  'commerce.customer.singular': 'Cliente',
  'commerce.customer.plural': 'Clientes',
  'commerce.customer.add': 'Añadir cliente',
  'commerce.customer.edit': 'Editar cliente',
  'commerce.customer.save': 'Guardar cliente',
  'commerce.customer.manage': 'Buscar y gestionar clientes.',
  'commerce.customer.search': 'Buscar clientes',
  'commerce.customer.type_dtc': 'Venta directa al consumidor',
  'commerce.customer.type_wholesale': 'Mayorista',
  'commerce.customer.type_retail': 'Minorista',
  'commerce.customer.credit_limit': 'Límite de crédito',
  'commerce.customer.credit_limit_hint':
    'Introduzca unidades monetarias habituales, por ejemplo 1250.00.',
  'commerce.customer.tax_exempt': 'Exento de impuestos',
  'commerce.customer.unable_to_load': 'No se pudieron cargar los clientes',
  'commerce.customer.no_results': 'No se encontraron clientes',
  'commerce.customer.loading': 'Cargando clientes',
  'commerce.customer.details': 'Datos del cliente',
  'commerce.customer.address_shipping': 'Dirección de envío',
  'commerce.customer.address_billing': 'Dirección de facturación',
  'commerce.vendor.lead_time': 'Plazo de entrega (días)',
  'commerce.vendor.singular': 'Proveedor',
  'commerce.vendor.plural': 'Proveedores',
  'commerce.vendor.add': 'Añadir proveedor',
  'commerce.vendor.edit': 'Editar proveedor',
  'commerce.vendor.save': 'Guardar proveedor',
  'commerce.vendor.manage': 'Buscar y gestionar proveedores.',
  'commerce.vendor.search': 'Buscar proveedores',
  'commerce.vendor.lead_time_missing': 'Plazo de entrega sin registrar',
  'commerce.vendor.lead_time_days': 'Plazo de entrega de {days} días',
  'commerce.vendor.minimum_order': 'Pedido mínimo',
  'commerce.vendor.minimum_order_hint':
    'Introduzca unidades monetarias habituales, por ejemplo 500.00.',
  'commerce.vendor.currency': 'Moneda',
  'commerce.vendor.default_contact_email': 'Correo de contacto predeterminado',
  'commerce.vendor.default_contact_phone':
    'Teléfono de contacto predeterminado',
  'commerce.vendor.default_order_contact':
    'Contacto predeterminado para pedidos',
  'commerce.vendor.unable_to_load': 'No se pudieron cargar los proveedores',
  'commerce.vendor.no_results': 'No se encontraron proveedores',
  'commerce.vendor.loading': 'Cargando proveedores',
  'commerce.vendor.details': 'Datos del proveedor',
  'commerce.select.new_customer': 'Nuevo cliente',
  'commerce.select.new_vendor': 'Nuevo proveedor',
  'commerce.select.searching': 'Buscando…',
  'commerce.select.no_matches': 'Sin coincidencias',
  'commerce.select.search_failed': 'La búsqueda falló. Inténtelo de nuevo.',
  'commerce.select.results_one': '{count} resultado disponible',
  'commerce.select.results_other': '{count} resultados disponibles',
  'commerce.select.clear': 'Borrar {label}',
  'commerce.invoice_actions.send_invoice': 'Enviar factura',
  'commerce.invoice_actions.mark_as_paid': 'Marcar como pagada',
  'commerce.invoice_actions.create_credit_note': 'Crear nota de crédito',
  'commerce.invoice_header.issue_date': 'Fecha de emisión',
  'commerce.invoice_header.due_date': 'Fecha de vencimiento',
  'commerce.invoice_header.paid_date': 'Fecha de pago',
  'commerce.invoice_line_items.add_item': 'Añadir artículo',
  'commerce.invoice_line_items.unit_price': 'Precio unitario',
  'commerce.invoice_line_items.line_total': 'Total de línea',
  'commerce.invoice_line_items.remove_item': 'Eliminar artículo',
  'commerce.invoice_totals.amount_paid': 'Importe pagado',
  'commerce.invoice_totals.balance_due': 'Saldo pendiente',
  'commerce.invoice_totals.credit': 'Crédito',
  'commerce.invoice_totals.paid_in_full': 'Pagada en su totalidad',
  'commerce.invoice_record.credit_notes': 'Notas de crédito',
  'commerce.invoice_money.aria_label': 'Importes de la factura',
  'commerce.invoice_money.amounts_are': 'Los importes son',
  'commerce.invoice_money.tax_exclusive': 'Sin impuestos incluidos',
  'commerce.invoice_money.tax_inclusive': 'Con impuestos incluidos',
  'commerce.invoice_money.no_tax': 'Sin impuestos',
  'commerce.invoice_money.exempt_inclusive':
    'El cliente está exento: los precios no cambian y no se extraen impuestos.',
  'commerce.invoice_money.line': 'Línea de factura {number}',
  'commerce.invoice_money.unit_price': 'Precio unitario',
  'commerce.invoice_money.discount_type': 'Tipo de descuento',
  'commerce.invoice_money.tax_code': 'Código fiscal',
  'commerce.invoice_money.exempt_override':
    'El cliente está exento; esta línea tributa por una excepción explícita.',
  'commerce.invoice_money.includes_discounts': 'Incluye descuentos de',
  'commerce.invoice_money.rounded_document': 'Redondeado por documento',
  'commerce.invoice_document.invoice': 'Factura',
  'commerce.invoice_document.credit_note': 'Nota de crédito',
  'commerce.invoice_document.draft': 'Borrador — sin emitir',
  'commerce.invoice_document.cancelled': 'Anulada',
  'commerce.invoice_document.number': 'Número',
  'commerce.invoice_document.date': 'Fecha',
  'commerce.invoice_document.due': 'Vence',
  'commerce.invoice_document.reference': 'Referencia',
  'commerce.invoice_document.credited_invoice': 'De la factura',
  'commerce.invoice_document.bill_to': 'Facturar a',
  'commerce.invoice_document.customer_tax_number': 'Número fiscal: {number}',
  'commerce.invoice_document.registration': 'N.º de registro {number}',
  'commerce.invoice_document.registration_named': '{label} n.º {number}',
  'commerce.invoice_document.description': 'Descripción',
  'commerce.invoice_document.quantity': 'Cantidad',
  'commerce.invoice_document.unit_price': 'Precio unitario',
  'commerce.invoice_document.amount': 'Importe',
  'commerce.invoice_document.discount': 'Descuento incluido: {amount}',
  'commerce.invoice_document.subtotal': 'Subtotal',
  'commerce.invoice_document.tax': 'Impuesto',
  'commerce.invoice_document.total': 'Total ({currency})',
  'commerce.invoice_document.includes_tax':
    'Los importes de las líneas incluyen impuestos.',
  'commerce.invoice_document.payment': 'Pago',
  'commerce.invoice_document.credits': 'Créditos',
  'commerce.invoice_document.holdback': 'Retención, se factura después',
  'commerce.invoice_document.balance_due': 'Saldo pendiente',
  'commerce.invoice_document.how_to_pay': 'Cómo pagar',
  'commerce.invoice_document.terms': 'Condiciones',
  'commerce.invoice_document.method_cash': 'Pago en efectivo',
  'commerce.invoice_document.method_check': 'Pago con cheque',
  'commerce.invoice_document.method_credit_card': 'Pago con tarjeta de crédito',
  'commerce.invoice_document.method_bank_transfer': 'Transferencia bancaria',
  'commerce.invoice_document.method_e_transfer': 'Transferencia e-Transfer',
  'commerce.invoice_document.method_crypto': 'Pago con criptomoneda',
  'commerce.seller_identity.legal_name': 'Razón social',
  'commerce.seller_identity.address': 'Dirección',
  'commerce.seller_identity.email': 'Correo de contacto',
  'commerce.seller_identity.phone': 'Teléfono de contacto',
  'commerce.seller_identity.tax_number': 'Número de {tax}',
  'commerce.seller_identity.payment_instructions': 'Instrucciones de pago',
  'commerce.seller_identity.payment_instructions_hint':
    'Se imprimen en cada factura nueva, por ejemplo a dónde enviar una transferencia. Las facturas ya enviadas no cambian.',
  'commerce.seller_identity.actions': 'Acciones de los datos de la empresa',
  'commerce.seller_identity.save': 'Guardar datos',
  'commerce.unbilled_items.select_all': 'Seleccionar todo',
  'commerce.unbilled_items.selected_count':
    '{selected} de {total} seleccionados',
  'commerce.unbilled_items.selected_total': 'Total seleccionado:',
  'commerce.unbilled_items.create_invoice': 'Crear factura',
  'commerce.preparation.allocation': 'Asignación {number}',
  'commerce.preparation.source': 'Origen revisado',
  'commerce.preparation.reference': 'Referencia de origen',
  'commerce.preparation.choose': 'Elija un origen o deje esta fila en blanco',
  'commerce.preparation.retained':
    'Referencia de origen conservada: {reference}',
  'commerce.preparation.available':
    '{label} · Disponible: {amount} {currency} en unidades menores',
  'commerce.preparation.amount': 'Importe ({currency})',
  'commerce.preparation.help':
    'Introduzca importes monetarios, por ejemplo 125.00 para CAD. El servidor valida la precisión de la moneda y la disponibilidad del origen.',
  'commerce.preparation.remove': 'Eliminar esta asignación',
  'commerce.preparation.add': 'Añadir fila de asignación',
  'commerce.preparation.restricted':
    'Los datos del origen están restringidos. Introduzca referencias proporcionadas mediante su flujo autorizado.',
  'commerce.preparation.empty':
    'No hay orígenes revisados disponibles. Las referencias conservadas siguen visibles para su revisión.',
  'commerce.preparation.no_rows':
    'No hay asignaciones. Añada una fila para preparar este borrador.',
  'commerce.preparation.review': 'Revisión de factura',
  'commerce.pricing.total': 'Total',
  'commerce.pricing.unknown': 'Importe no disponible',
  'commerce.pricing.sources': 'Orígenes de precios conservados',
  'commerce.pricing.no_sources': 'No se proporcionaron orígenes de precios.',
  'commerce.pricing.reason': 'Motivo de decisión',
  'commerce.pricing.read_only': 'Esta versión es de solo lectura.',
  'commerce.pricing.no_actions': 'No hay decisiones disponibles actualmente.',
  'commerce.purchase.header': 'Cabecera del pedido de compra',
  'commerce.purchase.vendor': 'Proveedor',
  'commerce.purchase.vendor_prompt': 'Elegir proveedor',
  'commerce.purchase.vendor_unavailable': 'Proveedor no disponible: {id}',
  'commerce.purchase.reference': 'Referencia',
  'commerce.purchase.notes': 'Notas',
  'commerce.purchase.expected_date': 'Fecha prevista (YYYY-MM-DD)',
  'commerce.purchase.ship_to': 'Enviar a',
  'commerce.purchase.save_header': 'Guardar cabecera',
  'commerce.purchase.source': 'Origen de compra',
  'commerce.purchase.choose': 'Elegir proveedor y origen',
  'commerce.purchase.use': 'Usar este origen',
  'commerce.purchase.empty_sources': 'No hay orígenes disponibles.',
  'commerce.purchase.create': 'Preparar compra o adjudicación',
  'commerce.purchase.amend': 'Modificar compra o adjudicación',
  'commerce.purchase.reduce': 'Reducir o cerrar asignaciones conservadas',
  'commerce.purchase.boundary':
    'Seleccionar un origen no registra un compromiso. El registro requiere una decisión revisada por separado.',
  'commerce.purchase.reduction_hint':
    'Introduzca cada asignación conservada explícitamente. Introduzca cero para cerrar una asignación; dejarla en blanco no equivale a cero.',
  'commerce.purchase.instrument': 'Instrumento',
  'commerce.purchase.choose_instrument': 'Elegir instrumento',
  'commerce.purchase.allocations':
    'Importes de asignación explícitos, incluidos los impuestos',
  'commerce.purchase.source_amount': 'Importe del origen',
  'commerce.purchase.minimum': 'Mínimo',
  'commerce.purchase.maximum': 'Máximo',
  'commerce.purchase.unavailable': 'Importe no disponible',
  'commerce.purchase.unknown': 'Desconocido',
  'commerce.purchase.empty_allocations': 'No se proporcionaron asignaciones.',
  'commerce.purchase.tax': 'Impuesto incluido',
  'commerce.purchase.money_amounts_are': 'Los importes son {amountType}.',
  'commerce.purchase.money_includes_tax':
    'Incluye impuestos de {amount} {currency}.',
  'commerce.purchase.tax_inclusive': 'con impuestos incluidos',
  'commerce.purchase.tax_exclusive': 'sin impuestos incluidos',
  'commerce.purchase.no_tax': 'sin impuestos',
  'commerce.purchase.scope': 'Alcance pedido o adjudicado',
  'commerce.purchase.inclusions': 'Inclusiones',
  'commerce.purchase.exclusions': 'Exclusiones',
  'commerce.purchase.reason': 'Prueba de decisión o motivo de modificación',
  'commerce.purchase.review': 'Revisar antes de registrar',
  'commerce.purchase.review_button': 'Revisar compra o adjudicación',
  'commerce.purchase.confirm':
    'Autorizo explícitamente esta compra, adjudicación o modificación registrada.',
  'commerce.purchase.record': 'Registrar decisión revisada',
  'commerce.purchase.edit': 'Volver a los detalles',
  'commerce.purchase.cancel': 'Cancelar',
  'commerce.purchase.add': 'Añadir asignación',
  'commerce.purchase.remove': 'Eliminar {label}',
  'commerce.purchase.readonly': 'Solo lectura',
  'commerce.purchase.total': 'Total revisado',
  'commerce.purchase.uncertain':
    'Reintente el mismo envío revisado. Se conservan la identidad de solicitud y la huella de revisión.',
  'commerce.purchase.demo_added':
    'Demostración: asignación añadida; valores introducidos conservados.',
  'commerce.purchase.demo_removed': 'Demostración: asignación eliminada.',
  'commerce.purchase.demo_invalid':
    'Validación de demostración: introduzca importes CAD válidos e impuestos incluidos que no superen el total. Se conservan sus valores.',
  'commerce.purchase.demo_authority':
    'Solo demostración local en CAD; el servidor de la aplicación controla la validación y la autorización.',
  'commerce.purchase.demo_review':
    'Revisión de demostración de las pruebas de origen proporcionadas.',
  'commerce.purchase.demo_edit':
    'Demostración: volver a editar; identidad de solicitud conservada.',
  'commerce.purchase.demo_uncertain':
    'Respuesta de demostración incierta. Se conservaron los valores, la identidad de solicitud y la huella de revisión; no se creó ningún registro financiero.',
  'commerce.purchase.demo_source':
    'Origen de demostración seleccionado; no se registró ningún compromiso.',
  'commerce.purchase.demo_notice':
    'Esta demostración simula la preparación, la revisión y una respuesta incierta. No se registra ninguna compra ni adjudicación.',
  'commerce.purchase.demo_amendment': 'Vista previa de modificación ordinaria',
  'commerce.purchase.demo_reduction': 'Vista previa de reducción explícita',
  'commerce.purchase.demo_unavailable': 'Origen no disponible',
  'commerce.purchase.demo_order': 'Pedido de compra',
  'commerce.purchase.demo_agreement': 'Acuerdo',
  'commerce.purchase.demo_additional': 'Asignación adicional {number}',
  'commerce.quote.vendor': 'Cotización de proveedor',
  'commerce.quote.estimate': 'Presupuesto para cliente',
  'commerce.quote.vendor_party': 'Proveedor',
  'commerce.quote.customer_party': 'Cliente',
  'commerce.quote.choose': 'Elegir contraparte',
  'commerce.quote.reference': 'Referencia',
  'commerce.quote.date': 'Fecha del documento',
  'commerce.quote.expiry': 'Válido hasta',
  'commerce.quote.currency': 'Moneda',
  'commerce.quote.total': 'Total, incluidos los impuestos',
  'commerce.quote.tax': 'Impuestos incluidos en el total',
  'commerce.quote.money_amounts_are': 'Los importes son {amountType}.',
  'commerce.quote.money_includes_tax': 'Incluye impuestos de {amount}.',
  'commerce.quote.tax_inclusive': 'con impuestos incluidos',
  'commerce.quote.tax_exclusive': 'sin impuestos incluidos',
  'commerce.quote.no_tax': 'sin impuestos',
  'commerce.quote.scope': 'Alcance',
  'commerce.quote.inclusions': 'Inclusiones',
  'commerce.quote.exclusions': 'Exclusiones',
  'commerce.quote.reason': 'Motivo de revisión',
  'commerce.quote.lines': 'Líneas de origen',
  'commerce.quote.line': 'Línea {number}',
  'commerce.quote.description': 'Descripción',
  'commerce.quote.quantity': 'Cantidad',
  'commerce.quote.rate': 'Tarifa unitaria',
  'commerce.quote.add': 'Añadir línea',
  'commerce.quote.remove': 'Eliminar línea {number}',
  'commerce.quote.save': 'Guardar borrador',
  'commerce.quote.cancel': 'Cancelar',
  'commerce.quote.empty_lines': 'No se proporcionaron líneas de origen.',
  'commerce.quote.vendor_hint':
    'Registrar una cotización no selecciona precios ni adjudica trabajo.',
  'commerce.quote.estimate_hint':
    'Preparar un presupuesto no lo acepta ni modifica un presupuesto aprobado.',
  'commerce.quote.history': 'Historial de revisiones',
  'commerce.quote.empty_history': 'Aún no hay revisiones.',
  'commerce.quote.unavailable': 'Importe no disponible',
  'commerce.quote.unknown': 'Desconocido',
  'commerce.quote.compare': 'Comparación de revisiones',
  'commerce.quote.before': 'Anterior',
  'commerce.quote.after': 'Actual',
  'commerce.quote.delta': 'Cambio en el total',
  'commerce.quote.incomparable':
    'No se pueden comparar totales de distintos tipos de documento, monedas, escalas o precios desconocidos.',
  'commerce.quote.view': 'Ver revisión',
  'commerce.quote.readonly': 'Solo lectura',
  'commerce.quote.demo_notice':
    'Esta demostración simula un fallo de validación local. No guarda ninguna cotización ni presupuesto.',
  'commerce.quote.demo_enable': 'Habilitar edición',
  'commerce.quote.demo_readonly': 'Vista previa de solo lectura',
  'commerce.quote.demo_added':
    'Demostración: línea añadida; valores introducidos conservados.',
  'commerce.quote.demo_removed':
    'Demostración: línea eliminada; valores introducidos conservados.',
  'commerce.quote.demo_error':
    'Validación del servidor de demostración: confirme el total.',
  'commerce.quote.demo_rejected':
    'Envío de demostración rechazado. Los valores y la identidad de solicitud siguen disponibles para reintentar.',
  'commerce.metadata.purchase_order_header': 'Cabecera del pedido de compra',
  'commerce.metadata.native_vendor_reference_delivery_date_and_ship_to_editing':
    'Edición nativa del proveedor, la referencia, la fecha de entrega y el destino',
  'commerce.metadata.purchase_award_editor': 'Editor de compra o adjudicación',
  'commerce.metadata.native_allocation_preparation_review_and_explicit_confirmation':
    'Preparación, revisión y confirmación explícita de asignaciones',
  'commerce.metadata.purchasing_source': 'Origen de compra',
  'commerce.metadata.caller_authorized_vendor_and_source_selection':
    'Selección de proveedor y origen autorizada por la aplicación',
  'commerce.metadata.quotation_estimate_editor':
    'Editor de cotización o presupuesto',
  'commerce.metadata.native_retained_value_document_editor_with_caller_owned_actions':
    'Editor nativo de documentos con valores conservados y acciones de la aplicación',
  'commerce.metadata.quote_revision_history':
    'Historial de revisiones de cotizaciones',
  'commerce.metadata.read_only_retained_quotation_and_estimate_revisions':
    'Revisiones conservadas de cotizaciones y presupuestos de solo lectura',
  'commerce.metadata.quote_revision_comparison':
    'Comparación de revisiones de cotizaciones',
  'commerce.metadata.compare_explicit_minor_unit_revision_totals_and_scope':
    'Comparar totales explícitos en unidades menores y el alcance de las revisiones',
  'commerce.metadata.pricing_version_summary': 'Resumen de versión de precios',
  'commerce.metadata.retained_estimate_version_and_source_amounts':
    'Versión de presupuesto conservada e importes de origen',
  'commerce.metadata.pricing_version_decision':
    'Decisión sobre versión de precios',
  'commerce.metadata.caller_owned_native_decisions_over_retained_pricing':
    'Decisiones nativas de la aplicación sobre precios conservados',
  'commerce.metadata.customer_directory': 'Directorio de clientes',
  'commerce.metadata.searchable_and_paginated_customer_directory':
    'Directorio de clientes con búsqueda y paginación',
  'commerce.metadata.customer_detail': 'Datos del cliente',
  'commerce.metadata.customer_identity_terms_addresses_and_contacts':
    'Identidad del cliente, condiciones, direcciones y contactos',
  'commerce.metadata.customer_form': 'Formulario de cliente',
  'commerce.metadata.native_create_and_edit_form_for_customer_data':
    'Formulario nativo de creación y edición de datos de clientes',
  'commerce.metadata.vendor_directory': 'Directorio de proveedores',
  'commerce.metadata.searchable_and_paginated_vendor_directory':
    'Directorio de proveedores con búsqueda y paginación',
  'commerce.metadata.vendor_detail': 'Datos del proveedor',
  'commerce.metadata.vendor_identity_purchasing_terms_and_contacts':
    'Identidad del proveedor, condiciones de compra y contactos',
  'commerce.metadata.vendor_form': 'Formulario de proveedor',
  'commerce.metadata.native_create_and_edit_form_for_vendor_data':
    'Formulario nativo de creación y edición de datos de proveedores',
  'commerce.metadata.customer_select': 'Selector de cliente',
  'commerce.metadata.searchable_customer_picker_for_relation_fields_the_caller_supplies_the_lookup':
    'Selector de clientes con búsqueda para relaciones; la aplicación proporciona la consulta',
  'commerce.metadata.vendor_select': 'Selector de proveedor',
  'commerce.metadata.searchable_vendor_picker_for_relation_fields_the_caller_supplies_the_lookup':
    'Selector de proveedores con búsqueda para relaciones; la aplicación proporciona la consulta',
  'commerce.metadata.party_contact_fields': 'Campos de contacto',
  'commerce.metadata.repeatable_native_contact_editor_shared_by_party_forms':
    'Editor nativo de contactos repetibles compartido por los formularios',
  'commerce.metadata.invoice_preparation': 'Preparación de factura',
  'commerce.metadata.invoice_lines_with_tax_codes_and_server_computed_money_totals_frozen_documents_show_stored_fact':
    'Líneas de factura con códigos fiscales y totales calculados por el servidor; los documentos bloqueados muestran datos guardados',
  'commerce.metadata.invoice_review': 'Revisión de factura',
  'commerce.metadata.caller_authoritative_review_and_approval_presentation':
    'Presentación de revisión y aprobación controlada por la aplicación',
  'commerce.metadata.invoice_card': 'Tarjeta de factura',
  'commerce.metadata.compact_invoice_display_with_status_and_amount':
    'Vista compacta de factura con estado e importe',
  'commerce.metadata.invoice_header': 'Cabecera de factura',
  'commerce.metadata.invoice_header_with_customer_and_date_information':
    'Cabecera de factura con datos del cliente y fechas',
  'commerce.metadata.invoice_line_items': 'Líneas de factura',
  'commerce.metadata.table_of_invoice_line_items': 'Tabla de líneas de factura',
  'commerce.metadata.invoice_totals': 'Totales de factura',
  'commerce.metadata.invoice_subtotal_tax_and_total_display':
    'Vista del subtotal, los impuestos y el total de factura',
  'commerce.metadata.printable_invoice': 'Factura imprimible',
  'commerce.metadata.invoice_or_credit_note_laid_out_for_a4_or_letter_paper':
    'Factura o nota de crédito para papel A4 o Carta',
  'commerce.metadata.business_details_form':
    'Formulario de datos de la empresa',
  'commerce.metadata.seller_details_and_payment_instructions_printed_on_invoices':
    'Datos del vendedor e instrucciones de pago impresos en las facturas',
  'commerce.metadata.invoice_actions': 'Acciones de factura',
  'commerce.metadata.action_buttons_for_invoice_operations':
    'Botones de acciones para operaciones de factura',
  'commerce.metadata.unbilled_items': 'Artículos sin facturar',
  'commerce.metadata.list_of_items_ready_for_billing':
    'Lista de artículos listos para facturar',
  'commerce.metadata.commerce': 'Comercio',
  'commerce.metadata.commerce_models_contracts_invoices_payments':
    'Modelos comerciales: contratos, facturas y pagos',
  'commerce.metadata.retained_delivery_header_with_caller_owned_validation_and_native_transport':
    'Cabecera de entrega conservada con validación de la aplicación y transporte nativo.',
  'commerce.metadata.header_preview': 'Vista previa de cabecera',
  'commerce.metadata.purchase_and_award_preparation':
    'Preparación de compra y adjudicación',
  'commerce.metadata.native_allocation_entry_review_and_retained_uncertain_response_recovery':
    'Entrada nativa de asignaciones, revisión y recuperación con respuesta incierta conservada.',
  'commerce.metadata.interactive_demo': 'Demostración interactiva',
  'commerce.metadata.explicit_allocation_reduction':
    'Reducción explícita de asignaciones',
  'commerce.metadata.every_retained_allocation_remains_present_zero_is_explicit_never_inferred_from_blank':
    'Todas las asignaciones conservadas siguen presentes; el cero es explícito y nunca se infiere de un campo vacío.',
  'commerce.metadata.vendor_quotation_editor':
    'Editor de cotización de proveedor',
  'commerce.metadata.edit_add_remove_rows_and_recover_a_simulated_rejected_native_submission':
    'Editar, añadir o eliminar filas y recuperar un envío nativo rechazado simulado.',
  'commerce.metadata.customer_estimate_editor':
    'Editor de presupuesto para cliente',
  'commerce.metadata.customer_estimate_draft_and_retained_revision_comparison_without_acceptance_or_budget_writes':
    'Borrador de presupuesto y comparación de revisiones conservadas, sin aceptación ni cambios presupuestarios.',
  'commerce.metadata.pricing_version_decisions':
    'Decisiones sobre versiones de precios',
  'commerce.metadata.compare_retained_estimates_and_rehearse_a_rejected_decision_without_losing_input':
    'Comparar presupuestos conservados y ensayar una decisión rechazada sin perder datos.',
  'commerce.metadata.mock': 'Simulación',
  'commerce.metadata.search_paging_responsive_cards_and_consumer_owned_links':
    'Búsqueda, paginación, tarjetas adaptables y enlaces de la aplicación.',
  'commerce.metadata.profile_identity_commercial_terms_addresses_and_contacts':
    'Identidad del perfil, condiciones comerciales, direcciones y contactos.',
  'commerce.metadata.native_create_edit_submission_with_retained_values_and_contacts':
    'Envío nativo de creación o edición con valores y contactos conservados.',
  'commerce.metadata.search_paging_empty_error_states_and_consumer_owned_links':
    'Búsqueda, paginación, estados vacíos o de error y enlaces de la aplicación.',
  'commerce.metadata.profile_identity_purchasing_terms_and_contact_composition':
    'Identidad del perfil, condiciones de compra y composición de contactos.',
  'commerce.metadata.native_create_edit_submission_with_retained_currency_text_and_contacts':
    'Envío nativo de creación o edición con texto de moneda y contactos conservados.',
  'commerce.metadata.searchable_customer_picker_with_status_and_type_resolving_the_current_value_and_offering_a_new_':
    'Selector de clientes con búsqueda, estado y tipo, resolución del valor actual y acción para crear un cliente.',
  'commerce.metadata.searchable_vendor_picker_with_status_the_caller_supplies_the_lookup':
    'Selector de proveedores con búsqueda y estado; la aplicación proporciona la consulta.',
  'commerce.metadata.edit_invoice_lines_prices_and_discounts_with_tax_codes_issued_invoices_show_their_frozen_stored':
    'Editar líneas de factura, precios y descuentos con códigos fiscales; las facturas emitidas muestran sus totales guardados e inmutables.',
  'commerce.metadata.compact_invoice_summary_card_used_in_billing_and_receivables_views':
    'Tarjeta compacta de resumen de factura para vistas de facturación y cuentas por cobrar.',
  'commerce.metadata.status_aware_billing_actions_for_sending_printing_exporting_and_payment_confirmation':
    'Acciones de facturación según el estado para enviar, imprimir, exportar y confirmar pagos.',
  'commerce.metadata.selectable_unbilled_work_list_for_creating_a_new_invoice_from_accumulated_items':
    'Lista de trabajo sin facturar seleccionable para crear una factura con artículos acumulados.',
  'commerce.recipes.customers': 'Clientes',
  'commerce.recipes.keep_a_list_of_the_people_and_companies_you_sell_to':
    'Mantenga una lista de las personas y empresas a las que vende.',
  'commerce.recipes.sales': 'Ventas',
  'commerce.recipes.customers_orders_and_quotes_everything_you_sell':
    'Clientes, pedidos y cotizaciones: todo lo que vende.',
  'commerce.recipes.the_people_and_companies_you_sell_to_with_how_to_reach_them':
    'Las personas y empresas a las que vende y cómo contactarlas.',
  'commerce.recipes.name': 'Nombre',
  'commerce.recipes.purchases': 'Compras',
  'commerce.recipes.order_from_your_vendors_and_track_what_you_have_bought':
    'Haga pedidos a sus proveedores y siga sus compras.',
  'commerce.recipes.purchasing': 'Adquisiciones',
  'commerce.recipes.vendors_and_purchase_orders_everything_you_buy':
    'Proveedores y pedidos de compra: todo lo que compra.',
  'commerce.recipes.purchase_orders': 'Pedidos de compra',
  'commerce.recipes.what_you_have_ordered_from_your_suppliers_and_when_it_arrives':
    'Lo que ha pedido a sus proveedores y cuándo llega.',
  'commerce.recipes.vendor': 'Proveedor',
  'commerce.recipes.take_customer_orders_and_track_them':
    'Reciba pedidos de clientes y haga su seguimiento.',
  'commerce.recipes.sales_orders': 'Pedidos de venta',
  'commerce.recipes.orders_from_your_customers_from_placed_to_delivered':
    'Pedidos de sus clientes, desde la recepción hasta la entrega.',
  'commerce.recipes.customer': 'Cliente',
  'commerce.recipes.vendors': 'Proveedores',
  'commerce.recipes.keep_a_list_of_the_suppliers_you_buy_from':
    'Mantenga una lista de los proveedores a los que compra.',
  'commerce.recipes.the_suppliers_you_buy_from_with_terms_and_contacts':
    'Los proveedores a los que compra, con condiciones y contactos.',
  'commerce.recipes.estimates': 'Presupuestos',
  'commerce.recipes.send_customers_a_price_quote_before_they_commit':
    'Envíe presupuestos a los clientes antes de que se comprometan.',
  'commerce.recipes.price_quotes_you_have_sent_to_customers':
    'Los presupuestos que ha enviado a los clientes.',
  'commerce.recipes.wholesale_orders': 'Pedidos mayoristas',
  'commerce.recipes.take_bulk_orders_from_trade_customers':
    'Reciba pedidos al por mayor de clientes comerciales.',
  'commerce.recipes.bulk_orders_from_cafes_shops_and_other_businesses':
    'Pedidos al por mayor de cafeterías, tiendas y otras empresas.',
  'commerce.recipes.invoicing': 'Facturación',
  'commerce.recipes.bill_customers_and_record_the_payments_that_come_in':
    'Facture a los clientes y registre los pagos recibidos.',
  'commerce.recipes.billing_shipping': 'Facturación y envíos',
  'commerce.recipes.invoice_your_customers_record_what_they_pay_and_ship_what_they_ordered':
    'Facture a sus clientes, registre sus pagos y envíe lo que pidieron.',
  'commerce.recipes.billing': 'Facturación',
  'commerce.recipes.invoices_and_the_payments_against_them':
    'Facturas y los pagos correspondientes.',
  'commerce.recipes.invoices': 'Facturas',
  'commerce.recipes.bills_you_have_sent_and_which_ones_are_still_waiting_to_be_paid':
    'Facturas enviadas y cuáles siguen pendientes de pago.',
  'commerce.recipes.payments': 'Pagos',
  'commerce.recipes.money_received_matched_to_the_invoices_it_paid':
    'Dinero recibido, asociado a las facturas pagadas.',
  'commerce.recipes.shipping': 'Envíos',
  'commerce.recipes.pack_ship_and_deliver_orders_with_tracking':
    'Prepare, envíe y entregue pedidos con seguimiento.',
  'commerce.recipes.operations': 'Operaciones',
  'commerce.recipes.fulfillment_and_the_day_to_day_work_behind_an_order':
    'Entregas y trabajo cotidiano de cada pedido.',
  'commerce.recipes.shipments': 'Expediciones',
  'commerce.recipes.what_has_gone_out_the_door_and_where_it_is_now':
    'Lo que ha salido y dónde se encuentra ahora.',
  'commerce.recipes.general_agreements': 'Acuerdos generales',
  'commerce.recipes.keep_signed_agreements_with_customers_and_see_every_contract_in_one_list':
    'Conserve acuerdos firmados con clientes y vea todos los contratos en una lista.',
  'commerce.recipes.agreements': 'Acuerdos',
  'commerce.recipes.contracts_with_customers_general_agreements_leases_and_licence_sales':
    'Contratos con clientes: acuerdos generales, arrendamientos y ventas de licencias.',
  'commerce.recipes.contracts_leases_and_licenses_with_customers':
    'Contratos, arrendamientos y licencias con clientes.',
  'commerce.recipes.signed_deals_and_terms_with_your_customers_in_one_place':
    'Acuerdos y condiciones firmados con sus clientes, en un solo lugar.',
  'commerce.recipes.all_contracts': 'Todos los contratos',
  'commerce.recipes.every_contract_you_hold_whoever_it_is_with':
    'Todos sus contratos, con cualquier contraparte.',
  'commerce.recipes.leases': 'Arrendamientos',
  'commerce.recipes.rent_things_out_and_track_the_term_and_the_payments_due':
    'Alquile bienes y siga los plazos y los pagos pendientes.',
  'commerce.recipes.rentals_you_give_or_take_with_terms_and_dates':
    'Alquileres ofrecidos o contratados, con condiciones y fechas.',
  'commerce.recipes.licence_sales': 'Ventas de licencias',
  'commerce.recipes.sell_licences_to_software_content_or_other_rights':
    'Venda licencias de software, contenido u otros derechos.',
  'commerce.recipes.licences_you_have_sold_and_who_holds_them':
    'Las licencias vendidas y sus titulares.',
  'commerce.invoice_line_items.source_expense': 'Gasto',
  'commerce.invoice_line_items.source_time': 'Tiempo',
  'commerce.invoice_line_items.source_manual': 'Manual',
  'commerce.pricing.preview_acceptance': 'Vista previa de aceptación',
  'commerce.pricing.preview_rejection':
    'Vista previa de recuperación de rechazo',
  'commerce.fields.contract.contracttype.description':
    'El tipo de contrato: pedido, presupuesto, arrendamiento, acuerdo, etcétera.',
  'commerce.fields.contract.status.description':
    'El estado del pedido o acuerdo, por ejemplo borrador, enviado, aceptado o completado.',
  'commerce.fields.contract.subtotal.description':
    'El importe antes de impuestos.',
  'commerce.fields.contract.taxamount.description': 'Los impuestos cobrados.',
  'commerce.fields.contract.totalamount.description':
    'El importe completo, incluidos los impuestos.',
  'commerce.fields.contract.currency.description': 'La moneda de los importes.',
  'commerce.fields.contract.moneyauthority.description':
    'Si los importes se calcularon o se registraron a partir de documentos originales revisados.',
  'commerce.fields.contract.issuedate.description':
    'La fecha de emisión o realización.',
  'commerce.fields.contract.duedate.description':
    'La fecha de vencimiento del pago o de la entrega.',
  'commerce.fields.contract.expirydate.description':
    'El último día de validez del precio o la oferta.',
  'commerce.fields.contract.reference.description':
    'Su propio número o nota para encontrarlo después, como un número de pedido o cotización.',
  'commerce.fields.contract.notes.description':
    'Cualquier cosa que convenga recordar sobre esto.',
  'commerce.fields.contract.terms.description':
    'Las condiciones acordadas, como depósitos, pagos o entrega.',
  'commerce.fields.contract.channelid.description':
    'De dónde procede, por ejemplo su tienda, un mercado en línea o una llamada.',
  'commerce.fields.salescontract.customerid.description':
    'El cliente para el que se realiza un pedido o acuerdo de venta.',
  'commerce.fields.purchasecontract.vendorid.description':
    'El proveedor de esta cotización o contrato de compra.',
  'commerce.fields.order.sourceestimateid.description':
    'El presupuesto aceptado del que se convirtió este pedido, si lo hay.',
  'commerce.fields.order.conversionrequestid.description':
    'La identidad de solicitud de la conversión que creó este pedido.',
  'commerce.fields.order.acceptanceevidenceref.description':
    'Dónde se guarda la prueba de aceptación del presupuesto por el cliente.',
  'commerce.fields.purchaseorder.expecteddate.description':
    'La fecha de entrega prevista, en formato YYYY-MM-DD. Déjela vacía si se desconoce.',
  'commerce.fields.purchaseorder.shipto.description':
    'Dónde debe entregarse este pedido, incluidas las instrucciones de entrega.',
  'commerce.fields.contractlineitem.contractid.description':
    'El pedido, la cotización o el acuerdo al que pertenece esta línea.',
  'commerce.fields.contractlineitem.description.description':
    'Lo que se vende o compra en esta línea.',
  'commerce.fields.contractlineitem.quantity.description': 'Cuántos.',
  'commerce.fields.contractlineitem.unitprice.description':
    'El precio de una unidad antes del descuento; incluye impuestos si los precios del documento los incluyen.',
  'commerce.fields.contractlineitem.taxrate.description':
    'La tasa fiscal fraccionaria guardada para esta línea (0.05 equivale al 5 %).',
  'commerce.fields.contractlineitem.amount.description':
    'El importe de la línea, tras el descuento e incluidos los impuestos solo si los precios del documento los incluyen.',
  'commerce.fields.contractlineitem.productid.description':
    'El producto al que corresponde esta línea, si está en su catálogo.',
  'commerce.fields.customer.profileid.description':
    'Elija un contacto existente o introduzca un nombre nuevo arriba.',
  'commerce.fields.customer.creditlimit.description':
    'El máximo que este cliente puede adeudarle a la vez. Déjelo en cero si no establece límites.',
  'commerce.fields.customer.paymentterms.description':
    'El plazo de pago del cliente, escrito de forma habitual, por ejemplo "Net 30".',
  'commerce.fields.customer.taxexempt.description':
    'Active esto si no cobra impuestos sobre ventas a este cliente.',
  'commerce.fields.customer.taxid.description':
    'El número fiscal o de IVA del cliente, conservado para ventas exentas.',
  'commerce.fields.customer.defaulttaxcodeid.description':
    'El código fiscal utilizado normalmente para vender a este cliente.',
  'commerce.fields.customer.defaultshippingaddress.description':
    'La dirección habitual de envío de este cliente, para no repetirla en cada pedido.',
  'commerce.fields.customer.defaultbillingaddress.description':
    'Dónde envía las facturas a este cliente.',
  'commerce.fields.customer.status.description':
    'Si sigue operando con este cliente: activo, inactivo o suspendido.',
  'commerce.fields.customer.customertype.description':
    'El tipo de cliente: comprador directo, mayorista o minorista.',
  'commerce.fields.customer.notes.description':
    'Cualquier cosa que convenga recordar sobre este cliente.',
  'commerce.fields.customer.contacts.description':
    'Las personas con las que trata en este cliente, su función y cómo contactarlas.',
  'commerce.fields.documenttax.taxableminor.description':
    'Base imponible real del componente, incluidos los impuestos compuestos anteriores.',
  'commerce.fields.documenttax.netminor.description':
    'Base neta cuando difiere de la base imponible del componente.',
  'commerce.fields.documenttax.taxminor.description':
    'Total de impuestos en unidades menores enteras.',
  'commerce.fields.documenttax.recoverableminor.description':
    'Impuesto de compras recuperable en unidades menores enteras.',
  'commerce.fields.fulfillment.contractid.description':
    'El pedido que se está entregando.',
  'commerce.fields.fulfillment.fulfillmenttype.description':
    'Cómo llega al cliente: envío, entrega, recogida, digital o servicio.',
  'commerce.fields.fulfillment.status.description':
    'Su estado: pendiente, en procesamiento, enviado, entregado o cancelado.',
  'commerce.fields.fulfillment.trackingnumber.description':
    'El número de seguimiento del transportista.',
  'commerce.fields.fulfillment.carrier.description':
    'La empresa que lo transporta.',
  'commerce.fields.fulfillment.shippedat.description': 'Cuándo se despachó.',
  'commerce.fields.fulfillment.deliveredat.description': 'Cuándo llegó.',
  'commerce.fields.fulfillment.notes.description':
    'Cualquier cosa que convenga recordar sobre este envío.',
  'commerce.fields.fulfillmentlineitem.fulfillmentid.description':
    'El envío al que pertenece esta línea.',
  'commerce.fields.fulfillmentlineitem.contractlineitemid.description':
    'La línea de pedido que se envía.',
  'commerce.fields.fulfillmentlineitem.quantityfulfilled.description':
    'Cuántas unidades de esa línea contiene este envío.',
  'commerce.fields.invoice.moneyauthority.description':
    'Si los importes se calcularon o se conservaron de una factura original emitida.',
  'commerce.fields.invoice.kind.description':
    'Factura o nota de crédito de cliente.',
  'commerce.fields.invoice.customerid.description':
    'El cliente al que se factura.',
  'commerce.fields.invoice.contractid.description':
    'El pedido o acuerdo que factura esta factura, si lo hay.',
  'commerce.fields.invoice.invoicenumber.description':
    'El número impreso en la factura.',
  'commerce.fields.invoice.issuedate.description':
    'La fecha de emisión de la factura.',
  'commerce.fields.invoice.duedate.description':
    'La fecha de pago prevista; null si el origen no la establecía.',
  'commerce.fields.invoice.paiddate.description':
    'La fecha en la que se pagó por completo.',
  'commerce.fields.invoice.subtotal.description':
    'El importe antes de impuestos.',
  'commerce.fields.invoice.taxamount.description': 'Los impuestos cobrados.',
  'commerce.fields.invoice.totalamount.description':
    'El importe total que adeuda el cliente, incluidos los impuestos.',
  'commerce.fields.invoice.amountpaid.description':
    'Cuánto del total se ha pagado hasta ahora.',
  'commerce.fields.invoice.currency.description': 'La moneda de la factura.',
  'commerce.fields.invoice.status.description':
    'El estado de la factura: borrador, enviada, vista, pagada, vencida o cancelada.',
  'commerce.fields.invoice.notes.description':
    'Notas privadas que no se muestran al cliente.',
  'commerce.fields.invoice.customernotes.description':
    'Un mensaje mostrado al cliente en la factura.',
  'commerce.fields.invoice.paymentinstructions.description':
    'Cómo pagar esta factura. Déjelo en blanco para usar sus instrucciones habituales.',
  'commerce.fields.invoice.terms.description':
    'Las condiciones de pago, como Net 30.',
  'commerce.fields.invoicelineitem.invoiceid.description':
    'La factura a la que pertenece esta línea.',
  'commerce.fields.invoicelineitem.creditcalculationbasisjson.description':
    'Base de origen inmutable utilizada para limitar y reproducir una línea de crédito emitida.',
  'commerce.fields.invoicelineitem.description.description':
    'Lo que se factura en esta línea.',
  'commerce.fields.invoicelineitem.quantity.description': 'Cuántos.',
  'commerce.fields.invoicelineitem.unitprice.description':
    'El precio de una unidad antes del descuento; incluye impuestos si los precios del documento los incluyen.',
  'commerce.fields.invoicelineitem.taxrate.description':
    'La tasa fiscal fraccionaria guardada para esta línea (0.05 equivale al 5 %).',
  'commerce.fields.invoicelineitem.amount.description':
    'El importe de la línea, tras el descuento e incluidos los impuestos solo si los precios del documento los incluyen.',
  'commerce.fields.payment.contractid.description':
    'El pedido o acuerdo al que corresponde este pago, si lo hay.',
  'commerce.fields.payment.customerid.description': 'El cliente que pagó.',
  'commerce.fields.payment.amount.description': 'Cuánto se pagó.',
  'commerce.fields.payment.currency.description': 'La moneda del pago.',
  'commerce.fields.payment.method.description':
    'Cómo se pagó: efectivo, cheque, tarjeta, transferencia bancaria u otro.',
  'commerce.fields.payment.status.description':
    'Si el pago está pendiente, completado, fallido, reembolsado o anulado.',
  'commerce.fields.payment.reference.description':
    'Una nota de referencia, como un número de cheque.',
  'commerce.fields.payment.paidat.description': 'Cuándo se recibió el dinero.',
  'commerce.fields.payment.notes.description':
    'Cualquier cosa que convenga recordar sobre este pago.',
  'commerce.fields.payment.reversedat.description':
    'Cuándo se anuló este pago, si se anuló.',
  'commerce.fields.payment.reversalreason.description':
    'Por qué se anuló este pago.',
  'commerce.fields.paymentallocation.paymentid.description':
    'El pago que se aplica.',
  'commerce.fields.paymentallocation.invoiceid.description':
    'La factura que liquida.',
  'commerce.fields.paymentallocation.amount.description':
    'Cuánto del pago se destina a esta factura.',
  'commerce.fields.paymentallocation.allocatedat.description':
    'Cuándo se aplicó.',
  'commerce.fields.paymentallocation.notes.description':
    'Cualquier cosa que convenga recordar sobre esta asignación.',
  'commerce.fields.paymentallocation.reversedat.description':
    'Cuándo se anuló el pago. Una fila anulada no cuenta para nada.',
  'commerce.fields.taxcode.code.description':
    'Un código corto estable, por ejemplo gst-pst-bc.',
  'commerce.fields.taxcode.name.description':
    'El nombre que se muestra para este código fiscal.',
  'commerce.fields.taxcode.kind.description':
    'Cómo se declara el código fiscal.',
  'commerce.fields.taxcode.appliesto.description':
    'Si el código se aplica a ventas, compras o ambas.',
  'commerce.fields.taxcode.components.description':
    'Los componentes fiscales ordenados de este código.',
  'commerce.fields.taxcode.active.description':
    'Si los usuarios pueden seleccionar este código para nuevos documentos.',
  'commerce.fields.taxcomponent.name.description':
    'El nombre de este componente fiscal, por ejemplo GST.',
  'commerce.fields.taxcomponent.percent.description':
    'El porcentaje de impuesto, por ejemplo 7.125 para el 7.125 por ciento.',
  'commerce.fields.taxcomponent.liabilityaccountid.description':
    'La cuenta de pasivo que recibe este componente fiscal.',
  'commerce.fields.taxcomponent.recoverable.description':
    'Si las compras con este componente pueden recuperar todo el impuesto soportado. No se admite recuperación parcial.',
  'commerce.fields.taxcomponent.active.description':
    'Si puede seleccionarse en nuevos códigos fiscales y excepciones.',
  'commerce.fields.taxsettings.defaultsalestaxcodeid.description':
    'El código fiscal predeterminado para documentos de venta.',
  'commerce.fields.taxsettings.defaultpurchasetaxcodeid.description':
    'El código fiscal predeterminado para documentos de compra.',
  'commerce.fields.taxsettings.defaultlineamounttype.description':
    'Si los importes de nuevos documentos excluyen impuestos, los incluyen o quedan fuera del ámbito fiscal.',
  'commerce.fields.taxsettings.taxroundingscope.description':
    'Si los componentes se redondean por línea o por documento.',
  'commerce.fields.taxsettings.taxregistrations.description':
    'Números de registro por componente fiscal para instantáneas de documentos emitidos.',
  'commerce.fields.taxsettings.sellerlegalname.description':
    'La razón social impresa en las facturas.',
  'commerce.fields.taxsettings.selleraddress.description':
    'La dirección de la empresa impresa en las facturas.',
  'commerce.fields.taxsettings.selleremail.description':
    'El correo de contacto impreso en las facturas.',
  'commerce.fields.taxsettings.sellerphone.description':
    'El teléfono de contacto impreso en las facturas.',
  'commerce.fields.taxsettings.sellerpaymentinstructions.description':
    'Cómo deben pagar los clientes, salvo que la factura tenga sus propias instrucciones.',
  'commerce.fields.taxsummaryreport.periodfrom.description':
    'El inicio inclusivo de este período de informe.',
  'commerce.fields.taxsummaryreport.periodto.description':
    'El final inclusivo de este período de informe.',
  'commerce.fields.taxsummaryreport.currency.description':
    'El grupo de moneda; las filas del informe nunca mezclan monedas.',
  'commerce.fields.taxsummaryreport.rowkind.description':
    'La categoría de la fila materializada del resumen fiscal.',
  'commerce.fields.taxsummaryreport.dimensionkey.description':
    'La identidad estable de dimensión dentro de esta fila de informe.',
  'commerce.fields.taxsummaryreport.direction.description':
    'Dirección de venta, compra, gasto o conciliación.',
  'commerce.fields.taxsummaryreport.taxcomponentid.description':
    'Identidad de la instantánea del componente fiscal del inquilino.',
  'commerce.fields.taxsummaryreport.taxcodekind.description':
    'Instantánea guardada del tipo de código fiscal.',
  'commerce.fields.taxsummaryreport.liabilityaccountid.description':
    'Cuenta de pasivo utilizada para la conciliación.',
  'commerce.fields.taxsummaryreport.taxableminor.description':
    'Base imponible guardada en unidades menores enteras.',
  'commerce.fields.taxsummaryreport.taxminor.description':
    'Impuesto cobrado o importe de conciliación fiscal en unidades menores enteras.',
  'commerce.fields.taxsummaryreport.recoverableminor.description':
    'Impuesto recuperable en unidades menores enteras, o null si está incompleto.',
  'commerce.fields.taxsummaryreport.ledgermovementminor.description':
    'Movimiento contabilizado del libro en unidades menores comerciales originales.',
  'commerce.fields.taxsummaryreport.nettaxminor.description':
    'Impuestos cobrados menos impuestos recuperables en unidades menores enteras.',
  'commerce.fields.taxsummaryreport.differenceminor.description':
    'Movimiento del libro menos impuestos cobrados.',
  'commerce.fields.taxsummaryreport.documentcount.description':
    'Recuento de documentos guardados distintos.',
  'commerce.fields.taxsummaryreport.sourcescopes.description':
    'Clases de origen separadas por comas para reproducir el detalle de esta fila.',
  'commerce.fields.taxsummaryreport.complete.description':
    'Si esta fila pertenece a un resultado completo de resumen fiscal.',
  'commerce.fields.taxsummaryreport.warningcode.description':
    'Código de advertencia de origen incompleto.',
  'commerce.fields.taxsummaryreport.warningsourcetype.description':
    'Categoría de origen de la advertencia.',
  'commerce.fields.taxsummaryreport.warningsourceid.description':
    'Identidad de origen de la advertencia.',
  'commerce.fields.taxsummaryreport.warningmessage.description':
    'Advertencia de origen incompleto para el operador.',
  'commerce.fields.vendor.profileid.description':
    'Vincula este proveedor con su perfil, donde se guardan su nombre y datos de contacto.',
  'commerce.fields.vendor.leadtimedays.description':
    'Los días habituales entre el pedido al proveedor y la entrega.',
  'commerce.fields.vendor.minimumorderamount.description':
    'El pedido más pequeño que acepta el proveedor.',
  'commerce.fields.vendor.paymentterms.description':
    'El plazo para pagar a este proveedor, escrito de forma habitual, por ejemplo "Net 30".',
  'commerce.fields.vendor.currency.description':
    'La moneda en la que factura este proveedor.',
  'commerce.fields.vendor.taxid.description':
    'El número fiscal o de IVA del proveedor conservado.',
  'commerce.fields.vendor.defaulttaxcodeid.description':
    'El código fiscal utilizado normalmente para comprar a este proveedor.',
  'commerce.fields.vendor.defaultcontactemail.description':
    'El correo electrónico habitual de contacto de este proveedor.',
  'commerce.fields.vendor.defaultcontactphone.description':
    'El teléfono habitual de contacto de este proveedor.',
  'commerce.fields.vendor.status.description':
    'Si sigue comprando a este proveedor: activo, inactivo o suspendido.',
  'commerce.fields.vendor.notes.description':
    'Cualquier cosa que convenga recordar sobre este proveedor.',
  'commerce.fields.vendor.payoutaddresses.description':
    'Dónde deben enviarse los pagos a este proveedor.',
  'commerce.fields.vendor.contacts.description':
    'Las personas con las que trata en este proveedor, su función y cómo contactarlas.',
  'commerce.tax_summary.measure.taxable': 'Base imponible',
  'commerce.tax_summary.measure.tax': 'Impuesto',
  'commerce.tax_summary.measure.recoverable': 'Impuesto soportado recuperable',
  'commerce.tax_summary.measure.net': 'Impuesto neto',
  'commerce.tax_summary.measure.ledgerMovement':
    'Movimiento contabilizado del libro',
  'commerce.tax_summary.measure.difference': 'Diferencia de conciliación',
  'commerce.tax_summary.measure.documentCount': 'Recuento de documentos',
  'commerce.tax_summary.measure.warning': 'Pruebas de advertencia',
  'commerce.tax_summary.warning.drift':
    'Las pruebas de origen actuales ya no coinciden con esta celda materializada del informe.',
  'commerce.tax_summary.warning.incomplete':
    'Este detalle está incompleto: {code}.',
  'commerce.tax_summary.warning.expense_source':
    'Este detalle está incompleto porque la fuente de gastos no está disponible.',
  'commerce.tax_summary.warning.ledger_source':
    'Este detalle está incompleto porque la fuente contable no está disponible.',
  'commerce.tax_summary.warning.source_provenance_missing':
    'Este detalle está incompleto porque no se pudo verificar el origen de los datos.',
  'commerce.tax_summary.warning.materialized_incomplete':
    'Este detalle está incompleto porque los datos guardados del informe están incompletos.',
  'commerce.money_error.amount_text':
    'Los importes deben ser texto decimal no negativo.',
  'commerce.money_error.precision':
    'El importe supera la precisión de la unidad menor de la moneda.',
  'commerce.money_error.safe_minor':
    'El importe supera el rango seguro de unidades menores enteras.',
  'commerce.money_error.quantity':
    'La cantidad debe ser un decimal no negativo.',
  'commerce.money_error.tax_unavailable':
    'El código fiscal seleccionado ya no está disponible.',
  'commerce.money_error.invalid_input':
    'Revise la moneda, los importes y la configuración fiscal de la factura.',
  'commerce.money_error.DISCOUNT_BOTH_FORMS':
    'Elija una sola forma de descuento.',
  'commerce.money_error.DISCOUNT_EXCEEDS_GROSS':
    'El descuento supera el importe bruto.',
  'commerce.money_error.DISCOUNT_SIGN': 'Revise el signo del descuento.',
  'commerce.money_error.PERCENT_OUT_OF_RANGE':
    'El porcentaje está fuera del rango permitido.',
  'commerce.money_error.COMPOUND_UNSUPPORTED':
    'Este cálculo de impuestos compuestos no es compatible.',
  'commerce.money_error.TAX_COMPONENT_DEPENDENCY_CYCLE':
    'Los componentes fiscales tienen un ciclo de dependencias.',
  'commerce.money_error.INVALID_MONEY_INPUT':
    'Revise los importes y la configuración fiscal de la factura.',
  'commerce.money_error.TAX_CODE_DUPLICATE_COMPONENT':
    'El código fiscal contiene un componente duplicado.',
  'commerce.money_error.TAX_CODE_KIND': 'Revise el tipo de código fiscal.',
  'commerce.money_error.TAX_CODE_NON_TAXABLE_COMPONENTS':
    'Un código no sujeto no puede contener componentes fiscales.',
  'commerce.money_error.TAX_CODE_NOT_FOUND': 'No se encontró el código fiscal.',
  'commerce.money_error.TAX_CODE_TAXABLE_EMPTY':
    'El código sujeto requiere componentes fiscales.',
  'commerce.money_error.TAX_COMPONENT_RATE_CONFLICT':
    'Las tasas de los componentes fiscales entran en conflicto.',
  'commerce.money_error.TAX_CODE_INACTIVE': 'El código fiscal está inactivo.',
  'commerce.money_error.TAX_CODE_SCOPE':
    'El código fiscal no se aplica a este documento.',
  'commerce.money_error.UNSAFE_MONEY':
    'Los importes de la factura superan el rango seguro permitido.',
  'commerce.money_error.FROZEN_DOCUMENT':
    'El documento emitido es de solo lectura.',
  'commerce.money_error.CURRENCY_MISMATCH': 'Las monedas no coinciden.',
  'commerce.money_error.ACCOUNTING_SYNC_IN_PROGRESS':
    'La sincronización contable está en curso.',
  'commerce.money_error.ACCOUNTING_SYNC_RECONCILIATION_REQUIRED':
    'La sincronización contable requiere conciliación.',
  'commerce.money_error.ACCOUNTING_SYNC_UNSUPPORTED':
    'Esta sincronización contable no es compatible.',
  'commerce.money_error.CREDIT_EXCEEDS_LINE':
    'El crédito supera el importe disponible de la línea.',
  'commerce.money_error.CREDIT_TARGET_NOT_ISSUED':
    'El destino del crédito no se ha emitido.',
  'commerce.document_lines.title': 'Líneas',
  'commerce.document_lines.item': 'Descripción',
  'commerce.document_lines.quantity': 'Cantidad',
  'commerce.document_lines.price': 'Precio unitario',
  'commerce.document_lines.amount': 'Importe',
  'commerce.document_lines.add': 'Añadir línea',
  'commerce.document_lines.remove': 'Quitar la línea {number}',
  'commerce.document_lines.save': 'Guardar líneas',
  'commerce.document_lines.empty': 'Todavía no hay líneas.',
  'commerce.document_lines.total': 'Total',
  'commerce.document_lines.paid': 'Pagado',
  'commerce.document_lines.owed': 'Pendiente de pago',
  'commerce.document_lines.held': 'Retenido',
  'commerce.document_lines.bad_quantity':
    'Línea {number}: escriba una cantidad mayor que cero.',
  'commerce.document_lines.bad_price':
    'Línea {number}: escriba un precio, por ejemplo 12.50.',
  'commerce.document_lines.bad_description':
    'Línea {number}: escriba una descripción.',
  'commerce.document_lines.mark_sent': 'Marcar como enviada',
  'commerce.document_lines.mark_sent_hint':
    'Esto anota que envió la factura. No la envía. Después no se pueden cambiar las líneas.',
  'commerce.document_lines.save_first': 'Guarde primero las líneas.',
  'commerce.document_lines.payment': 'Registrar un pago',
  'commerce.document_lines.payment_amount': 'Importe recibido',
  'commerce.document_lines.payment_method': 'Forma de pago',
  'commerce.document_lines.payment_reference': 'Referencia (opcional)',
  'commerce.document_lines.payment_save': 'Registrar pago',
  'commerce.document_lines.payment_bad_amount':
    'Escriba el importe recibido, por ejemplo 12.50.',
  'commerce.document_lines.recorded': 'Pago registrado.',
  'commerce.document_lines.failed':
    'No se pudo completar. Compruebe la conexión e inténtelo de nuevo.',
  'commerce.document_lines.failed_reference':
    'No se pudo completar. Referencia: {requestId}.',
  'commerce.document_lines.load_failed': 'No se pudieron cargar las líneas.',
  'commerce.document_lines.retry': 'Reintentar',
  'commerce.document_lines.method_cash': 'Efectivo',
  'commerce.document_lines.method_check': 'Cheque',
  'commerce.document_lines.method_credit_card': 'Tarjeta',
  'commerce.document_lines.method_bank_transfer': 'Transferencia bancaria',
  'commerce.document_lines.method_e_transfer': 'Transferencia e-Transfer',
  'commerce.document_lines.method_crypto': 'Criptomoneda',
  'commerce.document_lines.method_other': 'Otra',
  'commerce.recipes.lines_and_payments': 'Líneas y pagos',
  'commerce.recipes.lines': 'Líneas',
};
