const target = {
  skuId: {
    label: 'Product',
    widget: 'reference',
    model: '@happyvertical/smrt-products:Sku',
  },
  locationId: {
    label: 'Stock location',
    widget: 'reference',
    model: '@happyvertical/smrt-inventory:InventoryLocation',
  },
  effectiveAt: { label: 'Effective date', widget: 'date' },
  reasonCode: { label: 'Reason' },
  note: { label: 'Note' },
} as const;

export const inventoryStockForms = [
  {
    recipeId: 'inventory.stock',
    operation: 'postReceipt',
    title: 'Receive stock',
    consequence:
      'Add to available stock at this location and record the receipt in stock history.',
    success: 'Stock received.',
    fields: { ...target, qty: { label: 'Quantity received' } },
  },
  {
    recipeId: 'inventory.stock',
    operation: 'postCorrection',
    title: 'Correct stock',
    consequence:
      'Add or subtract the difference from available stock and record the reason in stock history.',
    success: 'Stock corrected.',
    fields: { ...target, delta: { label: 'Quantity difference' } },
  },
] as const;
