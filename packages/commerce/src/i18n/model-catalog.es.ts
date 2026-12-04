/** Spanish captions and sourced help for exposed stock Cookbook models. */
export const modelSpanishMessages = {
  'commerce.models.AccountingConnection.label': 'Conexión contable',
  'commerce.models.AccountingConnection.description':
    'La conexión de una organización con un proveedor contable.',
  'commerce.models.AccountingInvoiceReadback.label':
    'Lectura de factura contable',
  'commerce.models.AccountingInvoiceReadback.description':
    'La lectura del proveedor almacenada de una factura sincronizada.',
  'commerce.models.AccountingMapping.label': 'Correspondencia contable',
  'commerce.models.AccountingMapping.description':
    'Una correspondencia entre un registro local y un registro del proveedor.',
  'commerce.models.AccountingPaymentSync.label':
    'Sincronización de pago contable',
  'commerce.models.AccountingPaymentSync.description':
    'El envío de un pago registrado al proveedor contable.',
  'commerce.models.Agreement.label': 'Acuerdo',
  'commerce.models.Agreement.description':
    'Acuerdo de servicio o mantenimiento',
  'commerce.models.Cart.label': 'Carrito',
  'commerce.models.Cart.description':
    'Pedido temporal en curso de un comprador.',
  'commerce.models.Contract.label': 'Contrato',
  'commerce.models.Contract.description':
    'Contract es la clase base de todos los acuerdos comerciales.',
  'commerce.models.ContractLineItem.label': 'Línea de contrato',
  'commerce.models.ContractLineItem.description':
    'ContractLineItem representa una línea de un contrato.',
  'commerce.models.Customer.label': 'Cliente',
  'commerce.models.Customer.description':
    'Customer representa el rol de cliente de un Profile.',
  'commerce.models.DocumentTax.label': 'Impuesto de documento',
  'commerce.models.Estimate.label': 'Presupuesto',
  'commerce.models.Estimate.description':
    'Cotización o propuesta para un cliente',
  'commerce.models.Fulfillment.label': 'Cumplimiento de entrega',
  'commerce.models.Fulfillment.description':
    'Fulfillment registra la entrega o finalización de elementos de un contrato.',
  'commerce.models.FulfillmentLineItem.label': 'Línea de entrega',
  'commerce.models.FulfillmentLineItem.description':
    'FulfillmentLineItem registra qué líneas de contrato se incluyen en una entrega concreta y en qué cantidad.',
  'commerce.models.HistoricalCustomerFunds.label':
    'Fondos históricos de cliente',
  'commerce.models.HistoricalCustomerFunds.description':
    'Evidencia original de efectivo conservada. Se distingue deliberadamente de un Payment completado y respaldado por el libro contable.',
  'commerce.models.HistoricalCustomerFundsAllocation.label':
    'Asignación de fondos históricos de cliente',
  'commerce.models.HistoricalCustomerFundsAllocation.description':
    'Las aplicaciones originales tienen identidades concretas; los registros de auditoría de crédito nunca se cuentan dos veces.',
  'commerce.models.HistoricalSalesLine.label': 'Línea histórica de venta',
  'commerce.models.HistoricalSalesLine.description':
    'Una línea de origen inmutable con valores desconocidos explícitos; nunca una InvoiceLineItem calculada.',
  'commerce.models.Invoice.label': 'Factura',
  'commerce.models.Invoice.description':
    'Invoice representa una factura enviada a un cliente por bienes o servicios.',
  'commerce.models.InvoiceLineItem.label': 'Línea de factura',
  'commerce.models.InvoiceLineItem.description':
    'InvoiceLineItem representa una línea de una factura.',
  'commerce.models.Lease.label': 'Arrendamiento',
  'commerce.models.Lease.description': 'Acuerdo de alquiler o arrendamiento',
  'commerce.models.LicenseSale.label': 'Venta de licencia',
  'commerce.models.LicenseSale.description':
    'Componente básico de licencias independiente del sector.',
  'commerce.models.Order.label': 'Pedido',
  'commerce.models.Order.description': 'Pedido de compra de cliente',
  'commerce.models.Payment.label': 'Pago',
  'commerce.models.Payment.description':
    'Payment representa una transacción financiera contra un contrato.',
  'commerce.models.PaymentAllocation.label': 'Asignación de pago',
  'commerce.models.PaymentAllocation.description':
    'PaymentAllocation registra cómo se aplican los pagos a las facturas.',
  'commerce.models.PaymentInstrument.label': 'Instrumento de pago',
  'commerce.models.PaymentInstrument.description':
    'PaymentInstrument almacena un método de pago reutilizable que un cliente ha guardado con un sistema de pagos (por ejemplo, una tarjeta custodiada por Stripe), para poder cobrar más adelante sin la presencia del cliente.',
  'commerce.models.PaymentIntent.label': 'Intención de pago',
  'commerce.models.Payout.label': 'Desembolso',
  'commerce.models.ProductionOrder.label': 'Orden de producción',
  'commerce.models.ProductionOrder.description':
    'Instrucción de encargar bienes a una fábrica interna o externa.',
  'commerce.models.PurchaseContract.label': 'Contrato de compra',
  'commerce.models.PurchaseContract.description':
    'Contratos con proveedores, incluidas cotizaciones, pedidos de compra y órdenes de producción.',
  'commerce.models.PurchaseOrder.label': 'Pedido de compra',
  'commerce.models.PurchaseOrder.description': 'Pedido enviado a un proveedor',
  'commerce.models.SalesContract.label': 'Contrato de venta',
  'commerce.models.SalesContract.description':
    'Contratos con clientes, incluidos pedidos, presupuestos y licencias.',
  'commerce.models.SupplierQuote.label': 'Cotización de proveedor',
  'commerce.models.SupplierQuote.description':
    'Cotización recibida de un proveedor; aceptarla no crea un pedido.',
  'commerce.models.TaxCode.label': 'Código fiscal',
  'commerce.models.TaxCode.description':
    'Un código fiscal reutilizable cuya lista ordenada de componentes se puede editar con seguridad.',
  'commerce.models.TaxComponent.label': 'Componente fiscal',
  'commerce.models.TaxComponent.description':
    'Un componente reutilizable de tipo impositivo.',
  'commerce.models.TaxSettings.label': 'Configuración fiscal',
  'commerce.models.TaxSettings.description':
    'Valores predeterminados y números de registro de una organización para determinar impuestos.',
  'commerce.models.TaxSummaryReport.label': 'Informe de resumen fiscal',
  'commerce.models.TenantPaymentAccount.label':
    'Cuenta de pagos de organización',
  'commerce.models.TenantPaymentAccount.description':
    'La cuenta de pagos conectada de una organización para un sistema de pagos y entorno.',
  'commerce.models.Vendor.label': 'Proveedor',
  'commerce.models.Vendor.description':
    'Vendor representa el rol de proveedor de un Profile.',
  'commerce.models.WholesaleOrder.label': 'Pedido mayorista',
  'commerce.models.WholesaleOrder.description':
    'Pedido B2B realizado por un cliente mayorista.',
} as const;
