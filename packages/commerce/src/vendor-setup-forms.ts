export const commerceVendorSetupForms = [
  {
    recipeId: 'commerce.vendors',
    operation: 'addVendor',
    title: 'Add vendor',
    consequence:
      'Save a supplier for purchase orders. A matching profile can be reused after you review that choice.',
    success: 'Vendor added.',
    fields: {
      name: { label: 'Vendor name' },
      partyType: {
        label: 'Vendor type',
        optionLabels: { person: 'Person', organization: 'Organization' },
      },
      currency: { label: 'Billing currency code' },
      existingProfile: {
        label: 'If this name already has a matching profile',
        optionLabels: { reuse: 'Reuse the matching profile' },
      },
    },
  },
] as const;
