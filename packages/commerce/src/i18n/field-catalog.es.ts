/** Exact Spanish field labels; stored values and protocol IDs are never translated. */
export const fieldSpanishMessages: Readonly<Record<string, string>> = {
  'commerce.fields.AccountingConnection.provider.label': 'Proveedor',
  'commerce.fields.AccountingConnection.realmId.label': 'ID de ámbito',
  'commerce.fields.AccountingConnection.environment.label': 'Entorno',
  'commerce.fields.AccountingConnection.status.label': 'Estado',
  'commerce.fields.AccountingConnection.lastError.label': 'Último error',
  'commerce.fields.AccountingConnection.lastErrorAt.label':
    'Fecha del último error',
  'commerce.fields.AccountingConnection.connectedBy.label': 'Conectado por',
  'commerce.fields.AccountingConnection.connectedAt.label': 'Fecha de conexión',
  'commerce.fields.AccountingConnection.disconnectedAt.label':
    'Fecha de desconexión',
  'commerce.fields.AccountingConnection.tokenVersion.label':
    'Versión del token',
  'commerce.fields.AccountingConnection.lastRefreshedAt.label':
    'Última actualización',
  'commerce.fields.AccountingConnection.liveEnabledRealmId.label':
    'ID de ámbito de activación en producción',
  'commerce.fields.AccountingConnection.liveEnabledAt.label':
    'Activación en producción',
  'commerce.fields.AccountingConnection.liveEnabledBy.label':
    'Activado en producción por',
  'commerce.fields.AccountingConnection.liveEnabledEvidenceRef.label':
    'Referencia de pruebas de activación en producción',
  'commerce.fields.AccountingMapping.provider.label': 'Proveedor',
  'commerce.fields.AccountingMapping.realmId.label': 'ID de ámbito',
  'commerce.fields.AccountingMapping.environment.label': 'Entorno',
  'commerce.fields.AccountingMapping.kind.label': 'Tipo',
  'commerce.fields.AccountingMapping.localId.label': 'ID local',
  'commerce.fields.AccountingMapping.externalId.label': 'ID externo',
  'commerce.fields.AccountingMapping.externalName.label': 'Nombre externo',
  'commerce.fields.AccountingMapping.detailsJson.label': 'Detalles (JSON)',
  'commerce.fields.AccountingMapping.status.label': 'Estado',
  'commerce.fields.AccountingMapping.confirmedBy.label': 'Confirmado por',
  'commerce.fields.AccountingMapping.confirmedAt.label':
    'Fecha de confirmación',
  'commerce.fields.AccountingMapping.invalidatedAt.label':
    'Fecha de invalidación',
  'commerce.fields.AccountingPaymentSync.provider.label': 'Proveedor',
  'commerce.fields.AccountingPaymentSync.realmId.label': 'ID de ámbito',
  'commerce.fields.AccountingPaymentSync.environment.label': 'Entorno',
  'commerce.fields.AccountingPaymentSync.paymentId.label': 'ID de pago',
  'commerce.fields.AccountingPaymentSync.status.label': 'Estado',
  'commerce.fields.AccountingPaymentSync.requestId.label': 'ID de solicitud',
  'commerce.fields.AccountingPaymentSync.attemptId.label': 'ID de intento',
  'commerce.fields.AccountingPaymentSync.payloadHash.label':
    'Huella de los datos de carga',
  'commerce.fields.AccountingPaymentSync.requestJson.label': 'Solicitud (JSON)',
  'commerce.fields.AccountingPaymentSync.externalId.label': 'ID externo',
  'commerce.fields.AccountingPaymentSync.syncedAt.label':
    'Fecha de sincronización',
  'commerce.fields.AccountingPaymentSync.startedAt.label': 'Iniciado el',
  'commerce.fields.AccountingPaymentSync.lastError.label': 'Último error',
  'commerce.fields.AccountingPaymentSync.pinnedRequestId.label':
    'ID de solicitud fijada',
  'commerce.fields.AccountingInvoiceReadback.invoiceId.label': 'ID de factura',
  'commerce.fields.AccountingInvoiceReadback.realmId.label': 'ID de ámbito',
  'commerce.fields.AccountingInvoiceReadback.environment.label': 'Entorno',
  'commerce.fields.AccountingInvoiceReadback.externalId.label': 'ID externo',
  'commerce.fields.AccountingInvoiceReadback.status.label': 'Estado',
  'commerce.fields.AccountingInvoiceReadback.projectionJson.label':
    'Proyección (JSON)',
  'commerce.fields.AccountingInvoiceReadback.localPaidMinor.label':
    'Pagado local en unidades menores',
  'commerce.fields.AccountingInvoiceReadback.providerOnlyJson.label':
    'Datos exclusivos del proveedor (JSON)',
  'commerce.fields.AccountingInvoiceReadback.observedAt.label':
    'Fecha de observación',
  'commerce.fields.AccountingInvoiceReadback.lastError.label': 'Último error',
  'commerce.fields.Contract.contractType.label': 'Tipo de contrato',
  'commerce.fields.Contract.status.label': 'Estado',
  'commerce.fields.Contract.subtotal.label': 'Subtotal',
  'commerce.fields.Contract.discountTotal.label': 'Total de descuentos',
  'commerce.fields.Contract.taxAmount.label': 'Importe de impuestos',
  'commerce.fields.Contract.totalAmount.label': 'Importe total',
  'commerce.fields.Contract.currency.label': 'Moneda',
  'commerce.fields.Contract.moneyAuthority.label':
    'Autoridad sobre los importes',
  'commerce.fields.Contract.receivedPurchaseMoneyJson.label':
    'Importes de compra recibidos (JSON)',
  'commerce.fields.Contract.billingScheduleJson.label':
    'Calendario de facturación (JSON)',
  'commerce.fields.Contract.lineAmountType.label': 'Tipo de importe de línea',
  'commerce.fields.Contract.taxRoundingScope.label':
    'Ámbito de redondeo fiscal',
  'commerce.fields.Contract.sellerTaxRegistrationsJson.label':
    'Registros fiscales del vendedor (JSON)',
  'commerce.fields.Contract.partyTaxId.label': 'ID fiscal de la parte',
  'commerce.fields.Contract.moneySnapshotId.label':
    'ID de instantánea monetaria',
  'commerce.fields.Contract.issueDate.label': 'Fecha de emisión',
  'commerce.fields.Contract.dueDate.label': 'Fecha de vencimiento',
  'commerce.fields.Contract.expiryDate.label': 'Fecha de caducidad',
  'commerce.fields.Contract.reference.label': 'Referencia',
  'commerce.fields.Contract.notes.label': 'Notas',
  'commerce.fields.Contract.terms.label': 'Condiciones',
  'commerce.fields.Contract.channelId.label': 'ID de canal',
  'commerce.fields.SalesContract.contractType.label': 'Tipo de contrato',
  'commerce.fields.SalesContract.status.label': 'Estado',
  'commerce.fields.SalesContract.subtotal.label': 'Subtotal',
  'commerce.fields.SalesContract.discountTotal.label': 'Total de descuentos',
  'commerce.fields.SalesContract.taxAmount.label': 'Importe de impuestos',
  'commerce.fields.SalesContract.totalAmount.label': 'Importe total',
  'commerce.fields.SalesContract.currency.label': 'Moneda',
  'commerce.fields.SalesContract.moneyAuthority.label':
    'Autoridad sobre los importes',
  'commerce.fields.SalesContract.receivedPurchaseMoneyJson.label':
    'Importes de compra recibidos (JSON)',
  'commerce.fields.SalesContract.billingScheduleJson.label':
    'Calendario de facturación (JSON)',
  'commerce.fields.SalesContract.lineAmountType.label':
    'Tipo de importe de línea',
  'commerce.fields.SalesContract.taxRoundingScope.label':
    'Ámbito de redondeo fiscal',
  'commerce.fields.SalesContract.sellerTaxRegistrationsJson.label':
    'Registros fiscales del vendedor (JSON)',
  'commerce.fields.SalesContract.partyTaxId.label': 'ID fiscal de la parte',
  'commerce.fields.SalesContract.moneySnapshotId.label':
    'ID de instantánea monetaria',
  'commerce.fields.SalesContract.issueDate.label': 'Fecha de emisión',
  'commerce.fields.SalesContract.dueDate.label': 'Fecha de vencimiento',
  'commerce.fields.SalesContract.expiryDate.label': 'Fecha de caducidad',
  'commerce.fields.SalesContract.reference.label': 'Referencia',
  'commerce.fields.SalesContract.notes.label': 'Notas',
  'commerce.fields.SalesContract.terms.label': 'Condiciones',
  'commerce.fields.SalesContract.channelId.label': 'ID de canal',
  'commerce.fields.SalesContract.customerId.label': 'Cliente',
  'commerce.fields.PurchaseContract.contractType.label': 'Tipo de contrato',
  'commerce.fields.PurchaseContract.status.label': 'Estado',
  'commerce.fields.PurchaseContract.subtotal.label': 'Subtotal',
  'commerce.fields.PurchaseContract.discountTotal.label': 'Total de descuentos',
  'commerce.fields.PurchaseContract.taxAmount.label': 'Importe de impuestos',
  'commerce.fields.PurchaseContract.totalAmount.label': 'Importe total',
  'commerce.fields.PurchaseContract.currency.label': 'Moneda',
  'commerce.fields.PurchaseContract.moneyAuthority.label':
    'Autoridad sobre los importes',
  'commerce.fields.PurchaseContract.receivedPurchaseMoneyJson.label':
    'Importes de compra recibidos (JSON)',
  'commerce.fields.PurchaseContract.billingScheduleJson.label':
    'Calendario de facturación (JSON)',
  'commerce.fields.PurchaseContract.lineAmountType.label':
    'Tipo de importe de línea',
  'commerce.fields.PurchaseContract.taxRoundingScope.label':
    'Ámbito de redondeo fiscal',
  'commerce.fields.PurchaseContract.sellerTaxRegistrationsJson.label':
    'Registros fiscales del vendedor (JSON)',
  'commerce.fields.PurchaseContract.partyTaxId.label': 'ID fiscal de la parte',
  'commerce.fields.PurchaseContract.moneySnapshotId.label':
    'ID de instantánea monetaria',
  'commerce.fields.PurchaseContract.issueDate.label': 'Fecha de emisión',
  'commerce.fields.PurchaseContract.dueDate.label': 'Fecha de vencimiento',
  'commerce.fields.PurchaseContract.expiryDate.label': 'Fecha de caducidad',
  'commerce.fields.PurchaseContract.reference.label': 'Referencia',
  'commerce.fields.PurchaseContract.notes.label': 'Notas',
  'commerce.fields.PurchaseContract.terms.label': 'Condiciones',
  'commerce.fields.PurchaseContract.channelId.label': 'ID de canal',
  'commerce.fields.PurchaseContract.vendorId.label': 'Proveedor',
  'commerce.fields.Estimate.contractType.label': 'Tipo de contrato',
  'commerce.fields.Estimate.status.label': 'Estado',
  'commerce.fields.Estimate.subtotal.label': 'Subtotal',
  'commerce.fields.Estimate.discountTotal.label': 'Total de descuentos',
  'commerce.fields.Estimate.taxAmount.label': 'Importe de impuestos',
  'commerce.fields.Estimate.totalAmount.label': 'Importe total',
  'commerce.fields.Estimate.currency.label': 'Moneda',
  'commerce.fields.Estimate.moneyAuthority.label':
    'Autoridad sobre los importes',
  'commerce.fields.Estimate.receivedPurchaseMoneyJson.label':
    'Importes de compra recibidos (JSON)',
  'commerce.fields.Estimate.billingScheduleJson.label':
    'Calendario de facturación (JSON)',
  'commerce.fields.Estimate.lineAmountType.label': 'Tipo de importe de línea',
  'commerce.fields.Estimate.taxRoundingScope.label':
    'Ámbito de redondeo fiscal',
  'commerce.fields.Estimate.sellerTaxRegistrationsJson.label':
    'Registros fiscales del vendedor (JSON)',
  'commerce.fields.Estimate.partyTaxId.label': 'ID fiscal de la parte',
  'commerce.fields.Estimate.moneySnapshotId.label':
    'ID de instantánea monetaria',
  'commerce.fields.Estimate.issueDate.label': 'Fecha de emisión',
  'commerce.fields.Estimate.dueDate.label': 'Fecha de vencimiento',
  'commerce.fields.Estimate.expiryDate.label': 'Fecha de caducidad',
  'commerce.fields.Estimate.reference.label': 'Referencia',
  'commerce.fields.Estimate.notes.label': 'Notas',
  'commerce.fields.Estimate.terms.label': 'Condiciones',
  'commerce.fields.Estimate.channelId.label': 'ID de canal',
  'commerce.fields.Estimate.customerId.label': 'Cliente',
  'commerce.fields.Order.contractType.label': 'Tipo de contrato',
  'commerce.fields.Order.status.label': 'Estado',
  'commerce.fields.Order.subtotal.label': 'Subtotal',
  'commerce.fields.Order.discountTotal.label': 'Total de descuentos',
  'commerce.fields.Order.taxAmount.label': 'Importe de impuestos',
  'commerce.fields.Order.totalAmount.label': 'Importe total',
  'commerce.fields.Order.currency.label': 'Moneda',
  'commerce.fields.Order.moneyAuthority.label': 'Autoridad sobre los importes',
  'commerce.fields.Order.receivedPurchaseMoneyJson.label':
    'Importes de compra recibidos (JSON)',
  'commerce.fields.Order.billingScheduleJson.label':
    'Calendario de facturación (JSON)',
  'commerce.fields.Order.lineAmountType.label': 'Tipo de importe de línea',
  'commerce.fields.Order.taxRoundingScope.label': 'Ámbito de redondeo fiscal',
  'commerce.fields.Order.sellerTaxRegistrationsJson.label':
    'Registros fiscales del vendedor (JSON)',
  'commerce.fields.Order.partyTaxId.label': 'ID fiscal de la parte',
  'commerce.fields.Order.moneySnapshotId.label': 'ID de instantánea monetaria',
  'commerce.fields.Order.issueDate.label': 'Fecha de emisión',
  'commerce.fields.Order.dueDate.label': 'Fecha de vencimiento',
  'commerce.fields.Order.expiryDate.label': 'Fecha de caducidad',
  'commerce.fields.Order.reference.label': 'Referencia',
  'commerce.fields.Order.notes.label': 'Notas',
  'commerce.fields.Order.terms.label': 'Condiciones',
  'commerce.fields.Order.channelId.label': 'ID de canal',
  'commerce.fields.Order.customerId.label': 'Cliente',
  'commerce.fields.Lease.contractType.label': 'Tipo de contrato',
  'commerce.fields.Lease.status.label': 'Estado',
  'commerce.fields.Lease.subtotal.label': 'Subtotal',
  'commerce.fields.Lease.discountTotal.label': 'Total de descuentos',
  'commerce.fields.Lease.taxAmount.label': 'Importe de impuestos',
  'commerce.fields.Lease.totalAmount.label': 'Importe total',
  'commerce.fields.Lease.currency.label': 'Moneda',
  'commerce.fields.Lease.moneyAuthority.label': 'Autoridad sobre los importes',
  'commerce.fields.Lease.receivedPurchaseMoneyJson.label':
    'Importes de compra recibidos (JSON)',
  'commerce.fields.Lease.billingScheduleJson.label':
    'Calendario de facturación (JSON)',
  'commerce.fields.Lease.lineAmountType.label': 'Tipo de importe de línea',
  'commerce.fields.Lease.taxRoundingScope.label': 'Ámbito de redondeo fiscal',
  'commerce.fields.Lease.sellerTaxRegistrationsJson.label':
    'Registros fiscales del vendedor (JSON)',
  'commerce.fields.Lease.partyTaxId.label': 'ID fiscal de la parte',
  'commerce.fields.Lease.moneySnapshotId.label': 'ID de instantánea monetaria',
  'commerce.fields.Lease.issueDate.label': 'Fecha de emisión',
  'commerce.fields.Lease.dueDate.label': 'Fecha de vencimiento',
  'commerce.fields.Lease.expiryDate.label': 'Fecha de caducidad',
  'commerce.fields.Lease.reference.label': 'Referencia',
  'commerce.fields.Lease.notes.label': 'Notas',
  'commerce.fields.Lease.terms.label': 'Condiciones',
  'commerce.fields.Lease.channelId.label': 'ID de canal',
  'commerce.fields.Lease.customerId.label': 'Cliente',
  'commerce.fields.Agreement.contractType.label': 'Tipo de contrato',
  'commerce.fields.Agreement.status.label': 'Estado',
  'commerce.fields.Agreement.subtotal.label': 'Subtotal',
  'commerce.fields.Agreement.discountTotal.label': 'Total de descuentos',
  'commerce.fields.Agreement.taxAmount.label': 'Importe de impuestos',
  'commerce.fields.Agreement.totalAmount.label': 'Importe total',
  'commerce.fields.Agreement.currency.label': 'Moneda',
  'commerce.fields.Agreement.moneyAuthority.label':
    'Autoridad sobre los importes',
  'commerce.fields.Agreement.receivedPurchaseMoneyJson.label':
    'Importes de compra recibidos (JSON)',
  'commerce.fields.Agreement.billingScheduleJson.label':
    'Calendario de facturación (JSON)',
  'commerce.fields.Agreement.lineAmountType.label': 'Tipo de importe de línea',
  'commerce.fields.Agreement.taxRoundingScope.label':
    'Ámbito de redondeo fiscal',
  'commerce.fields.Agreement.sellerTaxRegistrationsJson.label':
    'Registros fiscales del vendedor (JSON)',
  'commerce.fields.Agreement.partyTaxId.label': 'ID fiscal de la parte',
  'commerce.fields.Agreement.moneySnapshotId.label':
    'ID de instantánea monetaria',
  'commerce.fields.Agreement.issueDate.label': 'Fecha de emisión',
  'commerce.fields.Agreement.dueDate.label': 'Fecha de vencimiento',
  'commerce.fields.Agreement.expiryDate.label': 'Fecha de caducidad',
  'commerce.fields.Agreement.reference.label': 'Referencia',
  'commerce.fields.Agreement.notes.label': 'Notas',
  'commerce.fields.Agreement.terms.label': 'Condiciones',
  'commerce.fields.Agreement.channelId.label': 'ID de canal',
  'commerce.fields.Agreement.customerId.label': 'Cliente',
  'commerce.fields.SupplierQuote.contractType.label': 'Tipo de contrato',
  'commerce.fields.SupplierQuote.status.label': 'Estado',
  'commerce.fields.SupplierQuote.subtotal.label': 'Subtotal',
  'commerce.fields.SupplierQuote.discountTotal.label': 'Total de descuentos',
  'commerce.fields.SupplierQuote.taxAmount.label': 'Importe de impuestos',
  'commerce.fields.SupplierQuote.totalAmount.label': 'Importe total',
  'commerce.fields.SupplierQuote.currency.label': 'Moneda',
  'commerce.fields.SupplierQuote.moneyAuthority.label':
    'Autoridad sobre los importes',
  'commerce.fields.SupplierQuote.receivedPurchaseMoneyJson.label':
    'Importes de compra recibidos (JSON)',
  'commerce.fields.SupplierQuote.billingScheduleJson.label':
    'Calendario de facturación (JSON)',
  'commerce.fields.SupplierQuote.lineAmountType.label':
    'Tipo de importe de línea',
  'commerce.fields.SupplierQuote.taxRoundingScope.label':
    'Ámbito de redondeo fiscal',
  'commerce.fields.SupplierQuote.sellerTaxRegistrationsJson.label':
    'Registros fiscales del vendedor (JSON)',
  'commerce.fields.SupplierQuote.partyTaxId.label': 'ID fiscal de la parte',
  'commerce.fields.SupplierQuote.moneySnapshotId.label':
    'ID de instantánea monetaria',
  'commerce.fields.SupplierQuote.issueDate.label': 'Fecha de emisión',
  'commerce.fields.SupplierQuote.dueDate.label': 'Fecha de vencimiento',
  'commerce.fields.SupplierQuote.expiryDate.label': 'Fecha de caducidad',
  'commerce.fields.SupplierQuote.reference.label': 'Referencia',
  'commerce.fields.SupplierQuote.notes.label': 'Notas',
  'commerce.fields.SupplierQuote.terms.label': 'Condiciones',
  'commerce.fields.SupplierQuote.channelId.label': 'ID de canal',
  'commerce.fields.SupplierQuote.vendorId.label': 'Proveedor',
  'commerce.fields.PurchaseOrder.contractType.label': 'Tipo de contrato',
  'commerce.fields.PurchaseOrder.status.label': 'Estado',
  'commerce.fields.PurchaseOrder.subtotal.label': 'Subtotal',
  'commerce.fields.PurchaseOrder.discountTotal.label': 'Total de descuentos',
  'commerce.fields.PurchaseOrder.taxAmount.label': 'Importe de impuestos',
  'commerce.fields.PurchaseOrder.totalAmount.label': 'Importe total',
  'commerce.fields.PurchaseOrder.currency.label': 'Moneda',
  'commerce.fields.PurchaseOrder.moneyAuthority.label':
    'Autoridad sobre los importes',
  'commerce.fields.PurchaseOrder.receivedPurchaseMoneyJson.label':
    'Importes de compra recibidos (JSON)',
  'commerce.fields.PurchaseOrder.billingScheduleJson.label':
    'Calendario de facturación (JSON)',
  'commerce.fields.PurchaseOrder.lineAmountType.label':
    'Tipo de importe de línea',
  'commerce.fields.PurchaseOrder.taxRoundingScope.label':
    'Ámbito de redondeo fiscal',
  'commerce.fields.PurchaseOrder.sellerTaxRegistrationsJson.label':
    'Registros fiscales del vendedor (JSON)',
  'commerce.fields.PurchaseOrder.partyTaxId.label': 'ID fiscal de la parte',
  'commerce.fields.PurchaseOrder.moneySnapshotId.label':
    'ID de instantánea monetaria',
  'commerce.fields.PurchaseOrder.issueDate.label': 'Fecha de emisión',
  'commerce.fields.PurchaseOrder.dueDate.label': 'Fecha de vencimiento',
  'commerce.fields.PurchaseOrder.expiryDate.label': 'Fecha de caducidad',
  'commerce.fields.PurchaseOrder.reference.label': 'Referencia',
  'commerce.fields.PurchaseOrder.notes.label': 'Notas',
  'commerce.fields.PurchaseOrder.terms.label': 'Condiciones',
  'commerce.fields.PurchaseOrder.channelId.label': 'ID de canal',
  'commerce.fields.PurchaseOrder.vendorId.label': 'Proveedor',
  'commerce.fields.WholesaleOrder.contractType.label': 'Tipo de contrato',
  'commerce.fields.WholesaleOrder.status.label': 'Estado',
  'commerce.fields.WholesaleOrder.subtotal.label': 'Subtotal',
  'commerce.fields.WholesaleOrder.discountTotal.label': 'Total de descuentos',
  'commerce.fields.WholesaleOrder.taxAmount.label': 'Importe de impuestos',
  'commerce.fields.WholesaleOrder.totalAmount.label': 'Importe total',
  'commerce.fields.WholesaleOrder.currency.label': 'Moneda',
  'commerce.fields.WholesaleOrder.moneyAuthority.label':
    'Autoridad sobre los importes',
  'commerce.fields.WholesaleOrder.receivedPurchaseMoneyJson.label':
    'Importes de compra recibidos (JSON)',
  'commerce.fields.WholesaleOrder.billingScheduleJson.label':
    'Calendario de facturación (JSON)',
  'commerce.fields.WholesaleOrder.lineAmountType.label':
    'Tipo de importe de línea',
  'commerce.fields.WholesaleOrder.taxRoundingScope.label':
    'Ámbito de redondeo fiscal',
  'commerce.fields.WholesaleOrder.sellerTaxRegistrationsJson.label':
    'Registros fiscales del vendedor (JSON)',
  'commerce.fields.WholesaleOrder.partyTaxId.label': 'ID fiscal de la parte',
  'commerce.fields.WholesaleOrder.moneySnapshotId.label':
    'ID de instantánea monetaria',
  'commerce.fields.WholesaleOrder.issueDate.label': 'Fecha de emisión',
  'commerce.fields.WholesaleOrder.dueDate.label': 'Fecha de vencimiento',
  'commerce.fields.WholesaleOrder.expiryDate.label': 'Fecha de caducidad',
  'commerce.fields.WholesaleOrder.reference.label': 'Referencia',
  'commerce.fields.WholesaleOrder.notes.label': 'Notas',
  'commerce.fields.WholesaleOrder.terms.label': 'Condiciones',
  'commerce.fields.WholesaleOrder.channelId.label': 'ID de canal',
  'commerce.fields.WholesaleOrder.customerId.label': 'Cliente',
  'commerce.fields.ProductionOrder.contractType.label': 'Tipo de contrato',
  'commerce.fields.ProductionOrder.status.label': 'Estado',
  'commerce.fields.ProductionOrder.subtotal.label': 'Subtotal',
  'commerce.fields.ProductionOrder.discountTotal.label': 'Total de descuentos',
  'commerce.fields.ProductionOrder.taxAmount.label': 'Importe de impuestos',
  'commerce.fields.ProductionOrder.totalAmount.label': 'Importe total',
  'commerce.fields.ProductionOrder.currency.label': 'Moneda',
  'commerce.fields.ProductionOrder.moneyAuthority.label':
    'Autoridad sobre los importes',
  'commerce.fields.ProductionOrder.receivedPurchaseMoneyJson.label':
    'Importes de compra recibidos (JSON)',
  'commerce.fields.ProductionOrder.billingScheduleJson.label':
    'Calendario de facturación (JSON)',
  'commerce.fields.ProductionOrder.lineAmountType.label':
    'Tipo de importe de línea',
  'commerce.fields.ProductionOrder.taxRoundingScope.label':
    'Ámbito de redondeo fiscal',
  'commerce.fields.ProductionOrder.sellerTaxRegistrationsJson.label':
    'Registros fiscales del vendedor (JSON)',
  'commerce.fields.ProductionOrder.partyTaxId.label': 'ID fiscal de la parte',
  'commerce.fields.ProductionOrder.moneySnapshotId.label':
    'ID de instantánea monetaria',
  'commerce.fields.ProductionOrder.issueDate.label': 'Fecha de emisión',
  'commerce.fields.ProductionOrder.dueDate.label': 'Fecha de vencimiento',
  'commerce.fields.ProductionOrder.expiryDate.label': 'Fecha de caducidad',
  'commerce.fields.ProductionOrder.reference.label': 'Referencia',
  'commerce.fields.ProductionOrder.notes.label': 'Notas',
  'commerce.fields.ProductionOrder.terms.label': 'Condiciones',
  'commerce.fields.ProductionOrder.channelId.label': 'ID de canal',
  'commerce.fields.ProductionOrder.vendorId.label': 'Proveedor',
  'commerce.fields.Cart.contractType.label': 'Tipo de contrato',
  'commerce.fields.Cart.status.label': 'Estado',
  'commerce.fields.Cart.subtotal.label': 'Subtotal',
  'commerce.fields.Cart.discountTotal.label': 'Total de descuentos',
  'commerce.fields.Cart.taxAmount.label': 'Importe de impuestos',
  'commerce.fields.Cart.totalAmount.label': 'Importe total',
  'commerce.fields.Cart.currency.label': 'Moneda',
  'commerce.fields.Cart.moneyAuthority.label': 'Autoridad sobre los importes',
  'commerce.fields.Cart.receivedPurchaseMoneyJson.label':
    'Importes de compra recibidos (JSON)',
  'commerce.fields.Cart.billingScheduleJson.label':
    'Calendario de facturación (JSON)',
  'commerce.fields.Cart.lineAmountType.label': 'Tipo de importe de línea',
  'commerce.fields.Cart.taxRoundingScope.label': 'Ámbito de redondeo fiscal',
  'commerce.fields.Cart.sellerTaxRegistrationsJson.label':
    'Registros fiscales del vendedor (JSON)',
  'commerce.fields.Cart.partyTaxId.label': 'ID fiscal de la parte',
  'commerce.fields.Cart.moneySnapshotId.label': 'ID de instantánea monetaria',
  'commerce.fields.Cart.issueDate.label': 'Fecha de emisión',
  'commerce.fields.Cart.dueDate.label': 'Fecha de vencimiento',
  'commerce.fields.Cart.expiryDate.label': 'Fecha de caducidad',
  'commerce.fields.Cart.reference.label': 'Referencia',
  'commerce.fields.Cart.notes.label': 'Notas',
  'commerce.fields.Cart.terms.label': 'Condiciones',
  'commerce.fields.Cart.channelId.label': 'ID de canal',
  'commerce.fields.Cart.customerId.label': 'Cliente',
  'commerce.fields.LicenseSale.contractType.label': 'Tipo de contrato',
  'commerce.fields.LicenseSale.status.label': 'Estado',
  'commerce.fields.LicenseSale.subtotal.label': 'Subtotal',
  'commerce.fields.LicenseSale.discountTotal.label': 'Total de descuentos',
  'commerce.fields.LicenseSale.taxAmount.label': 'Importe de impuestos',
  'commerce.fields.LicenseSale.totalAmount.label': 'Importe total',
  'commerce.fields.LicenseSale.currency.label': 'Moneda',
  'commerce.fields.LicenseSale.moneyAuthority.label':
    'Autoridad sobre los importes',
  'commerce.fields.LicenseSale.receivedPurchaseMoneyJson.label':
    'Importes de compra recibidos (JSON)',
  'commerce.fields.LicenseSale.billingScheduleJson.label':
    'Calendario de facturación (JSON)',
  'commerce.fields.LicenseSale.lineAmountType.label':
    'Tipo de importe de línea',
  'commerce.fields.LicenseSale.taxRoundingScope.label':
    'Ámbito de redondeo fiscal',
  'commerce.fields.LicenseSale.sellerTaxRegistrationsJson.label':
    'Registros fiscales del vendedor (JSON)',
  'commerce.fields.LicenseSale.partyTaxId.label': 'ID fiscal de la parte',
  'commerce.fields.LicenseSale.moneySnapshotId.label':
    'ID de instantánea monetaria',
  'commerce.fields.LicenseSale.issueDate.label': 'Fecha de emisión',
  'commerce.fields.LicenseSale.dueDate.label': 'Fecha de vencimiento',
  'commerce.fields.LicenseSale.expiryDate.label': 'Fecha de caducidad',
  'commerce.fields.LicenseSale.reference.label': 'Referencia',
  'commerce.fields.LicenseSale.notes.label': 'Notas',
  'commerce.fields.LicenseSale.terms.label': 'Condiciones',
  'commerce.fields.LicenseSale.channelId.label': 'ID de canal',
  'commerce.fields.LicenseSale.customerId.label': 'Cliente',
  'commerce.fields.ContractLineItem.contractId.label': 'Contrato',
  'commerce.fields.ContractLineItem.description.label': 'Descripción',
  'commerce.fields.ContractLineItem.quantity.label': 'Cantidad',
  'commerce.fields.ContractLineItem.unitPrice.label': 'Precio unitario',
  'commerce.fields.ContractLineItem.discount.label': 'Descuento',
  'commerce.fields.ContractLineItem.discountType.label': 'Tipo de descuento',
  'commerce.fields.ContractLineItem.discountRate.label': 'Tasa de descuento',
  'commerce.fields.ContractLineItem.taxRate.label': 'Tasa fiscal',
  'commerce.fields.ContractLineItem.taxMode.label': 'Modo fiscal',
  'commerce.fields.ContractLineItem.taxCodeId.label': 'Código fiscal',
  'commerce.fields.ContractLineItem.taxCodeCode.label':
    'Código del código fiscal',
  'commerce.fields.ContractLineItem.taxCodeName.label':
    'Nombre del código fiscal',
  'commerce.fields.ContractLineItem.taxComponentsJson.label':
    'Componentes fiscales (JSON)',
  'commerce.fields.ContractLineItem.taxAmount.label': 'Importe de impuestos',
  'commerce.fields.ContractLineItem.moneySnapshotId.label':
    'ID de instantánea monetaria',
  'commerce.fields.ContractLineItem.amount.label': 'Importe',
  'commerce.fields.ContractLineItem.productId.label': 'Producto',
  'commerce.fields.ContractLineItem.sku.label': 'SKU',
  'commerce.fields.ContractLineItem.startDate.label': 'Fecha de inicio',
  'commerce.fields.ContractLineItem.endDate.label': 'Fecha de fin',
  'commerce.fields.ContractLineItem.billingPeriod.label':
    'Período de facturación',
  'commerce.fields.ContractLineItem.sortOrder.label': 'Orden de clasificación',
  'commerce.fields.Customer.profileId.label': 'Perfil',
  'commerce.fields.Customer.creditLimit.label': 'Límite de crédito',
  'commerce.fields.Customer.paymentTerms.label': 'Condiciones de pago',
  'commerce.fields.Customer.taxExempt.label': 'Exento de impuestos',
  'commerce.fields.Customer.defaultTaxCodeId.label':
    'Código fiscal predeterminado',
  'commerce.fields.Customer.defaultShippingAddress.label':
    'Dirección de envío predeterminada',
  'commerce.fields.Customer.defaultBillingAddress.label':
    'Dirección de facturación predeterminada',
  'commerce.fields.Customer.status.label': 'Estado',
  'commerce.fields.Customer.customerType.label': 'Tipo de cliente',
  'commerce.fields.Customer.notes.label': 'Notas',
  'commerce.fields.Customer.contacts.label': 'Contactos',
  'commerce.fields.DocumentTax.documentType.label': 'Tipo de documento',
  'commerce.fields.DocumentTax.documentId.label': 'ID de documento',
  'commerce.fields.DocumentTax.currency.label': 'Moneda',
  'commerce.fields.DocumentTax.taxCodeId.label': 'ID de código fiscal',
  'commerce.fields.DocumentTax.taxCodeCode.label': 'Código del código fiscal',
  'commerce.fields.DocumentTax.kind.label': 'Tipo',
  'commerce.fields.DocumentTax.taxComponentId.label': 'ID de componente fiscal',
  'commerce.fields.DocumentTax.taxComponentName.label':
    'Nombre del componente fiscal',
  'commerce.fields.DocumentTax.percent.label': 'Porcentaje',
  'commerce.fields.DocumentTax.liabilityAccountId.label':
    'ID de cuenta de pasivo',
  'commerce.fields.DocumentTax.taxableMinor.label':
    'Base imponible en unidades menores',
  'commerce.fields.DocumentTax.netMinor.label': 'Neto en unidades menores',
  'commerce.fields.DocumentTax.taxMinor.label': 'Impuestos en unidades menores',
  'commerce.fields.DocumentTax.recoverableMinor.label':
    'Recuperable en unidades menores',
  'commerce.fields.Fulfillment.contractId.label': 'Contrato',
  'commerce.fields.Fulfillment.fulfillmentType.label': 'Tipo de entrega',
  'commerce.fields.Fulfillment.status.label': 'Estado',
  'commerce.fields.Fulfillment.trackingNumber.label': 'Número de seguimiento',
  'commerce.fields.Fulfillment.carrier.label': 'Transportista',
  'commerce.fields.Fulfillment.shippingAddress.label': 'Dirección de envío',
  'commerce.fields.Fulfillment.shippedAt.label': 'Fecha de despacho',
  'commerce.fields.Fulfillment.deliveredAt.label': 'Fecha de entrega',
  'commerce.fields.Fulfillment.estimatedDelivery.label': 'Entrega estimada',
  'commerce.fields.Fulfillment.notes.label': 'Notas',
  'commerce.fields.FulfillmentLineItem.fulfillmentId.label': 'Entrega',
  'commerce.fields.FulfillmentLineItem.contractLineItemId.label':
    'Línea de contrato',
  'commerce.fields.FulfillmentLineItem.quantityFulfilled.label':
    'Cantidad entregada',
  'commerce.fields.FulfillmentLineItem.notes.label': 'Notas',
  'commerce.fields.HistoricalCustomerFunds.customerId.label': 'Cliente',
  'commerce.fields.HistoricalCustomerFunds.contractId.label': 'Contrato',
  'commerce.fields.HistoricalCustomerFunds.sourceKeyHash.label':
    'Huella de clave de origen',
  'commerce.fields.HistoricalCustomerFunds.kind.label': 'Tipo',
  'commerce.fields.HistoricalCustomerFunds.origin.label': 'Origen',
  'commerce.fields.HistoricalCustomerFunds.paymentId.label': 'Pago',
  'commerce.fields.HistoricalCustomerFunds.currency.label': 'Moneda',
  'commerce.fields.HistoricalCustomerFunds.amountMinor.label':
    'Importe en unidades menores',
  'commerce.fields.HistoricalCustomerFunds.effectiveOn.label':
    'Fecha de vigencia',
  'commerce.fields.HistoricalCustomerFunds.sourceReceiptId.label':
    'Recibo de origen',
  'commerce.fields.HistoricalCustomerFunds.sourceCreditNoteId.label':
    'Nota de crédito de origen',
  'commerce.fields.HistoricalCustomerFunds.snapshotJson.label':
    'Instantánea (JSON)',
  'commerce.fields.HistoricalCustomerFundsAllocation.receiptId.label': 'Recibo',
  'commerce.fields.HistoricalCustomerFundsAllocation.creditNoteId.label':
    'Nota de crédito',
  'commerce.fields.HistoricalCustomerFundsAllocation.invoiceId.label':
    'Factura',
  'commerce.fields.HistoricalCustomerFundsAllocation.sourceKeyHash.label':
    'Huella de clave de origen',
  'commerce.fields.HistoricalCustomerFundsAllocation.amountMinor.label':
    'Importe en unidades menores',
  'commerce.fields.HistoricalCustomerFundsAllocation.effectiveOn.label':
    'Fecha de vigencia',
  'commerce.fields.HistoricalCustomerFundsAllocation.origin.label': 'Origen',
  'commerce.fields.HistoricalCustomerFundsAllocation.effect.label': 'Efecto',
  'commerce.fields.HistoricalCustomerFundsAllocation.journalId.label':
    'Asiento',
  'commerce.fields.HistoricalCustomerFundsAllocation.snapshotJson.label':
    'Instantánea (JSON)',
  'commerce.fields.HistoricalSalesLine.invoiceId.label': 'Factura',
  'commerce.fields.HistoricalSalesLine.creditedLineId.label':
    'Línea acreditada',
  'commerce.fields.HistoricalSalesLine.sourceKey.label': 'Clave de origen',
  'commerce.fields.HistoricalSalesLine.sourceKeyHash.label':
    'Huella de clave de origen',
  'commerce.fields.HistoricalSalesLine.description.label': 'Descripción',
  'commerce.fields.HistoricalSalesLine.netMinor.label':
    'Neto en unidades menores',
  'commerce.fields.HistoricalSalesLine.taxMinor.label':
    'Impuestos en unidades menores',
  'commerce.fields.HistoricalSalesLine.grossMinor.label':
    'Bruto en unidades menores',
  'commerce.fields.HistoricalSalesLine.quantityText.label': 'Texto de cantidad',
  'commerce.fields.HistoricalSalesLine.unitRateText.label':
    'Texto de tarifa unitaria',
  'commerce.fields.HistoricalSalesLine.sourceFieldsJson.label':
    'Campos de origen (JSON)',
  'commerce.fields.HistoricalSalesLine.moneySnapshotId.label':
    'ID de instantánea monetaria',
  'commerce.fields.Invoice.moneyAuthority.label':
    'Autoridad sobre los importes',
  'commerce.fields.Invoice.historicalSalesMoneyJson.label':
    'Importes de ventas históricas (JSON)',
  'commerce.fields.Invoice.historicalSourceKeyHash.label':
    'Huella de clave de origen histórico',
  'commerce.fields.Invoice.kind.label': 'Tipo',
  'commerce.fields.Invoice.creditedInvoiceId.label': 'Factura acreditada',
  'commerce.fields.Invoice.creditedAmount.label': 'Importe acreditado',
  'commerce.fields.Invoice.retentionStateJson.label':
    'Estado de retención (JSON)',
  'commerce.fields.Invoice.customerId.label': 'Cliente',
  'commerce.fields.Invoice.contractId.label': 'Contrato',
  'commerce.fields.Invoice.invoiceNumber.label': 'Número de factura',
  'commerce.fields.Invoice.reference.label': 'Referencia',
  'commerce.fields.Invoice.issueDate.label': 'Fecha de emisión',
  'commerce.fields.Invoice.dueDate.label': 'Fecha de vencimiento',
  'commerce.fields.Invoice.paidDate.label': 'Fecha de pago',
  'commerce.fields.Invoice.subtotal.label': 'Subtotal',
  'commerce.fields.Invoice.taxAmount.label': 'Importe de impuestos',
  'commerce.fields.Invoice.providerTaxAmount.label':
    'Importe fiscal del proveedor',
  'commerce.fields.Invoice.totalAmount.label': 'Importe total',
  'commerce.fields.Invoice.amountPaid.label': 'Importe pagado',
  'commerce.fields.Invoice.currency.label': 'Moneda',
  'commerce.fields.Invoice.lineAmountType.label': 'Tipo de importe de línea',
  'commerce.fields.Invoice.taxRoundingScope.label': 'Ámbito de redondeo fiscal',
  'commerce.fields.Invoice.discountTotal.label': 'Total de descuentos',
  'commerce.fields.Invoice.sellerTaxRegistrationsJson.label':
    'Registros fiscales del vendedor (JSON)',
  'commerce.fields.Invoice.sellerSnapshotJson.label':
    'Datos del vendedor (JSON)',
  'commerce.fields.Invoice.partyTaxId.label': 'ID fiscal de la parte',
  'commerce.fields.Invoice.moneySnapshotId.label':
    'ID de instantánea monetaria',
  'commerce.fields.Invoice.status.label': 'Estado',
  'commerce.fields.Invoice.arJournalId.label': 'Asiento de cuentas por cobrar',
  'commerce.fields.Invoice.arReversalJournalId.label':
    'Asiento de reversión de cuentas por cobrar',
  'commerce.fields.Invoice.revenueJournalId.label': 'Asiento de ingresos',
  'commerce.fields.Invoice.externalId.label': 'ID externo',
  'commerce.fields.Invoice.customerExternalId.label': 'ID externo del cliente',
  'commerce.fields.Invoice.externalProvider.label': 'Proveedor externo',
  'commerce.fields.Invoice.syncedAt.label': 'Fecha de sincronización',
  'commerce.fields.Invoice.collectionMethod.label': 'Método de cobro',
  'commerce.fields.Invoice.sentAt.label': 'Fecha de envío',
  'commerce.fields.Invoice.viewedAt.label': 'Fecha de visualización',
  'commerce.fields.Invoice.remindersSent.label': 'Recordatorios enviados',
  'commerce.fields.Invoice.lastReminderAt.label': 'Último recordatorio',
  'commerce.fields.Invoice.notes.label': 'Notas',
  'commerce.fields.Invoice.customerNotes.label': 'Notas del cliente',
  'commerce.fields.Invoice.paymentInstructions.label': 'Instrucciones de pago',
  'commerce.fields.Invoice.terms.label': 'Condiciones',
  'commerce.fields.InvoiceLineItem.invoiceId.label': 'Factura',
  'commerce.fields.InvoiceLineItem.creditedLineId.label': 'Línea acreditada',
  'commerce.fields.InvoiceLineItem.creditCalculationBasisJson.label':
    'Base de cálculo del crédito (JSON)',
  'commerce.fields.InvoiceLineItem.description.label': 'Descripción',
  'commerce.fields.InvoiceLineItem.sku.label': 'SKU',
  'commerce.fields.InvoiceLineItem.productId.label': 'Producto',
  'commerce.fields.InvoiceLineItem.quantity.label': 'Cantidad',
  'commerce.fields.InvoiceLineItem.unitPrice.label': 'Precio unitario',
  'commerce.fields.InvoiceLineItem.discount.label': 'Descuento',
  'commerce.fields.InvoiceLineItem.discountType.label': 'Tipo de descuento',
  'commerce.fields.InvoiceLineItem.discountRate.label': 'Tasa de descuento',
  'commerce.fields.InvoiceLineItem.taxRate.label': 'Tasa fiscal',
  'commerce.fields.InvoiceLineItem.taxMode.label': 'Modo fiscal',
  'commerce.fields.InvoiceLineItem.taxCodeId.label': 'Código fiscal',
  'commerce.fields.InvoiceLineItem.taxCodeCode.label':
    'Código del código fiscal',
  'commerce.fields.InvoiceLineItem.taxCodeName.label':
    'Nombre del código fiscal',
  'commerce.fields.InvoiceLineItem.taxComponentsJson.label':
    'Componentes fiscales (JSON)',
  'commerce.fields.InvoiceLineItem.taxAmount.label': 'Importe de impuestos',
  'commerce.fields.InvoiceLineItem.moneySnapshotId.label':
    'ID de instantánea monetaria',
  'commerce.fields.InvoiceLineItem.amount.label': 'Importe',
  'commerce.fields.InvoiceLineItem.sourceType.label': 'Clase de origen',
  'commerce.fields.InvoiceLineItem.sourceId.label': 'ID de origen',
  'commerce.fields.InvoiceLineItem.sourceReservationId.label':
    'ID de reserva de origen',
  'commerce.fields.InvoiceLineItem.periodStart.label': 'Inicio del período',
  'commerce.fields.InvoiceLineItem.periodEnd.label': 'Fin del período',
  'commerce.fields.InvoiceLineItem.revenueAccountId.label':
    'Cuenta de ingresos',
  'commerce.fields.InvoiceLineItem.sortOrder.label': 'Orden de clasificación',
  'commerce.fields.Payment.kind.label': 'Tipo',
  'commerce.fields.Payment.customerFundsJson.label':
    'Fondos del cliente (JSON)',
  'commerce.fields.Payment.contractId.label': 'Contrato',
  'commerce.fields.Payment.customerId.label': 'Cliente',
  'commerce.fields.Payment.amount.label': 'Importe',
  'commerce.fields.Payment.currency.label': 'Moneda',
  'commerce.fields.Payment.method.label': 'Método',
  'commerce.fields.Payment.status.label': 'Estado',
  'commerce.fields.Payment.transactionId.label': 'ID de transacción',
  'commerce.fields.Payment.reference.label': 'Referencia',
  'commerce.fields.Payment.journalId.label': 'Asiento',
  'commerce.fields.Payment.paidAt.label': 'Fecha de pago',
  'commerce.fields.Payment.notes.label': 'Notas',
  'commerce.fields.Payment.externalId.label': 'ID externo',
  'commerce.fields.Payment.externalProvider.label': 'Proveedor externo',
  'commerce.fields.Payment.syncedAt.label': 'Fecha de sincronización',
  'commerce.fields.Payment.backendId.label': 'ID del adaptador de pago',
  'commerce.fields.Payment.backendTxRef.label':
    'Referencia de transacción del adaptador',
  'commerce.fields.Payment.nativeAmount.label': 'Importe nativo',
  'commerce.fields.Payment.nativeCurrency.label': 'Moneda nativa',
  'commerce.fields.Payment.usdAtQuote.label': 'USD en la cotización',
  'commerce.fields.Payment.usdAtConfirmation.label': 'USD en la confirmación',
  'commerce.fields.Payment.connectedAccountId.label': 'ID de cuenta conectada',
  'commerce.fields.Payment.connectedFeePolicyRef.label':
    'Referencia de política de comisiones conectada',
  'commerce.fields.Payment.applicationFeeCents.label':
    'Comisión de aplicación en centavos',
  'commerce.fields.Payment.refundOfPaymentId.label': 'ID del pago reembolsado',
  'commerce.fields.Payment.connectedRefundState.label':
    'Estado de reembolso conectado',
  'commerce.fields.Payment.applicationFeeRefunded.label':
    'Comisión de aplicación reembolsada',
  'commerce.fields.Payment.reversedAt.label': 'Fecha de anulación',
  'commerce.fields.Payment.reversedBy.label': 'Anulado por',
  'commerce.fields.Payment.reversalReason.label': 'Motivo de la anulación',
  'commerce.fields.Payment.reversalJournalId.label': 'Asiento de anulación',
  'commerce.fields.Payment.reversalRequestId.label':
    'ID de solicitud de anulación',
  'commerce.fields.PaymentAllocation.paymentId.label': 'Pago',
  'commerce.fields.PaymentAllocation.invoiceId.label': 'Factura',
  'commerce.fields.PaymentAllocation.amount.label': 'Importe',
  'commerce.fields.PaymentAllocation.allocatedAt.label': 'Fecha de asignación',
  'commerce.fields.PaymentAllocation.allocatedBy.label': 'Asignado por',
  'commerce.fields.PaymentAllocation.notes.label': 'Notas',
  'commerce.fields.PaymentAllocation.reversedAt.label': 'Fecha de anulación',
  'commerce.fields.PaymentInstrument.customerId.label': 'Cliente',
  'commerce.fields.PaymentInstrument.backendId.label':
    'ID del adaptador de pago',
  'commerce.fields.PaymentInstrument.providerCustomerId.label':
    'ID de cliente del proveedor',
  'commerce.fields.PaymentInstrument.providerPaymentMethodId.label':
    'ID de método de pago del proveedor',
  'commerce.fields.PaymentInstrument.type.label': 'Tipo',
  'commerce.fields.PaymentInstrument.brand.label': 'Marca',
  'commerce.fields.PaymentInstrument.last4.label': 'Últimos cuatro dígitos',
  'commerce.fields.PaymentInstrument.expMonth.label': 'Mes de vencimiento',
  'commerce.fields.PaymentInstrument.expYear.label': 'Año de vencimiento',
  'commerce.fields.PaymentInstrument.isDefault.label': 'Predeterminado',
  'commerce.fields.PaymentInstrument.status.label': 'Estado',
  'commerce.fields.PaymentIntent.skuId.label': 'ID de SKU',
  'commerce.fields.PaymentIntent.offeringRef.label': 'Referencia de oferta',
  'commerce.fields.PaymentIntent.licenseeEmail.label':
    'Correo del licenciatario',
  'commerce.fields.PaymentIntent.customerId.label': 'ID de cliente',
  'commerce.fields.PaymentIntent.paymentOptions.label': 'Opciones de pago',
  'commerce.fields.PaymentIntent.usdPriceLocked.label':
    'Precio bloqueado en USD',
  'commerce.fields.PaymentIntent.priceLockWindowMs.label':
    'Duración del bloqueo de precio en milisegundos',
  'commerce.fields.PaymentIntent.priceLockExpiresAt.label':
    'Vencimiento del bloqueo de precio',
  'commerce.fields.PaymentIntent.status.label': 'Estado',
  'commerce.fields.PaymentIntent.idempotencyKey.label': 'Clave de idempotencia',
  'commerce.fields.PaymentIntent.paidOptionBackendId.label':
    'ID del adaptador de la opción pagada',
  'commerce.fields.PaymentIntent.paymentId.label': 'ID de pago',
  'commerce.fields.PaymentIntent.paidAt.label': 'Fecha de pago',
  'commerce.fields.PaymentIntent.issuedAt.label': 'Emitido el',
  'commerce.fields.PaymentIntent.expiredAt.label': 'Fecha de caducidad',
  'commerce.fields.PaymentIntent.cancelledAt.label': 'Fecha de cancelación',
  'commerce.fields.PaymentIntent.retiredAt.label': 'Fecha de retirada',
  'commerce.fields.PaymentIntent.notes.label': 'Notas',
  'commerce.fields.PaymentIntent.connectedAccountId.label':
    'ID de cuenta conectada',
  'commerce.fields.PaymentIntent.connectedFeePolicyRef.label':
    'Referencia de política de comisiones conectada',
  'commerce.fields.PaymentIntent.applicationFeeCents.label':
    'Comisión de aplicación en centavos',
  'commerce.fields.PaymentIntent.connectedEnvironment.label':
    'Entorno conectado',
  'commerce.fields.PaymentIntent.connectedAmount.label': 'Importe conectado',
  'commerce.fields.PaymentIntent.connectedCurrency.label': 'Moneda conectada',
  'commerce.fields.Payout.paymentId.label': 'ID de pago',
  'commerce.fields.Payout.vendorId.label': 'Proveedor',
  'commerce.fields.Payout.grossAmount.label': 'Importe bruto',
  'commerce.fields.Payout.operatorFee.label': 'Comisión del operador',
  'commerce.fields.Payout.supplierNet.label': 'Neto del proveedor',
  'commerce.fields.Payout.currency.label': 'Moneda',
  'commerce.fields.Payout.backendId.label': 'ID del adaptador de pago',
  'commerce.fields.Payout.backendTxRef.label':
    'Referencia de transacción del adaptador',
  'commerce.fields.Payout.status.label': 'Estado',
  'commerce.fields.Payout.sentAt.label': 'Fecha de envío',
  'commerce.fields.Payout.confirmedAt.label': 'Fecha de confirmación',
  'commerce.fields.Payout.failedAt.label': 'Fecha del fallo',
  'commerce.fields.Payout.failureReason.label': 'Motivo del fallo',
  'commerce.fields.Payout.notes.label': 'Notas',
  'commerce.fields.PurchasePriceObservation.sourceIdentity.label':
    'Identidad de origen',
  'commerce.fields.PurchasePriceObservation.vendorId.label': 'ID de proveedor',
  'commerce.fields.PurchasePriceObservation.snapshotJson.label':
    'Instantánea (JSON)',
  'commerce.fields.PurchasePriceObservation.completionJson.label':
    'Finalización (JSON)',
  'commerce.fields.TaxCode.code.label': 'Código',
  'commerce.fields.TaxCode.name.label': 'Nombre',
  'commerce.fields.TaxCode.kind.label': 'Tipo',
  'commerce.fields.TaxCode.appliesTo.label': 'Se aplica a',
  'commerce.fields.TaxCode.componentsJson.label': 'Componentes (JSON)',
  'commerce.fields.TaxCode.active.label': 'Activo',
  'commerce.fields.TaxComponent.name.label': 'Nombre',
  'commerce.fields.TaxComponent.percent.label': 'Porcentaje',
  'commerce.fields.TaxComponent.liabilityAccountId.label': 'Cuenta de pasivo',
  'commerce.fields.TaxComponent.recoverable.label': 'Recuperable',
  'commerce.fields.TaxComponent.active.label': 'Activo',
  'commerce.fields.TaxSettings.defaultSalesTaxCodeId.label':
    'Código fiscal de ventas predeterminado',
  'commerce.fields.TaxSettings.defaultPurchaseTaxCodeId.label':
    'Código fiscal de compras predeterminado',
  'commerce.fields.TaxSettings.defaultLineAmountType.label':
    'Tipo de importe de línea predeterminado',
  'commerce.fields.TaxSettings.taxRoundingScope.label':
    'Ámbito de redondeo fiscal',
  'commerce.fields.TaxSettings.taxRegistrationsJson.label':
    'Registros fiscales (JSON)',
  'commerce.fields.TaxSettings.sellerLegalName.label': 'Razón social',
  'commerce.fields.TaxSettings.sellerAddress.label': 'Dirección de la empresa',
  'commerce.fields.TaxSettings.sellerEmail.label': 'Correo de contacto',
  'commerce.fields.TaxSettings.sellerPhone.label': 'Teléfono de contacto',
  'commerce.fields.TaxSettings.sellerPaymentInstructions.label':
    'Instrucciones de pago',
  'commerce.fields.TaxSummaryReport.periodFrom.label': 'Período desde',
  'commerce.fields.TaxSummaryReport.periodTo.label': 'Período hasta',
  'commerce.fields.TaxSummaryReport.currency.label': 'Moneda',
  'commerce.fields.TaxSummaryReport.rowKind.label': 'Tipo de fila',
  'commerce.fields.TaxSummaryReport.dimensionKey.label': 'Clave de dimensión',
  'commerce.fields.TaxSummaryReport.direction.label': 'Dirección',
  'commerce.fields.TaxSummaryReport.taxComponentId.label':
    'ID de componente fiscal',
  'commerce.fields.TaxSummaryReport.taxCodeKind.label': 'Tipo de código fiscal',
  'commerce.fields.TaxSummaryReport.liabilityAccountId.label':
    'ID de cuenta de pasivo',
  'commerce.fields.TaxSummaryReport.taxableMinor.label':
    'Base imponible en unidades menores',
  'commerce.fields.TaxSummaryReport.taxMinor.label':
    'Impuestos en unidades menores',
  'commerce.fields.TaxSummaryReport.recoverableMinor.label':
    'Recuperable en unidades menores',
  'commerce.fields.TaxSummaryReport.ledgerMovementMinor.label':
    'Movimiento del libro en unidades menores',
  'commerce.fields.TaxSummaryReport.netTaxMinor.label':
    'Impuesto neto en unidades menores',
  'commerce.fields.TaxSummaryReport.differenceMinor.label':
    'Diferencia en unidades menores',
  'commerce.fields.TaxSummaryReport.documentCount.label':
    'Recuento de documentos',
  'commerce.fields.TaxSummaryReport.sourceScopes.label': 'Ámbitos de origen',
  'commerce.fields.TaxSummaryReport.complete.label': 'Completo',
  'commerce.fields.TaxSummaryReport.warningCode.label': 'Código de advertencia',
  'commerce.fields.TaxSummaryReport.warningSourceType.label':
    'Tipo del origen de la advertencia',
  'commerce.fields.TaxSummaryReport.warningSourceId.label':
    'ID del origen de la advertencia',
  'commerce.fields.TaxSummaryReport.warningMessage.label':
    'Mensaje de advertencia',
  'commerce.fields.TenantPaymentAccount.backendId.label':
    'ID del adaptador de pago',
  'commerce.fields.TenantPaymentAccount.environment.label': 'Entorno',
  'commerce.fields.TenantPaymentAccount.providerAccountId.label':
    'ID de cuenta del proveedor',
  'commerce.fields.TenantPaymentAccount.status.label': 'Estado',
  'commerce.fields.TenantPaymentAccount.chargesEnabled.label':
    'Cobros habilitados',
  'commerce.fields.TenantPaymentAccount.detailsSubmitted.label':
    'Datos enviados',
  'commerce.fields.TenantPaymentAccount.payoutsEnabled.label':
    'Desembolsos habilitados',
  'commerce.fields.TenantPaymentAccount.capabilitiesJson.label':
    'Capacidades (JSON)',
  'commerce.fields.TenantPaymentAccount.capabilitiesObservedAt.label':
    'Fecha de observación de capacidades',
  'commerce.fields.TenantPaymentAccount.feePolicyRef.label':
    'Referencia de política de comisiones',
  'commerce.fields.TenantPaymentAccount.disabledAt.label':
    'Fecha de desactivación',
  'commerce.fields.TenantPaymentAccount.disabledReason.label':
    'Motivo de desactivación',
  'commerce.fields.TenantPaymentDispute.backendId.label':
    'ID del adaptador de pago',
  'commerce.fields.TenantPaymentDispute.environment.label': 'Entorno',
  'commerce.fields.TenantPaymentDispute.providerAccountId.label':
    'ID de cuenta del proveedor',
  'commerce.fields.TenantPaymentDispute.disputeId.label': 'ID de disputa',
  'commerce.fields.TenantPaymentDispute.paymentId.label': 'Pago',
  'commerce.fields.TenantPaymentDispute.status.label': 'Estado',
  'commerce.fields.TenantPaymentDispute.snapshotJson.label':
    'Instantánea (JSON)',
  'commerce.fields.Vendor.profileId.label': 'Perfil',
  'commerce.fields.Vendor.leadTimeDays.label': 'Plazo de entrega en días',
  'commerce.fields.Vendor.minimumOrderAmount.label': 'Importe mínimo de pedido',
  'commerce.fields.Vendor.paymentTerms.label': 'Condiciones de pago',
  'commerce.fields.Vendor.currency.label': 'Moneda',
  'commerce.fields.Vendor.defaultTaxCodeId.label':
    'Código fiscal predeterminado',
  'commerce.fields.Vendor.defaultContactEmail.label':
    'Correo de contacto predeterminado',
  'commerce.fields.Vendor.defaultContactPhone.label':
    'Teléfono de contacto predeterminado',
  'commerce.fields.Vendor.status.label': 'Estado',
  'commerce.fields.Vendor.notes.label': 'Notas',
  'commerce.fields.Vendor.contacts.label': 'Contactos',
};
