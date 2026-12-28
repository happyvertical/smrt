import { defineMessages } from '@happyvertical/smrt-ui/i18n';
export const fieldMessages = defineMessages({
  'products.fields.product.name.description':
    'The product name, as customers see it.',
  'products.fields.product.description.description':
    'A few words on what the product is and who it is for.',
  'products.fields.product.price.description':
    'The price in minor units (cents), for example 1999 for 19.99.',
  'products.fields.product.defaultsalestaxcodeid.description':
    'The tax code normally used when this product is sold.',
  'products.fields.product.defaultpurchasetaxcodeid.description':
    'The tax code normally used when this product is purchased.',
  'products.fields.product.stockcounted.description':
    'Turn this off for labour, services and fees. They are sold like any other product, and no stock is counted for them.',
  'products.fields.productvariant.productid.description':
    'The product this choice belongs to.',
  'products.fields.productvariant.axisname.description':
    'What the product varies by, for example size or color.',
  'products.fields.productvariant.allowedvalues.description':
    'The values on offer, for example S, M and L, stored as a JSON list.',
  'products.fields.sku.productid.description':
    'The product this item is a version of.',
  'products.fields.sku.code.description':
    'The short code that identifies this exact item, such as a UPC or part number.',
  'products.fields.sku.attributes.description':
    'Which attribute values, such as size and color, this item has, stored as JSON.',
});
