import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { extractFieldRefs } from '@happyvertical/smrt-core';
import { ProfileIdentityRecipe } from '@happyvertical/smrt-profiles';
import { describe, expect, it } from 'vitest';
import { Order, PurchaseOrder } from '../models/Contract.js';
import { ContractLineItem } from '../models/ContractLineItem.js';
import { Customer } from '../models/Customer.js';
import { Vendor } from '../models/Vendor.js';
import type { CommerceStockRecipeId } from '../order-stock-surface.js';
import {
  AgreementsRecipe,
  CustomersRecipe,
  commerceStockRelationshipRegistrations,
  EstimatesRecipe,
  FulfillmentRecipe,
  InvoicingRecipe,
  LeasesRecipe,
  LicensesRecipe,
  PurchasesRecipe,
  SalesRecipe,
  VendorsRecipe,
  WholesaleRecipe,
} from '../recipes.js';
import { ContractType } from '../types/index.js';
import { commerceStockRecipeSurface } from './helpers/stock-surface.js';

describe('commerce recipes (#3590)', () => {
  const recipes = [
    CustomersRecipe,
    VendorsRecipe,
    SalesRecipe,
    PurchasesRecipe,
    EstimatesRecipe,
    WholesaleRecipe,
    InvoicingRecipe,
    FulfillmentRecipe,
    AgreementsRecipe,
    LeasesRecipe,
    LicensesRecipe,
  ];

  it('declares every recipe with a unique id', () => {
    const ids = recipes.map((recipe) => recipe.id);
    expect(ids).toEqual([
      'commerce.customers',
      'commerce.vendors',
      'commerce.sales',
      'commerce.purchases',
      'commerce.estimates',
      'commerce.wholesale',
      'commerce.invoicing',
      'commerce.fulfillment',
      'commerce.agreements',
      'commerce.leases',
      'commerce.licenses',
    ]);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it('registers every stock recipe operation and gives each recipe its own REST and CLI groups', () => {
    const offers = commerceStockRelationshipRegistrations.offers;
    expect(offers.map((offer) => offer.offerId)).toEqual([
      'market-stock',
      'warehouse-stock',
      'purchase-stock',
    ]);
    const routes = new Set<string>();
    const groups = new Set<string>();
    for (const offer of offers) {
      const surface = commerceStockRecipeSurface(
        offer.recipeId as CommerceStockRecipeId,
        async () => {
          throw new Error('Cataloging routes does not load binding settings');
        },
        () => {
          throw new Error('Cataloging routes does not validate a location');
        },
      );
      expect(surface.operations.map((operation) => operation.name)).toEqual(
        Object.values(offer.operations),
      );
      const group = `commerce-${offer.offerId}`;
      expect(offer.interface).toBe(
        `@happyvertical/smrt-commerce:${offer.offerId}`,
      );
      expect(offer.version).toBe(1);
      for (const operation of surface.operations) {
        expect(operation.http.path).toMatch(new RegExp(`^/${group}/`));
        expect(operation.cli.command[0]).toBe(group);
        routes.add(operation.http.path);
        groups.add(operation.cli.command[0]);
      }
    }
    expect(routes.size).toBe(10);
    expect([...routes]).toEqual(
      expect.arrayContaining([
        '/commerce-market-stock/create-draft-order',
        '/commerce-purchase-stock/create-draft-purchase-order',
      ]),
    );
    expect(groups.size).toBe(3);
  });

  it('carries host metadata: section, group and alternatives', () => {
    expect(SalesRecipe.section?.id).toBe('sales');
    expect(InvoicingRecipe.group?.id).toBe('billing');
    expect(FulfillmentRecipe.group?.id).toBe('billing');
    expect(FulfillmentRecipe.requiresAny).toEqual([
      ['commerce.sales', 'commerce.wholesale'],
    ]);
    expect(SalesRecipe.nav[0].icon).toBeTruthy();
  });

  it('maps each recipe to its model, nav entry, and prerequisite', () => {
    expect(CustomersRecipe.models).toEqual([Customer]);
    expect(VendorsRecipe.models).toEqual([Vendor]);
    // Line items come along as a child model with no nav entry of their own.
    expect(SalesRecipe.models).toEqual([Order, ContractLineItem]);
    expect(PurchasesRecipe.models).toEqual([PurchaseOrder, ContractLineItem]);
    expect(SalesRecipe.nav.map((entry) => [entry.label, entry.model])).toEqual([
      ['Sales orders', Order],
    ]);
    expect(
      PurchasesRecipe.nav.map((entry) => [entry.label, entry.model]),
    ).toEqual([['Purchase orders', PurchaseOrder]]);
    expect(CustomersRecipe.requires).toEqual(['profiles.identity']);
    expect(VendorsRecipe.requires).toEqual(['profiles.identity']);
    expect(SalesRecipe.requires).toEqual(['commerce.customers']);
    expect(PurchasesRecipe.requires).toEqual(['commerce.vendors']);
  });

  it('hides and locks the discriminator and the other party', () => {
    expect(SalesRecipe.options.Order.fields.contractType).toEqual({
      default: ContractType.ORDER,
      visibility: 'hidden',
      locked: true,
    });
    expect(PurchasesRecipe.options.PurchaseOrder.fields.contractType).toEqual({
      default: ContractType.PURCHASE_ORDER,
      visibility: 'hidden',
      locked: true,
    });
  });

  it('only requires recipes that exist', () => {
    const ids = new Set([
      ...recipes.map((recipe) => recipe.id),
      ProfileIdentityRecipe.id,
    ]);
    for (const recipe of recipes) {
      for (const required of recipe.requires)
        expect(ids.has(required)).toBe(true);
    }
  });

  describe('user-facing help (#3591)', () => {
    it('explains the purchase delivery header shown by the recipe', () => {
      const markdown = readFileSync(
        new URL('../purchases.recipe.md', import.meta.url),
        'utf8',
      );
      expect(extractFieldRefs(markdown)).toEqual(
        expect.arrayContaining(['expectedDate', 'shipTo']),
      );
      expect(markdown).toContain('YYYY-MM-DD');
    });

    const models = [
      [CustomersRecipe, { Customer: new Customer() }],
      [VendorsRecipe, { Vendor: new Vendor() }],
      [SalesRecipe, { Order: new Order() }],
      [PurchasesRecipe, { PurchaseOrder: new PurchaseOrder() }],
    ] as const;

    it.each(models)('%s points at a help file beside recipes.ts', (recipe) => {
      expect(recipe.help).toMatch(/^\.\/[a-z]+\.recipe\.md$/);
      const markdown = readFileSync(
        fileURLToPath(new URL(`../${recipe.help}`, import.meta.url)),
        'utf-8',
      );
      expect(markdown).toContain('## Overview');
      expect(markdown).toContain('## Tasks');
    });

    it.each(
      models,
    )('%s names only fields its model declares', (recipe, byName) => {
      const markdown = readFileSync(
        fileURLToPath(new URL(`../${recipe.help}`, import.meta.url)),
        'utf-8',
      );
      const [instance] = Object.values(byName);
      for (const ref of extractFieldRefs(markdown)) {
        expect(ref in (instance as object), ref).toBe(true);
      }
    });
  });
});
