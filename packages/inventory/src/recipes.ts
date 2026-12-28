/**
 * Declared recipes for smrt-inventory (#3590, #3604): user-facing units of
 * functionality an app or agent can pick instead of the whole package.
 * The scanner reads these statics into the `recipes` array of `manifest.json`
 * and `smrt-knowledge.json`; nothing here runs at that point.
 *
 * @packageDocumentation
 */

import { SmrtRecipe } from '@happyvertical/smrt-core';
import { InventoryLocation } from './models/InventoryLocation.js';
import { StockLevel } from './models/StockLevel.js';
import { StockMovement } from './models/StockMovement.js';

/** Inventory: Keep count of how many of each product you have. */
export class StockRecipe extends SmrtRecipe {
  static id = 'inventory.stock';
  static help = './stock.recipe.md';
  static label = 'Inventory';
  static labelKey = 'inventory.recipes.inventory';
  static summary = 'Keep count of how many of each product you have.';
  static summaryKey =
    'inventory.recipes.keep_count_of_how_many_of_each_product_you_have';
  static synonyms = ['stock', 'quantity', 'on hand'];
  static section = {
    id: 'catalog',
    label: 'Catalog',
    labelKey: 'inventory.recipes.catalog',
    icon: 'package',
    description: 'Products, ingredients and the stock you hold.',
    descriptionKey:
      'inventory.recipes.products_ingredients_and_the_stock_you_hold',
  };
  static models = [StockLevel, InventoryLocation, StockMovement];
  static nav = [
    {
      label: 'Stock levels',
      labelKey: 'inventory.recipes.stock_levels',
      model: StockLevel,
      icon: 'archive',
      description: 'How much of each item you have on hand right now.',
      descriptionKey:
        'inventory.recipes.how_much_of_each_item_you_have_on_hand_right_now',
      noun: 'stock entry',
      nounKey: 'inventory.recipes.stock_entry',
    },
    {
      label: 'Locations',
      labelKey: 'inventory.recipes.locations',
      model: InventoryLocation,
      icon: 'home',
      description: 'The places you keep stock, like shelves, rooms or vans.',
      descriptionKey:
        'inventory.recipes.the_places_you_keep_stock_like_shelves_rooms_or_vans',
    },
    {
      label: 'Stock movements',
      labelKey: 'inventory.recipes.stock_movements',
      model: StockMovement,
      icon: 'truck',
      description: 'Every time stock came in, went out or moved.',
      descriptionKey:
        'inventory.recipes.every_time_stock_came_in_went_out_or_moved',
    },
  ];
  static relationships = {
    offers: [
      {
        id: 'stock',
        interface: '@happyvertical/smrt-inventory:stock',
        version: 1,
        operations: {
          setupLocation: 'setupLocation',
          receive: 'postReceipt',
          correct: 'postCorrection',
          issue: 'postIssue',
          reserve: 'postReservation',
          fulfill: 'postFulfillment',
        },
      },
    ],
  } as const;
  static requiresAny = [['products.simple', 'products.clothing']];
  static operationSurface =
    '@happyvertical/smrt-inventory#inventoryStockRecipeSurface' as const;
  static options = {
    StockLevel: {
      fields: {
        reorderPoint: { visibility: 'hidden' },
        reorderQuantity: { visibility: 'hidden' },
      },
    },
    InventoryLocation: {
      fields: {
        placeId: { visibility: 'hidden' },
        active: { visibility: 'hidden' },
      },
    },
    StockMovement: {
      fields: {
        sourceType: { visibility: 'hidden' },
        sourceId: { visibility: 'hidden' },
        actorProfileId: { visibility: 'hidden' },
      },
    },
  } as const;
}

/** Inventory evidence exposed for reads while the native stock policies are active. */
export const inventoryStockProtectedModelIds = [
  '@happyvertical/smrt-inventory:StockLevel',
  '@happyvertical/smrt-inventory:StockMovement',
  '@happyvertical/smrt-inventory:StockOperationReceipt',
] as const;

/** Additional internal storage required by StockService. */
export const inventoryStockActivationModelIds = [
  '@happyvertical/smrt-inventory:StockOperationReceipt',
  '@happyvertical/smrt-inventory:Lot',
  '@happyvertical/smrt-inventory:LotStockLevel',
] as const;

/** First-use write that an owner can approve separately from stock posting. */
export const inventoryStockSetupOperation = {
  recipeId: StockRecipe.id,
  operation: StockRecipe.relationships.offers[0].operations.setupLocation,
} as const;
