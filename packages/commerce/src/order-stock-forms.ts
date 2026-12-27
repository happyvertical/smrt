const date = { label: 'Effective date', widget: 'date' } as const;
const purchaseOrder = (...status: string[]) => ({
  label: 'Purchase order',
  widget: 'reference' as const,
  model: '@happyvertical/smrt-commerce:PurchaseOrder',
  among: { field: 'status', values: status },
});

/** Pickers offer only orders the task can act on. */
const orderIn = (label: string, ...status: string[]) => ({
  label,
  widget: 'reference' as const,
  model: '@happyvertical/smrt-commerce:Order',
  among: { field: 'status', values: status },
});
const customer = {
  label: 'Customer',
  widget: 'reference',
  model: '@happyvertical/smrt-commerce:Customer',
  among: { field: 'status', values: ['active'] },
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
      'Save a draft sale with one product; you can add more by changing the draft. Available stock changes when you post the sale.',
    success: 'Sale draft created.',
    fields: {
      customerId: customer,
      ...draftFields,
    },
  },
  {
    recipeId: 'commerce.market-stock',
    operation: 'changeDraftOrder',
    title: 'Change sale draft',
    consequence:
      'Correct a sale that has not been posted. Stock does not change until you post it.',
    success: 'Sale draft changed.',
    record: 'contractId',
    list: 'lines',
    fields: {
      contractId: orderIn('Draft sale', 'draft'),
      customerId: customer,
      ...draftFields,
    },
  },
  {
    recipeId: 'commerce.market-stock',
    operation: 'cancelDraftOrder',
    title: 'Cancel sale draft',
    consequence:
      'Close a sale that has not been posted. Stock does not change, and the sale stays in your list as cancelled.',
    success: 'Sale draft cancelled.',
    record: 'contractId',
    fields: {
      contractId: orderIn('Draft sale', 'draft'),
      effectiveAt: date,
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
    record: 'contractId',
    title: 'Post sale',
    consequence:
      'Post this draft sale and deduct the quantities on its lines from available stock.',
    success: 'Sale posted and stock deducted.',
    fields: {
      contractId: orderIn('Draft sale', 'draft'),
      effectiveAt: date,
    },
  },
  {
    recipeId: 'commerce.market-stock',
    operation: 'reverseMarketSale',
    title: 'Undo posted sale',
    consequence:
      'Cancel this sale and put everything on it back into available stock. The sale stays in your list as cancelled.',
    success: 'Sale undone and stock put back.',
    record: 'contractId',
    fields: {
      contractId: orderIn('Posted sale', 'accepted'),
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
    fields: { contractId: purchaseOrder('draft'), effectiveAt: date },
  },
  {
    recipeId: 'commerce.purchase-stock',
    operation: 'receiveStockedPurchaseLine',
    title: 'Receive purchase order',
    consequence:
      'Record the delivered quantity against the issued order line and add it to available stock.',
    success: 'Delivery received and stock added.',
    fields: {
      contractId: purchaseOrder('sent', 'accepted'),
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
