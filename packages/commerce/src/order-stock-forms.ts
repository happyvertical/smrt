const date = { label: 'Effective date', widget: 'date' } as const;
const purchaseOrder = {
  label: 'Purchase order',
  widget: 'reference',
  model: '@happyvertical/smrt-commerce:PurchaseOrder',
} as const;

const draftFields = {
  effectiveAt: date,
  reference: { label: 'Reference', maxLength: 80 },
  currency: { label: 'Currency code' },
  'lines.skuId': {
    label: 'Product',
    widget: 'reference',
    model: '@happyvertical/smrt-products:Sku',
  },
  'lines.quantity': { label: 'Quantity' },
  'lines.unitPrice': { label: 'Unit price (minor units)' },
} as const;

export const commerceStockForms = [
  {
    recipeId: 'commerce.market-stock',
    operation: 'createDraftOrder',
    title: 'Create sale draft',
    consequence:
      'Save a one-line draft sale. Available stock changes when you post the sale.',
    success: 'Sale draft created.',
    fields: {
      customerId: {
        label: 'Customer',
        widget: 'reference',
        model: '@happyvertical/smrt-commerce:Customer',
      },
      ...draftFields,
    },
  },
  {
    recipeId: 'commerce.purchase-stock',
    operation: 'createDraftPurchaseOrder',
    title: 'Create purchase order draft',
    consequence:
      'Save a one-line purchase order draft. Receive the delivery after issuing the order.',
    success: 'Purchase order draft created.',
    fields: {
      vendorId: {
        label: 'Vendor',
        widget: 'reference',
        model: '@happyvertical/smrt-commerce:Vendor',
      },
      ...draftFields,
    },
  },
  {
    recipeId: 'commerce.market-stock',
    operation: 'postMarketSale',
    title: 'Post sale',
    consequence:
      'Post this draft sale and deduct the quantities on its lines from available stock.',
    success: 'Sale posted and stock deducted.',
    fields: {
      contractId: {
        label: 'Draft sale',
        widget: 'reference',
        model: '@happyvertical/smrt-commerce:Order',
      },
      effectiveAt: date,
    },
  },
  {
    recipeId: 'commerce.purchase-stock',
    operation: 'issueStockedPurchaseOrder',
    title: 'Issue purchase order',
    consequence:
      'Mark the purchase order as issued. Stock changes when you record a delivery.',
    success: 'Purchase order issued.',
    fields: { contractId: purchaseOrder, effectiveAt: date },
  },
  {
    recipeId: 'commerce.purchase-stock',
    operation: 'receiveStockedPurchaseLine',
    title: 'Receive purchase order',
    consequence:
      'Record the delivered quantity against the issued order line and add it to available stock.',
    success: 'Delivery received and stock added.',
    fields: {
      contractId: purchaseOrder,
      lineId: {
        label: 'Order line',
        widget: 'reference',
        model: '@happyvertical/smrt-commerce:ContractLineItem',
      },
      skuId: {
        label: 'Product',
        widget: 'reference',
        model: '@happyvertical/smrt-products:Sku',
      },
      unit: { label: 'Unit on the order line' },
      locationId: {
        label: 'Stock location',
        widget: 'reference',
        model: '@happyvertical/smrt-inventory:InventoryLocation',
      },
      quantity: { label: 'Quantity received' },
      effectiveAt: date,
    },
  },
] as const;
