export const scopeModels = {
  product: '@happyvertical/smrt-products:Sku',
  catalogProduct: '@happyvertical/smrt-products:Product',
  location: '@happyvertical/smrt-inventory:InventoryLocation',
  order: '@happyvertical/smrt-commerce:Order',
  purchaseOrder: '@happyvertical/smrt-commerce:PurchaseOrder',
  line: '@happyvertical/smrt-commerce:ContractLineItem',
  profile: '@happyvertical/smrt-profiles:Profile',
  customer: '@happyvertical/smrt-commerce:Customer',
  vendor: '@happyvertical/smrt-commerce:Vendor',
  level: '@happyvertical/smrt-inventory:StockLevel',
  movement: '@happyvertical/smrt-inventory:StockMovement',
};

/** Both party models display the name on their readable linked Profile. */
export const referenceLabels: Readonly<
  Record<
    string,
    {
      model: string;
      field: string;
      prefixField?: string;
      useOwnLabel?: boolean;
    }
  >
> = {
  [scopeModels.customer]: { model: scopeModels.profile, field: 'profileId' },
  [scopeModels.vendor]: { model: scopeModels.profile, field: 'profileId' },
  [scopeModels.order]: {
    model: scopeModels.customer,
    field: 'customerId',
    prefixField: 'reference',
    useOwnLabel: true,
  },
  [scopeModels.purchaseOrder]: {
    model: scopeModels.vendor,
    field: 'vendorId',
    prefixField: 'reference',
    useOwnLabel: true,
  },
  [scopeModels.line]: {
    model: scopeModels.purchaseOrder,
    field: 'contractId',
    prefixField: 'description',
  },
};
