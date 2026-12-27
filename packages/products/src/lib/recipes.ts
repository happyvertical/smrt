/**
 * Declared recipes for smrt-products (#3590, #3604): user-facing units of
 * functionality an app or agent can pick instead of the whole package.
 * The scanner reads these statics into the `recipes` array of `manifest.json`
 * and `smrt-knowledge.json`; nothing here runs at that point.
 *
 * @packageDocumentation
 */

import { SmrtRecipe } from '@happyvertical/smrt-core';
import { Product } from './models/Product.js';
import { ProductVariant } from './models/ProductVariant.js';
import { Sku } from './models/Sku.js';

/** Simple products: Items with a name, a price and a description. */
export class SimpleProductsRecipe extends SmrtRecipe {
  static id = 'products.simple';
  static help = './simple.recipe.md';
  static label = 'Simple products';
  static labelKey = 'products.recipes.simple_products';
  static summary = 'Items with a name, a price and a description.';
  static summaryKey =
    'products.recipes.items_with_a_name_a_price_and_a_description';
  static synonyms = ['items', 'goods', 'catalog'];
  static group = {
    id: 'products',
    label: 'Products',
    labelKey: 'products.recipes.products',
    summary:
      'Sell goods: simple items, or clothing that comes in sizes and colors.',
    summaryKey:
      'products.recipes.sell_goods_simple_items_or_clothing_that_comes_in_sizes_and_colors',
  };
  static section = {
    id: 'catalog',
    label: 'Catalog',
    labelKey: 'products.recipes.catalog',
    icon: 'package',
    description: 'Products, ingredients and the stock you hold.',
    descriptionKey:
      'products.recipes.products_ingredients_and_the_stock_you_hold',
  };
  static models = [Product];
  static relationships = {
    offers: [
      {
        id: 'catalog-setup',
        interface: '@happyvertical/smrt-products:catalog-setup',
        version: 1,
        operations: {
          setupStockProduct: 'setupStockProduct',
          correctStockProduct: 'correctStockProduct',
          hideStockProduct: 'hideStockProduct',
          showStockProduct: 'showStockProduct',
        },
      },
    ],
  } as const;
  static operationSurface =
    '@happyvertical/smrt-products/stock-setup#productStockRecipeSurface' as const;
  static nav = [
    {
      label: 'Products',
      labelKey: 'products.recipes.products',
      model: Product,
      icon: 'package',
      description: 'What you sell, with prices and details.',
      descriptionKey: 'products.recipes.what_you_sell_with_prices_and_details',
    },
  ];
  static options = {
    Product: {
      fields: {
        productType: { visibility: 'hidden' },
        category: { visibility: 'hidden' },
        manufacturer: { visibility: 'hidden' },
        model: { visibility: 'hidden' },
        inStock: { visibility: 'hidden' },
        specifications: { visibility: 'hidden' },
        tags: { visibility: 'hidden' },
      },
    },
  } as const;
}

/** Clothing: Products that come in sizes and colors, with a stock-keeping unit for each combination. */
export class ClothingProductsRecipe extends SmrtRecipe {
  static id = 'products.clothing';
  static help = './clothing.recipe.md';
  static label = 'Clothing';
  static labelKey = 'products.recipes.clothing';
  static summary =
    'Products that come in sizes and colors, with a stock-keeping unit for each combination.';
  static summaryKey =
    'products.recipes.products_that_come_in_sizes_and_colors_with_a_stock_keeping_unit_for_each_combination';
  static synonyms = ['apparel', 'garments', 'sizes', 'variants'];
  static group = {
    id: 'products',
    label: 'Products',
    labelKey: 'products.recipes.products',
    summary:
      'Sell goods: simple items, or clothing that comes in sizes and colors.',
    summaryKey:
      'products.recipes.sell_goods_simple_items_or_clothing_that_comes_in_sizes_and_colors',
  };
  static section = {
    id: 'catalog',
    label: 'Catalog',
    labelKey: 'products.recipes.catalog',
    icon: 'package',
    description: 'Products, ingredients and the stock you hold.',
    descriptionKey:
      'products.recipes.products_ingredients_and_the_stock_you_hold',
  };
  static models = [Product, ProductVariant, Sku];
  static nav = [
    {
      label: 'Products',
      labelKey: 'products.recipes.products',
      model: Product,
      icon: 'package',
      description: 'What you sell, with prices and details.',
      descriptionKey: 'products.recipes.what_you_sell_with_prices_and_details',
    },
  ];
  static options = {
    Product: {
      fields: {
        productType: { visibility: 'hidden' },
        category: { visibility: 'hidden' },
        manufacturer: { visibility: 'hidden' },
        model: { visibility: 'hidden' },
        inStock: { visibility: 'hidden' },
        specifications: { visibility: 'hidden' },
        tags: { visibility: 'hidden' },
        description: { visibility: 'hidden' },
      },
    },
    ProductVariant: {
      fields: {
        label: { visibility: 'hidden' },
        sortOrder: { visibility: 'hidden' },
      },
    },
    Sku: {
      fields: {
        barcode: { visibility: 'hidden' },
        name: { visibility: 'hidden' },
        weightGrams: { visibility: 'hidden' },
        parentSkuId: { visibility: 'hidden' },
        active: { visibility: 'hidden' },
      },
    },
  } as const;
}

/** Ingredients: Things you buy in to make what you sell, kept as products of the material kind with their own list. */
export class IngredientsRecipe extends SmrtRecipe {
  static id = 'products.ingredients';
  static help = './ingredients.recipe.md';
  static label = 'Ingredients';
  static labelKey = 'products.recipes.ingredients';
  static summary =
    'Things you buy in to make what you sell, kept as products of the material kind with their own list.';
  static summaryKey =
    'products.recipes.things_you_buy_in_to_make_what_you_sell_kept_as_products_of_the_material_kind_with_their_own_list';
  static synonyms = ['materials', 'raw materials', 'supplies', 'stock items'];
  static group = {
    id: 'products',
    label: 'Products',
    labelKey: 'products.recipes.products',
    summary:
      'Sell goods: simple items, or clothing that comes in sizes and colors.',
    summaryKey:
      'products.recipes.sell_goods_simple_items_or_clothing_that_comes_in_sizes_and_colors',
  };
  static section = {
    id: 'catalog',
    label: 'Catalog',
    labelKey: 'products.recipes.catalog',
    icon: 'package',
    description: 'Products, ingredients and the stock you hold.',
    descriptionKey:
      'products.recipes.products_ingredients_and_the_stock_you_hold',
  };
  static models = [Product];
  static nav = [
    {
      label: 'Ingredients',
      labelKey: 'products.recipes.ingredients',
      model: Product,
      icon: 'package',
      description: 'What you buy to make what you sell, with what each costs.',
      descriptionKey:
        'products.recipes.what_you_buy_to_make_what_you_sell_with_what_each_costs',
      key: 'ingredients',
      noun: 'ingredient',
      nounKey: 'products.recipes.ingredient',
      filter: { field: 'productType', value: 'material' },
    },
  ];
  static requires = ['products.simple'];
  static options = {
    Product: {
      fields: {
        productType: { visibility: 'hidden' },
        category: { visibility: 'hidden' },
        manufacturer: { visibility: 'hidden' },
        model: { visibility: 'hidden' },
        inStock: { visibility: 'hidden' },
        specifications: { visibility: 'hidden' },
        tags: { visibility: 'hidden' },
      },
    },
  } as const;
}
